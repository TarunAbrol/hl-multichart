// Shapes verified against https://hyperliquid.gitbook.io/hyperliquid-docs (Info endpoint + WebSocket)

export type Interval =
  | '1m' | '3m' | '5m' | '15m' | '30m'
  | '1h' | '2h' | '4h' | '8h' | '12h'
  | '1d' | '3d' | '1w' | '1M'

export interface UniverseAsset {
  name: string
  szDecimals: number
  maxLeverage: number
  isDelisted?: boolean
  onlyIsolated?: boolean
}

export interface Meta {
  universe: UniverseAsset[]
}

/** All numeric values are strings in the API. */
export interface AssetCtx {
  dayNtlVlm: string
  funding: string
  impactPxs: [string, string] | null
  markPx: string
  midPx: string | null
  openInterest: string
  oraclePx: string
  premium: string | null
  prevDayPx: string
  dayBaseVlm?: string
}

export type MetaAndAssetCtxs = [Meta, AssetCtx[]]

export interface PerpDex {
  name: string
  fullName: string
}

/** Parsed, numeric view of one perp used throughout the UI. */
export interface CoinInfo {
  /** API identifier: "BTC" on the main dex, "xyz:GOLD" on a builder (HIP-3) dex */
  coin: string
  /** dex name, '' for the main dex */
  dex: string
  /** symbol without the dex prefix, for display */
  symbol: string
  szDecimals: number
  maxLeverage: number
  markPx: number
  prevDayPx: number
  dayNtlVlm: number
  openInterest: number // in base units
  openInterestUsd: number
  funding: number
  isDelisted: boolean
}

export interface RawCandle {
  t: number // open time ms
  T: number // close time ms
  s: string // coin
  i: Interval
  o: string
  c: string
  h: string
  l: string
  v: string
  n: number
}

export interface Candle {
  time: number // open time, ms
  open: number
  high: number
  low: number
  close: number
  volume: number
}

export interface CandleSnapshotRequest {
  type: 'candleSnapshot'
  req: { coin: string; interval: Interval; startTime: number; endTime: number }
}

// ---- WebSocket ----
export type WsSubscription =
  | { type: 'allMids'; dex?: string }
  // (one allMids subscription per dex; builder-dex mids arrive with "dex:SYMBOL" keys)
  | { type: 'candle'; coin: string; interval: Interval }

export interface WsAllMidsMsg { channel: 'allMids'; data: { mids: Record<string, string> } }
export interface WsCandleMsg { channel: 'candle'; data: RawCandle | RawCandle[] }
export interface WsSubRespMsg { channel: 'subscriptionResponse'; data: unknown }
export interface WsPongMsg { channel: 'pong' }
export interface WsErrorMsg { channel: 'error'; data: string }
export type WsMessage = WsAllMidsMsg | WsCandleMsg | WsSubRespMsg | WsPongMsg | WsErrorMsg
