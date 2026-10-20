# HL Multi-Coin Monitor

Local dashboard that draws many Hyperliquid perps as line charts on one screen, so you can see which coins are rising or falling and how they move relative to each other. Coins are split across **boards**; each board is one chart with up to ~10 coins. Switch boards with tabs, pop them out into separate browser windows, or view all boards at once in a grid.

Data comes straight from the public Hyperliquid API (no key, no backend). Prices stream over WebSocket.

## Run

```bash
npm install
npm run dev        # http://localhost:5173
```

Other scripts:

```bash
npm run check-api  # smoke-test the Hyperliquid REST + WS shapes from Node
npm run build      # type-check + production build (dist/)
npm run preview    # serve the production build
npm run lint
```

## Features

- **Boards**: create (`+`), rename (double-click the tab or board name), delete (`×` on the tab), reorder (drag tabs). Max coins per board is configurable (warning above it).
- **Pop out**: opens `/board/:id` in a new window. All windows share the same `localStorage` config and sync edits instantly via `BroadcastChannel` (with a `storage`-event fallback).
- **Grid view**: all boards as small multiples (`/grid` can also be popped out). Columns are auto (2×2, 3×2…) or fixed in settings.
- **Market picker**: searchable list of *every* Hyperliquid perp: the main dex (crypto) plus all builder-deployed HIP-3 dexes (equities, indices, commodities, FX, pre-IPO baskets...), discovered live via `perpDexs` + one `metaAndAssetCtxs` per dex. A dropdown filters by market source; builder-dex markets show a small dex tag (e.g. `GOLD xyz`, API name `xyz:GOLD`). Presets **Top Vol** / **Top OI** replace the board's coins with the top N by 24h volume / open interest within the current filter. Replacing is undoable: a **Restore list** button puts the previous list back (and can redo), and it survives a refresh.
- **Chart modes** (per board): **% Change** (rebased to 0% at the first candle of the range), **Index 100**, **Price** (own hidden scale per coin when several).
- **Ranges**: 1H (1m) · 4H (5m) · 24H (15m) · 3D (1h) · 7D (1h) · 30D (4h) · UTC 00:00 (5m, matches Hyperliquid's daily % change).
- **Leaderboard**: colour swatch, live price, % over range, 24h % (vs `prevDayPx`), sparkline. Sorted by range %. Click a row to highlight that line (others dim); click the swatch to hide/show the line; `×` removes the coin.
- **Chart UX**: crosshair tooltip with all coins sorted by value, right-edge label per line with coin + current value, scroll to zoom, drag to pan, **Reset** fits the range again, **Reload** refetches.
- **Scroll-back history**: zoom out or drag left past the first candle and older candles load on demand (one range-duration per step, up to the API's 5000-candle limit). The 0% rebase stays at the range start, marked with a small "start" arrow.
- **Live**: last point of every line updates from `allMids` (throttled to 1 render/s); mounted boards also subscribe to the `candle` channel for authoritative closes. Status bar shows WS state, retry count and last tick time.
- **Config import/export** (⚙ menu): download / copy JSON, import from file / clipboard.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `1`–`9` | Switch to board N |
| `G` | Grid view |
| `T` | Tabs view (single board) |
| `↑` `↓` `Enter` `Esc` | Navigate the coin picker |

Shortcuts are ignored while typing in an input.

## How data is fetched (rate-limit friendly)

- Candles are fetched only for coins on mounted boards (the active tab, a popped-out board, or visible grid panels).
- `candleSnapshot` calls go through a 3-at-a-time semaphore and an in-memory cache keyed by coin + range. Switching back to a board never refetches; the cached series is extended from the live feed. A stale entry (e.g. after the laptop slept) only backfills the gap.
- A client-side weight budget (1000/min, burst 600) paces every REST call under Hyperliquid's 1200 weight/min/IP limit; a cold 60-coin grid queues instead of failing. A 429 triggers a 15s cool-down (shown in the status bar) and automatic retries. The budget lives in `localStorage`, so every window of the site (main, pop-outs, grid) shares one bucket.
- The universe is fetched by one window and shared with the others over a `BroadcastChannel`; hidden tabs skip refreshes until shown again.
- `perpDexs` + `metaAndAssetCtxs` are refreshed every 3 minutes for volume / OI / prevDayPx; after the first load only dexes with live markets are re-queried, and the dex list is re-discovered every 30 minutes.
- Live mids: one `allMids` WebSocket subscription for the main dex plus one per builder dex (their keys are `dex:SYMBOL`, so they merge safely).
- One WebSocket for the whole app with ping keep-alive, stale-connection watchdog, exponential-backoff reconnect and automatic resubscribe.

## CORS / proxy

Hyperliquid's API sends permissive CORS headers, so the browser talks to it directly. If that ever changes, uncomment the `server.proxy` block in `vite.config.ts` and set `VITE_HL_INFO_URL=/hl/info` in `.env.local`.

## Layout

```
src/
  data/        api.ts (REST), ws.ts (WebSocket manager), candleStore.ts (cache), liveFeed.ts, ranges.ts, types.ts
  state/       config.ts (boards, persisted + cross-window sync), live.ts (universe, mids, WS status)
  hooks/       useBoardData.ts
  components/  BoardView, BoardChart, Leaderboard, CoinPicker, BoardTabs, GridView, ConfigMenu, StatusBar
  lib/         palette.ts (colourblind-friendly, stable per coin), format.ts
scripts/check-api.ts   Node smoke test of the API shapes
```
