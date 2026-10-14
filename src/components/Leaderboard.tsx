import { useMemo } from 'react'
import type { CoinSeries } from '../hooks/useBoardData'
import { fmtPct, fmtPrice, pctClass } from '../lib/format'
import { livePrice, useLive } from '../state/live'
import { splitCoin } from '../data/api'

interface Props {
  series: CoinSeries[]
  colors: Record<string, string>
  hidden: string[]
  highlight: string | null
  onHighlight: (coin: string | null) => void
  onToggleHidden: (coin: string) => void
  onRemove: (coin: string) => void
  compact?: boolean
}

function Sparkline({ values, color, width = 60, height = 20 }: { values: number[]; color: string; width?: number; height?: number }) {
  const d = useMemo(() => {
    if (values.length < 2) return ''
    // downsample to ~40 points
    const step = Math.max(1, Math.floor(values.length / 40))
    const pts = values.filter((_, i) => i % step === 0 || i === values.length - 1)
    let min = Infinity
    let max = -Infinity
    for (const v of pts) {
      if (v < min) min = v
      if (v > max) max = v
    }
    const span = max - min || 1
    return pts
      .map((v, i) => {
        const x = (i / (pts.length - 1)) * (width - 2) + 1
        const y = height - 1 - ((v - min) / span) * (height - 2)
        return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`
      })
      .join(' ')
  }, [values, width, height])
  return (
    <svg width={width} height={height} className="shrink-0">
      <path d={d} fill="none" stroke={color} strokeWidth={1.25} strokeLinejoin="round" />
    </svg>
  )
}

export function Leaderboard({ series, colors, hidden, highlight, onHighlight, onToggleHidden, onRemove, compact }: Props) {
  const mids = useLive((s) => s.mids)
  const universeByCoin = useLive((s) => s.universeByCoin)

  const rows = useMemo(() => {
    const live = useLive.getState()
    return series
      .map((s) => {
        const info = universeByCoin.get(s.coin)
        const price = livePrice({ ...live, mids }, s.coin) ?? s.last
        const day = info && Number.isFinite(info.prevDayPx) && price != null ? ((price - info.prevDayPx) / info.prevDayPx) * 100 : undefined
        const pct = s.base != null && price != null ? ((price - s.base) / s.base) * 100 : s.pct
        return { ...s, price, day, pct, unknown: live.universeLoadedAt > 0 && !info, delisted: info?.isDelisted ?? false }
      })
      .sort((a, b) => (b.pct ?? -Infinity) - (a.pct ?? -Infinity))
  }, [series, mids, universeByCoin])

  if (series.length === 0) {
    return <div className="p-3 text-xs text-zinc-500">No coins on this board. Add some with the picker above.</div>
  }

  return (
    <div className="flex h-full flex-col overflow-auto text-xs">
      <div className={`sticky top-0 z-10 grid ${compact ? 'grid-cols-[14px_1fr_auto_auto]' : 'grid-cols-[14px_1fr_auto_auto_auto_auto]'} items-center gap-x-2 border-b border-zinc-800 bg-zinc-950 px-2 py-1 text-[10px] uppercase tracking-wide text-zinc-500`}>
        <span />
        <span>Coin</span>
        {!compact && <span className="text-right">Price</span>}
        <span className="text-right">Range</span>
        {!compact && <span className="text-right">24h</span>}
        <span className={`${compact ? '' : 'w-[60px]'} text-right`}>{compact ? '24h' : ''}</span>
      </div>
      {rows.map((r) => {
        const isHidden = hidden.includes(r.coin)
        const isHl = highlight === r.coin
        return (
          <div
            key={r.coin}
            className={`group grid ${compact ? 'grid-cols-[14px_1fr_auto_auto]' : 'grid-cols-[14px_1fr_auto_auto_auto_auto]'} cursor-pointer items-center gap-x-2 border-b border-zinc-900 px-2 py-1 hover:bg-zinc-900 ${isHl ? 'bg-zinc-800/70' : ''} ${isHidden ? 'opacity-40' : ''}`}
            onClick={() => onHighlight(isHl ? null : r.coin)}
            title="Click: highlight line. Swatch: show/hide. ×: remove"
          >
            <button
              className="h-3 w-3 rounded-sm border border-black/30"
              style={{ background: isHidden ? 'transparent' : colors[r.coin], borderColor: colors[r.coin] }}
              onClick={(e) => {
                e.stopPropagation()
                onToggleHidden(r.coin)
              }}
              aria-label={isHidden ? 'show line' : 'hide line'}
            />
            <span className="flex min-w-0 items-center gap-1 font-medium text-zinc-100" title={r.coin}>
              <span className="truncate">{splitCoin(r.coin).symbol}</span>
              {splitCoin(r.coin).dex && <span className="shrink-0 rounded bg-zinc-700/70 px-0.5 text-[8px] font-normal leading-3 text-zinc-400">{splitCoin(r.coin).dex}</span>}
              {r.unknown && <span className="rounded bg-rose-900/60 px-1 text-[9px] text-rose-300">unknown</span>}
              {r.delisted && <span className="rounded bg-amber-900/60 px-1 text-[9px] text-amber-300">delisted</span>}
              {r.error && !r.unknown && (
                <span className="truncate rounded bg-rose-900/60 px-1 text-[9px] text-rose-300" title={r.error}>
                  error
                </span>
              )}
              {r.loading && <span className="text-[9px] text-zinc-500">loading…</span>}
            </span>
            {!compact && <span className="text-right tabular-nums text-zinc-300">{fmtPrice(r.price)}</span>}
            <span className={`text-right tabular-nums font-medium ${pctClass(r.pct)}`}>{fmtPct(r.pct)}</span>
            {!compact && <span className={`text-right tabular-nums ${pctClass(r.day)}`}>{fmtPct(r.day)}</span>}
            <span className={`relative flex ${compact ? '' : 'w-[60px]'} items-center justify-end`}>
              {compact ? (
                <span className={`tabular-nums ${pctClass(r.day)}`}>{fmtPct(r.day)}</span>
              ) : (
                <Sparkline values={r.candles.map((c) => c.close)} color={colors[r.coin] ?? '#fff'} />
              )}
              <button
                className="absolute -right-0.5 hidden h-4 w-4 items-center justify-center rounded bg-zinc-800 text-[10px] text-zinc-300 hover:bg-rose-800 group-hover:flex"
                onClick={(e) => {
                  e.stopPropagation()
                  onRemove(r.coin)
                }}
                aria-label={`remove ${r.coin}`}
              >
                ×
              </button>
            </span>
          </div>
        )
      })}
    </div>
  )
}
