/**
 * Simulates a cold grid view: 60 coins x 24H candles + a universe refresh, all at once.
 * With the client-side weight budget this must finish with zero 429 errors (it just paces).
 * Run: npm run check-ratelimit
 */
import { fetchUniverse } from '../src/data/api'
import { CandleStore } from '../src/data/candleStore'

async function main() {
  const t0 = Date.now()
  const { coins } = await fetchUniverse()
  const top = coins.filter((c) => !c.isDelisted).sort((a, b) => b.dayNtlVlm - a.dayNtlVlm).slice(0, 60)
  console.log(`universe in ${Date.now() - t0}ms; requesting 24H candles for ${top.length} coins at once...`)
  const store = new CandleStore(3)
  const t1 = Date.now()
  const entries = await Promise.all(top.map((c) => store.ensure(c.coin, '24H')))
  const errors = entries.filter((e) => e.error)
  const ok = entries.length - errors.length
  console.log(`done in ${((Date.now() - t1) / 1000).toFixed(1)}s: ${ok} ok, ${errors.length} errors`)
  for (const e of errors.slice(0, 5)) console.log(`  ${e.coin}: ${e.error}`)
  if (errors.some((e) => e.error?.includes('429'))) {
    console.error('FAILED: hit 429')
    process.exit(1)
  }
  console.log('OK')
}
main().catch((err) => {
  console.error('FAILED:', err)
  process.exit(1)
})
