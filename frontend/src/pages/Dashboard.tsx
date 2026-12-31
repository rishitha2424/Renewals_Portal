import React, { useState, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { motion, AnimatePresence } from 'framer-motion'
import {
  RefreshCw, Upload, AlertTriangle, TrendingUp, TrendingDown,
  ChevronRight, ChevronDown, X, CheckCircle2, ArrowRight, BarChart3, Users, Globe2,
  ShieldCheck, AlertCircle, CalendarX2, FileText, Calendar, Info, MapPin, Star,
} from 'lucide-react'
import { DEFINITIONS } from '@/config/definitions'
import { useAppStore } from '@/store/appStore'
import { useAuthStore } from '@/store/authStore'
import { useIsInsideShell, useUrlDealState } from '@/hooks/useDealUrlState'
import {
  getV2OverviewSummary,
  getV2OverviewMovements,
  getV2RegionalBreakdown,
  getV2OverviewDeals,
  getPrioritizedSummary,
} from '@/api/client'
import { getForecastCategoryLabel, formatCurrency, formatNumber, getQuarterFromDate, getMetricPolarity, getDeltaTextColor } from '@/utils/format'
import { formatDate } from '@/utils/format'
import { FORECAST_COLORS } from '@/design/tokens'
import { CONCEPT_COLORS } from '@/design/conceptColors'
import OpportunityDrawer from '@/components/overview/OpportunityDrawer'
import EmptyState from '@/components/ui/EmptyState'
import { PageNoSnapshotState } from '@/components/ui/PageNoSnapshotState'
import { PageErrorState } from '@/components/ui/PageErrorState'
import DealListModal from '@/components/common/DealListModal'
import FilterBar from '@/components/common/FilterBar'
import SectionNav from '@/components/common/SectionNav'
import ExcludedTypesNote from '@/components/common/ExcludedTypesNote'
import SlippageBreakdown from '@/components/delayed/SlippageBreakdown'
import DelayedBreakdown from '@/components/delayed/DelayedBreakdown'
import SectionHeading from '@/components/common/SectionHeading'
import CardRow from '@/components/common/CardRow'
import { DonutSvg } from '@/components/common/ChartCard'
import NotSubmittedNote, { NotSubmittedNoteEditIcon, useNotSubmittedNotice } from '@/components/common/NotSubmittedNote'

// Region display order (Sections 6 & 7)
const REGION_ORDER = [
  'North America', 'LATAM', 'Middle East and North Africa', 'APAC', 'Europe', 'Africa',
]

function acvM(v: number | null | undefined): string {
  if (v == null || isNaN(v)) return '$0'
  const abs = Math.abs(v)
  if (abs === 0) return '$0'
  const sign = v < 0 ? '-' : ''
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`
  if (abs >= 1_000)     return `${sign}$${(abs / 1_000).toFixed(1)}K`
  return `${sign}$${abs.toFixed(0)}`
}

function DeltaBadge({ val, label }: { val: number | null | undefined; label?: string }) {
  if (val == null) return <span className="inline-flex items-center text-xs font-medium text-[var(--text-muted)]">n/a</span>
  const up = val > 0
  const down = val < 0
  return (
    <span className={`inline-flex items-center gap-0.5 text-xs font-medium tabular-nums ${
      up ? 'text-emerald-600 dark:text-emerald-400'
         : down ? 'text-rose-600 dark:text-rose-400'
         : 'text-[var(--text-muted)]'
    }`}>
      {up && <TrendingUp className="w-3 h-3 inline" />}
      {down && <TrendingDown className="w-3 h-3 inline" />}
      {up ? '+' : ''}{val}{label ? ` ${label}` : ''}
    </span>
  )
}

function AcvDelta({ val }: { val: number | null | undefined }) {
  if (val == null) return <span className="inline-flex items-center text-xs font-medium text-[var(--text-muted)]">n/a</span>
  const up = (val ?? 0) > 0
  const down = (val ?? 0) < 0
  return (
    <span className={`inline-flex items-center gap-0.5 text-xs font-medium tabular-nums ${
      up ? 'text-emerald-600 dark:text-emerald-400'
         : down ? 'text-rose-600 dark:text-rose-400'
         : 'text-[var(--text-muted)]'
    }`}>
      {up && <TrendingUp className="w-3 h-3 inline" />}
      {down && <TrendingDown className="w-3 h-3 inline" />}
      {up ? '+' : ''}{acvM(val)}
    </span>
  )
}

function Pill({ children, color = 'teal' }: { children: React.ReactNode; color?: string }) {
  const cls: Record<string, string> = {
    teal: 'bg-teal-500/10 text-teal-700 dark:text-teal-300 border border-teal-500/20',
    violet: 'bg-violet-500/10 text-violet-700 dark:text-violet-300 border border-violet-500/20',
    amber: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20',
    rose: 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/20',
    indigo: 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border border-indigo-500/20',
    sky: 'bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-500/20',
    slate: 'bg-slate-200/70 dark:bg-slate-700/40 text-slate-600 dark:text-slate-400 border border-slate-300/40 dark:border-slate-600/40',
  }
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs sm:text-sm font-semibold px-2.5 py-1 rounded-md ${cls[color] ?? cls.teal}`}>
      {children}
    </span>
  )
}

