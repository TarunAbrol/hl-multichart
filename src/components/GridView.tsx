import { useConfig } from '../state/config'
import { BoardView } from './BoardView'

/** All boards as small multiples. Every panel is a fully functional BoardView (compact chrome). */
export function GridView() {
  const boards = useConfig((s) => s.boards)
  const cols = useConfig((s) => s.settings.gridColumns)
  const n = boards.length
  const columns = cols > 0 ? cols : n <= 1 ? 1 : n <= 4 ? 2 : n <= 9 ? 3 : 4
  const rows = Math.ceil(n / columns)
  return (
    <div
      className="grid h-full w-full gap-px bg-zinc-800"
      style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))` }}
    >
      {boards.map((b) => (
        <div key={b.id} className="min-h-0 min-w-0 overflow-hidden bg-[#0b0d12]">
          <BoardView boardId={b.id} compact />
        </div>
      ))}
    </div>
  )
}
