import { useEffect, useRef, useState } from 'react'
import {
  ColorType,
  CrosshairMode,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type Time,
  type LineData,
  type LogicalRange,
  type MouseEventParams,
  type UTCTimestamp,
} from 'lightweight-charts'
import type { CoinSeries } from '../hooks/useBoardData'
import type { ChartMode } from '../state/config'
import { withAlpha } from '../lib/palette'
import { fmtPct, fmtPrice } from '../lib/format'
import { splitCoin } from '../data/api'

export interface BoardChartProps {
  series: CoinSeries[]
  mode: ChartMode
  colors: Record<string, string>
  hidden: string[]
  highlight: string | null
  /** change to force a "reset to range" */
  resetKey: number
  /** identifies the selected range; when it changes the view is re-fitted once data arrives */
  rangeKey: string
  compact?: boolean
  onClickCoin?: (coin: string) => void
  /** called (throttled) when the user scrolls/zooms close to the left edge of loaded data */
  onLoadMore?: () => void
}

interface Applied {
  firstTime: number
  len: number
  mode: ChartMode
}

interface TooltipRow {
  coin: string
  value: number
  color: string
}

const BG = '#0b0d12'
const TEXT = '#9ca3af'
const GRID = '#1a1e2a'
const LOAD_MORE_THRESHOLD_BARS = -2 // only once the user scrolled into empty space left of the data
const LOAD_MORE_COOLDOWN_MS = 1500

function toValue(close: number, base: number, mode: ChartMode): number {
  if (mode === 'pct') return (close / base - 1) * 100
  if (mode === 'indexed') return (close / base) * 100
  return close
}

function formatValue(v: number, mode: ChartMode): string {
  if (mode === 'pct') return fmtPct(v)
  if (mode === 'indexed') return v.toFixed(2)
  return fmtPrice(v)
}

