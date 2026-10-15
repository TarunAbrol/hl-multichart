import { create } from 'zustand'
import type { RangeId } from '../data/ranges'
import { pickColorForBoard } from '../lib/palette'

export type ChartMode = 'pct' | 'raw' | 'indexed'

export interface Board {
  id: string
  name: string
  coins: string[]
  mode: ChartMode
  rangeId: RangeId
  /** coins whose line is hidden (legend toggle) */
  hidden: string[]
  /** the list that was on the board before a preset (Top Vol / Top OI) replaced it; lets you undo */
  prevCoins?: string[]
}

export interface Settings {
  maxCoinsPerBoard: number
  gridColumns: number // 0 = auto
}

export interface PersistedConfig {
  version: 1
  boards: Board[]
  activeBoardId: string
  settings: Settings
  /** stable color per coin across all boards */
  coinColors: Record<string, string>
}

interface ConfigActions {
  addBoard: (name?: string) => string
  renameBoard: (id: string, name: string) => void
  deleteBoard: (id: string) => void
  moveBoard: (id: string, toIndex: number) => void
  setActiveBoard: (id: string) => void
  addCoin: (boardId: string, coin: string) => void
  removeCoin: (boardId: string, coin: string) => void
  setCoins: (boardId: string, coins: string[]) => void
  /** swap the current list with the one saved before the last preset (undo / redo) */
  restoreCoins: (boardId: string) => void
  setMode: (boardId: string, mode: ChartMode) => void
  setRange: (boardId: string, rangeId: RangeId) => void
  toggleHidden: (boardId: string, coin: string) => void
  setHidden: (boardId: string, hidden: string[]) => void
  setSettings: (patch: Partial<Settings>) => void
  importConfig: (cfg: unknown) => { ok: true } | { ok: false; error: string }
  exportConfig: () => PersistedConfig
}

export type ConfigState = PersistedConfig & ConfigActions

export const STORAGE_KEY = 'hl-multichart:config:v1'
const CHANNEL_NAME = 'hl-multichart:config'

export function newId(): string {
  return Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4)
}

const DEFAULT_SETTINGS: Settings = { maxCoinsPerBoard: 10, gridColumns: 0 }

function defaultConfig(): PersistedConfig {
  const id = newId()
  const boards: Board[] = [{ id, name: 'Majors', coins: ['BTC', 'ETH', 'SOL'], mode: 'pct', rangeId: '24H', hidden: [] }]
  return { version: 1, boards, activeBoardId: id, settings: DEFAULT_SETTINGS, coinColors: fillColors(boards, {}) }
}

/** Make sure every coin on every board has a stable colour (distinct within its board where possible). */
function fillColors(boards: Board[], coinColors: Record<string, string>): Record<string, string> {
  const out = { ...coinColors }
  for (const b of boards) {
    const used: string[] = b.coins.map((c) => out[c]).filter((c): c is string => !!c)
    for (const c of b.coins) {
      if (!out[c]) {
        out[c] = pickColorForBoard(c, used)
        used.push(out[c])
      }
    }
  }
  return out
}

function pickPersisted(s: PersistedConfig): PersistedConfig {
  return {
    version: 1,
    boards: s.boards,
    activeBoardId: s.activeBoardId,
    settings: s.settings,
    coinColors: s.coinColors,
  }
}

function validateConfig(raw: unknown): PersistedConfig | null {
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Partial<PersistedConfig>
  if (!Array.isArray(o.boards)) return null
  const boards: Board[] = []
  for (const b of o.boards as Partial<Board>[]) {
    if (!b || typeof b !== 'object' || typeof b.name !== 'string') continue
    boards.push({
      id: typeof b.id === 'string' && b.id ? b.id : newId(),
      name: b.name,
      coins: Array.isArray(b.coins) ? b.coins.filter((c): c is string => typeof c === 'string') : [],
      mode: b.mode === 'raw' || b.mode === 'indexed' ? b.mode : 'pct',
      rangeId: (b.rangeId as RangeId) ?? '24H',
      hidden: Array.isArray(b.hidden) ? b.hidden.filter((c): c is string => typeof c === 'string') : [],
      ...(Array.isArray(b.prevCoins) ? { prevCoins: b.prevCoins.filter((c): c is string => typeof c === 'string') } : {}),
    })
  }
  if (boards.length === 0) return null
  const activeBoardId = boards.some((b) => b.id === o.activeBoardId) ? (o.activeBoardId as string) : boards[0].id
  const settings: Settings = { ...DEFAULT_SETTINGS, ...(typeof o.settings === 'object' && o.settings ? o.settings : {}) }
  const coinColors: Record<string, string> =
    o.coinColors && typeof o.coinColors === 'object' ? { ...(o.coinColors as Record<string, string>) } : {}
  return { version: 1, boards, activeBoardId, settings, coinColors: fillColors(boards, coinColors) }
}

function loadInitial(): PersistedConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const v = validateConfig(JSON.parse(raw))
      if (v) return v
    }
  } catch {
    /* fall through */
  }
  return defaultConfig()
}

// ---- cross-window sync ----
const channel: BroadcastChannel | null = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel(CHANNEL_NAME) : null
let applyingRemote = false

function persist(state: PersistedConfig) {
  if (applyingRemote) return
  const snapshot = pickPersisted(state)
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot))
  } catch {
    /* quota / private mode: ignore */
  }
  channel?.postMessage(snapshot)
}

