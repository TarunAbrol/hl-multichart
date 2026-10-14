/**
 * Smoke test for the Hyperliquid data layer. Run: npm run check-api
 * Fetches the perp universe, BTC/ETH/SOL candles (via the cached, concurrency-limited store),
 * then opens the WebSocket and waits for one allMids tick.
 */
import { fetchUniverse } from '../src/data/api'
import { CandleStore } from '../src/data/candleStore'
import { HlWebSocket } from '../src/data/ws'

async function main() {
  const t0 = Date.now()
  const { coins: universe, dexes } = await fetchUniverse()
  const live = universe.filter((c) => !c.isDelisted)
  console.log(`universe: ${universe.length} perps (${live.length} active) across main + ${dexes.length} builder dexes in ${Date.now() - t0}ms`)
  for (const d of dexes) {
    const n = live.filter((c) => c.dex === d.name)
    console.log(`  ${d.name.padEnd(5)} ${d.fullName.padEnd(20)} ${n.length} active: ${n.slice(0, 6).map((c) => c.symbol).join(', ')}${n.length > 6 ? '...' : ''}`)
  }
  const top = [...live].sort((a, b) => b.dayNtlVlm - a.dayNtlVlm).slice(0, 5)
  console.log('top 5 by 24h volume:', top.map((c) => `${c.coin} $${(c.dayNtlVlm / 1e6).toFixed(1)}M`).join(', '))

  const store = new CandleStore(3)
  const coins = ['BTC', 'ETH', 'SOL', live.find((c) => c.dex && c.symbol === 'GOLD')?.coin ?? 'xyz:GOLD']
  const t1 = Date.now()
  const entries = await Promise.all(coins.map((c) => store.ensure(c, '24H')))
  for (const e of entries) {
    if (e.error) {
      console.log(`${e.coin}: ERROR ${e.error}`)
      continue
    }
    const vis = store.visibleCandles(e)
    const first = vis[0]
    const last = vis[vis.length - 1]
    const pct = ((last.close - first.close) / first.close) * 100
    console.log(
      `${e.coin} ${e.interval}: ${vis.length} candles, first close ${first.close} @ ${new Date(first.time).toISOString()}, last close ${last.close} @ ${new Date(last.time).toISOString()} (${pct.toFixed(2)}% over range)`,
    )
  }
  console.log(`candles fetched in ${Date.now() - t1}ms`)

  // cache hit: must not refetch
  const t2 = Date.now()
  await store.ensure('BTC', '24H')
  console.log(`cache hit took ${Date.now() - t2}ms`)

  // unknown coin -> graceful error
  const bad = await store.ensure('NOT_A_COIN', '24H')
  console.log(`unknown coin -> error: ${bad.error}`)

  // websocket
  const ws = new HlWebSocket()
  const mid = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no allMids within 15s')), 15_000)
    const off = ws.subscribe({ type: 'allMids' }, (msg) => {
      if (msg.channel !== 'allMids') return
      clearTimeout(timer)
      off()
      resolve(`${Object.keys(msg.data.mids).length} mids, BTC=${msg.data.mids['BTC']}`)
    })
  })
  console.log('ws allMids:', mid)
  const candle = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no candle within 20s')), 20_000)
    const off = ws.subscribe({ type: 'candle', coin: 'BTC', interval: '1m' }, (msg) => {
      if (msg.channel !== 'candle') return
      const d = Array.isArray(msg.data) ? msg.data[0] : msg.data
      clearTimeout(timer)
      off()
      resolve(`${d.s} ${d.i} t=${new Date(d.t).toISOString()} c=${d.c}`)
    })
  })
  console.log('ws candle:', candle)
  ws.close()
  console.log('OK')
}

main().catch((err) => {
  console.error('FAILED:', err)
  process.exit(1)
})
