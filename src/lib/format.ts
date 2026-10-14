export function fmtPrice(px: number | undefined | null): string {
  if (px == null || !Number.isFinite(px)) return '–'
  const abs = Math.abs(px)
  let decimals: number
  if (abs >= 10000) decimals = 1
  else if (abs >= 100) decimals = 2
  else if (abs >= 1) decimals = 4
  else if (abs >= 0.01) decimals = 5
  else decimals = 7
  return px.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: decimals })
}

export function fmtPct(p: number | undefined | null, digits = 2): string {
  if (p == null || !Number.isFinite(p)) return '–'
  const sign = p > 0 ? '+' : ''
  return `${sign}${p.toFixed(digits)}%`
}

export function fmtUsdCompact(n: number): string {
  if (!Number.isFinite(n)) return '–'
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`
  if (n >= 1e3) return `$${(n / 1e3).toFixed(0)}K`
  return `$${n.toFixed(0)}`
}

export function fmtTime(ms: number): string {
  if (!ms) return '–'
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export function pctClass(p: number | undefined | null): string {
  if (p == null || !Number.isFinite(p) || p === 0) return 'text-zinc-300'
  return p > 0 ? 'text-emerald-400' : 'text-rose-400'
}
