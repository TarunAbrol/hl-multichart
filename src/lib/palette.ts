/**
 * Colorblind-friendly palette tuned for a dark background:
 * Okabe–Ito (8) + Paul Tol "muted" extras. 12 distinct hues.
 */
export const PALETTE = [
  '#56B4E9', // sky blue
  '#E69F00', // orange
  '#009E73', // bluish green
  '#F0E442', // yellow
  '#CC79A7', // reddish purple
  '#D55E00', // vermillion
  '#0072B2', // blue
  '#AAAAAA', // grey
  '#AA4499', // purple
  '#44AA99', // teal
  '#DDCC77', // sand
  '#88CCEE', // cyan
] as const

export function hashString(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

/** Deterministic default colour for a coin (used when no board-aware choice is needed). */
export function defaultColor(coin: string): string {
  return PALETTE[hashString(coin) % PALETTE.length]
}

/**
 * Pick a colour for a new coin: prefer its hash colour, but if that is already in use on the board,
 * pick the least-used palette colour (ties broken by hash order) so lines on one board stay distinct.
 */
export function pickColorForBoard(coin: string, colorsInUse: (string | undefined)[]): string {
  const counts = new Map<string, number>()
  for (const c of PALETTE) counts.set(c, 0)
  for (const c of colorsInUse) if (c && counts.has(c)) counts.set(c, (counts.get(c) ?? 0) + 1)
  const preferred = defaultColor(coin)
  if (counts.get(preferred) === 0) return preferred
  const start = hashString(coin) % PALETTE.length
  let best = preferred
  let bestCount = Infinity
  for (let i = 0; i < PALETTE.length; i++) {
    const c = PALETTE[(start + i) % PALETTE.length]
    const n = counts.get(c) ?? 0
    if (n < bestCount) {
      bestCount = n
      best = c
    }
  }
  return best
}

/** Hex colour → rgba() with alpha, for dimming lines. */
export function withAlpha(hex: string, alpha: number): string {
  const h = hex.replace('#', '')
  const r = parseInt(h.slice(0, 2), 16)
  const g = parseInt(h.slice(2, 4), 16)
  const b = parseInt(h.slice(4, 6), 16)
  return `rgba(${r},${g},${b},${alpha})`
}