const timeFmt = new Intl.DateTimeFormat([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
const tickFmtTime = new Intl.DateTimeFormat([], { hour: '2-digit', minute: '2-digit' })
const tickFmtDay = new Intl.DateTimeFormat([], { month: 'short', day: 'numeric' })

export function BoardChart({ series, mode, colors, hidden, highlight, resetKey, rangeKey, compact, onClickCoin, onLoadMore }: BoardChartProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const linesRef = useRef<Map<string, ISeriesApi<'Line'>>>(new Map())
  const appliedRef = useRef<Map<string, Applied>>(new Map())
  const zeroLineRef = useRef<{ coin: string; line: IPriceLine; markers: ISeriesMarkersPluginApi<Time>; markerTime: number } | null>(null)
  const modeRef = useRef(mode)
  const fitPendingRef = useRef(true)
  const rangeKeyRef = useRef(rangeKey)
  /** total bars on the time scale and the index of the range-start bar (for "reset to range") */
  const extentRef = useRef({ total: 0, baseIdx: 0 })
  const onLoadMoreRef = useRef(onLoadMore)
  onLoadMoreRef.current = onLoadMore
  const lastLoadMoreRef = useRef(0)
  const colorsRef = useRef(colors)
  colorsRef.current = colors
  const [tooltip, setTooltip] = useState<{ x: number; y: number; time: string; rows: TooltipRow[] } | null>(null)

  const fitToRange = () => {
    const chart = chartRef.current
    if (!chart) return
    const { total, baseIdx } = extentRef.current
    if (total === 0) return
    chart.timeScale().setVisibleLogicalRange({ from: baseIdx, to: total - 1 + (compact ? 2 : 6) })
  }

  // --- create chart once ---
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const lines = linesRef.current
    const applied = appliedRef.current
    const chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: BG },
        textColor: TEXT,
        fontSize: compact ? 10 : 11,
        attributionLogo: false,
      },
      grid: { vertLines: { color: GRID }, horzLines: { color: GRID } },
      crosshair: { mode: CrosshairMode.Normal, vertLine: { labelBackgroundColor: '#27272a' }, horzLine: { labelBackgroundColor: '#27272a' } },
      rightPriceScale: { borderColor: GRID, scaleMargins: { top: 0.08, bottom: 0.08 } },
      timeScale: {
        borderColor: GRID,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: compact ? 2 : 6,
        tickMarkFormatter: (t: UTCTimestamp, type: number) => {
          const d = new Date(t * 1000)
          return type >= 3 ? tickFmtTime.format(d) : tickFmtDay.format(d)
        },
      },
      localization: {
        timeFormatter: (t: UTCTimestamp) => timeFmt.format(new Date(t * 1000)),
      },
      handleScale: true,
      handleScroll: true,
    })
    chartRef.current = chart

    const onMove = (param: MouseEventParams) => {
      if (!param.time || !param.point || param.point.x < 0 || param.point.y < 0) {
        setTooltip(null)
        return
      }
      const rows: TooltipRow[] = []
      for (const [coin, s] of lines) {
        const d = param.seriesData.get(s) as LineData | undefined
        if (d && typeof d.value === 'number') rows.push({ coin, value: d.value, color: colorsRef.current[coin] ?? '#fff' })
      }
      if (rows.length === 0) {
        setTooltip(null)
        return
      }
      rows.sort((a, b) => b.value - a.value)
      setTooltip({ x: param.point.x, y: param.point.y, time: timeFmt.format(new Date((param.time as number) * 1000)), rows })
    }
    chart.subscribeCrosshairMove(onMove)

    // infinite history: when the view gets close to the first loaded bar, ask for more
    const onRange = (range: LogicalRange | null) => {
      if (!range || !onLoadMoreRef.current) return
      // ignore the chart's own default view before we have fitted the selected range
      if (fitPendingRef.current) return
      if (range.from < LOAD_MORE_THRESHOLD_BARS) {
        const now = Date.now()
        if (now - lastLoadMoreRef.current < LOAD_MORE_COOLDOWN_MS) return
        lastLoadMoreRef.current = now
        onLoadMoreRef.current()
      }
    }
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRange)

    return () => {
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRange)
      chart.unsubscribeCrosshairMove(onMove)
      chart.remove()
      chartRef.current = null
      lines.clear()
      applied.clear()
      zeroLineRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // --- sync data ---
  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    const lines = linesRef.current
    const applied = appliedRef.current

    if (rangeKeyRef.current !== rangeKey) {
      rangeKeyRef.current = rangeKey
      fitPendingRef.current = true
    }

    // mode change: rebuild all series (price scale / formatter changes)
    if (modeRef.current !== mode) {
      for (const s of lines.values()) chart.removeSeries(s)
      lines.clear()
      applied.clear()
      zeroLineRef.current = null
      modeRef.current = mode
    }

    const present = new Set(series.map((s) => s.coin))
    for (const [coin, s] of lines) {
      if (!present.has(coin)) {
        if (zeroLineRef.current?.coin === coin) zeroLineRef.current = null
        chart.removeSeries(s)
        lines.delete(coin)
        applied.delete(coin)
      }
    }

    const multiRaw = mode === 'raw' && series.length > 1
    let didSetData = false

    // earliest bar currently on the time scale (before this update) – used to keep the viewport
    // steady when older history is prepended
    let earliestBefore = Infinity
    for (const a of applied.values()) if (a.firstTime < earliestBefore) earliestBefore = a.firstTime
    const logicalBefore = chart.timeScale().getVisibleLogicalRange()

    let total = 0
    let baseIdx = 0
    let prepended = 0

    for (const cs of series) {
      if (cs.history.length === 0 || cs.base == null) continue
      let line = lines.get(cs.coin)
      if (!line) {
        line = chart.addSeries(LineSeries, {
          color: colors[cs.coin] ?? '#fff',
          lineWidth: 2,
          title: splitCoin(cs.coin).symbol,
          priceLineVisible: false,
          lastValueVisible: !multiRaw,
          crosshairMarkerRadius: 3,
          priceScaleId: multiRaw ? `ps-${cs.coin}` : 'right',
          priceFormat: { type: 'custom', minMove: 0.01, formatter: (v: number) => formatValue(v, mode) },
        })
        if (multiRaw) line.priceScale().applyOptions({ scaleMargins: { top: 0.08, bottom: 0.08 } })
        lines.set(cs.coin, line)
      }
      const base = cs.base
      const hist = cs.history
      const first = hist[0].time
      const prev = applied.get(cs.coin)
      const len = hist.length
      const lastC = hist[len - 1]
      const lastPoint: LineData = { time: (lastC.time / 1000) as UTCTimestamp, value: toValue(lastC.close, base, mode) }

      if (prev && prev.firstTime === first && prev.mode === mode && (prev.len === len || prev.len === len - 1)) {
        // live update of the last point (or append one new bar)
        line.update(lastPoint)
      } else {
        const data: LineData[] = hist.map((c) => ({ time: (c.time / 1000) as UTCTimestamp, value: toValue(c.close, base, mode) }))
        line.setData(data)
        didSetData = true
      }
      applied.set(cs.coin, { firstTime: first, len, mode })

      if (len > total) {
        total = len
        baseIdx = cs.baseIndex
      }
      if (first < earliestBefore) {
        let n = 0
        while (n < len && hist[n].time < earliestBefore) n++
        if (n > prepended) prepended = n
      }
    }
    extentRef.current = { total, baseIdx }

    // baseline (0% / 100) + a marker at the rebase candle, on the first series
    if (mode !== 'raw') {
      const firstCs = series.find((s) => lines.has(s.coin))
      if (firstCs) {
        const s = lines.get(firstCs.coin)!
        const markerTime = firstCs.history[firstCs.baseIndex]?.time ?? 0
        if (zeroLineRef.current?.coin !== firstCs.coin) {
          if (zeroLineRef.current) {
            lines.get(zeroLineRef.current.coin)?.removePriceLine(zeroLineRef.current.line)
            zeroLineRef.current.markers.detach()
            zeroLineRef.current = null
          }
          const pl = s.createPriceLine({
            price: mode === 'pct' ? 0 : 100,
            color: '#52525b',
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: false,
            title: '',
          })
          zeroLineRef.current = { coin: firstCs.coin, line: pl, markers: createSeriesMarkers(s, []), markerTime: 0 }
        }
        const zl = zeroLineRef.current
        if (zl && markerTime && zl.markerTime !== markerTime) {
          zl.markerTime = markerTime
          zl.markers.setMarkers([
            { time: (markerTime / 1000) as UTCTimestamp, position: 'belowBar', shape: 'arrowUp', color: '#71717a', size: 1, text: 'start' },
          ])
        }
      }
    }

    if (didSetData) {
      if (fitPendingRef.current && total > 0) {
        fitPendingRef.current = false
        fitToRange()
      } else if (prepended > 0 && logicalBefore && earliestBefore !== Infinity) {
        // older bars were added on the left: shift the logical window so the view does not jump
        chart.timeScale().setVisibleLogicalRange({ from: logicalBefore.from + prepended, to: logicalBefore.to + prepended })
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [series, mode, colors, rangeKey])

  // --- styling: colors / hidden / highlight ---
  useEffect(() => {
    for (const [coin, line] of linesRef.current) {
      const base = colors[coin] ?? '#fff'
      const isHidden = hidden.includes(coin)
      const dim = highlight != null && highlight !== coin
      line.applyOptions({
        visible: !isHidden,
        color: dim ? withAlpha(base, 0.22) : base,
        lineWidth: highlight === coin ? 3 : dim ? 1 : 2,
        lastValueVisible: !isHidden && !(mode === 'raw' && series.length > 1),
      })
    }
  }, [colors, hidden, highlight, mode, series])

  // --- reset to range ---
  useEffect(() => {
    if (resetKey > 0) fitToRange()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resetKey])

  const flipLeft = tooltip && containerRef.current ? tooltip.x > containerRef.current.clientWidth * 0.6 : false

  return (
    <div className="relative h-full w-full">
      <div ref={containerRef} className="h-full w-full" />
      {tooltip && (
        <div
          className="pointer-events-none absolute z-10 rounded border border-zinc-700 bg-zinc-900/95 px-2 py-1.5 text-[11px] shadow-lg"
          style={{ left: flipLeft ? undefined : tooltip.x + 14, right: flipLeft ? containerRef.current!.clientWidth - tooltip.x + 14 : undefined, top: Math.max(4, tooltip.y - 10) }}
        >
          <div className="mb-1 text-zinc-400">{tooltip.time}</div>
          {tooltip.rows.map((r) => (
            <div key={r.coin} className="flex items-center gap-2 leading-5" onClick={() => onClickCoin?.(r.coin)}>
              <span className="inline-block h-2 w-2 rounded-sm" style={{ background: r.color }} />
              <span className="w-16 truncate text-zinc-200" title={r.coin}>
                {splitCoin(r.coin).symbol}
                {splitCoin(r.coin).dex && <span className="ml-1 text-[9px] text-zinc-500">{splitCoin(r.coin).dex}</span>}
              </span>
              <span className={`tabular-nums ${mode === 'pct' ? (r.value > 0 ? 'text-emerald-400' : r.value < 0 ? 'text-rose-400' : 'text-zinc-300') : 'text-zinc-200'}`}>
                {formatValue(r.value, mode)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
