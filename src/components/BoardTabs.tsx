import { useEffect, useRef, useState } from 'react'
import { useConfig } from '../state/config'

interface Props {
  /** extra controls rendered on the right (grid toggle, import/export) */
  right?: React.ReactNode
}

export function BoardTabs({ right }: Props) {
  const boards = useConfig((s) => s.boards)
  const activeBoardId = useConfig((s) => s.activeBoardId)
  const { addBoard, renameBoard, deleteBoard, moveBoard, setActiveBoard } = useConfig.getState()
  const [editing, setEditing] = useState<string | null>(null)
  const dragId = useRef<string | null>(null)

  // keyboard shortcuts: 1-9 switch boards (ignored while typing in an input)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key >= '1' && e.key <= '9') {
        const b = useConfig.getState().boards[Number(e.key) - 1]
        if (b) setActiveBoard(b.id)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setActiveBoard])

  return (
    <div className="flex items-center gap-1 border-b border-zinc-800 bg-zinc-950 px-2 py-1">
      <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
        {boards.map((b, i) => {
          const active = b.id === activeBoardId
          return (
            <div
              key={b.id}
              draggable={editing !== b.id}
              onDragStart={() => (dragId.current = b.id)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                if (dragId.current && dragId.current !== b.id) moveBoard(dragId.current, i)
                dragId.current = null
              }}
              onClick={() => setActiveBoard(b.id)}
              onDoubleClick={() => setEditing(b.id)}
              className={`group flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-t border border-b-0 px-2 text-xs ${
                active ? 'border-zinc-700 bg-zinc-800 text-white' : 'border-transparent text-zinc-400 hover:bg-zinc-900 hover:text-zinc-200'
              }`}
              title={`${b.name} · ${b.coins.length} coins · press ${i + 1}`}
            >
              {i < 9 && <span className="text-[9px] text-zinc-500">{i + 1}</span>}
              {editing === b.id ? (
                <input
                  autoFocus
                  className="h-5 w-28 rounded border border-zinc-600 bg-zinc-900 px-1 text-xs text-zinc-100 outline-none"
                  defaultValue={b.name}
                  onClick={(e) => e.stopPropagation()}
                  onBlur={(e) => {
                    renameBoard(b.id, e.target.value.trim() || b.name)
                    setEditing(null)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
                    if (e.key === 'Escape') setEditing(null)
                  }}
                />
              ) : (
                <span className="max-w-[10rem] truncate">{b.name}</span>
              )}
              <span className="text-[10px] text-zinc-500">{b.coins.length}</span>
              {boards.length > 1 && (
                <button
                  className="ml-0.5 hidden h-4 w-4 items-center justify-center rounded text-zinc-500 hover:bg-rose-900 hover:text-white group-hover:flex"
                  onClick={(e) => {
                    e.stopPropagation()
                    if (b.coins.length === 0 || window.confirm(`Delete board "${b.name}" (${b.coins.length} coins)?`)) deleteBoard(b.id)
                  }}
                  title="Delete board"
                >
                  ×
                </button>
              )}
            </div>
          )
        })}
        <button className="btn h-6 px-1.5" onClick={() => addBoard()} title="New board">
          +
        </button>
      </div>
      <div className="flex shrink-0 items-center gap-1">{right}</div>
    </div>
  )
}
