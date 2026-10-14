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

const UNIVERSE_REFRESH_MS = 90_000 // 1 + N dex requests (weight 20 each) per refresh
let universeTimer: ReturnType<typeof setInterval> | null = null

export async function refreshUniverse(): Promise<void> {
  try {
    const { coins, dexes } = await fetchUniverse()
    useLive.getState().setUniverse(coins, dexes)
  } catch (err) {
    useLive.getState().setUniverseError(err instanceof Error ? err.message : String(err))
  }
}

/** Load the universe now and keep it fresh (volume/OI/prevDayPx) once a minute. */
export function startUniverseRefresh(): () => void {
  void refreshUniverse()
  if (!universeTimer) universeTimer = setInterval(() => void refreshUniverse(), UNIVERSE_REFRESH_MS)
  return () => {
    if (universeTimer) clearInterval(universeTimer)
    universeTimer = null
  }
}

/** Price for a coin: live mid if we have one, else mark price from the universe snapshot. */
export function livePrice(state: LiveState, coin: string): number | undefined {
  const m = state.mids[coin]
  if (m != null && Number.isFinite(m)) return m
  const u = state.universeByCoin.get(coin)
  return u && Number.isFinite(u.markPx) ? u.markPx : undefined
}
