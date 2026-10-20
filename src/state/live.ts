import { create } from 'zustand'
import { fetchUniverse } from '../data/api'
import type { CoinInfo, PerpDex } from '../data/types'
import type { WsStatus } from '../data/ws'

interface LiveState {
  universe: CoinInfo[]
  /** builder (HIP-3) dexes; the main dex is implicit ('') */
  dexes: PerpDex[]
  universeByCoin: Map<string, CoinInfo>
  universeError: string | null
  universeLoadedAt: number
  /** latest mid price per coin (throttled snapshot, ~1/s) */
  mids: Record<string, number>
  wsStatus: WsStatus
  wsAttempts: number
  lastUpdateAt: number
  setUniverse: (u: CoinInfo[], dexes: PerpDex[]) => void
  setUniverseError: (e: string | null) => void
  setMids: (mids: Record<string, number>, at: number) => void
  setWs: (status: WsStatus, attempts: number) => void
}

export const useLive = create<LiveState>((set) => ({
  universe: [],
  dexes: [],
  universeByCoin: new Map(),
  universeError: null,
  universeLoadedAt: 0,
  mids: {},
  wsStatus: 'closed',
  wsAttempts: 0,
  lastUpdateAt: 0,
  setUniverse: (universe, dexes) =>
    set({ universe, dexes, universeByCoin: new Map(universe.map((c) => [c.coin, c])), universeError: null, universeLoadedAt: Date.now() }),
  setUniverseError: (universeError) => set({ universeError }),
  setMids: (mids, at) => set({ mids, lastUpdateAt: at }),
  setWs: (wsStatus, wsAttempts) => set({ wsStatus, wsAttempts }),
}))

// Each refresh costs 20 weight per dex (main + ~10 builder dexes). To stay well inside the
// 1200/min budget we refresh every 3 minutes and, after the first full load, only re-query
// dexes that actually have live markets. The dex list itself is re-discovered every 30 minutes.
const UNIVERSE_REFRESH_MS = 180_000
const DEX_REDISCOVER_EVERY = 10
let universeTimer: ReturnType<typeof setInterval> | null = null
let refreshCount = 0
let inflight: Promise<void> | null = null

// Windows share the universe over a BroadcastChannel so N open windows cost one fetch, not N.
type UniverseMsg = { kind: 'universe'; coins: CoinInfo[]; dexes: PerpDex[]; at: number } | { kind: 'request' }
const universeChannel: BroadcastChannel | null = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('hl-multichart:universe') : null

function isFresh(at: number) {
  return at > 0 && Date.now() - at < UNIVERSE_REFRESH_MS * 0.8
}

export async function refreshUniverse(force = false): Promise<void> {
  if (inflight) return inflight
  const st = useLive.getState()
  if (!force && isFresh(st.universeLoadedAt)) return
  // background tabs don't need fresh volume/OI; they catch up when shown again
  if (!force && typeof document !== 'undefined' && document.visibilityState === 'hidden' && st.universe.length > 0) return
  inflight = (async () => {
    try {
      const full = refreshCount % DEX_REDISCOVER_EVERY === 0 || st.dexes.length === 0
      refreshCount++
      const activeDexes = new Set(st.universe.filter((c) => !c.isDelisted && c.dex).map((c) => c.dex))
      const { coins, dexes } = await fetchUniverse(undefined, full ? {} : { knownDexes: st.dexes, onlyDexes: activeDexes })
      useLive.getState().setUniverse(coins, dexes)
      universeChannel?.postMessage({ kind: 'universe', coins, dexes, at: Date.now() } satisfies UniverseMsg)
    } catch (err) {
      useLive.getState().setUniverseError(err instanceof Error ? err.message : String(err))
    } finally {
      inflight = null
    }
  })()
  return inflight
}

/** Load the universe now and keep it fresh (volume/OI/prevDayPx) every few minutes. */
export function startUniverseRefresh(): () => void {
  let gotRemote = false
  if (universeChannel) {
    universeChannel.onmessage = (ev: MessageEvent<UniverseMsg>) => {
      const m = ev.data
      if (m?.kind === 'request') {
        const st = useLive.getState()
        if (isFresh(st.universeLoadedAt)) universeChannel.postMessage({ kind: 'universe', coins: st.universe, dexes: st.dexes, at: st.universeLoadedAt } satisfies UniverseMsg)
      } else if (m?.kind === 'universe' && Array.isArray(m.coins) && m.at > useLive.getState().universeLoadedAt) {
        gotRemote = true
        useLive.getState().setUniverse(m.coins, m.dexes)
      }
    }
    universeChannel.postMessage({ kind: 'request' } satisfies UniverseMsg)
  }
  // give sibling windows a moment to answer before fetching ourselves
  const initial = setTimeout(() => {
    if (!gotRemote) void refreshUniverse(true)
  }, universeChannel ? 800 : 0)
  if (!universeTimer) universeTimer = setInterval(() => void refreshUniverse(), UNIVERSE_REFRESH_MS)
  const onVisible = () => {
    if (document.visibilityState === 'visible') void refreshUniverse()
  }
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible)
  return () => {
    clearTimeout(initial)
    if (universeTimer) clearInterval(universeTimer)
    universeTimer = null
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible)
  }
}

/** Price for a coin: live mid if we have one, else mark price from the universe snapshot. */
export function livePrice(state: LiveState, coin: string): number | undefined {
  const m = state.mids[coin]
  if (m != null && Number.isFinite(m)) return m
  const u = state.universeByCoin.get(coin)
  return u && Number.isFinite(u.markPx) ? u.markPx : undefined
}
