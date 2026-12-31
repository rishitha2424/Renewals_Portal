import { Outlet, useLocation, useNavigationType } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, Info } from 'lucide-react'
import api from '@/api/client'
import { useSnapshotsSync } from '@/hooks/useSnapshotsSync'
import Sidebar from './Sidebar'
import Topbar from './Topbar'
import CommandPalette from './CommandPalette'
import OpportunityDrawer from '@/components/overview/OpportunityDrawer'
import ErrorBoundary from '@/components/common/ErrorBoundary'
import FloatingPageControls from '@/components/common/FloatingPageControls'
import { useAppStore } from '@/store/appStore'
import { useAuthStore } from '@/store/authStore'
import { useConnectionStore } from '@/store/connectionStore'
import { formatDate, formatSelectedPeriodLabel, isAllPeriodsSelection } from '@/utils/format'
import { useEffect, useState, useRef, useCallback } from 'react'
import { ShellOutletContext, stripDealParamsFromSearch, useUrlDealState } from '@/hooks/useDealUrlState'

const PERIOD_SCOPED_PATHS = new Set(['/', '/executive', '/approvals', '/regions', '/business-units', '/delayed'])

export default function Shell() {
  const location = useLocation()
  const navigationType = useNavigationType()
  const storeSnapshots = useAppStore(s => s.snapshots)
  const activeSnapshotId = useAppStore(s => s.activeSnapshotId)
  const globalFilters = useAppStore(s => s.globalFilters)
  const currentUser = useAuthStore(s => s.currentUser)
  const [scrollProgress, setScrollProgress] = useState(0)
  const mainRef = useRef<HTMLElement>(null)
  const scrollMapRef = useRef<Map<string, number>>(new Map())
  const baseRouteKey = `${location.pathname}${stripDealParamsFromSearch(location.search)}`
  const prevBaseRouteKeyRef = useRef<string>(baseRouteKey)

  const { dealId: urlDealId, dealTab: urlDealTab, openDeal, closeDeal } = useUrlDealState({
    supportDealIdParam: !location.pathname.startsWith('/messages'),
  })

  /* Sync snapshots cache -> appStore on mount/cache hit across routes (e.g. Executive -> Back):
  const { data: fetchedSnapshots = [] } = useQuery({
    queryKey: ['snapshots'],
    queryFn: getSnapshots,
  })
  */
  const { data: fetchedSnapshots = [] } = useSnapshotsSync()

  const snapshots = storeSnapshots.length > 0 ? storeSnapshots : fetchedSnapshots
  const activeSnapshot = snapshots.find((snap: any) => snap.id === activeSnapshotId) ?? snapshots[0]
  const asOf = activeSnapshot?.snapshot_date ? formatDate(activeSnapshot.snapshot_date) : 'N/A'
  const setOpen = useAppStore(s => s.setCommandPaletteOpen)
  const selectedOppId = useAppStore(s => s.selectedOppId)
  const setSelectedOppId = useAppStore(s => s.setSelectedOppId)
  const slowActive = useConnectionStore(s => s.slowActive)
  const retryingMessage = useConnectionStore(s => s.retryingMessage)

  // Bridge any legacy store setSelectedOppId(id) calls into URL ?deal=<id> so Back & refresh preserve page state
  useEffect(() => {
    if (selectedOppId) {
      openDeal(selectedOppId)
      setSelectedOppId(null)
    }
  }, [selectedOppId, openDeal, setSelectedOppId])

  // Save/restore scroll position per non-deal route key (never reset scroll when only ?deal= opens/closes)
  useEffect(() => {
    const prevKey = prevBaseRouteKeyRef.current
    if (prevKey === baseRouteKey) return
    prevBaseRouteKeyRef.current = baseRouteKey
    const el = mainRef.current
    if (!el) return
    const saved = scrollMapRef.current.get(baseRouteKey)
    requestAnimationFrame(() => {
      if (!mainRef.current) return
      if (saved !== undefined && (navigationType === 'POP' || saved > 0)) {
        mainRef.current.scrollTop = saved
      } else {
        mainRef.current.scrollTop = 0
      }
    })
  }, [baseRouteKey, navigationType])

  const handleCloseDrawer = useCallback(() => {
    if (selectedOppId) setSelectedOppId(null)
    closeDeal()
  }, [selectedOppId, setSelectedOppId, closeDeal])

  const { data: dbHealth } = useQuery({
    queryKey: ['dbHealth'],
    queryFn: async () => {
      try {
        const res = await api.get('/health/db')
        return res.data
      } catch (e) {
        return null
      }
    },
    staleTime: 60000 * 5, // 5 minutes
  })

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault()
        setOpen(true)
      }
    }
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [setOpen])

  return (
    <div className="flex h-full w-full overflow-hidden" style={{ background: 'var(--bg-primary)' }}>
      <Sidebar />
      <div className="flex flex-col flex-1 min-w-0 overflow-hidden">
        {(slowActive || retryingMessage) && (
          <div
            role="status"
            className="bg-amber-500 text-slate-950 px-4 py-1.5 text-xs font-semibold flex items-center justify-center gap-2 border-b border-amber-600 z-40 pointer-events-none"
          >
            <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0" />
            <span>{retryingMessage || 'Connection is slow, retrying...'}</span>
          </div>
        )}
        {(dbHealth?.status === 'error' || dbHealth?.needs_migration) && (
          <div className="bg-rose-600 text-white px-4 py-2 text-sm font-medium flex items-center justify-center gap-2 border-b border-rose-700 z-50 shadow-sm">
            <AlertTriangle className="w-4 h-4 flex-shrink-0" />
            <span>
              Database Warning ({dbHealth?.dialect || 'unknown'}):{' '}
              {dbHealth?.needs_migration
                ? 'Database needs migration: run alembic upgrade head'
                : dbHealth?.error || `Schema revision (${dbHealth?.alembic_revision ?? 'none'}) is behind Alembic head (${dbHealth?.alembic_head ?? 'unknown'})`}
            </span>
          </div>
        )}
        {dbHealth?.status !== 'error' && dbHealth?.is_legacy && (
          <div className="bg-amber-100 text-amber-900 px-4 py-2 text-sm font-medium flex items-center justify-center gap-2 border-b border-amber-200 z-50">
            <AlertTriangle className="w-4 h-4" />
            Warning: The connected database was created by an older version of the app. Please re-upload the latest Excel snapshots for full compatibility.
          </div>
        )}
        <header className="relative z-30 flex-shrink-0">
          <Topbar />
          {/* Thin scroll progress bar under top bar */}
          <div className="h-[2px] bg-transparent w-full relative z-30 overflow-hidden">
            <div
              className="h-full bg-[#00A3AD] transition-all duration-75"
              style={{ width: `${scrollProgress}%` }}
            />
          </div>
        </header>
        <main
          ref={mainRef}
          onScroll={(e) => {
            const el = e.currentTarget
            scrollMapRef.current.set(baseRouteKey, el.scrollTop)
            const max = el.scrollHeight - el.clientHeight
            if (max > 0) {
              setScrollProgress(Math.min(100, Math.max(0, (el.scrollTop / max) * 100)))
            } else {
              setScrollProgress(0)
            }
          }}
          className="flex-1 overflow-y-auto relative"
        >
          <div className="w-full max-w-[2560px] mx-auto px-3 sm:px-6 lg:px-8 2xl:px-10 py-3 sm:py-6">
            {currentUser?.role === 'kam' && PERIOD_SCOPED_PATHS.has(location.pathname) && (
              <div
                id="kam-period-banner"
                className="mb-3 flex items-center gap-2 rounded-lg border border-sky-500/25 bg-sky-500/8 px-3 py-1.5 text-xs text-sky-900 dark:text-sky-200"
              >
                <Info className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                {isAllPeriodsSelection(globalFilters?.period) ? (
                  <span>
                    <strong>Showing:</strong> All periods.
                  </span>
                ) : (
                  <span>
                    <strong>Showing:</strong> {formatSelectedPeriodLabel(globalFilters?.period, activeSnapshot?.snapshot_date)}. To see next quarter or the full year, change Period in the top bar.
                  </span>
                )}
              </div>
            )}
            <ErrorBoundary>
              <ShellOutletContext.Provider value={true}>
                <Outlet />
              </ShellOutletContext.Provider>
            </ErrorBoundary>
            <footer className="mt-8 text-center text-xs text-slate-400 font-medium py-4">
              Mobileum Horizon · Renewals Intelligence Platform · Data as of {asOf}
            </footer>
          </div>
        </main>
      </div>
      <FloatingPageControls scrollContainerRef={mainRef} />
      <CommandPalette />
      {/* Single shared OpportunityDrawer synced with URL ?deal=<id> and store selectedOppId */}
      {/* <OpportunityDrawer oppId={selectedOppId} onClose={() => setSelectedOppId(null)} /> */}
      <OpportunityDrawer
        oppId={urlDealId || selectedOppId}
        initialTab={urlDealTab}
        onClose={handleCloseDrawer}
      />
    </div>
  )
}

