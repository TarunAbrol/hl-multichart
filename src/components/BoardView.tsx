import { useMemo, useState } from 'react'
import { RANGE_PRESETS, type RangeId } from '../data/ranges'
import { extendBoardHistory, reloadBoard, useBoardData } from '../hooks/useBoardData'
import { useBoard, useConfig, type ChartMode } from '../state/config'
import { BoardChart } from './BoardChart'
import { CoinPicker } from './CoinPicker'
import { Leaderboard } from './Leaderboard'

interface Props {
  boardId: string
  /** grid panel: smaller toolbar, narrow leaderboard */
  compact?: boolean
  /** hide the pop-out button (already popped out) */
  isPopout?: boolean
}

const MODES: { id: ChartMode; label: string; title: string }[] = [
  { id: 'pct', label: '% Change', title: 'Every coin rebased to 0% at the start of the range' },
  { id: 'indexed', label: 'Index 100', title: 'Every coin rebased to 100 at the start of the range' },
  { id: 'raw', label: 'Price', title: 'Raw price (own scale per coin when several)' },
]

export function BoardView({ boardId, compact, isPopout }: Props) {
  const board = useBoard(boardId)
  const colors = useConfig((s) => s.coinColors)
  const maxCoins = useConfig((s) => s.settings.maxCoinsPerBoard)
  const { addCoin, removeCoin, setCoins, restoreCoins, setMode, setRange, toggleHidden, renameBoard } = useConfig.getState()
  const [highlight, setHighlight] = useState<string | null>(null)
  const [resetKey, setResetKey] = useState(0)
  const [editingName, setEditingName] = useState(false)

  const coins = board?.coins ?? EMPTY
  const rangeId: RangeId = board?.rangeId ?? '24H'
  const { series } = useBoardData(coins, rangeId)

  const onClickCoin = (c: string) => setHighlight((h) => (h === c ? null : c))
  const hidden = board?.hidden ?? EMPTY
  const highlightSafe = highlight && coins.includes(highlight) ? highlight : null

  const errors = useMemo(() => series.filter((s) => s.error && s.candles.length === 0), [series])

  if (!board) {
    return <div className="flex h-full items-center justify-center text-sm text-zinc-500">Board not found. It may have been deleted in another window.</div>
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* toolbar */}
      <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-zinc-800 px-2 ${compact ? 'py-1' : 'py-1.5'}`}>
        {editingName ? (
          <input
            autoFocus
            className="h-7 w-40 rounded border border-zinc-600 bg-zinc-900 px-2 text-sm text-zinc-100 outline-none"
            defaultValue={board.name}
            onBlur={(e) => {
              renameBoard(board.id, e.target.value.trim() || board.name)
              setEditingName(false)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
              if (e.key === 'Escape') setEditingName(false)
            }}
          />
        ) : (
          <button className="max-w-[12rem] truncate text-sm font-semibold text-zinc-100 hover:text-white" onDoubleClick={() => setEditingName(true)} title="Double-click to rename">
            {board.name}
          </button>
        )}

        <div className="seg">
          {RANGE_PRESETS.map((p) => (
            <button key={p.id} className={`seg-btn ${rangeId === p.id ? 'seg-on' : ''}`} onClick={() => setRange(board.id, p.id)} title={`${p.label} · ${p.interval} candles`}>
              {p.label}
            </button>
          ))}
        </div>

        <div className="seg">
          {MODES.map((m) => (
            <button key={m.id} className={`seg-btn ${board.mode === m.id ? 'seg-on' : ''}`} onClick={() => setMode(board.id, m.id)} title={m.title}>
              {compact ? m.label.split(' ')[0] : m.label}
            </button>
          ))}
        </div>

        <CoinPicker exclude={coins} onAdd={(c) => addCoin(board.id, c)} onPreset={compact ? undefined : (cs) => setCoins(board.id, cs)} presetSize={maxCoins} />
        {board.prevCoins && board.prevCoins.length > 0 && (
          <button
            className="btn border-amber-700/70 bg-amber-950/40 text-amber-200 hover:bg-amber-900/50"
            onClick={() => restoreCoins(board.id)}
            title={`Undo the preset: put back ${board.prevCoins.join(', ')}. Click again to redo.`}
          >
            {'↩'} Restore list ({board.prevCoins.length})
          </button>
        )}

        <div className="ml-auto flex items-center gap-1">
          <button className="btn" onClick={() => setResetKey((k) => k + 1)} title="Reset zoom to the selected range">
            Reset
          </button>
          <button className="btn" onClick={() => reloadBoard(coins, rangeId)} title="Refetch candles for this board">
            Reload
          </button>
          {!isPopout && (
            <button
              className="btn"
              title="Open this board in a new window"
              onClick={() => window.open(`${import.meta.env.BASE_URL.replace(/\/$/, '')}/board/${board.id}`, `hl-board-${board.id}`, 'popup,width=1200,height=700')}
            >
              Pop out ↗
            </button>
          )}
        </div>
      </div>

      {coins.length > maxCoins && (
        <div className="border-b border-amber-900/60 bg-amber-950/40 px-3 py-1 text-xs text-amber-300">
          {coins.length} coins on this board (recommended max {maxCoins}). Charts get cluttered; consider splitting into another board.
        </div>
      )}
      {errors.length > 0 && (
        <div className="border-b border-rose-900/60 bg-rose-950/40 px-3 py-1 text-xs text-rose-300">
          {errors.map((e) => `${e.coin}: ${e.error}`).join(' · ')}
        </div>
      )}

      {/* body */}
      <div className="flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1">
          {coins.length === 0 ? (
            <div className="flex h-full items-center justify-center text-sm text-zinc-500">Add coins to this board to start charting.</div>
          ) : (
            <BoardChart
              series={series}
              mode={board.mode}
              colors={colors}
              hidden={hidden}
              highlight={highlightSafe}
              resetKey={resetKey}
              rangeKey={rangeId}
              compact={compact}
              onClickCoin={onClickCoin}
              onLoadMore={() => extendBoardHistory(coins, rangeId)}
            />
          )}
        </div>
        <div className={`${compact ? 'w-52' : 'w-[23rem]'} shrink-0 border-l border-zinc-800`}>
          <Leaderboard
            series={series}
            colors={colors}
            hidden={hidden}
            highlight={highlightSafe}
            onHighlight={setHighlight}
            onToggleHidden={(c) => toggleHidden(board.id, c)}
            onRemove={(c) => removeCoin(board.id, c)}
            compact={compact}
          />
        </div>
      </div>
    </div>
  )
}

const EMPTY: string[] = []
