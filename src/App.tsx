import { useEffect, useState } from 'react'
import { BrowserRouter, Route, Routes, useNavigate, useParams } from 'react-router-dom'
import { startLiveFeed } from './data/liveFeed'
import { startUniverseRefresh } from './state/live'
import { useConfig } from './state/config'
import { BoardTabs } from './components/BoardTabs'
import { BoardView } from './components/BoardView'
import { ConfigMenu } from './components/ConfigMenu'
import { GridView } from './components/GridView'
import { StatusBar } from './components/StatusBar'

const VIEW_KEY = 'hl-multichart:view'
type View = 'tabs' | 'grid'

function useLiveServices() {
  useEffect(() => {
    const stopFeed = startLiveFeed()
    const stopUniverse = startUniverseRefresh()
    return () => {
      stopFeed()
      stopUniverse()
    }
  }, [])
}

function isTyping(e: KeyboardEvent): boolean {
  const t = e.target as HTMLElement | null
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)
}

function MainPage() {
  const activeBoardId = useConfig((s) => s.activeBoardId)
  const [view, setView] = useState<View>(() => {
    try {
      return localStorage.getItem(VIEW_KEY) === 'grid' ? 'grid' : 'tabs'
    } catch {
      return 'tabs'
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(VIEW_KEY, view)
    } catch {
      /* ignore */
    }
  }, [view])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e) || e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key === 'g' || e.key === 'G') setView('grid')
      if (e.key === 't' || e.key === 'T') setView('tabs')
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const right = (
    <>
      <div className="seg h-6">
        <button className={`seg-btn ${view === 'tabs' ? 'seg-on' : ''}`} onClick={() => setView('tabs')} title="One board at a time (T)">
          Tabs
        </button>
        <button className={`seg-btn ${view === 'grid' ? 'seg-on' : ''}`} onClick={() => setView('grid')} title="All boards as small multiples (G)">
          Grid
        </button>
      </div>
      <button className="btn h-6" title="Open the grid in a new window" onClick={() => window.open(`${import.meta.env.BASE_URL.replace(/\/$/, '')}/grid`, 'hl-grid', 'popup,width=1600,height=900')}>
        Grid ↗
      </button>
      <ConfigMenu />
    </>
  )

  return (
    <div className="flex h-full flex-col">
      <BoardTabs right={right} />
      <div className="min-h-0 flex-1">{view === 'grid' ? <GridView /> : <BoardView key={activeBoardId} boardId={activeBoardId} />}</div>
      <StatusBar />
    </div>
  )
}

function PopoutPage() {
  const { id } = useParams()
  const board = useConfig((s) => s.boards.find((b) => b.id === id))
  const navigate = useNavigate()
  useEffect(() => {
    document.title = board ? `${board.name} · HL Monitor` : 'HL Monitor'
  }, [board])
  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1">
        {id && board ? (
          <BoardView boardId={id} isPopout />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-sm text-zinc-500">
            <div>Board not found. It may have been deleted in another window.</div>
            <button className="btn" onClick={() => navigate('/')}>
              Open main view
            </button>
          </div>
        )}
      </div>
      <StatusBar />
    </div>
  )
}

function GridPage() {
  useEffect(() => {
    document.title = 'Grid · HL Monitor'
  }, [])
  return (
    <div className="flex h-full flex-col">
      <div className="min-h-0 flex-1">
        <GridView />
      </div>
      <StatusBar />
    </div>
  )
}

export default function App() {
  useLiveServices()
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <Routes>
        <Route path="/" element={<MainPage />} />
        <Route path="/board/:id" element={<PopoutPage />} />
        <Route path="/grid" element={<GridPage />} />
        <Route path="*" element={<MainPage />} />
      </Routes>
    </BrowserRouter>
  )
}
