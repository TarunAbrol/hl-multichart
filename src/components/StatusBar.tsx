import { useEffect, useState } from 'react'
import { fmtTime } from '../lib/format'
import { useLive } from '../state/live'
import { rateLimiter } from '../data/api'

export function StatusBar() {
  const wsStatus = useLive((s) => s.wsStatus)
  const attempts = useLive((s) => s.wsAttempts)
  const lastUpdateAt = useLive((s) => s.lastUpdateAt)
  const universe = useLive((s) => s.universe)
  const universeError = useLive((s) => s.universeError)
  const [now, setNow] = useState(0)
  const [pausedUntil, setPausedUntil] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    const off = rateLimiter.onPause(setPausedUntil)
    return () => {
      clearInterval(t)
      off()
    }
  }, [])
  const pauseLeft = pausedUntil && now ? Math.max(0, Math.ceil((pausedUntil - now) / 1000)) : 0
  const age = lastUpdateAt && now ? Math.round((now - lastUpdateAt) / 1000) : null
  const dot = wsStatus === 'open' ? 'bg-emerald-400' : wsStatus === 'connecting' ? 'bg-amber-400 animate-pulse' : 'bg-rose-500'

  return (
    <div className="flex items-center gap-3 border-t border-zinc-800 px-3 py-1 text-[11px] text-zinc-400">
      <span className="flex items-center gap-1.5">
        <span className={`inline-block h-2 w-2 rounded-full ${dot}`} />
        WS {wsStatus}
        {wsStatus !== 'open' && attempts > 0 && <span className="text-zinc-500">(retry #{attempts})</span>}
      </span>
      <span>
        last tick {fmtTime(lastUpdateAt)}
        {age != null && age > 5 && <span className="text-amber-400"> ({age}s ago)</span>}
      </span>
      <span>{universe.length ? `${universe.filter((c) => !c.isDelisted).length} perps` : universeError ? <span className="text-rose-400">universe: {universeError}</span> : 'loading universe…'}</span>
      {pauseLeft > 0 && (
        <span className="rounded bg-amber-950/60 px-1.5 text-amber-300" title="Hyperliquid allows 1200 request-weight per minute per IP. Requests are queued and will resume automatically.">
          API rate-limited, resuming in {pauseLeft}s
        </span>
      )}
      <span className="ml-auto text-zinc-600">Hyperliquid public API · no key</span>
    </div>
  )
}
