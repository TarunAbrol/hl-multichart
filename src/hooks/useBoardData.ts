import { useEffect, useMemo, useState } from 'react'
import { candleStore, type CandleEntry } from '../data/candleStore'
import { retainCoin } from '../data/liveFeed'
import { getPreset, type RangeId } from '../data/ranges'
import type { Candle } from '../data/types'

export interface CoinSeries {
  coin: string
  candles: Candle[] // from the rebase candle (range start) onwards
  /** everything we have, including history loaded by scrolling left */
  history: Candle[]
  /** index of the rebase candle inside `history` */
  baseIndex: number
  /** more history can be loaded by scrolling left */
  canExtend: boolean
  loading: boolean
  error: string | null
  /** first visible close (rebase point) and last close */
  base: number | undefined
  last: number | undefined
  pct: number | undefined
}

/**
 * Loads (cached, concurrency-limited) candles for every coin on a board, keeps them live,
 * and re-renders at most as often as the live feed flushes (~1/s).
 */
export function useBoardData(coins: string[], rangeId: RangeId): { series: CoinSeries[]; tick: number } {
  const [tick, setTick] = useState(0)
  const coinsKey = coins.join(',')

  useEffect(() => {
    const preset = getPreset(rangeId)
    const offs: Array<() => void> = []
    let cancelled = false
    const bump = () => {
      if (!cancelled) setTick((t) => t + 1)
    }
    for (const coin of coins) {
      offs.push(candleStore.subscribe(coin, rangeId, bump))
      offs.push(retainCoin(coin, preset.interval))
      void candleStore.ensure(coin, rangeId)
    }
    // periodic freshness check (e.g. laptop woke up): backfills gaps without full refetch
    const refresher = setInterval(() => {
      for (const coin of coins) void candleStore.ensure(coin, rangeId)
    }, 60_000)
    bump()
    return () => {
      cancelled = true
      clearInterval(refresher)
      for (const off of offs) off()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coinsKey, rangeId])

  const series = useMemo(() => {
    const now = Date.now()
    return coins.map((coin): CoinSeries => {
      const e: CandleEntry | undefined = candleStore.get(coin, rangeId)
      if (!e)
        return { coin, candles: [], history: [], baseIndex: 0, canExtend: false, loading: true, error: null, base: undefined, last: undefined, pct: undefined }
      const history = e.candles
      const baseIndex = history.length ? candleStore.baseIndex(e, now) : 0
      const candles = baseIndex === 0 ? history : history.slice(baseIndex)
      const base = candles[0]?.close
      const last = candles[candles.length - 1]?.close
      const pct = base && last ? ((last - base) / base) * 100 : undefined
      return {
        coin,
        candles,
        history,
        baseIndex,
        canExtend: history.length > 0 && !e.extending && !e.loading,
        loading: e.loading && candles.length === 0,
        error: e.error,
        base,
        last,
        pct,
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coinsKey, rangeId, tick])

  return { series, tick }
}

/** Load one more preset-duration of history for every coin (triggered by scrolling/zooming left). */
export function extendBoardHistory(coins: string[], rangeId: RangeId): void {
  for (const coin of coins) void candleStore.extendBack(coin, rangeId)
}

export function reloadBoard(coins: string[], rangeId: RangeId): void {
  for (const coin of coins) void candleStore.ensure(coin, rangeId, true)
}
