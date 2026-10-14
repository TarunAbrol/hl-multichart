import { WS_URL } from './api'
import type { WsMessage, WsSubscription } from './types'

export type WsStatus = 'connecting' | 'open' | 'closed'

type Handler = (msg: WsMessage) => void
type StatusListener = (status: WsStatus, info: { lastMessageAt: number; attempts: number }) => void

interface SubEntry {
  sub: WsSubscription
  handlers: Set<Handler>
}

const PING_INTERVAL_MS = 30_000
const STALE_MS = 75_000 // reconnect if nothing (not even pong) arrives for this long
const BACKOFF_MIN_MS = 1_000
const BACKOFF_MAX_MS = 30_000

function subKey(sub: WsSubscription): string {
  return sub.type === 'allMids' ? `allMids|${sub.dex ?? ''}` : `candle|${sub.coin}|${sub.interval}`
}

/**
 * Single multiplexed Hyperliquid WebSocket with:
 * - ref-counted subscriptions (one socket subscription per unique channel)
 * - exponential backoff reconnect + automatic resubscribe
 * - ping keepalive + stale-connection watchdog
 */
export class HlWebSocket {
  private ws: WebSocket | null = null
  private subs = new Map<string, SubEntry>()
  private statusListeners = new Set<StatusListener>()
  private attempts = 0
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private pingTimer: ReturnType<typeof setInterval> | null = null
  private closedByUser = false
  status: WsStatus = 'closed'
  lastMessageAt = 0

  private url: string
  constructor(url: string = WS_URL) {
    this.url = url
  }

  onStatus(fn: StatusListener): () => void {
    this.statusListeners.add(fn)
    fn(this.status, { lastMessageAt: this.lastMessageAt, attempts: this.attempts })
    return () => this.statusListeners.delete(fn)
  }

  private setStatus(s: WsStatus) {
    this.status = s
    for (const fn of this.statusListeners) fn(s, { lastMessageAt: this.lastMessageAt, attempts: this.attempts })
  }

  /** Subscribe; returns an unsubscribe function. Connects lazily on first subscription. */
  subscribe(sub: WsSubscription, handler: Handler): () => void {
    const k = subKey(sub)
    let entry = this.subs.get(k)
    if (!entry) {
      entry = { sub, handlers: new Set() }
      this.subs.set(k, entry)
      this.send({ method: 'subscribe', subscription: sub })
    }
    entry.handlers.add(handler)
    this.closedByUser = false
    this.connect()
    return () => {
      const e = this.subs.get(k)
      if (!e) return
      e.handlers.delete(handler)
      if (e.handlers.size === 0) {
        this.subs.delete(k)
        this.send({ method: 'unsubscribe', subscription: sub })
      }
    }
  }

  connect(): void {
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) return
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    this.setStatus('connecting')
    let ws: WebSocket
    try {
      ws = new WebSocket(this.url)
    } catch {
      this.scheduleReconnect()
      return
    }
    this.ws = ws

    ws.onopen = () => {
      if (this.ws !== ws) return
      this.attempts = 0
      this.lastMessageAt = Date.now()
      this.setStatus('open')
      for (const e of this.subs.values()) this.send({ method: 'subscribe', subscription: e.sub })
      this.startPing()
    }
    ws.onmessage = (ev: MessageEvent) => {
      if (this.ws !== ws) return
      this.lastMessageAt = Date.now()
      let msg: WsMessage
      try {
        msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data)) as WsMessage
      } catch {
        return
      }
      this.dispatch(msg)
    }
    ws.onerror = () => {
      /* onclose follows; nothing to do */
    }
    ws.onclose = () => {
      if (this.ws !== ws) return
      this.ws = null
      this.stopPing()
      this.setStatus('closed')
      if (!this.closedByUser) this.scheduleReconnect()
    }
  }

  close(): void {
    this.closedByUser = true
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    this.reconnectTimer = null
    this.stopPing()
    const ws = this.ws
    this.ws = null
    ws?.close()
    this.setStatus('closed')
  }

  private dispatch(msg: WsMessage) {
    if (msg.channel === 'allMids') {
      // builder-dex mids come with "dex:SYMBOL" keys, so every allMids handler can merge them safely
      for (const [k, e] of this.subs) if (k.startsWith('allMids|')) e.handlers.forEach((h) => h(msg))
      return
    }
    if (msg.channel === 'candle') {
      const d = Array.isArray(msg.data) ? msg.data[0] : msg.data
      if (!d) return
      this.subs.get(`candle|${d.s}|${d.i}`)?.handlers.forEach((h) => h(msg))
      return
    }
    // subscriptionResponse / pong / error: ignored (status tracked via lastMessageAt)
  }

  private send(obj: unknown) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify(obj))
      } catch {
        /* socket is closing; resubscribe happens on reconnect */
      }
    }
  }

  private scheduleReconnect() {
    if (this.reconnectTimer || this.closedByUser) return
    const base = Math.min(BACKOFF_MAX_MS, BACKOFF_MIN_MS * 2 ** this.attempts)
    const delay = base * (0.7 + Math.random() * 0.6)
    this.attempts++
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      if (this.subs.size > 0 || !this.closedByUser) this.connect()
    }, delay)
  }

  private startPing() {
    this.stopPing()
    this.pingTimer = setInterval(() => {
      if (Date.now() - this.lastMessageAt > STALE_MS) {
        // dead connection: force close, onclose will reconnect
        const ws = this.ws
        this.ws = null
        this.stopPing()
        try {
          ws?.close()
        } catch {
          /* ignore */
        }
        this.setStatus('closed')
        this.scheduleReconnect()
        return
      }
      this.send({ method: 'ping' })
    }, PING_INTERVAL_MS)
  }

  private stopPing() {
    if (this.pingTimer) clearInterval(this.pingTimer)
    this.pingTimer = null
  }
}

export const hlWs = new HlWebSocket()
