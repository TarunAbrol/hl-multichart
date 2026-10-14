import { useEffect, useMemo, useRef, useState } from 'react'
import { fmtUsdCompact } from '../lib/format'
import { useLive } from '../state/live'

interface Props {
  exclude: string[]
  onAdd: (coin: string) => void
  onPreset?: (coins: string[]) => void
  presetSize?: number
}

export function CoinPicker({ exclude, onAdd, onPreset, presetSize = 10 }: Props) {
  const universe = useLive((s) => s.universe)
  const dexes = useLive((s) => s.dexes)
  const universeError = useLive((s) => s.universeError)
  const [q, setQ] = useState('')
  const [dexFilter, setDexFilter] = useState<string>('*') // '*' = all, '' = main (crypto), else dex name
  const [open, setOpen] = useState(false)
  const [cursor, setCursor] = useState(0)
  const wrapRef = useRef<HTMLDivElement>(null)

  const active = useMemo(() => universe.filter((c) => !c.isDelisted), [universe])
  const filtered = useMemo(() => (dexFilter === '*' ? active : active.filter((c) => c.dex === dexFilter)), [active, dexFilter])
  /** dexes that actually have live markets, with counts */
  const dexOptions = useMemo(() => {
    const counts = new Map<string, number>()
    for (const c of active) counts.set(c.dex, (counts.get(c.dex) ?? 0) + 1)
    return dexes.filter((d) => (counts.get(d.name) ?? 0) > 0).map((d) => ({ ...d, count: counts.get(d.name) ?? 0 }))
  }, [active, dexes])

  const matches = useMemo(() => {
    const ex = new Set(exclude)
    const needle = q.trim().toUpperCase()
    return filtered
      .filter((c) => !ex.has(c.coin) && (!needle || c.coin.toUpperCase().includes(needle)))
      .sort((a, b) => {
        if (needle) {
          const as = a.symbol.toUpperCase().startsWith(needle) ? 0 : 1
          const bs = b.symbol.toUpperCase().startsWith(needle) ? 0 : 1
          if (as !== bs) return as - bs
        }
        return b.dayNtlVlm - a.dayNtlVlm
      })
      .slice(0, 60)
  }, [filtered, exclude, q])

  useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [open])

  const add = (coin: string) => {
    onAdd(coin)
    setQ('')
  }

  const topBy = (key: 'dayNtlVlm' | 'openInterestUsd') =>
    [...filtered]
      .sort((a, b) => b[key] - a[key])
      .slice(0, presetSize)
      .map((c) => c.coin)

  return (
    <div ref={wrapRef} className="relative flex items-center gap-1">
      <input
        className="h-7 w-36 rounded border border-zinc-700 bg-zinc-900 px-2 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-zinc-500"
        placeholder={universe.length ? `Add market (${filtered.length})` : universeError ? 'universe failed' : 'loading…'}
        value={q}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          setQ(e.target.value)
          setCursor(0)
          setOpen(true)
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setCursor((c) => Math.min(matches.length - 1, c + 1))
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setCursor((c) => Math.max(0, c - 1))
          } else if (e.key === 'Enter') {
            e.preventDefault()
            const m = matches[cursor]
            if (m) add(m.coin)
          } else if (e.key === 'Escape') {
            setOpen(false)
            ;(e.target as HTMLInputElement).blur()
          }
        }}
      />
      <select
        className="h-7 max-w-[9rem] rounded border border-zinc-700 bg-zinc-900 px-1 text-xs text-zinc-300 outline-none"
        value={dexFilter}
        onChange={(e) => setDexFilter(e.target.value)}
        title="Market source: Hyperliquid main dex (crypto) or a builder dex (equities, commodities, FX, indices...)"
      >
        <option value="*">All markets</option>
        <option value="">Crypto (main)</option>
        {dexOptions.map((d) => (
          <option key={d.name} value={d.name}>
            {d.name}: {d.fullName} ({d.count})
          </option>
        ))}
      </select>
      {onPreset && (
        <>
          <button className="btn" title={`Replace coins with top ${presetSize} by 24h volume (within the selected market filter)`} onClick={() => onPreset(topBy('dayNtlVlm'))} disabled={!filtered.length}>
            Top Vol
          </button>
          <button className="btn" title={`Replace coins with top ${presetSize} by open interest (within the selected market filter)`} onClick={() => onPreset(topBy('openInterestUsd'))} disabled={!filtered.length}>
            Top OI
          </button>
        </>
      )}
      {open && (
        <div className="absolute left-0 top-8 z-30 max-h-80 w-80 overflow-auto rounded border border-zinc-700 bg-zinc-900 shadow-xl">
          {universeError && <div className="px-2 py-1 text-xs text-rose-400">{universeError}</div>}
          {matches.length === 0 && !universeError && <div className="px-2 py-1 text-xs text-zinc-500">No matches</div>}
          {matches.map((c, i) => (
            <div
              key={c.coin}
              className={`flex cursor-pointer items-center justify-between px-2 py-1 text-xs ${i === cursor ? 'bg-zinc-800' : 'hover:bg-zinc-800/60'}`}
              onMouseEnter={() => setCursor(i)}
              onMouseDown={(e) => {
                e.preventDefault()
                add(c.coin)
              }}
            >
              <span className="flex items-center gap-1.5 font-medium text-zinc-100">
                {c.symbol}
                {c.dex && <span className="rounded bg-zinc-700/70 px-1 text-[9px] font-normal text-zinc-300">{c.dex}</span>}
              </span>
              <span className="text-[10px] text-zinc-500">
                vol {fmtUsdCompact(c.dayNtlVlm)} · OI {fmtUsdCompact(c.openInterestUsd)}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