function DealModal({ title, deals, onSelectOpp, onClose }: {
  title: string; deals: any[]; onSelectOpp: (id: string) => void; onClose: () => void
}) {
  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 flex items-center justify-center p-4"
        style={{ background: 'rgba(0,0,0,0.55)' }}
        onClick={onClose}
      >
        <motion.div
          initial={{ scale: 0.95, y: 20 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.95, y: 20 }}
          className="card w-full max-w-2xl max-h-[80vh] flex flex-col overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between px-5 py-4 border-b border-[var(--border)]">
            <h3 className="font-bold text-sm">{title}</h3>
            <button onClick={onClose}><X className="w-4 h-4 text-[var(--text-muted)]" /></button>
          </div>
          <div className="overflow-y-auto flex-1">
            {deals.length === 0
              ? <p className="text-center text-sm text-[var(--text-muted)] py-8">No deals.</p>
              : (
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-[var(--bg-secondary)]">
                    <tr>
                      <th className="text-left px-4 py-2.5 font-semibold text-[var(--text-muted)]">Opportunity</th>
                      <th className="text-left px-4 py-2.5 font-semibold text-[var(--text-muted)]">Region</th>
                      <th className="text-right px-4 py-2.5 font-semibold text-[var(--text-muted)]">ACV</th>
                      <th className="w-6" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {deals.map((d: any, i: number) => (
                      <tr
                        key={d.opportunity_id_18 || i}
                        className="hover:bg-[var(--bg-secondary)] cursor-pointer transition-colors group"
                        onClick={() => d.opportunity_id_18 && onSelectOpp(d.opportunity_id_18)}
                      >
                        <td className="px-4 py-2.5 font-medium">{d.opportunity_name || d.opportunity_id_18}</td>
                        <td className="px-4 py-2.5 text-[var(--text-muted)]">{d.region || d.canonical_region || '—'}</td>
                        <td className="px-4 py-2.5 text-right font-mono font-semibold">{acvM(d.acv ?? d.forecast_acv_amount)}</td>
                        <td className="pr-3 text-[var(--text-muted)] opacity-0 group-hover:opacity-100">
                          <ChevronRight className="w-3.5 h-3.5" />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
export default function Dashboard() {
  const { snapshots = [], activeSnapshotId } = useAppStore()
  const { currentUser } = useAuthStore()
  const isKam = currentUser?.role === 'kam'
  const { data: notSubmittedNotice } = useNotSubmittedNotice()
  const activeSnapshot = snapshots.find((s: any) => s.id === activeSnapshotId)
  const navigate = useNavigate()

  const [movCompare, setMovCompare] = useState<'yesterday' | 'last_week'>('yesterday')
  const [modal, setModal] = useState<{ title: string; deals: any[]; deltaGroups?: any } | null>(null)
  const [modalInitialFilters, setModalInitialFilters] = useState<any>(undefined)

  const openDealsQuery = async (
    title: string,
    params: { category?: string; region?: string; approval_status?: string; kind?: string; compare?: string; deal_ids?: string; as_of?: string; expiry_year?: number; [key: string]: any },
    initialFilters?: any
  ) => {
    try {
      const res = await getV2OverviewDeals({
        ...params,
        as_of: activeSnapshotId || undefined,
      })
      setModalInitialFilters(initialFilters)
      setModal({
        title,
        deals: res.deals || [],
        deltaGroups: res.delta_groups,
      })
    } catch (err) {
      console.error('Failed to load deals', err)
    }
  }


  /* Local-only opp state replaced by URL-synced ?deal=<id> state:
  const [selectedOppId, setSelectedOppId] = useState<string | null>(null)
  */
  const insideShell = useIsInsideShell()
  const { dealId: selectedOppId, openDeal: setSelectedOppId, closeDeal: closeOppDrawer } = useUrlDealState()
  const [showDelayedDetails, setShowDelayedDetails] = useState(false)
  const [showSlippageDetails, setShowSlippageDetails] = useState(false)
  const [hoveredCountryIdx, setHoveredCountryIdx] = useState<number | null>(null)

  const { globalFilters } = useAppStore()

  const effectiveFilters = useMemo(() => ({
    ...globalFilters,
    as_of: activeSnapshotId || globalFilters?.as_of || undefined,
  }), [globalFilters, activeSnapshotId])

  const { data: prioritizedMeta } = useQuery({
    queryKey: ['prioritized-summary', effectiveFilters.as_of || ''],
    queryFn: () => getPrioritizedSummary({ as_of: effectiveFilters.as_of || undefined }),
    staleTime: 60_000,
  })

  const { data: summary, isLoading: sumLoading, isError: sumErr, refetch: refetchSum } = useQuery({
    queryKey: ['v2-summary', activeSnapshotId, effectiveFilters],
    queryFn: () => getV2OverviewSummary(effectiveFilters),
    enabled: !!activeSnapshotId,
  })

  const { data: movYesterday, isLoading: movYLoading, isError: movYErr, refetch: refetchMovY } = useQuery({
    queryKey: ['v2-movements-yesterday', activeSnapshotId, effectiveFilters],
    queryFn: () => getV2OverviewMovements('yesterday', effectiveFilters),
    enabled: !!activeSnapshotId,
  })

  const { data: movLastWeek, isLoading: movLWLoading, isError: movLWErr, refetch: refetchMovLW } = useQuery({
    queryKey: ['v2-movements-lastweek', activeSnapshotId, effectiveFilters],
    queryFn: () => getV2OverviewMovements('last_week', effectiveFilters),
    enabled: !!activeSnapshotId,
  })

  const movements = movCompare === 'yesterday' ? movYesterday : movLastWeek
  const movLoading = movCompare === 'yesterday' ? movYLoading : movLWLoading

  const { data: regional, isLoading: regLoading, isError: regErr, refetch: refetchReg } = useQuery({
    queryKey: ['v2-regional', activeSnapshotId, effectiveFilters],
    queryFn: () => getV2RegionalBreakdown(effectiveFilters),
    enabled: !!activeSnapshotId,
  })

  const isLoading = sumLoading || movYLoading || movLWLoading || regLoading
  const refetchAll = () => { refetchSum(); refetchMovY(); refetchMovLW(); refetchReg() }


  const isError = Boolean(sumErr || movYErr || movLWErr || regErr || summary?.error || movements?.error || regional?.error)
  const errorMessage = (summary?.error || movements?.error || regional?.error) || "Couldn’t load this page. Try again"

  const [showNeedsAttentionDetails, setShowNeedsAttentionDetails] = useState<Record<string, boolean>>({})

  const toggleDetails = (key: string) => {
    setShowNeedsAttentionDetails(prev => ({ ...prev, [key]: !prev[key] }))
  }

  const kamRegionsCount = isKam
    ? (summary?.kam_region_footprint?.portfolio_region_count ?? currentUser?.kam_region_count ?? 1)
    : 99
  const showFullRegional = !isKam || kamRegionsCount >= 2

  const overviewSections = useMemo(() => {
    const sections = [
      { id: 'overview-portfolio', title: 'Portfolio' },
      { id: 'overview-focus-areas', title: 'Focus areas' },
      ...(showFullRegional ? [{ id: 'overview-regional-snapshot', title: 'Regional snapshot' }] : []),
      { id: 'overview-movements', title: 'Lost / Removed' },
    ]
    return sections
  }, [showFullRegional])

  if (snapshots.length === 0 && !isLoading) {
    return <PageNoSnapshotState />
  }

  if (isError) {
    return <PageErrorState message={errorMessage} onRetry={refetchAll} />
  }

  if (!isLoading && (!summary || !summary.total)) {
    return <PageNoSnapshotState />
  }

  const otherCount  = summary?.other_region_count ?? 0
  const cats        = summary?.categories ?? {}
  const standingSlip= summary?.slippage_to_2027 ?? { count: 0, acv: 0 }
  const total       = summary?.total ?? { count: 0, acv: 0 }

  const pos: any[]  = movements?.positive ?? []
  const neg: any[]  = movements?.negative ?? []
  const apv: any[]  = movements?.approval ?? []
  const movSlip     = movements?.slippage_to_2027 ?? { count: 0, acv: 0, deals: [] }
  const slipLater   = movements?.slipped_later_quarter ?? { count: 0, acv: 0, deals: [] }
  const slipEarlier = movements?.slipped_earlier ?? { count: 0, acv: 0, deals: [] }
  const compareDate = movements?.compare_date

  const posTotal = pos.reduce((s: number, r: any) => s + (r.acv ?? 0), 0)
  const negTotal = neg.reduce((s: number, r: any) => s + (r.acv ?? 0), 0)
  const apvTotal = apv.reduce((s: number, r: any) => s + (r.acv ?? 0), 0)

  const propConf   = regional?.proposal_confirmation ?? []
  const propTotals = regional?.proposal_confirmation_totals ?? {}
  const regTrend   = regional?.regional_trend ?? []
  const regTotals  = regional?.regional_trend_totals ?? {}

  const orderRegions = (rows: any[]) => {
    if (!rows || rows.length === 0) return []
    const known = REGION_ORDER.map(r => rows.find((x: any) => x.region === r)).filter(Boolean)
    const knownNames = new Set(REGION_ORDER)
    const otherInRows = rows.filter((x: any) => !knownNames.has(x.region) && x.region !== 'Other / Unmapped' && x.region !== 'Other')
    const unmapped = rows.filter((x: any) => x.region === 'Other / Unmapped' || x.region === 'Other')
    return [...known, ...otherInRows, ...unmapped]
  }

  const propRows  = orderRegions(propConf)
  const trendRows = orderRegions(regTrend)
  const trendFcCols = Object.keys(cats).filter(k => k !== 'total' && k !== 'All' && (cats[k]?.count > 0 || (cats[k]?.acv != null && cats[k]?.acv !== 0)))

  return (
    <div className="space-y-5 pb-10 w-full">
      <SectionNav sections={overviewSections} />

      {/* ── Page header ─────────────────────────────────────────────────────── */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-extrabold text-2xl md:text-3xl tracking-tight text-[var(--text-primary)]">
              Renewals Overview
            </h1>
            <Pill color="teal">{summary?.data_slice || 'Overview'}</Pill>
            {summary?.source_checks && (
              <span
                className={`inline-flex items-center gap-1 text-xs font-bold px-2.5 py-1 rounded-sm border ${
                  summary.source_checks.badge === 'green'
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                    : summary.source_checks.badge === 'red'
                    ? 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30'
                    : 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30'
                }`}
                title={
                  summary.source_checks.failed > 0
                    ? `${summary.source_checks.failed} differences vs Excel summary: Excel summary counted raw rows including removed and reconciliation deals.`
                    : `${summary.source_checks.passed}/${summary.source_checks.total} control checks matched Excel summary sheets`
                }
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                Source check:{' '}
                {summary.source_checks.badge === 'green'
                  ? `yes (${summary.source_checks.passed} checks)`
                  : `${summary.source_checks.failed} differences vs Excel summary`}
              </span>
            )}
          </div>
          {summary?.snapshot_date && (
            <p className="text-xs text-[var(--text-muted)] mt-1">
              Data as of: <strong>{formatDate(summary.snapshot_date)}</strong>
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {prioritizedMeta?.has_file && (
            <button
              type="button"
              id="overview-prioritized-summary-btn"
              onClick={() => {
                const params = new URLSearchParams()
                if (effectiveFilters.as_of) params.set('as_of', effectiveFilters.as_of)
                if (globalFilters.regions?.length === 1) params.set('region', globalFilters.regions[0])
                const qs = params.toString()
                navigate(qs ? `/prioritized-summary?${qs}` : '/prioritized-summary')
              }}
              title="Open Prioritized Summary"
              className="h-9 px-3 rounded-md border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 text-xs font-semibold text-amber-700 dark:text-amber-300 transition-colors inline-flex items-center gap-1.5 focus:outline-none"
            >
              <Star className="w-3.5 h-3.5 text-amber-500 fill-amber-400" />
              Prioritized Summary
            </button>
          )}
          {!isKam && (
            <button
              type="button" onClick={() => navigate('/data-uploads')}
              className="h-9 px-3 rounded-md border border-[var(--border)] bg-teal-500/10 hover:bg-teal-500/20 text-xs font-semibold text-teal-600 dark:text-teal-400 transition-colors inline-flex items-center gap-1.5 focus:outline-none"
              id="overview-upload-data-btn"
            >
              <Upload className="w-3.5 h-3.5" /> Upload Excel
            </button>
          )}
          <button
            type="button" onClick={refetchAll}
            className="h-9 px-3 rounded-md border border-[var(--border)] bg-[var(--bg-card)] hover:bg-[var(--bg-secondary)] text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors inline-flex items-center gap-1.5 focus:outline-none"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin text-teal-500' : ''}`} /> Refresh
          </button>
        </div>
      </div>


      {/* ── SECTION 0 – Regional notice banner ──────────────────────────────── */}
      {otherCount > 0 && (
        <motion.div
          initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }}
          className="flex items-center gap-3 px-4 py-3 rounded-xl border border-amber-400/40 bg-amber-50 dark:bg-amber-900/20 text-amber-800 dark:text-amber-300 text-xs font-medium"
        >
          <AlertTriangle className="w-4 h-4 flex-shrink-0 text-amber-500" />
          <span>
            <strong>{otherCount} deal{otherCount !== 1 ? 's' : ''}</strong> cannot be assigned to a
            canonical region — check <em>revised_sub_region</em> values in source Excel.
          </span>
        </motion.div>
      )}

      {/* ── Excluded types notice ────────────────────────────────────────── */}
      <ExcludedTypesNote
        excluded={summary?.other_types_excluded}
        onViewDeals={() =>
          openDealsQuery(
            `Other Types Excluded (${summary?.other_types_excluded?.count ?? 0} deals · ${acvM(summary?.other_types_excluded?.acv ?? 0)})`,
            { kind: 'other_types' }
          )
        }
      />

      {(!isLoading && (total?.count ?? 0) === 0) && (
        <div className="card p-8 text-center text-sm text-[var(--text-muted)]">
          No deals for this selection
        </div>
      )}

      {/* ── BLOCK 1: Portfolio ─────────────────────────────────────────── */}
      <section id="overview-portfolio" className="space-y-4 scroll-mt-24">
        {/* ── SECTION 1 – Overview Hero Row (Three Equal-Height Cards) ── */}
        <div id="overview-hero" className="scroll-mt-24">
          <CardRow cols="1fr 1fr 1fr" gap="gap-5">
            {/* Zone (a): Total ACV + deals count + deltas */}
            <div className="card p-5 flex flex-col justify-between h-full border border-[var(--border)] shadow-xs">
              <div>
                <div className="flex items-center justify-between mb-2">
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-bold text-[var(--text-secondary)] uppercase tracking-wider">
                      Total {summary?.data_slice ? summary.data_slice.toUpperCase() : 'RENEWAL ACV'} Value
                    </span>
                    <span className="inline-flex items-center justify-center w-4 h-4 rounded-full bg-slate-200 dark:bg-slate-700 text-[10px] font-bold text-slate-600 dark:text-slate-300" title={DEFINITIONS.total_acv}>i</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs sm:text-sm font-semibold px-2.5 py-1 rounded-md bg-teal-500/10 text-teal-700 dark:text-teal-300 border border-teal-500/20">
                      {total.count ?? 0} deals
                    </span>
                    <span className="text-xs sm:text-sm font-medium px-2.5 py-1 rounded-md bg-[var(--bg-secondary)] text-[var(--text-muted)] border border-[var(--border)]">
                      {summary?.data_slice || 'FY2026'}
                    </span>
                  </div>
                </div>

                <div className="my-3">
                  {sumLoading ? (
                    <div className="h-12 w-48 rounded-lg skeleton-shimmer" />
                  ) : (
                    <span
                      className="font-extrabold text-4xl sm:text-5xl text-[var(--text-primary)] tabular-nums cursor-pointer hover:underline tracking-tight block"
                      onClick={() => openDealsQuery(`Total Renewal ${summary?.data_slice || ''} Deals (${total.count ?? 0} deals · ${formatCurrency(total.acv ?? 0)})`, {})}
                      title={`Click to view all ${summary?.data_slice || 'renewal'} deals`}
                    >
                      {acvM(total.acv ?? 0)}
                    </span>
                  )}
                </div>
              </div>

              {/* Bottom two equal mini-boxes filling width */}
              <div className="pt-3 border-t border-[var(--border)] grid grid-cols-2 gap-2.5 w-full">
                {[
                  { label: 'vs yesterday', delta: total.delta_yesterday, kind: 'delta_yesterday', date: summary?.yesterday_date },
                  { label: 'vs last week', delta: total.delta_lastweek, kind: 'delta_lastweek', date: summary?.lastweek_date },
                ].map(({ label, delta, kind, date }) => {
                  const hasBaseline = delta != null && (delta.count != null || delta.acv != null)
                  const acvVal = delta?.acv ?? 0
                  const countVal = delta?.count ?? 0
                  const isAcvNeutral = acvVal === 0
                  const isCountNeutral = countVal === 0

                  const acvColor = isAcvNeutral
                    ? 'text-[var(--text-muted)] font-semibold'
                    : acvVal > 0
                    ? 'text-teal-700 dark:text-teal-300 font-bold'
                    : 'text-rose-600 dark:text-rose-400 font-bold'

                  const countColor = isCountNeutral
                    ? 'text-[var(--text-muted)]'
                    : countVal > 0
                    ? 'text-teal-700 dark:text-teal-300 font-medium'
                    : 'text-rose-600 dark:text-rose-400 font-medium'

                  const acvSign = acvVal > 0 ? '+' : ''
                  const countSign = countVal > 0 ? '+' : ''

                  return (
                    <div
                      key={label}
                      className={`p-3 rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)] flex flex-col justify-between transition-all ${
                        hasBaseline ? 'cursor-pointer hover:border-[var(--brand-teal)]' : 'opacity-60 cursor-default'
                      }`}
                      onClick={() => hasBaseline && openDealsQuery(`Changed deals - Total Renewals ${label}`, { kind })}
                      title={hasBaseline ? `Click to view deals with changes ${label}` : 'No baseline available'}
                    >
                      <span className="text-xs font-semibold uppercase tracking-wider truncate text-[var(--text-muted)]">
                        {label} {date ? `(${formatDate(date).split(',')[0]})` : ''}
                      </span>
                      {hasBaseline ? (
                        <div className="mt-1">
                          <div className={`text-sm sm:text-base font-bold tabular-nums ${acvColor}`}>
                            {isAcvNeutral ? '$0' : `${acvSign}${acvM(acvVal)}`}
                          </div>
                          <div className={`text-xs tabular-nums font-medium mt-0.5 ${countColor}`}>
                            {isCountNeutral ? '0 deals' : `${countSign}${countVal} ${Math.abs(countVal) === 1 ? 'deal' : 'deals'}`}
                          </div>
                        </div>
                      ) : (
                        <span className="text-xs sm:text-sm text-slate-400 dark:text-slate-500 font-normal mt-1">No baseline available</span>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>

            {/* Zone (b): Approval readiness (Replaces duplicate Forecast Mix) */}
            {(() => {
              const totAcv = total.acv || 1
              const approvedAcv = (propConf || []).reduce((acc: number, r: any) => acc + (r.approved_acv || 0), 0)
              const pendingAcv = (propConf || []).reduce((acc: number, r: any) => acc + (r.pending_acv || 0), 0)
              const blankAcv = (propConf || []).reduce((acc: number, r: any) => acc + (r.blank_acv || 0), 0)

              const approvedCount = propTotals.approved_count ?? 0
              const pendingCount = propTotals.pending_count ?? 0
              const blankCount = propTotals.blank_count ?? 0
              const totalCount = approvedCount + pendingCount + blankCount || total.count || 1

              const appPct = total.acv > 0 ? (approvedAcv / totAcv) * 100 : (approvedCount / totalCount) * 100
              const penPct = total.acv > 0 ? (pendingAcv / totAcv) * 100 : (pendingCount / totalCount) * 100
              const blkPct = Math.max(0, 100 - appPct - penPct)

              const sortedByBlank = [...(propConf || [])].sort((a: any, b: any) => (b.blank_acv || 0) - (a.blank_acv || 0))
              const topBlankReg = sortedByBlank[0]

              return (
                <div className="card p-5 flex flex-col justify-between h-full border border-[var(--border)] shadow-xs">
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-sm font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                        Approval Readiness
                      </span>
                      <span className="text-xs sm:text-sm font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 px-2.5 py-1 rounded-md border border-emerald-500/20">
                        {appPct.toFixed(1)}% Approved
                      </span>
                    </div>

                    {/* Stacked bar */}
                    <div className="h-3.5 w-full rounded-full overflow-hidden flex bg-slate-200 dark:bg-slate-700 my-3">
                      {appPct > 0 && (
                        <div
                          style={{ width: `${appPct}%`, backgroundColor: CONCEPT_COLORS.approved.hex }}
                          className="h-full transition-all hover:opacity-85 cursor-pointer"
                          title={`Approved: ${appPct.toFixed(1)}% (${acvM(approvedAcv)}, ${approvedCount} deals)`}
                          onClick={() => openDealsQuery('Approved Deals', { approval_status: 'Approved' })}
                        />
                      )}
                      {penPct > 0 && (
                        <div
                          style={{ width: `${penPct}%`, backgroundColor: CONCEPT_COLORS.pending.hex }}
                          className="h-full transition-all hover:opacity-85 cursor-pointer"
                          title={`Pending Approval: ${penPct.toFixed(1)}% (${acvM(pendingAcv)}, ${pendingCount} deals)`}
                          onClick={() => openDealsQuery('Pending Approval Deals', { approval_status: 'Pending Approval' })}
                        />
                      )}
                      {blkPct > 0 && (
                        <div
                          style={{ width: `${blkPct}%`, backgroundColor: CONCEPT_COLORS.not_submitted.hex }}
                          className="h-full transition-all hover:opacity-85 cursor-pointer"
                          title={`Not submitted: ${blkPct.toFixed(1)}% (${acvM(blankAcv)}, ${blankCount} deals)`}
                          onClick={() => openDealsQuery('Not submitted Deals', { approval_status: 'Blank' })}
                        />
                      )}
                    </div>

                    {/* Breakdown items */}
                    <div className="space-y-1.5 pt-1">
                      {[
                        { label: 'Approved', acv: approvedAcv, count: approvedCount, pct: appPct, color: CONCEPT_COLORS.approved.hex, query: { approval_status: 'Approved' } },
                        { label: 'Pending Approval', acv: pendingAcv, count: pendingCount, pct: penPct, color: CONCEPT_COLORS.pending.hex, query: { approval_status: 'Pending Approval' } },
                        { label: 'Not submitted', acv: blankAcv, count: blankCount, pct: blkPct, color: CONCEPT_COLORS.not_submitted.hex, query: { approval_status: 'Blank' } },
                      ].map((item) => (
                        <div
                          key={item.label}
                          onClick={() => openDealsQuery(`${item.label} Deals (${item.count} deals · ${acvM(item.acv)})`, item.query)}
                          className="flex items-center justify-between text-xs sm:text-sm cursor-pointer p-1.5 rounded-lg hover:bg-[var(--bg-secondary)] transition-colors"
                        >
                          <div className="flex items-center gap-2">
                            <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: item.color }} />
                            <span className="font-semibold text-[var(--text-primary)]">{item.label}</span>
                            <span className="text-xs text-[var(--text-muted)] tabular-nums">({item.count})</span>
                          </div>
                          <div className="flex items-center gap-3 tabular-nums">
                            <span className="font-bold text-[var(--text-primary)]">{acvM(item.acv)}</span>
                            <span className="text-xs sm:text-sm font-semibold text-[var(--text-muted)] w-12 text-right">{item.pct.toFixed(1)}%</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* One-line insight (replaced by Admin Not Submitted SFDC notice when enabled for non-KAM users) */}
                  <div className="pt-2.5 border-t border-[var(--border)] text-xs sm:text-sm text-[var(--text-secondary)] flex items-center gap-1.5">
                    {!isKam && notSubmittedNotice?.enabled && notSubmittedNotice?.active_text ? (
                      <NotSubmittedNote variant="inline" websiteCount={blankCount} websiteAcv={blankAcv} className="w-full" />
                    ) : (
                      <>
                        <Info className="w-4 h-4 text-[var(--brand-teal)] shrink-0" />
                        <span className="truncate flex-1">
                          {isKam && !showFullRegional ? (
                            blankCount > 0 ? (
                              <>
                                <strong>{blankCount}</strong> {blankCount === 1 ? 'deal' : 'deals'} ({acvM(blankAcv)}) not yet submitted for approval.
                              </>
                            ) : (
                              'All active renewal proposals submitted for review.'
                            )
                          ) : topBlankReg && (topBlankReg.blank_acv || 0) > 0 ? (
                            <>
                              <strong>{topBlankReg.region}</strong> holds largest unsubmitted ACV: <strong>{acvM(topBlankReg.blank_acv)}</strong> ({topBlankReg.blank_count} deals).
                            </>
                          ) : (
                            'All active renewal proposals submitted for review.'
                          )}
                        </span>
                        {/* Replaced "Add Not Submitted Note" text button with compact admin pencil icon:
                        {!isKam && <NotSubmittedNote showAdminWhenDisabled className="shrink-0" />} */}
                        {!isKam && <NotSubmittedNoteEditIcon websiteCount={blankCount} websiteAcv={blankAcv} className="shrink-0" />}
                      </>
                    )}
                  </div>
                </div>
              )
            })()}

            {/* Zone (c): Key stats 2x2 grid */}
            {(() => {
              const sortedRegions = (regTrend || []).slice().sort((a: any, b: any) => (b.total_acv || 0) - (a.total_acv || 0))
              const topRegion = sortedRegions[0]
              const topRegionShare = total.acv > 0 && topRegion ? ((topRegion.total_acv / total.acv) * 100).toFixed(1) + '%' : ''
              const largestDeal = summary?.needs_attention?.items?.find((i: any) => i.opportunity_name && i.acv)
              const covDeltaY = summary?.coverage?.delta_yesterday_pp

              // Days to period end calculation
              let daysToPeriodEnd: number | null = null
              let periodLabel = 'quarter'
              const snapDateStr = summary?.snapshot_date || activeSnapshot?.snapshot_date
              if (snapDateStr) {
                const d = new Date(snapDateStr.length === 10 ? snapDateStr + 'T00:00:00' : snapDateStr)
                if (!isNaN(d.getTime())) {
                  const qIdx = Math.floor(d.getMonth() / 3)
                  const qEndMonth = (qIdx + 1) * 3 - 1
                  const qEndDate = new Date(d.getFullYear(), qEndMonth + 1, 0, 23, 59, 59)
                  daysToPeriodEnd = Math.max(0, Math.ceil((qEndDate.getTime() - d.getTime()) / (1000 * 60 * 60 * 24)))
                  periodLabel = `Q${qIdx + 1}`
                }
              }

              return (
                <div className="card p-5 flex flex-col justify-between h-full border border-[var(--border)] shadow-xs">
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <span className="text-sm font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                        Key Performance Stats
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 text-xs sm:text-sm">
                      {/* 1. Commit Coverage */}
                      <div
                        className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border)] cursor-pointer hover:border-[var(--brand-teal)] transition-all flex flex-col justify-between min-h-[85px]"
                        onClick={() => {
                          const cov = summary?.coverage
                          cov && openDealsQuery(
                            `Coverage Deals (Commit + Best Case) · ${formatNumber(cov.count)} deals · ${formatCurrency(cov.acv)}`,
                            { kind: 'coverage' }
                          )
                        }}
                        title="Click to view Commit + Best Case deals"
                      >
                        <div className="text-xs text-[var(--text-muted)] font-semibold uppercase tracking-wider truncate">Commit Coverage</div>
                        <div className="text-xl font-bold text-blue-600 dark:text-blue-400 tabular-nums">
                          {summary?.coverage?.pct != null ? `${Number(summary.coverage.pct).toFixed(1)}%` : '—'}
                        </div>
                        <div className="text-xs tabular-nums text-[var(--text-muted)] truncate">
                          {covDeltaY != null ? (
                            <span className={covDeltaY > 0 ? 'text-teal-700 dark:text-teal-300 font-semibold' : covDeltaY < 0 ? 'text-rose-600 dark:text-rose-400 font-semibold' : 'text-amber-600 dark:text-amber-400 font-semibold'}>
                              {covDeltaY > 0 ? '↑ +' : covDeltaY < 0 ? '↓ ' : '→ '}
                              {Number(covDeltaY).toFixed(1)} pts vs yday
                            </span>
                          ) : 'Commit + Best Case'}
                        </div>
                      </div>

                      {/* 2. Days to Period End */}
                      <div
                        className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border)] cursor-default transition-all flex flex-col justify-between min-h-[85px]"
                        title={`Days remaining to ${periodLabel} period close`}
                      >
                        <div className="text-xs text-[var(--text-muted)] font-semibold uppercase tracking-wider truncate">Days to Period End</div>
                        <div className="text-xl font-bold text-[var(--brand-teal)] tabular-nums">
                          {daysToPeriodEnd != null ? `${daysToPeriodEnd} days` : '—'}
                        </div>
                        <div className="text-xs text-[var(--text-muted)] tabular-nums truncate">
                          {periodLabel} period end
                        </div>
                      </div>

                      {/* 3. Largest Region (or Top Country for single-region KAM) */}
                      {isKam && !showFullRegional ? (() => {
                        const topCountry = summary?.kam_region_footprint?.countries?.[0]
                        const topCountryShare = total.acv > 0 && topCountry ? ((topCountry.acv / total.acv) * 100).toFixed(1) + '%' : ''
                        const topCountryRegion = topCountry?.region || summary?.kam_region_footprint?.regions?.[0]?.region || summary?.kam_region_footprint?.portfolio_regions?.[0]
                        return (
                          <div
                            role={topCountry ? 'button' : undefined}
                            tabIndex={topCountry ? 0 : undefined}
                            onClick={() => topCountry && openDealsQuery(
                              `${topCountry.country} Deals (${topCountry.count} ${topCountry.count === 1 ? 'deal' : 'deals'} · ${acvM(topCountry.acv)})`,
                              { ...(topCountryRegion ? { region: topCountryRegion } : {}), country: topCountry.country }
                            )}
                            onKeyDown={(e) => {
                              if (topCountry && (e.key === 'Enter' || e.key === ' ')) {
                                e.preventDefault()
                                openDealsQuery(
                                  `${topCountry.country} Deals (${topCountry.count} ${topCountry.count === 1 ? 'deal' : 'deals'} · ${acvM(topCountry.acv)})`,
                                  { ...(topCountryRegion ? { region: topCountryRegion } : {}), country: topCountry.country }
                                )
                              }
                            }}
                            className={`p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border)] flex flex-col justify-between min-h-[85px] transition-all ${
                              topCountry ? 'cursor-pointer hover:border-[var(--brand-teal)]' : ''
                            }`}
                            title={topCountry ? `${topCountry.country}: ${topCountry.count} deals · ${acvM(topCountry.acv)} — click to view deals` : undefined}
                          >
                            <div className="text-xs text-[var(--text-muted)] font-semibold uppercase tracking-wider truncate">Top Country</div>
                            <div className="text-base font-bold text-[var(--text-primary)] truncate" title={topCountry?.country}>
                              {topCountry?.country || '—'}
                            </div>
                            <div className="text-xs text-[var(--text-muted)] tabular-nums truncate">
                              {topCountry ? `${acvM(topCountry.acv)} (${topCountryShare || `${topCountry.count}d`})` : '—'}
                            </div>
                          </div>
                        )
                      })() : (
                        <div
                          className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border)] cursor-pointer hover:border-[var(--brand-teal)] transition-all flex flex-col justify-between min-h-[85px]"
                          onClick={() => topRegion && openDealsQuery(`${topRegion.region} Deals`, { region: topRegion.region })}
                          title={topRegion ? `Click to view ${topRegion.region} deals` : undefined}
                        >
                          <div className="text-xs text-[var(--text-muted)] font-semibold uppercase tracking-wider truncate">Largest Region</div>
                          <div className="text-base font-bold text-[var(--text-primary)] truncate" title={topRegion?.region}>
                            {topRegion?.region || '—'}
                          </div>
                          <div className="text-xs text-[var(--text-muted)] tabular-nums truncate">
                            {topRegion ? `${acvM(topRegion.total_acv)} (${topRegionShare})` : '—'}
                          </div>
                        </div>
                      )}

                      {/* 4. Largest Deal */}
                      <div
                        className="p-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border)] cursor-pointer hover:border-[var(--brand-teal)] transition-all flex flex-col justify-between min-h-[85px]"
                        onClick={() => largestDeal && openDealsQuery(`Largest Deal: ${largestDeal.opportunity_name}`, { deal_ids: largestDeal.opportunity_id_18 })}
                        title={largestDeal ? `${largestDeal.opportunity_name} · ${acvM(largestDeal.acv)}` : undefined}
                      >
                        <div className="text-xs text-[var(--text-muted)] font-semibold uppercase tracking-wider truncate">Largest Deal</div>
                        <div className="text-sm font-bold text-[var(--brand-teal)] truncate" title={largestDeal?.opportunity_name}>
                          {largestDeal?.opportunity_name || '—'}
                        </div>
                        <div className="text-xs text-[var(--text-muted)] tabular-nums truncate">
                          {largestDeal ? acvM(largestDeal.acv) : '—'}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )
            })()}
          </CardRow>
        </div>
      {/* ── SECTION 2 – Forecast Category Group (Data-driven) ──────────────── */}
      {(() => {
        const isFuture = summary?.is_future || summary?.slippage?.is_future
        const yDate = movYesterday?.compare_date || summary?.yesterday_date || summary?.slippage?.yesterday_date
        const lwDate = movLastWeek?.compare_date || summary?.lastweek_date || summary?.slippage?.lastweek_date
        const yDateStr = yDate ? formatDate(yDate) : 'yesterday'
        const lwDateStr = lwDate ? formatDate(lwDate) : 'last week'

        // Helper to render vs yesterday / vs last week boxes with neutral background and polarity text/arrows
        const renderSubBox = (
          label: string,
          delta: { count: number; acv: number } | null | undefined,
          dateLabel: string,
          onBoxClick: () => void,
          drawerTitle: string,
          metricOrPolarity: string = 'good_when_higher'
        ) => {
          if (delta === null || delta === undefined || delta.count === null || isFuture) {
            return (
              <div className="p-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border)] opacity-60 cursor-default">
                <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)] truncate">{label}</div>
                <div className="font-bold text-xs text-slate-400 dark:text-slate-500 tabular-nums mt-0.5">
                  {isFuture ? 'n/a' : 'No baseline available'}
                </div>
              </div>
            )
          }

          const polarity = getMetricPolarity(metricOrPolarity)
          const acvNum = delta.acv || 0
          const cntNum = delta.count || 0
          const dirVal = acvNum !== 0 ? acvNum : cntNum
          const absCount = Math.abs(cntNum)
          const absAcv = Math.abs(acvNum)
          const hasDeals = absCount > 0 || absAcv > 0
          const isLastWeekBox = /last\s*week|7d/i.test(label)

          let acvText = '$0'
          let countText = '0 deals'
          let acvColor = 'text-[var(--text-muted)] font-semibold'
          let countColor = 'text-[var(--text-muted)] font-normal'

          if (hasDeals) {
            acvColor = getDeltaTextColor(acvNum !== 0 ? acvNum : dirVal, polarity)
            countColor = getDeltaTextColor(cntNum !== 0 ? cntNum : dirVal, polarity)

            const acvSign = acvNum > 0 ? '+' : acvNum < 0 ? '-' : ''
            acvText = acvNum === 0 ? '$0' : `${acvSign}${acvM(absAcv)}`

            const cntSign = cntNum > 0 ? '+' : cntNum < 0 ? '-' : ''
            countText = cntNum === 0 ? '0 deals' : `${cntSign}${absCount} ${absCount === 1 ? 'deal' : 'deals'}`
          }

          return (
            <div
              className="p-2.5 rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)] transition-colors cursor-pointer hover:border-[var(--brand-teal)]"
              onClick={() => onBoxClick()}
              title={`Click to view deals changed (${drawerTitle})`}
            >
              <div className="text-xs font-semibold uppercase tracking-wider truncate text-[var(--text-muted)]">{label}</div>
              <div className={`font-bold text-sm sm:text-base tabular-nums mt-0.5 ${acvColor}`}>
                {acvText}
              </div>
              <div className={`text-xs font-medium tabular-nums ${countColor}`}>{countText}</div>
            </div>
          )
        }

        // Data-driven list of forecast categories present in the snapshot (excluding 'Blank' / 'Not yet proposed', 'total', etc.)
        const categoryKeys = Object.keys(cats).filter(
          (k) => k !== 'Blank' && k !== 'Not yet proposed' && k !== 'total' && k !== 'All'
        )

        return (
          <div id="overview-forecast-category" className="scroll-mt-24 space-y-4">
            <SectionHeading
              title="Forecast category"
              subtitle="Closed, Commit, Best Case and Pipeline value for the selected period."
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
              {categoryKeys.map((catKey) => {
                const cat = cats[catKey] ?? { count: 0, acv: 0, delta_yesterday: null, delta_lastweek: null }
                const label = getForecastCategoryLabel(catKey)
                const color = FORECAST_COLORS[catKey] || '#64748b'
                const hasDeals = (cat.count || 0) > 0 || (cat.acv || 0) > 0

                return (
                  <motion.div
                    key={catKey}
                    initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}
                    className="card p-5 flex flex-col justify-between gap-3 transition-all"
                    style={{ borderLeft: `4px solid ${color}` }}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="text-sm font-bold uppercase tracking-wider" style={{ color }}>
                          {label}
                        </span>
                        <Pill color={catKey === 'Closed' ? 'slate' : catKey === 'Commit' ? 'teal' : catKey === 'Best Case' ? 'sky' : 'indigo'}>
                          {`${cat.count ?? 0} deals`}
                        </Pill>
                      </div>
                      <p className="text-xs sm:text-sm text-[var(--text-secondary)] mb-2.5 line-clamp-1" title={`${label} deals in portfolio`}>
                        {catKey === 'Closed' ? 'Closed-won deals' : catKey === 'Commit' ? 'Committed renewal opportunities' : catKey === 'Best Case' ? 'Best case renewal opportunities' : 'Pipeline opportunities'}
                      </p>
                      {sumLoading ? (
                        <div className="h-8 w-28 skeleton-shimmer rounded" />
                      ) : (
                        <div
                          className={`text-3xl font-extrabold text-[var(--text-primary)] tabular-nums ${hasDeals ? 'cursor-pointer hover:underline' : 'cursor-default'}`}
                          onClick={() => hasDeals && openDealsQuery(`${label} Deals (${cat.count} deals · ${acvM(cat.acv)})`, { category: catKey }, { forecast_category: catKey })}
                          title={hasDeals ? `Click to view ${label} deals` : '0 deals'}
                        >
                          {acvM(cat.acv)}
                        </div>
                      )}
                    </div>

                    <div className="pt-3 border-t border-[var(--border)] grid grid-cols-2 gap-2.5">
                      {renderSubBox('vs yesterday', cat.delta_yesterday, yDateStr, () => openDealsQuery(`Changed deals - ${label} vs yesterday`, { category: catKey, kind: 'delta_yesterday' }), `Changed deals - ${label} vs yesterday`, catKey)}
                      {renderSubBox('vs last week', cat.delta_lastweek, lwDateStr, () => openDealsQuery(`Changed deals - ${label} vs last week`, { category: catKey, kind: 'delta_lastweek' }), `Changed deals - ${label} vs last week`, catKey)}
                    </div>
                  </motion.div>
                )
              })}
            </div>

            {/* ── Regional ACV by Forecast Category (moved into Forecast Category section above Focus areas) ── */}
            {showFullRegional && (
            <div id="overview-regional-trend" className="card p-5 flex flex-col justify-between space-y-4 scroll-mt-24 border border-[var(--border)] shadow-xs mt-5">
              <div className="flex flex-wrap items-baseline justify-between gap-3">
                <div>
                  <h2 className="font-bold text-base text-[var(--text-primary)]">Regional ACV by Forecast Category</h2>
                  <p className="text-xs text-[var(--text-muted)] mt-0.5">Value per region and forecast category mix for the selected period.</p>
                </div>
                {(() => {
                  const legendCats = ['Closed', 'Commit', 'Best Case', 'Pipeline'].filter((fc) =>
                    trendFcCols.includes(fc) || trendRows.some((r: any) => (r[fc.toLowerCase().replace(' ', '_') + '_acv'] ?? 0) > 0)
                  )
                  return (
                    <div className="flex flex-wrap items-center gap-3.5 text-xs sm:text-sm">
                      {legendCats.map((fc) => (
                        <div key={fc} className="flex items-center gap-2">
                          <span className="w-3 h-3 rounded-sm shrink-0" style={{ backgroundColor: FORECAST_COLORS[fc] || '#64748B' }} />
                          <span className="font-semibold text-[var(--text-secondary)]">{getForecastCategoryLabel(fc)}</span>
                        </div>
                      ))}
                    </div>
                  )
                })()}
              </div>

              {(() => {
                const stackedCats = ['Closed', 'Commit', 'Best Case', 'Pipeline'].filter((fc) =>
                  trendFcCols.includes(fc) || trendRows.some((r: any) => (r[fc.toLowerCase().replace(' ', '_') + '_acv'] ?? 0) > 0)
                )
                const getRowCatVal = (row: any, fc: string) => Number(row[fc.toLowerCase().replace(' ', '_') + '_acv'] ?? 0)
                const rowTotalsForScale = trendRows.map((row: any) =>
                  stackedCats.reduce((sum, fc) => sum + Math.max(0, getRowCatVal(row, fc)), 0)
                )
                const sharedMaxScale = Math.max(...rowTotalsForScale, 1)
                const numColCount = 1 + Math.max(1, trendFcCols.length)
                const regionColWidthPct = 26
                const numericColWidthPct = (100 - regionColWidthPct) / numColCount

                return (
                  <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] gap-6 items-stretch">
                    {/* Left (~57%): Narrower tight-column table */}
                    <div className="rounded-lg border border-[var(--border)] flex flex-col justify-between overflow-hidden">
                      <table className="data-table w-full table-fixed text-sm" style={{ width: '100%' }}>
                        <colgroup>
                          <col style={{ width: `${regionColWidthPct}%` }} />
                          <col style={{ width: `${numericColWidthPct.toFixed(2)}%` }} />
                          {trendFcCols.map((fc) => (
                            <col key={fc} style={{ width: `${numericColWidthPct.toFixed(2)}%` }} />
                          ))}
                        </colgroup>
                        <thead className="bg-[var(--bg-secondary)]">
                          <tr>
                            <th className="text-left px-3 py-2.5 font-bold text-[var(--text-muted)]">Region</th>
                            <th className="text-center px-2 py-2.5 font-bold text-teal-700 dark:text-teal-400">Total ACV</th>
                            {trendFcCols.map((fc) => (
                              <th key={fc} className="text-center px-2 py-2.5 font-bold" style={{ color: FORECAST_COLORS[fc] }}>
                                {fc === 'Blank' ? 'Deleted / lost' : getForecastCategoryLabel(fc)}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border-subtle)]">
                          {trendRows.map((row: any) => (
                            <tr key={row.region} className="hover:bg-[var(--bg-secondary)] transition-colors">
                              <td className="px-3 py-2.5 text-left font-semibold cursor-pointer hover:underline truncate" title={row.region} onClick={() => openDealsQuery(`${row.region} Deals (${acvM(row.total_acv)})`, { region: row.region }, { sub_region: row.region })}>{row.region}</td>
                              <td className="px-2 py-2.5 text-center font-mono font-bold cursor-pointer hover:underline text-teal-700 dark:text-teal-400" onClick={() => openDealsQuery(`${row.region} Total (${acvM(row.total_acv)})`, { region: row.region }, { sub_region: row.region })}>{acvM(row.total_acv)}</td>
                              {trendFcCols.map((fc) => {
                                const k = fc.toLowerCase().replace(' ', '_') + '_acv'
                                const val = row[k] ?? 0
                                return (
                                  <td
                                    key={fc}
                                    className="px-2 py-2.5 text-center font-mono font-semibold cursor-pointer hover:underline"
                                    style={{ color: FORECAST_COLORS[fc] }}
                                    onClick={() => openDealsQuery(`${row.region} · ${fc === 'Blank' ? 'Deleted / lost' : getForecastCategoryLabel(fc)} (${acvM(val)})`, { region: row.region, category: fc }, { sub_region: row.region, forecast_category: fc })}
                                  >
                                    {acvM(val)}
                                  </td>
                                )
                              })}
                            </tr>
                          ))}
                          <tr className="bg-[var(--bg-secondary)] font-bold border-t-2 border-[var(--border)] total-row">
                            <td className="px-3 py-2.5 text-left">Total</td>
                            <td className="px-2 py-2.5 text-center font-mono font-bold cursor-pointer hover:underline text-teal-700 dark:text-teal-400" onClick={() => openDealsQuery(`Total Renewal ACV (${acvM(regTotals.total_acv)})`, {})}>{acvM(regTotals.total_acv)}</td>
                            {trendFcCols.map((fc) => {
                              const k = fc.toLowerCase().replace(' ', '_') + '_acv'
                              const val = regTotals[k] ?? 0
                              return (
                                <td
                                  key={fc}
                                  className="px-2 py-2.5 text-center font-mono font-bold cursor-pointer hover:underline"
                                  style={{ color: FORECAST_COLORS[fc] }}
                                  onClick={() => openDealsQuery(`Total · ${fc === 'Blank' ? 'Deleted / lost' : getForecastCategoryLabel(fc)} (${acvM(val)})`, { category: fc }, { forecast_category: fc })}
                                >
                                  {acvM(val)}
                                </td>
                              )
                            })}
                          </tr>
                        </tbody>
                      </table>
                    </div>

                    {/* Right (~43%): Stacked Horizontal Bars matching region order & shared scale */}
                    <div
                      id="overview-regional-stacked-bars"
                      className="flex flex-col justify-between h-full xl:pl-6 xl:border-l xl:border-[var(--border-subtle)]"
                    >
                      <div className="flex items-center justify-between text-xs font-bold uppercase tracking-wider text-[var(--text-muted)] pb-2 mb-1 border-b border-[var(--border-subtle)] shrink-0">
                        <span>Forecast Mix by Region</span>
                        <span>Scale max {acvM(sharedMaxScale)}</span>
                      </div>
                      <div className="flex-1 flex flex-col justify-evenly gap-2.5 py-1">
                        {trendRows.map((row: any) => {
                          const rowCatTotal = stackedCats.reduce((sum, fc) => sum + Math.max(0, getRowCatVal(row, fc)), 0)
                          return (
                            <div
                              key={row.region}
                              data-region={row.region}
                              data-total-acv={rowCatTotal}
                              className="grid grid-cols-[minmax(108px,140px)_1fr_auto] items-center gap-2.5"
                            >
                              <button
                                type="button"
                                onClick={() => openDealsQuery(`${row.region} Deals (${acvM(row.total_acv)})`, { region: row.region }, { sub_region: row.region })}
                                className="text-left text-xs sm:text-sm font-semibold text-[var(--text-primary)] truncate hover:underline cursor-pointer"
                                title={row.region}
                              >
                                {row.region}
                              </button>

                              <div className="h-7 w-full flex items-center rounded-md overflow-hidden bg-slate-100/80 dark:bg-slate-800/60">
                                {stackedCats.map((fc) => {
                                  const segVal = Math.max(0, getRowCatVal(row, fc))
                                  if (segVal <= 0) return null
                                  const segWidthPct = (segVal / sharedMaxScale) * 100
                                  const showLabel = segWidthPct >= 14
                                  return (
                                    <button
                                      key={fc}
                                      type="button"
                                      data-fc={fc}
                                      data-acv={segVal}
                                      onClick={() => openDealsQuery(`${row.region} · ${getForecastCategoryLabel(fc)} (${acvM(segVal)})`, { region: row.region, category: fc }, { sub_region: row.region, forecast_category: fc })}
                                      style={{
                                        width: `${segWidthPct}%`,
                                        backgroundColor: FORECAST_COLORS[fc] || '#64748B',
                                      }}
                                      title={`${row.region} · ${getForecastCategoryLabel(fc)}: ${acvM(segVal)}`}
                                      className="h-full flex items-center justify-center text-white text-xs font-bold px-1 truncate hover:brightness-110 transition-all cursor-pointer border-r border-white/25 last:border-r-0"
                                    >
                                      {showLabel ? acvM(segVal) : null}
                                    </button>
                                  )
                                })}
                              </div>

                              <span className="text-xs sm:text-sm font-bold text-[var(--text-primary)] tabular-nums text-right w-16 shrink-0">
                                {acvM(rowCatTotal)}
                              </span>
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  </div>
                )
              })()}
            </div>
            )}
          </div>
        )
      })()}
      </section>

      {/* ── BLOCK 2: Needs attention ────────────────────────────────────────── */}
      {(() => {
        const isFuture = summary?.is_future || summary?.slippage?.is_future
        const delRenewals = summary?.delayed_renewals
        const slippageSec = summary?.slippage_section || summary?.slippage
        const delTot = summary?.delayed_renewals_total || delRenewals?.total
        const slipTot = summary?.slippage_total || slippageSec?.total || summary?.slippage?.overall

        const yDate = movYesterday?.compare_date || summary?.yesterday_date || summary?.slippage?.yesterday_date
        const lwDate = movLastWeek?.compare_date || summary?.lastweek_date || summary?.slippage?.lastweek_date
        const yDateStr = yDate ? formatDate(yDate) : 'yesterday'
        const lwDateStr = lwDate ? formatDate(lwDate) : 'last week'

        // Helper to render vs yesterday / vs last week boxes with neutral background and polarity text/arrows
        const renderSubBox = (
          label: string,
          delta: { count: number; acv: number } | null | undefined,
          dateLabel: string,
          onBoxClick: () => void,
          drawerTitle: string,
          metricOrPolarity: string = 'good_when_higher'
        ) => {
          if (delta === null || delta === undefined || delta.count === null || isFuture) {
            return (
              <div className="p-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border)] opacity-60 cursor-default">
                <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)] truncate">{label}</div>
                <div className="font-bold text-xs text-slate-400 dark:text-slate-500 tabular-nums mt-0.5">
                  {isFuture ? 'n/a' : 'No baseline available'}
                </div>
              </div>
            )
          }

          const polarity = getMetricPolarity(metricOrPolarity)
          const acvNum = delta.acv || 0
          const cntNum = delta.count || 0
          const dirVal = acvNum !== 0 ? acvNum : cntNum
          const absCount = Math.abs(cntNum)
          const absAcv = Math.abs(acvNum)
          const hasDeals = absCount > 0 || absAcv > 0
          const isLastWeekBox = /last\s*week|7d/i.test(label)

          let acvText = '$0'
          let countText = '0 deals'
          let acvColor = 'text-[var(--text-muted)] font-semibold'
          let countColor = 'text-[var(--text-muted)] font-normal'

          if (hasDeals) {
            acvColor = getDeltaTextColor(acvNum !== 0 ? acvNum : dirVal, polarity)
            countColor = getDeltaTextColor(cntNum !== 0 ? cntNum : dirVal, polarity)

            const acvSign = acvNum > 0 ? '+' : acvNum < 0 ? '-' : ''
            acvText = acvNum === 0 ? '$0' : `${acvSign}${acvM(absAcv)}`

            const cntSign = cntNum > 0 ? '+' : cntNum < 0 ? '-' : ''
            countText = cntNum === 0 ? '0 deals' : `${cntSign}${absCount} ${absCount === 1 ? 'deal' : 'deals'}`
          }

          return (
            <div
              className="p-2.5 rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)] transition-colors cursor-pointer hover:border-[var(--brand-teal)]"
              onClick={() => onBoxClick()}
              title={`Click to view deals changed (${drawerTitle})`}
            >
              <div className="text-xs font-semibold uppercase tracking-wider truncate text-[var(--text-muted)]">{label}</div>
              <div className={`font-bold text-sm sm:text-base tabular-nums mt-0.5 ${acvColor}`}>
                {acvText}
              </div>
              <div className={`text-xs font-medium tabular-nums ${countColor}`}>{countText}</div>
            </div>
          )
        }

        const ppData = summary?.proposal_pending
        const ppCnt = ppData?.count ?? 0
        const ppAcv = ppData?.acv ?? 0
        const ppHasDeals = ppCnt > 0 || ppAcv > 0
        const ppMainTitle = `Proposal Pending (${ppCnt} ${ppCnt === 1 ? 'deal' : 'deals'} · ${acvM(ppAcv)})`
        const ppYDelta = ppData?.delta_yesterday
        const ppLWDelta = ppData?.delta_lastweek
        const ppYTitle = 'Changed deals - Proposal Pending vs yesterday'
        const ppLWTitle = 'Changed deals - Proposal Pending vs last week'

        const delCnt = delTot?.count ?? 0
        const delAcv = delTot?.acv ?? 0
        const delIsNA = isFuture || delTot?.count === null
        const delHasDeals = delCnt > 0 || delAcv > 0
        const delMainTitle = `Delayed Renewals (${delCnt} ${delCnt === 1 ? 'deal' : 'deals'} · ${acvM(delAcv)})`
        const delYDelta = delTot?.delayed_vs_yesterday
        const delLWDelta = delTot?.delayed_vs_lastweek
        const delYTitle = 'Changed deals - Delayed Renewals vs yesterday'
        const delLWTitle = 'Changed deals - Delayed Renewals vs last week'
        const delSubtitle = summary?.rules?.delayed_subtitle || 'Service started before this month, not yet closed.'

        const slipCnt = slipTot?.count ?? 0
        const slipAcv = slipTot?.acv ?? 0
        const slipIsNA = isFuture || slipTot?.count === null
        const slipHasDeals = slipCnt > 0 || slipAcv > 0
        const slipMainTitle = `Slippage to 2027 (${slipCnt} ${slipCnt === 1 ? 'deal' : 'deals'} · ${acvM(slipAcv)})`
        const slipYDelta = slipTot?.delayed_vs_yesterday
        const slipLWDelta = slipTot?.delayed_vs_lastweek
        const slipYTitle = 'Changed deals - Slippage to 2027 vs yesterday'
        const slipLWTitle = 'Changed deals - Slippage to 2027 vs last week'
        const slipSubtitle = summary?.slippage?.rule_caption || summary?.rules?.slippage_subtitle || 'Service started in prior or current year, close date in 2027.'

        const j1Data = summary?.jan1_renewals
        const j1Cnt = j1Data?.count ?? 0
        const j1Acv = j1Data?.acv ?? 0
        const j1HasDeals = j1Cnt > 0 || j1Acv > 0
        const j1MainTitle = `Jan 1st Renewals (${j1Cnt} ${j1Cnt === 1 ? 'deal' : 'deals'} · ${acvM(j1Acv)})`
        const j1YDelta = j1Data?.delta_yesterday
        const j1LWDelta = j1Data?.delta_lastweek
        const j1YTitle = 'Changed deals - Jan 1st Renewals vs yesterday'
        const j1LWTitle = 'Changed deals - Jan 1st Renewals vs last week'

        return (
          <section id="overview-focus-areas" className="space-y-4 scroll-mt-24">
            <SectionHeading
              title="Focus areas"
              subtitle="Deals that need follow-up this period"
            />

            {/* 4 equal, compact tiles */}
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4">
              {/* Tile 1: Proposal Pending */}
              <div className="card p-5 flex flex-col gap-3" style={{ borderLeft: '4px solid #6366F1' }}>
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-sm font-bold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider">
                      Proposal Pending
                    </span>
                    <Pill color="indigo"><FileText className="w-3 h-3" />{`${ppCnt} deals`}</Pill>
                  </div>
                  <p className="text-xs sm:text-sm text-[var(--text-secondary)] mb-2.5 line-clamp-1" title="Open renewals with no approval status and no proposal status yet.">
                    Open renewals with no approval status and no proposal status yet.
                  </p>
                  <div
                    className={`text-3xl font-extrabold text-[var(--text-primary)] tabular-nums ${ppHasDeals ? 'cursor-pointer hover:underline' : 'cursor-default'}`}
                    onClick={() => ppHasDeals && openDealsQuery(ppMainTitle, { kind: 'proposal_pending' })}
                    title={ppHasDeals ? 'Click to view proposal pending deals' : '0 deals'}
                  >
                    {acvM(ppAcv)}
                  </div>
                </div>

                <div className="pt-3 border-t border-[var(--border)] grid grid-cols-2 gap-2.5">
                  {renderSubBox('vs yesterday', ppYDelta, yDateStr, () => openDealsQuery(ppYTitle, { kind: 'proposal_pending', compare: 'yesterday' }), ppYTitle, 'Proposal Pending')}
                  {renderSubBox('vs last week', ppLWDelta, lwDateStr, () => openDealsQuery(ppLWTitle, { kind: 'proposal_pending', compare: 'last_week' }), ppLWTitle, 'Proposal Pending')}
                </div>

                {ppData?.top_deal ? (
                  <div
                    className="pt-2.5 border-t border-[var(--border-subtle)] text-xs sm:text-sm text-[var(--text-secondary)] truncate cursor-pointer hover:text-[var(--text-primary)]"
                    onClick={() => ppData.top_deal?.opportunity_id_18 && setSelectedOppId(ppData.top_deal.opportunity_id_18)}
                    title={`Largest deal: ${ppData.top_deal.opportunity_name} (${formatCurrency(ppData.top_deal.acv)})`}
                  >
                    <span className="font-semibold text-[var(--text-secondary)]">Largest:</span> {ppData.top_deal.opportunity_name} · <span className="font-mono font-bold text-[var(--text-primary)]">{acvM(ppData.top_deal.acv)}</span>
                  </div>
                ) : (
                  <div className="pt-2.5 border-t border-[var(--border-subtle)] text-xs sm:text-sm text-[var(--text-muted)] truncate">
                    <span className="font-semibold">Largest:</span> —
                  </div>
                )}
              </div>

              {/* Tile 2: Delayed Renewals */}
              <div className="card p-5 flex flex-col gap-3" style={{ borderLeft: '4px solid #F43F5E' }}>
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="inline-flex items-center gap-1.5 text-sm font-bold text-rose-600 dark:text-rose-400 uppercase tracking-wider">
                      <span>Delayed Renewals</span>
                      {isKam && (
                        <span
                          className="inline-flex items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-help"
                          title="Rule: service started before this month and the deal is not yet closed (includes deals whose close date is still in the future)."
                          aria-label="Delayed renewals rule explanation"
                        >
                          <Info className="w-3.5 h-3.5" />
                        </span>
                      )}
                    </span>
                    <Pill color="rose">{delIsNA ? 'n/a' : `${delCnt} deals`}</Pill>
                  </div>
                  <p className="text-xs sm:text-sm text-[var(--text-secondary)] mb-2.5 line-clamp-1" title={delSubtitle}>
                    {delSubtitle}
                  </p>
                  <div
                    className={`text-3xl font-extrabold text-[var(--text-primary)] tabular-nums ${delHasDeals && !delIsNA ? 'cursor-pointer hover:underline' : 'cursor-default'}`}
                    onClick={() => delHasDeals && !delIsNA && openDealsQuery(delMainTitle, { kind: 'delayed_total' })}
                    title={delHasDeals ? 'Click to view delayed renewal deals' : '0 deals'}
                  >
                    {delIsNA ? 'n/a' : acvM(delAcv)}
                  </div>
                </div>

                <div className="pt-3 border-t border-[var(--border)] grid grid-cols-2 gap-2.5">
                  {renderSubBox('vs yesterday', delYDelta, yDateStr, () => openDealsQuery(delYTitle, { kind: 'delayed_total_delta', compare: 'yesterday' }), delYTitle, 'Delayed')}
                  {renderSubBox('vs last week', delLWDelta, lwDateStr, () => openDealsQuery(delLWTitle, { kind: 'delayed_total_delta', compare: 'last_week' }), delLWTitle, 'Delayed')}
                </div>

                {(() => {
                  const delTop = delRenewals?.top_deal || summary?.top_deals?.[0] || summary?.delayed_renewals?.top_deal
                  if (!delTop) {
                    return (
                      <div className="pt-2.5 border-t border-[var(--border-subtle)] text-xs sm:text-sm text-[var(--text-muted)] truncate">
                        <span className="font-semibold">Largest:</span> —
                      </div>
                    )
                  }
                  return (
                    <div
                      className="pt-2.5 border-t border-[var(--border-subtle)] text-xs sm:text-sm text-[var(--text-secondary)] truncate cursor-pointer hover:text-[var(--text-primary)]"
                      onClick={() => delTop.opportunity_id_18 && setSelectedOppId(delTop.opportunity_id_18)}
                      title={`Largest deal: ${delTop.opportunity_name} (${formatCurrency(delTop.acv || delTop.forecast_acv_amount)})`}
                    >
                      <span className="font-semibold text-[var(--text-secondary)]">Largest:</span> {delTop.opportunity_name} · <span className="font-mono font-bold text-[var(--text-primary)]">{acvM(delTop.acv || delTop.forecast_acv_amount)}</span>
                    </div>
                  )
                })()}

                <button
                  type="button"
                  onClick={() => setShowDelayedDetails(!showDelayedDetails)}
                  className="mt-auto pt-2 border-t border-[var(--border-subtle)] text-xs sm:text-sm font-semibold text-rose-600 dark:text-rose-400 hover:underline flex items-center justify-between w-full"
                >
                  <span>{showDelayedDetails ? 'Hide details' : 'Show details'}</span>
                  <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showDelayedDetails ? 'rotate-180' : ''}`} />
                </button>
              </div>

              {/* Tile 3: Slippage */}
              <div className="card p-5 flex flex-col gap-3" style={{ borderLeft: '4px solid #F59E0B' }}>
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-sm font-bold text-amber-600 dark:text-amber-400 uppercase tracking-wider">
                      Slippage to 2027
                    </span>
                    <Pill color="amber">{slipIsNA ? 'n/a' : `${slipCnt} deals`}</Pill>
                  </div>
                  <p className="text-xs sm:text-sm text-[var(--text-secondary)] mb-2.5 line-clamp-1" title={slipSubtitle}>
                    {slipSubtitle}
                  </p>
                  <div
                    className={`text-3xl font-extrabold text-[var(--text-primary)] tabular-nums ${slipHasDeals && !slipIsNA ? 'cursor-pointer hover:underline' : 'cursor-default'}`}
                    onClick={() => slipHasDeals && !slipIsNA && openDealsQuery(slipMainTitle, { kind: 'slippage_total' })}
                    title={slipHasDeals ? 'Click to view slippage to 2027 deals' : '0 deals'}
                  >
                    {slipIsNA ? 'n/a' : acvM(slipAcv)}
                  </div>
                </div>

                <div className="pt-3 border-t border-[var(--border)] grid grid-cols-2 gap-2.5">
                  {renderSubBox('vs yesterday', slipYDelta, yDateStr, () => openDealsQuery(slipYTitle, { kind: 'slippage_total', compare: 'yesterday' }), slipYTitle, 'Slippage to 2027')}
                  {renderSubBox('vs last week', slipLWDelta, lwDateStr, () => openDealsQuery(slipLWTitle, { kind: 'slippage_total', compare: 'last_week' }), slipLWTitle, 'Slippage to 2027')}
                </div>

                {(() => {
                  const slipTop = summary?.slippage?.top_deal || slippageSec?.top_deal
                  if (!slipTop) {
                    return (
                      <div className="pt-2.5 border-t border-[var(--border-subtle)] text-xs sm:text-sm text-[var(--text-muted)] truncate">
                        <span className="font-semibold">Largest:</span> —
                      </div>
                    )
                  }
                  return (
                    <div
                      className="pt-2.5 border-t border-[var(--border-subtle)] text-xs sm:text-sm text-[var(--text-secondary)] truncate cursor-pointer hover:text-[var(--text-primary)]"
                      onClick={() => slipTop.opportunity_id_18 && setSelectedOppId(slipTop.opportunity_id_18)}
                      title={`Largest deal: ${slipTop.opportunity_name} (${formatCurrency(slipTop.acv || slipTop.forecast_acv_amount)})`}
                    >
                      <span className="font-semibold text-[var(--text-secondary)]">Largest:</span> {slipTop.opportunity_name} · <span className="font-mono font-bold text-[var(--text-primary)]">{acvM(slipTop.acv || slipTop.forecast_acv_amount)}</span>
                    </div>
                  )
                })()}

                <button
                  type="button"
                  onClick={() => setShowSlippageDetails(!showSlippageDetails)}
                  className="mt-auto pt-2 border-t border-[var(--border-subtle)] text-xs sm:text-sm font-semibold text-amber-600 dark:text-amber-400 hover:underline flex items-center justify-between w-full"
                >
                  <span>{showSlippageDetails ? 'Hide details' : 'Show details'}</span>
                  <ChevronDown className={`w-3.5 h-3.5 transition-transform ${showSlippageDetails ? 'rotate-180' : ''}`} />
                </button>
              </div>

              {/* Tile 4: Jan 1st Renewals */}
              <div className="card p-5 flex flex-col gap-3" style={{ borderLeft: '4px solid #0EA5E9' }}>
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="inline-flex items-center gap-1.5 text-sm font-bold text-sky-600 dark:text-sky-400 uppercase tracking-wider">
                      <span>Jan 1st Renewals</span>
                      {isKam && (
                        <span
                          className="inline-flex items-center text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-help"
                          title="These are renewals starting 1 Jan, which may have close dates outside the selected period."
                          aria-label="Jan 1st renewals period explanation"
                        >
                          <Info className="w-3.5 h-3.5" />
                        </span>
                      )}
                    </span>
                    <Pill color="sky"><Calendar className="w-3 h-3" />{`${j1Cnt} deals`}</Pill>
                  </div>
                  <p className="text-xs sm:text-sm text-[var(--text-secondary)] mb-2.5 line-clamp-1" title="Service starts on the upcoming January 1st.">
                    Service starts on the upcoming January 1st.
                  </p>
                  <div
                    className={`text-3xl font-extrabold text-[var(--text-primary)] tabular-nums ${j1HasDeals ? 'cursor-pointer hover:underline' : 'cursor-default'}`}
                    onClick={() => j1HasDeals && openDealsQuery(j1MainTitle, { kind: 'jan1_renewals' })}
                    title={j1HasDeals ? 'Click to view Jan 1st renewals' : '0 deals'}
                  >
                    {acvM(j1Acv)}
                  </div>
                </div>

                <div className="pt-3 border-t border-[var(--border)] grid grid-cols-2 gap-2.5">
                  {renderSubBox('vs yesterday', j1YDelta, yDateStr, () => openDealsQuery(j1YTitle, { kind: 'jan1_renewals', compare: 'yesterday' }), j1YTitle, 'Jan 1st Renewals')}
                  {renderSubBox('vs last week', j1LWDelta, lwDateStr, () => openDealsQuery(j1LWTitle, { kind: 'jan1_renewals', compare: 'last_week' }), j1LWTitle, 'Jan 1st Renewals')}
                </div>

                {j1Data?.top_deal ? (
                  <div
                    className="pt-2.5 border-t border-[var(--border-subtle)] text-xs sm:text-sm text-[var(--text-secondary)] truncate cursor-pointer hover:text-[var(--text-primary)]"
                    onClick={() => j1Data.top_deal?.opportunity_id_18 && setSelectedOppId(j1Data.top_deal.opportunity_id_18)}
                    title={`Largest deal: ${j1Data.top_deal.opportunity_name} (${formatCurrency(j1Data.top_deal.acv)})`}
                  >
                    <span className="font-semibold text-[var(--text-secondary)]">Largest:</span> {j1Data.top_deal.opportunity_name} · <span className="font-mono font-bold text-[var(--text-primary)]">{acvM(j1Data.top_deal.acv)}</span>
                  </div>
                ) : (
                  <div className="pt-2.5 border-t border-[var(--border-subtle)] text-xs sm:text-sm text-[var(--text-muted)] truncate">
                    <span className="font-semibold">Largest:</span> —
                  </div>
                )}
              </div>
            </div>

            {/* Expandable Delayed Breakdown */}
            {showDelayedDetails && (
              <DelayedBreakdown
                delRenewals={delRenewals}
                summary={summary}
                yDateStr={yDateStr}
                lwDateStr={lwDateStr}
                isFuture={isFuture}
                onDealsClick={openDealsQuery}
                onClose={() => setShowDelayedDetails(false)}
              />
            )}

            {/* Expandable Slippage Breakdown */}
            {showSlippageDetails && (
              <SlippageBreakdown
                slippageSec={slippageSec}
                slipTot={slipTot}
                onDealsClick={openDealsQuery}
                onClose={() => setShowSlippageDetails(false)}
              />
            )}
          </section>
        )
      })()}

      {/* ── SECTION: Regional snapshot or single-region KAM Regional footprint card ──────── */}
      {!showFullRegional ? (() => {
        const fp = summary?.kam_region_footprint
        const regNames = (fp?.regions?.length ? fp.regions.map((r: any) => r.region) : fp?.portfolio_regions) || []
        const regionLabel = regNames.length > 0 ? regNames.join(', ') : '—'
        const rawCountries = [...(fp?.countries || [])].sort(
          (a: any, b: any) =>
            (Number(b.acv) || 0) - (Number(a.acv) || 0) ||
            (Number(b.count) || 0) - (Number(a.count) || 0) ||
            String(a.country || '').localeCompare(String(b.country || ''))
        )
        const totalCountryAcv = rawCountries.reduce((acc: number, c: any) => acc + (Number(c.acv) || 0), 0)
        const totalCountryDeals = rawCountries.reduce((acc: number, c: any) => acc + (Number(c.count) || 0), 0)
        const COUNTRY_PALETTE = ['#00A3AD', '#1B365D', '#2563EB', '#D97706', '#6366F1', '#8B5CF6']

        let displayCountries = rawCountries.map((c: any, idx: number) => ({
          ...c,
          color: COUNTRY_PALETTE[idx % COUNTRY_PALETTE.length],
        }))
        if (rawCountries.length > 6) {
          const top5 = rawCountries.slice(0, 5).map((c: any, idx: number) => ({
            ...c,
            color: COUNTRY_PALETTE[idx % COUNTRY_PALETTE.length],
          }))
          const rest = rawCountries.slice(5)
          const otherCount = rest.reduce((acc: number, c: any) => acc + (Number(c.count) || 0), 0)
          const otherAcv = Math.round(rest.reduce((acc: number, c: any) => acc + (Number(c.acv) || 0), 0) * 100) / 100
          displayCountries = [
            ...top5,
            {
              region: regionLabel,
              country: `Other (${rest.length} countries)`,
              countries: rest.map((r: any) => r.country),
              count: otherCount,
              acv: otherAcv,
              color: '#64748B',
              isOther: true,
            },
          ]
        }

        const isSingleCountry = displayCountries.length === 1
        const openRegionDeals = () => openDealsQuery(
          `${regionLabel} Deals (${totalCountryDeals} ${totalCountryDeals === 1 ? 'deal' : 'deals'} · ${acvM(totalCountryAcv)})`,
          { region: regionLabel }
        )
        const openCountryDeals = (c: any) => openDealsQuery(
          `${c.country} Deals (${c.count} ${c.count === 1 ? 'deal' : 'deals'} · ${acvM(c.acv)})`,
          { region: c.region || regionLabel, country: c.isOther ? c.countries : c.country }
        )
        const donutData = displayCountries.map((c: any) => {
          const pct = totalCountryAcv > 0 ? ((Number(c.acv) || 0) / totalCountryAcv) * 100 : (isSingleCountry ? 100 : 0)
          return {
            label: c.country,
            value: Number(c.acv) || 0,
            formattedValue: acvM(c.acv),
            percentage: pct,
            dealsCount: Number(c.count) || 0,
            color: c.color,
            onClick: () => openCountryDeals(c),
          }
        })

        return (
          <section id="overview-regional-footprint" className="scroll-mt-24">
            <div className="card p-5 border border-[var(--border)] shadow-xs flex flex-col justify-between gap-4">
              {/* Card Header matching Overview cards */}
              <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-[var(--border-subtle)]">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-bold text-base text-[var(--text-primary)]">Regional footprint</h2>
                    <button
                      type="button"
                      onClick={openRegionDeals}
                      title={`Click to view ${regionLabel} deals`}
                      className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-teal-500/10 hover:bg-teal-500/20 text-teal-700 dark:text-teal-300 border border-teal-500/20 text-xs font-semibold cursor-pointer transition-colors"
                    >
                      <MapPin className="w-3 h-3 shrink-0" />
                      <span>{regionLabel}</span>
                    </button>
                  </div>
                  <p className="text-xs text-[var(--text-muted)] mt-0.5">
                    Deals and ACV by country for {summary?.data_slice || 'selected period'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={openRegionDeals}
                  title={`Click to view all ${regionLabel} deals`}
                  className="text-xs font-semibold px-2.5 py-1 rounded-md bg-[var(--bg-secondary)] hover:border-[var(--brand-teal)] text-[var(--text-muted)] hover:text-[var(--text-primary)] border border-[var(--border)] tabular-nums shrink-0 cursor-pointer transition-colors"
                >
                  {totalCountryDeals} {totalCountryDeals === 1 ? 'deal' : 'deals'} · {acvM(totalCountryAcv)}
                </button>
              </div>

              {/* Card Body: Left Donut + Right Country Breakdown */}
              {displayCountries.length === 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-[240px_1fr] lg:grid-cols-[280px_1fr] gap-6 items-center py-2">
                  <div className="flex items-center justify-center">
                    <DonutSvg
                      data={[]}
                      total={0}
                      formattedTotal="$0"
                      totalCount={0}
                      hoveredSlice={null}
                      onHoverSlice={() => {}}
                      sizeClass="w-40 h-40 sm:w-44 sm:h-44"
                    />
                  </div>
                  <div className="text-sm text-[var(--text-muted)] px-2">
                    0 deals ($0) in {summary?.data_slice || 'selected period'}.
                  </div>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-[240px_1fr] lg:grid-cols-[280px_1fr] gap-6 items-stretch">
                  {/* Left: Centered & Scaling Donut Chart */}
                  <div className="flex items-center justify-center min-h-[180px] md:pr-4 md:border-r md:border-[var(--border-subtle)]">
                    <DonutSvg
                      data={donutData}
                      total={totalCountryAcv}
                      formattedTotal={acvM(totalCountryAcv)}
                      totalCount={totalCountryDeals}
                      hoveredSlice={hoveredCountryIdx}
                      onHoverSlice={setHoveredCountryIdx}
                      sizeClass="w-40 h-40 sm:w-44 sm:h-44 lg:w-48 lg:h-48"
                    />
                  </div>

                  {/* Right: Country rows evenly spread across card height */}
                  <div className="flex-1 min-w-0 flex flex-col justify-evenly gap-2.5">
                    {displayCountries.map((c: any, idx: number) => {
                      const pct = totalCountryAcv > 0
                        ? ((Number(c.acv) || 0) / totalCountryAcv) * 100
                        : (isSingleCountry ? 100 : 0)
                      const isHovered = hoveredCountryIdx === idx
                      return (
                        <div
                          key={`${c.region}-${c.country}`}
                          role="button"
                          tabIndex={0}
                          onClick={() => openCountryDeals(c)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault()
                              openCountryDeals(c)
                            }
                          }}
                          onMouseEnter={() => setHoveredCountryIdx(idx)}
                          onMouseLeave={() => setHoveredCountryIdx(null)}
                          className={`rounded-lg px-3 py-2 border transition-colors min-w-0 cursor-pointer ${
                            isHovered
                              ? 'bg-[var(--bg-secondary)] border-[var(--brand-teal)]'
                              : 'bg-[var(--bg-secondary)]/45 border-[var(--border-subtle)] hover:bg-[var(--bg-secondary)] hover:border-[var(--brand-teal)]'
                          }`}
                          title={`${c.country}: ${c.count} ${c.count === 1 ? 'deal' : 'deals'} · ${formatCurrency(c.acv)} (${pct.toFixed(1)}%) — click to view deals`}
                        >
                          <div className="flex items-center justify-between gap-3 text-xs sm:text-sm min-w-0">
                            <div className="flex items-center gap-2 min-w-0 flex-1">
                              <span
                                className="w-2.5 h-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: c.color }}
                              />
                              <span className="font-semibold text-[var(--text-primary)] truncate" title={c.country}>
                                {c.country}
                              </span>
                            </div>
                            <div className="flex items-center gap-3 tabular-nums shrink-0">
                              <span className="text-xs text-[var(--text-muted)] font-medium">
                                {c.count} {c.count === 1 ? 'deal' : 'deals'}
                              </span>
                              <span className="font-bold text-[var(--text-primary)] min-w-[64px] text-right">
                                {acvM(c.acv)}
                              </span>
                              <span className="text-xs font-semibold text-[var(--text-secondary)] w-12 text-right">
                                {pct.toFixed(1)}%
                              </span>
                            </div>
                          </div>
                          <div className={`${isSingleCountry ? 'h-2.5 mt-2' : 'h-1.5 mt-1.5'} w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden`}>
                            <div
                              className="h-full rounded-full transition-all duration-300"
                              style={{
                                width: `${Math.min(100, Math.max(pct > 0 ? 2 : 0, pct))}%`,
                                backgroundColor: c.color,
                              }}
                            />
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
          </section>
        )
      })() : (
      <section id="overview-regional-snapshot" className="scroll-mt-24 space-y-4">
        <SectionHeading
          title="Regional snapshot"
          subtitle={`Approval status across regions for ${summary?.data_slice || 'selected period'}`}
          action={
            regional?.total_acv_check_passes != null && (
              <div
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold border ${
                  regional.total_acv_check_passes
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/20'
                    : 'bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-500/20'
                }`}
                title={
                  regional.total_acv_check_passes
                    ? `Regional trend total matches overview renewal ACV (${acvM(regTotals.total_acv)})`
                    : `Regional trend total differs from overview renewal ACV — check for unmapped regions`
                }
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>{regional.total_acv_check_passes ? 'Totals match Overview' : 'Totals differ from Overview'}</span>
              </div>
            )
          }
        />

        {/* ── Approval Status by Region (every figure in its own column, no brackets) ── */}
        <div id="overview-proposal-confirmation" className="card p-5 flex flex-col justify-between space-y-3 scroll-mt-24 border border-[var(--border)] shadow-xs">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="font-bold text-base text-[var(--text-primary)]">Approval Status by Region</h2>
              <p className="text-xs text-[var(--text-muted)] mt-0.5">Deal counts and ACV by approval status across territories.</p>
            </div>
          </div>
          <div className="rounded-lg border border-[var(--border)] overflow-hidden">
            <table className="data-table w-full table-fixed text-sm" style={{ width: '100%' }}>
              <colgroup>
                <col style={{ width: '18%' }} />
                <col style={{ width: '9.5%' }} />
                <col style={{ width: '10.5%' }} />
                <col style={{ width: '10.5%' }} />
                <col style={{ width: '10.5%' }} />
                <col style={{ width: '10.5%' }} />
                <col style={{ width: '10.5%' }} />
                <col style={{ width: '10.5%' }} />
                <col style={{ width: '9.5%' }} />
              </colgroup>
              <thead className="bg-[var(--bg-secondary)]">
                <tr>
                  <th className="text-left px-3 py-2.5 font-bold text-[var(--text-muted)]">Region</th>
                  <th className="text-center px-2 py-2.5 font-bold !text-[#12284C] dark:!text-[#38bdf8]">Total deals</th>
                  <th className="text-center px-2 py-2.5 font-bold !text-emerald-600 dark:!text-emerald-400">Approved (deals)</th>
                  <th className="text-center px-2 py-2.5 font-bold !text-emerald-600 dark:!text-emerald-400">Approved ACV</th>
                  <th className="text-center px-2 py-2.5 font-bold !text-amber-600 dark:!text-amber-400">Pending (deals)</th>
                  <th className="text-center px-2 py-2.5 font-bold !text-amber-600 dark:!text-amber-400">Pending ACV</th>
                  <th className="text-center px-2 py-2.5 font-bold !text-slate-600 dark:!text-slate-400">Not submitted (deals)</th>
                  <th className="text-center px-2 py-2.5 font-bold !text-slate-600 dark:!text-slate-400">Not submitted ACV</th>
                  <th className="text-center px-2 py-2.5 font-bold text-teal-700 dark:text-teal-400">Total ACV</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {propRows.map((row: any) => {
                  const rowTotalDeals = (row.approved_count ?? 0) + (row.pending_count ?? 0) + (row.blank_count ?? 0)
                  return (
                    <tr key={row.region} className="hover:bg-[var(--bg-secondary)] transition-colors">
                      <td className="px-3 py-2.5 text-left font-semibold cursor-pointer hover:underline truncate" title={row.region} onClick={() => openDealsQuery(`${row.region} Deals`, { region: row.region }, { sub_region: row.region })}>{row.region}</td>
                      <td className="px-2 py-2.5 text-center font-mono font-bold cursor-pointer hover:underline !text-[#12284C] dark:!text-[#38bdf8]" onClick={() => openDealsQuery(`${row.region} · All Approvals`, { region: row.region }, { sub_region: row.region })}>
                        {rowTotalDeals}
                      </td>
                      <td className="px-2 py-2.5 text-center font-mono !text-emerald-600 dark:!text-emerald-400 font-bold cursor-pointer hover:underline" onClick={() => openDealsQuery(`${row.region} · Approved Deals`, { region: row.region, approval_status: 'Approved' }, { sub_region: row.region, approval_status: 'Approved' })}>
                        {row.approved_count ?? 0}
                      </td>
                      <td className="px-2 py-2.5 text-center font-mono !text-emerald-600 dark:!text-emerald-400 font-semibold cursor-pointer hover:underline" onClick={() => openDealsQuery(`${row.region} · Approved Deals`, { region: row.region, approval_status: 'Approved' }, { sub_region: row.region, approval_status: 'Approved' })}>
                        {acvM(row.approved_acv ?? 0)}
                      </td>
                      <td className="px-2 py-2.5 text-center font-mono !text-amber-600 dark:!text-amber-400 font-bold cursor-pointer hover:underline" onClick={() => openDealsQuery(`${row.region} · Pending Approval Deals`, { region: row.region, approval_status: 'Pending Approval' }, { sub_region: row.region, approval_status: 'Pending Approval' })}>
                        {row.pending_count ?? 0}
                      </td>
                      <td className="px-2 py-2.5 text-center font-mono !text-amber-600 dark:!text-amber-400 font-semibold cursor-pointer hover:underline" onClick={() => openDealsQuery(`${row.region} · Pending Approval Deals`, { region: row.region, approval_status: 'Pending Approval' }, { sub_region: row.region, approval_status: 'Pending Approval' })}>
                        {acvM(row.pending_acv ?? 0)}
                      </td>
                      <td className="px-2 py-2.5 text-center font-mono !text-slate-600 dark:!text-slate-400 font-bold cursor-pointer hover:underline" onClick={() => openDealsQuery(`${row.region} · Not submitted`, { region: row.region, approval_status: 'Blank' }, { sub_region: row.region, approval_status: 'Blank' })}>
                        {row.blank_count ?? 0}
                      </td>
                      <td className="px-2 py-2.5 text-center font-mono !text-slate-600 dark:!text-slate-400 font-semibold cursor-pointer hover:underline" onClick={() => openDealsQuery(`${row.region} · Not submitted`, { region: row.region, approval_status: 'Blank' }, { sub_region: row.region, approval_status: 'Blank' })}>
                        {acvM(row.blank_acv ?? 0)}
                      </td>
                      <td className="px-2 py-2.5 text-center font-mono font-bold text-teal-700 dark:text-teal-400 cursor-pointer hover:underline" onClick={() => openDealsQuery(`${row.region} Deals (${acvM(row.total_acv)})`, { region: row.region }, { sub_region: row.region })}>
                        {acvM(row.total_acv)}
                      </td>
                    </tr>
                  )
                })}
                <tr className="bg-[var(--bg-secondary)] font-bold border-t-2 border-[var(--border)] total-row">
                  <td className="px-3 py-2.5 text-left">Total</td>
                  <td className="px-2 py-2.5 text-center font-mono font-bold cursor-pointer hover:underline !text-[#12284C] dark:!text-[#38bdf8]" onClick={() => openDealsQuery(`Total Opportunity Approvals (${(propTotals.approved_count ?? 0) + (propTotals.pending_count ?? 0) + (propTotals.blank_count ?? 0)} deals)`, {})}>
                    {(propTotals.approved_count ?? 0) + (propTotals.pending_count ?? 0) + (propTotals.blank_count ?? 0)}
                  </td>
                  <td className="px-2 py-2.5 text-center font-mono !text-emerald-600 dark:!text-emerald-400 font-bold cursor-pointer hover:underline" onClick={() => openDealsQuery(`All Approved Deals (${propTotals.approved_count ?? 0} deals)`, { approval_status: 'Approved' }, { approval_status: 'Approved' })}>
                    {propTotals.approved_count ?? 0}
                  </td>
                  <td className="px-2 py-2.5 text-center font-mono !text-emerald-600 dark:!text-emerald-400 font-bold cursor-pointer hover:underline" onClick={() => openDealsQuery(`All Approved Deals (${propTotals.approved_count ?? 0} deals)`, { approval_status: 'Approved' }, { approval_status: 'Approved' })}>
                    {acvM(propTotals.approved_acv ?? 0)}
                  </td>
                  <td className="px-2 py-2.5 text-center font-mono !text-amber-600 dark:!text-amber-400 font-bold cursor-pointer hover:underline" onClick={() => openDealsQuery(`All Pending Approval Deals (${propTotals.pending_count ?? 0} deals)`, { approval_status: 'Pending Approval' }, { approval_status: 'Pending Approval' })}>
                    {propTotals.pending_count ?? 0}
                  </td>
                  <td className="px-2 py-2.5 text-center font-mono !text-amber-600 dark:!text-amber-400 font-bold cursor-pointer hover:underline" onClick={() => openDealsQuery(`All Pending Approval Deals (${propTotals.pending_count ?? 0} deals)`, { approval_status: 'Pending Approval' }, { approval_status: 'Pending Approval' })}>
                    {acvM(propTotals.pending_acv ?? 0)}
                  </td>
                  <td className="px-2 py-2.5 text-center font-mono !text-slate-600 dark:!text-slate-400 font-bold cursor-pointer hover:underline" onClick={() => openDealsQuery(`All Not submitted Deals (${propTotals.blank_count ?? 0} deals)`, { approval_status: 'Blank' }, { approval_status: 'Blank' })}>
                    {propTotals.blank_count ?? 0}
                  </td>
                  <td className="px-2 py-2.5 text-center font-mono !text-slate-600 dark:!text-slate-400 font-bold cursor-pointer hover:underline" onClick={() => openDealsQuery(`All Not submitted Deals (${propTotals.blank_count ?? 0} deals)`, { approval_status: 'Blank' }, { approval_status: 'Blank' })}>
                    {acvM(propTotals.blank_acv ?? 0)}
                  </td>
                  <td className="px-2 py-2.5 text-center font-mono font-bold text-teal-700 dark:text-teal-400 cursor-pointer hover:underline" onClick={() => openDealsQuery(`Total Renewal ACV (${acvM(propTotals.total_acv)})`, {})}>
                    {acvM(propTotals.total_acv)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          {!isKam && (
            <NotSubmittedNote
              variant="banner"
              websiteCount={propTotals.blank_count ?? 0}
              websiteAcv={propTotals.blank_acv ?? 0}
              className="mt-3"
            />
          )}
        </div>
      </section>
      )}

      {/* ── BLOCK AT VERY END: Compact Lost / Removed strip ───────────────────── */}
      <section id="overview-movements" className="scroll-mt-24">
        {(() => {
          const lostData = summary?.lost_card || summary?.lost || summary?.slippage?.categories?.lost
          const cnt = lostData?.count ?? 0
          const acvVal = lostData?.acv ?? 0
          const isNA = summary?.is_future || lostData?.count === null
          const hasDeals = cnt > 0 || acvVal > 0
          const mainTitle = `Lost / Removed (${cnt} ${cnt === 1 ? 'deal' : 'deals'} · ${acvM(acvVal)})`

          const yDelta = lostData?.delayed_vs_yesterday
          const lwDelta = lostData?.delayed_vs_lastweek
          const yCnt = Math.abs(yDelta?.count || 0)
          const yAcv = Math.abs(yDelta?.acv || 0)
          const lwCnt = Math.abs(lwDelta?.count || 0)
          const lwAcv = Math.abs(lwDelta?.acv || 0)

          const yTitle = 'Changed deals - Lost / Removed vs yesterday'
          const lwTitle = 'Changed deals - Lost / Removed vs last week'

          const yDate = movYesterday?.compare_date || summary?.yesterday_date
          const lwDate = movLastWeek?.compare_date || summary?.lastweek_date
          const yDateStr = yDate ? formatDate(yDate) : 'yesterday'
          const lwDateStr = lwDate ? formatDate(lwDate) : 'last week'

          const renderCompactDelta = (
            label: string,
            delta: { count: number; acv: number } | null | undefined,
            dateLabel: string,
            onBoxClick: () => void,
            drawerTitle: string
          ) => {
            if (delta === null || delta === undefined || isNA) {
              return (
                <div className="inline-flex items-baseline gap-1.5 text-xs text-[var(--text-muted)] cursor-default">
                  <span>{label}</span>
                  <span className="tabular-nums">{isNA ? 'n/a' : 'No baseline available'}</span>
                </div>
              )
            }
            const acvNum = delta.acv || 0
            const cntNum = delta.count || 0
            const dirVal = acvNum !== 0 ? acvNum : cntNum
            const hasDelta = Math.abs(cntNum) > 0 || Math.abs(acvNum) > 0
            const arrow = dirVal > 0 ? '↑' : dirVal < 0 ? '↓' : '→'
            const acvSign = acvNum > 0 ? '+' : acvNum < 0 ? '-' : ''
            const cntSign = cntNum > 0 ? '+' : cntNum < 0 ? '-' : ''
            const formattedVal = `${acvSign}${acvM(Math.abs(acvNum))}`
            const formattedCnt = `${cntSign}${Math.abs(cntNum)}`

            /* Old filled pill delta chip commented out in favor of minimal inline text item:
            const chipTheme = !hasDelta
              ? 'bg-amber-500/10 border-amber-500/25 text-amber-800 dark:text-amber-300 cursor-default opacity-80'
              : dirVal > 0
                ? 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300 cursor-pointer hover:border-rose-500/60 shadow-2xs'
                : 'bg-teal-500/10 border-teal-500/30 text-teal-700 dark:text-teal-300 cursor-pointer hover:border-teal-500/60 shadow-2xs'
            */
            const valueColorClass =
              dirVal > 0
                ? 'text-rose-600 dark:text-rose-400'
                : dirVal < 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-slate-500 dark:text-slate-400'

            return (
              <button
                type="button"
                disabled={!delta}
                onClick={() => delta && onBoxClick()}
                title={hasDelta ? `Click to view deals changed (${drawerTitle})` : `No deals changed ${dateLabel}`}
                className="inline-flex items-baseline gap-1.5 text-xs bg-transparent border-0 p-0 cursor-pointer hover:underline transition-colors"
              >
                <span className="text-[var(--text-muted)]">{label}</span>
                <span className={`font-normal tabular-nums inline-flex items-center gap-0.5 ${valueColorClass}`}>
                  <span className="text-[10px]" aria-hidden="true">{arrow}</span>
                  <span>{formattedVal}</span>
                </span>
                <span className="text-[var(--text-muted)] font-normal tabular-nums">({formattedCnt})</span>
              </button>
            )
          }

          return (
            <div className="card px-4 py-2.5" style={{ borderLeft: '4px solid #64748B' }}>
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 min-w-0">
                  <span className="w-2 h-2 rounded-full bg-slate-500 shrink-0" />
                  <h3 className="text-sm font-bold text-[var(--text-primary)] uppercase tracking-wider">
                    Lost / Removed
                  </h3>
                  <span className="text-xs text-[var(--text-muted)] hidden md:inline">
                    Deleted or lost since baseline (outside Delayed & Slippage)
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-3 ml-auto">
                  <button
                    type="button"
                    disabled={!hasDeals || isNA}
                    onClick={() => hasDeals && !isNA && openDealsQuery(mainTitle, { kind: 'lost', compare: 'period_start' })}
                    title={hasDeals ? 'Click to view lost/removed deals' : '0 deals'}
                    className={`inline-flex items-baseline gap-2 ${hasDeals && !isNA ? 'cursor-pointer hover:underline' : 'cursor-not-allowed opacity-75'}`}
                  >
                    <span className="text-base sm:text-lg font-extrabold text-[var(--text-primary)] tabular-nums">
                      {isNA ? 'n/a' : acvM(acvVal)}
                    </span>
                    <Pill color="slate">{isNA ? 'n/a' : `${cnt} ${cnt === 1 ? 'deal' : 'deals'}`}</Pill>
                  </button>

                  <div className="flex flex-wrap items-center gap-2.5">
                    {renderCompactDelta('vs yday', yDelta, yDateStr, () => openDealsQuery(yTitle, { kind: 'lost', compare: 'yesterday' }), yTitle)}
                    <span className="h-3.5 w-px bg-[var(--border)] shrink-0" aria-hidden="true" />
                    {renderCompactDelta('vs 7d', lwDelta, lwDateStr, () => openDealsQuery(lwTitle, { kind: 'lost', compare: 'last_week' }), lwTitle)}
                  </div>
                </div>
              </div>
            </div>
          )
        })()}
      </section>

      {/* Deal modal */}
      {modal && (
        <DealListModal
          key={modal.title}
          title={modal.title}
          deals={(modal.deals || []).map((d: any) => ({
            ...d,
            owner: d.opportunity_owner || d.owner,
            stage: d.stage_number || d.stage,
          }))}
          initialFilters={modalInitialFilters}
          deltaGroups={modal.deltaGroups}
          /* Keep DealListModal open behind OpportunityDrawer so Back/Close returns to deal list */
          /* onSelectOpp={(id) => { setModal(null); setSelectedOppId(id) }} */
          onSelectOpp={(id) => setSelectedOppId(id)}
          onClose={() => { setModal(null); setModalInitialFilters(undefined) }}
        />
      )}


      {/* Opportunity drawer fallback when rendered outside <Shell /> (e.g. unit tests) */}
      {!insideShell && <OpportunityDrawer oppId={selectedOppId} onClose={closeOppDrawer} />}
    </div>
  )
}
