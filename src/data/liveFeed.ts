import { candleStore } from './candleStore'
import { hlWs } from './ws'
import { useLive } from '../state/live'
import type { Interval } from './types'
import { parseCandle } from './api'

/**
 * Singleton live feed:
 * - one `allMids` subscription for the whole app
 * - raw ticks are buffered and applied once per second (throttled render)
 * - only coins that some mounted board registered (`retainCoin`) are pushed into the candle store
 * - optional per-coin `candle` subscriptions for authoritative candle closes on mounted boards
 */
const THROTTLE_MS = 1000

const activeCoins = new Map<string, number>() // coin -> refcount
const candleSubs = new Map<string, { off: () => void; refs: number }>() // coin|interval -> sub
const latestMids: Record<string, string> = {}
let dirty = false
const midSubs = new Map<string, () => void>() // dex -> unsubscribe
let offUniverse: (() => void) | null = null
let offStatus: (() => void) | null = null
let timer: ReturnType<typeof setInterval> | null = null
let started = 0

function flush() {
  if (!dirty) return
  dirty = false
  const now = Date.now()
  const mids: Record<string, number> = {}
  for (const coin in latestMids) {
    const px = Number(latestMids[coin])
    if (Number.isFinite(px)) mids[coin] = px
  }
  for (const coin of activeCoins.keys()) {
    const px = mids[coin]
    if (px != null) candleStore.applyMid(coin, px, now)
  }
  candleStore.notifyCoins(activeCoins.keys())
  useLive.getState().setMids(mids, now)
}

function subscribeMids(dex: string) {
  const off = hlWs.subscribe(dex ? { type: 'allMids', dex } : { type: 'allMids' }, (msg) => {
    if (msg.channel !== 'allMids') return
    Object.assign(latestMids, msg.data.mids)
    dirty = true
  })
  midSubs.set(dex, off)
}

export function startLiveFeed(): () => void {
  started++
  if (started === 1) {
    subscribeMids('')
    // builder dexes are only known once the universe has loaded; keep subscriptions in sync with it
    const sync = (dexes: { name: string }[]) => {
      for (const d of dexes) if (!midSubs.has(d.name)) subscribeMids(d.name)
    }
    sync(useLive.getState().dexes)
    offUniverse = useLive.subscribe((s, prev) => {
      if (s.dexes !== prev.dexes) sync(s.dexes)
    })
    offStatus = hlWs.onStatus((status, info) => useLive.getState().setWs(status, info.attempts))
    timer = setInterval(flush, THROTTLE_MS)
  }
  return () => {
    started--
    if (started > 0) return
    for (const off of midSubs.values()) off()
    midSubs.clear()
    offUniverse?.()
    offStatus?.()
    offUniverse = offStatus = null
    if (timer) clearInterval(timer)
    timer = null
  }
}

/** Mark a coin as needed by a mounted board (so its cached candles receive live ticks). */
export function retainCoin(coin: string, interval: Interval): () => void {
  activeCoins.set(coin, (activeCoins.get(coin) ?? 0) + 1)
  const key = `${coin}|${interval}`
  let sub = candleSubs.get(key)
  if (!sub) {
    const off = hlWs.subscribe({ type: 'candle', coin, interval }, (msg) => {
      if (msg.channel !== 'candle') return
      const raws = Array.isArray(msg.data) ? msg.data : [msg.data]
      for (const r of raws) candleStore.applyCandle(coin, interval, parseCandle(r))
      dirty = true
    })
    sub = { off, refs: 0 }
    candleSubs.set(key, sub)
  }
  sub.refs++
  return () => {
    const n = (activeCoins.get(coin) ?? 1) - 1
    if (n <= 0) activeCoins.delete(coin)
    else activeCoins.set(coin, n)
    const s = candleSubs.get(key)
    if (s && --s.refs <= 0) {
      s.off()
      candleSubs.delete(key)
    }
  }
}