function applyRemote(cfg: unknown) {
  const v = validateConfig(cfg)
  if (!v) return
  applyingRemote = true
  try {
    useConfig.setState(v)
  } finally {
    applyingRemote = false
  }
}

export const useConfig = create<ConfigState>((set, get) => ({
  ...loadInitial(),

  addBoard: (name) => {
    const id = newId()
    set((s) => ({
      boards: [...s.boards, { id, name: name ?? `Board ${s.boards.length + 1}`, coins: [], mode: 'pct', rangeId: '24H', hidden: [] }],
      activeBoardId: id,
    }))
    return id
  },
  renameBoard: (id, name) => set((s) => ({ boards: s.boards.map((b) => (b.id === id ? { ...b, name } : b)) })),
  deleteBoard: (id) =>
    set((s) => {
      if (s.boards.length <= 1) return s
      const boards = s.boards.filter((b) => b.id !== id)
      const activeBoardId = s.activeBoardId === id ? boards[Math.max(0, s.boards.findIndex((b) => b.id === id) - 1)].id : s.activeBoardId
      return { boards, activeBoardId }
    }),
  moveBoard: (id, toIndex) =>
    set((s) => {
      const from = s.boards.findIndex((b) => b.id === id)
      if (from === -1) return s
      const boards = [...s.boards]
      const [b] = boards.splice(from, 1)
      boards.splice(Math.max(0, Math.min(boards.length, toIndex)), 0, b)
      return { boards }
    }),
  setActiveBoard: (id) => set({ activeBoardId: id }),
  addCoin: (boardId, coin) =>
    set((s) => {
      const board = s.boards.find((b) => b.id === boardId)
      if (!board || board.coins.includes(coin)) return s
      const coinColors = { ...s.coinColors }
      if (!coinColors[coin]) coinColors[coin] = pickColorForBoard(coin, board.coins.map((c) => coinColors[c]))
      return {
        coinColors,
        boards: s.boards.map((b) => (b.id === boardId ? { ...b, coins: [...b.coins, coin] } : b)),
      }
    }),
  removeCoin: (boardId, coin) =>
    set((s) => ({
      boards: s.boards.map((b) =>
        b.id === boardId ? { ...b, coins: b.coins.filter((c) => c !== coin), hidden: b.hidden.filter((c) => c !== coin) } : b,
      ),
    })),
  setCoins: (boardId, coins) =>
    set((s) => {
      const coinColors = { ...s.coinColors }
      const used: string[] = []
      for (const c of coins) {
        if (!coinColors[c]) coinColors[c] = pickColorForBoard(c, used)
        used.push(coinColors[c])
      }
      return {
        coinColors,
        boards: s.boards.map((b) => {
          if (b.id !== boardId) return b
          const same = b.coins.length === coins.length && b.coins.every((c, i) => c === coins[i])
          // remember what was there so the replacement can be undone (keep the older snapshot if nothing changed)
          const prevCoins = same ? b.prevCoins : b.coins
          return { ...b, coins, hidden: [], ...(prevCoins && prevCoins.length ? { prevCoins } : {}) }
        }),
      }
    }),
  restoreCoins: (boardId) =>
    set((s) => ({
      boards: s.boards.map((b) => {
        if (b.id !== boardId || !b.prevCoins) return b
        const { prevCoins, ...rest } = b
        return { ...rest, coins: prevCoins, hidden: [], ...(b.coins.length ? { prevCoins: b.coins } : {}) }
      }),
    })),
  setMode: (boardId, mode) => set((s) => ({ boards: s.boards.map((b) => (b.id === boardId ? { ...b, mode } : b)) })),
  setRange: (boardId, rangeId) => set((s) => ({ boards: s.boards.map((b) => (b.id === boardId ? { ...b, rangeId } : b)) })),
  toggleHidden: (boardId, coin) =>
    set((s) => ({
      boards: s.boards.map((b) =>
        b.id === boardId
          ? { ...b, hidden: b.hidden.includes(coin) ? b.hidden.filter((c) => c !== coin) : [...b.hidden, coin] }
          : b,
      ),
    })),
  setHidden: (boardId, hidden) => set((s) => ({ boards: s.boards.map((b) => (b.id === boardId ? { ...b, hidden } : b)) })),
  setSettings: (patch) => set((s) => ({ settings: { ...s.settings, ...patch } })),
  importConfig: (cfg) => {
    const v = validateConfig(cfg)
    if (!v) return { ok: false, error: 'Invalid config: expected { boards: [...] }' }
    set(v)
    return { ok: true }
  },
  exportConfig: () => pickPersisted(get()),
}))

useConfig.subscribe((state) => persist(state))
persist(useConfig.getState())

if (channel) {
  channel.onmessage = (ev: MessageEvent) => applyRemote(ev.data)
}
// Fallback for browsers without BroadcastChannel, and for a window that was asleep.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (ev) => {
    if (ev.key !== STORAGE_KEY || !ev.newValue) return
    try {
      applyRemote(JSON.parse(ev.newValue))
    } catch {
      /* ignore */
    }
  })
}

export function useBoard(id: string | undefined): Board | undefined {
  return useConfig((s) => s.boards.find((b) => b.id === id))
}
