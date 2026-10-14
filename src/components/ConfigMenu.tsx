import { useEffect, useRef, useState } from 'react'
import { useConfig } from '../state/config'

/** Import / export JSON + a couple of settings. */
export function ConfigMenu() {
  const [open, setOpen] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const maxCoins = useConfig((s) => s.settings.maxCoinsPerBoard)
  const gridColumns = useConfig((s) => s.settings.gridColumns)
  const { exportConfig, importConfig, setSettings } = useConfig.getState()
  const fileRef = useRef<HTMLInputElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDoc = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    return () => document.removeEventListener('mousedown', onDoc)
  }, [open])

  const doExport = () => {
    const json = JSON.stringify(exportConfig(), null, 2)
    const blob = new Blob([json], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `hl-multichart-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
    URL.revokeObjectURL(url)
    setMsg('Exported')
  }

  const doCopy = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(exportConfig(), null, 2))
      setMsg('Copied to clipboard')
    } catch {
      setMsg('Clipboard blocked; use Download')
    }
  }

  const doImportFile = async (file: File) => {
    try {
      const r = importConfig(JSON.parse(await file.text()))
      setMsg(r.ok ? 'Imported' : r.error)
    } catch (e) {
      setMsg(`Invalid JSON: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  const doImportPaste = async () => {
    try {
      const text = await navigator.clipboard.readText()
      const r = importConfig(JSON.parse(text))
      setMsg(r.ok ? 'Imported from clipboard' : r.error)
    } catch (e) {
      setMsg(`Paste failed: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  return (
    <div ref={wrapRef} className="relative">
      <button className="btn h-6" onClick={() => setOpen((o) => !o)} title="Settings, import / export">
        ⚙
      </button>
      {open && (
        <div className="absolute right-0 top-7 z-40 w-64 rounded border border-zinc-700 bg-zinc-900 p-2 text-xs shadow-xl">
          <div className="mb-1 font-semibold text-zinc-200">Config (boards + coins + settings)</div>
          <div className="flex flex-wrap gap-1">
            <button className="btn" onClick={doExport}>
              Download JSON
            </button>
            <button className="btn" onClick={doCopy}>
              Copy JSON
            </button>
            <button className="btn" onClick={() => fileRef.current?.click()}>
              Import file…
            </button>
            <button className="btn" onClick={doImportPaste}>
              Import clipboard
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void doImportFile(f)
                e.target.value = ''
              }}
            />
          </div>
          {msg && <div className="mt-1 text-[11px] text-zinc-400">{msg}</div>}
          <div className="mt-3 mb-1 font-semibold text-zinc-200">Settings</div>
          <label className="flex items-center justify-between gap-2 py-0.5">
            <span className="text-zinc-400">Max coins per board (warn above)</span>
            <input
              type="number"
              min={1}
              max={30}
              className="h-6 w-14 rounded border border-zinc-700 bg-zinc-950 px-1 text-right text-zinc-100"
              value={maxCoins}
              onChange={(e) => setSettings({ maxCoinsPerBoard: Math.max(1, Math.min(30, Number(e.target.value) || 10)) })}
            />
          </label>
          <label className="flex items-center justify-between gap-2 py-0.5">
            <span className="text-zinc-400">Grid columns (0 = auto)</span>
            <input
              type="number"
              min={0}
              max={6}
              className="h-6 w-14 rounded border border-zinc-700 bg-zinc-950 px-1 text-right text-zinc-100"
              value={gridColumns}
              onChange={(e) => setSettings({ gridColumns: Math.max(0, Math.min(6, Number(e.target.value) || 0)) })}
            />
          </label>
          <div className="mt-2 text-[10px] leading-4 text-zinc-500">
            Keys: 1–9 switch board · G grid · T tabs. Double-click a tab or board name to rename. Drag tabs to reorder.
          </div>
        </div>
      )}
    </div>
  )
}
