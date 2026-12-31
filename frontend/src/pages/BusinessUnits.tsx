import React, { useState, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  Building2,
  Search,
  ArrowRight,
  TrendingUp,
  TrendingDown,
  Layers,
  ChevronRight,
  Sparkles,
  Calendar,
  DollarSign,
  CheckCircle2,
  AlertCircle
} from 'lucide-react'
import { useAppStore } from '@/store/appStore'
import { useAuthStore } from '@/store/authStore'
import { useIsInsideShell, useUrlDealState } from '@/hooks/useDealUrlState'
import api, { buildFilterParams } from '@/api/client'
import { formatACV, formatCount, formatCurrency, formatSignedACV, formatSignedCount, getForecastCategoryLabel } from '@/utils/format'
import Card from '@/components/ui/Card'
import { Skeleton } from '@/components/ui/Skeleton'
import { PageNoSnapshotState } from '@/components/ui/PageNoSnapshotState'
import { PageErrorState } from '@/components/ui/PageErrorState'
import DealListModal from '@/components/common/DealListModal'
import OpportunityDrawer from '@/components/overview/OpportunityDrawer'
import CompactGrid from '@/components/common/CompactGrid'
import MetricToggle from '@/components/common/MetricToggle'
import SummaryLine from '@/components/common/SummaryLine'
import ErrorBoundary from '@/components/common/ErrorBoundary'
import SectionNav from '@/components/common/SectionNav'
import ExcludedTypesNote from '@/components/common/ExcludedTypesNote'
import Tile from '@/components/common/Tile'
import CardRow from '@/components/common/CardRow'
import ScrollList from '@/components/common/ScrollList'
import InsightCard from '@/components/common/InsightCard'
import ChartCard from '@/components/common/ChartCard'
import { getBusinessUnitsInsights, getBuTopDealsInsights } from '@/insights/generators'
import { CONCEPT_COLORS } from '@/design/conceptColors'

type MetricMode = 'Amount' | 'Count' | 'Both'

function getCategoryBadgeStyle(cat: string) {
  switch (cat) {
    case 'Closed':
      return 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
    case 'Commit':
      return 'bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20'
    case 'Best Case':
      return 'bg-violet-500/10 text-violet-600 dark:text-violet-400 border border-violet-500/20'
    case 'Pipeline':
      return 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20'
    case 'Blank':
    case 'Not yet proposed':
    default:
      return 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border border-slate-500/20'
  }
}

function BusinessUnitsContent() {
  const { activeSnapshotId, globalFilters, setGlobalFilters } = useAppStore()
  const { currentUser } = useAuthStore()
  const isKam = currentUser?.role === 'kam'
  const metricMode = (useAppStore((s: any) => s.metricMode) || 'Amount') as MetricMode

  const [compare, setCompare] = useState<'yesterday' | 'last_week'>('yesterday')
  const [heatMode, setHeatMode] = useState<'Value' | 'Yesterday' | 'LastWeek'>('Value')

  // Modal state for drill-through
  const [modalOpen, setModalOpen] = useState(false)
  const [modalTitle, setModalTitle] = useState('')
  const [modalFilters, setModalFilters] = useState<{ bu?: string; category?: string; kind?: string }>({})
  const [customDeals, setCustomDeals] = useState<any[] | null>(null)

  // Opportunity Detail drawer
  /* const [selectedOppId, setSelectedOppId] = useState<string | null>(null) */
  const insideShell = useIsInsideShell()
  const { dealId: selectedOppId, openDeal: setSelectedOppId, closeDeal: closeOppDrawer } = useUrlDealState()

  // Top opportunities table filters
  const [topSearch, setTopSearch] = useState('')
  const [topBuFilter, setTopBuFilter] = useState('All')

  // Fetch summary
  const { data: summary, isLoading, error, refetch } = useQuery({
    queryKey: ['v2-bu-summary', activeSnapshotId, compare, globalFilters],
    queryFn: async () => {
      const params = buildFilterParams({
        ...globalFilters,
        as_of: activeSnapshotId ?? undefined,
        compare,
      })
      const res = await api.get('/v2/business-units/summary', { params })
      return res.data
    },
  })

  // Fetch Deals for Modal
  const { data: dealsData, isLoading: isDealsLoading } = useQuery({
    queryKey: ['v2-bu-deals', activeSnapshotId, modalFilters, globalFilters],
    queryFn: async () => {
      const baseParams = buildFilterParams({
        ...globalFilters,
        as_of: activeSnapshotId ?? undefined,
      })
      const res = await api.get('/v2/business-units/deals', {
        params: {
          ...baseParams,
          ...modalFilters,
        }
      })
      return res.data
    },
    enabled: modalOpen
  })

  // Fetch Top Opportunities
  const { data: topOppsData, isLoading: isTopLoading } = useQuery({
    queryKey: ['v2-bu-top', activeSnapshotId, topBuFilter, globalFilters],
    queryFn: async () => {
      const params = buildFilterParams({
        ...globalFilters,
        as_of: activeSnapshotId ?? undefined,
      })
      const res = await api.get('/v2/business-units/top-opportunities', {
        params: {
          ...params,
          bu: topBuFilter === 'All' ? undefined : topBuFilter,
        }
      })
      return res.data
    }
  })

  // Handle drill-through from any cell, row, total, or BU share item
  const handleCellClick = (rowId: string | null, colId: string | null, title: string, kind?: string) => {
    setCustomDeals(null)
    const isRowTotal = !rowId || rowId === 'Total' || rowId === 'All' || rowId === 'Grand Total'
    const isColTotal = !colId || colId === 'Total' || colId === 'All' || colId === 'Grand Total'

    const bu = isRowTotal ? undefined : rowId
    const category = isColTotal ? undefined : colId
    const periodWord = kind === 'delta_yesterday' ? 'yesterday' : kind === 'delta_lastweek' ? 'last week' : null

    let formattedTitle = title
    if (periodWord) {
      const catDisp = category ? (category === 'Blank' ? 'Not yet proposed' : category) : null
      if (!bu && !catDisp) {
        formattedTitle = `Changed deals - All Business Units vs ${periodWord}`
      } else if (bu && !catDisp) {
        formattedTitle = `Changed deals - ${bu} vs ${periodWord}`
      } else if (!bu && catDisp) {
        formattedTitle = `Changed deals - All Business Units · ${catDisp} vs ${periodWord}`
      } else {
        formattedTitle = `Changed deals - ${bu} · ${catDisp} vs ${periodWord}`
      }
    } else if (!bu && !category) {
      formattedTitle = 'All Business Units · All Categories'
    } else if (bu && !category) {
      formattedTitle = `${bu} · All Categories`
    } else if (!bu && category) {
      const catDisp = category === 'Blank' ? 'Not yet proposed' : category
      formattedTitle = `All Business Units · ${catDisp}`
    } else if (bu && category) {
      const catDisp = category === 'Blank' ? 'Not yet proposed' : category
      formattedTitle = `${bu} · ${catDisp}`
    }

    const compParam = kind === 'delta_lastweek' ? 'last_week' : kind === 'delta_yesterday' ? 'yesterday' : undefined
    setModalTitle(formattedTitle)
    setModalFilters({ bu, category, kind, ...(compParam ? { compare: compParam } : {}) })
    setModalOpen(true)
  }

  const handleBuShareClick = (bu: string) => {
    handleCellClick(bu, null, `${bu} · All Categories`)
  }

  const buSections = useMemo(() => {
    const list: { id: string; title: string }[] = []
    if (summary?.total?.count != null) {
      list.push({ id: 'bu-kpi-summary', title: 'KPI Summary' })
    }
    if (summary?.rows && summary.rows.length > 0) {
      list.push({ id: 'bu-heatmap-share', title: 'Heatmap & BU Share' })
      list.push({ id: 'bu-coverage-table', title: 'Portfolio Coverage' })
    }
    if (topOppsData?.deals && topOppsData.deals.length > 0) {
      list.push({ id: 'bu-top-opps', title: 'Top Opportunities' })
    }
    return list
  }, [summary, topOppsData])

  if (!activeSnapshotId) {
    return <PageNoSnapshotState />
  }

  if (error || (summary && summary.error)) {
    return <PageErrorState message={error?.toString() || summary?.error || "Couldn't load this page. Try again"} onRetry={() => refetch()} />
  }

  if (isLoading) {
    return (
      <div className="space-y-6 max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <Skeleton className="h-14 w-full rounded-xl" />
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <Skeleton className="h-28 w-full rounded-xl" />
          <Skeleton className="h-28 w-full rounded-xl" />
          <Skeleton className="h-28 w-full rounded-xl" />
          <Skeleton className="h-28 w-full rounded-xl" />
        </div>
        <Skeleton className="h-80 w-full rounded-xl" />
      </div>
    )
  }

  if (!summary || !summary.total) {
    return <PageNoSnapshotState />
  }

  const { data_slice, total, rows, totals, categories } = summary

  const deltaKey = compare === 'yesterday' ? 'delta_yesterday' : 'delta_lastweek'
  const prevDate = compare === 'yesterday' ? rows[0]?.yesterday_date : rows[0]?.lastweek_date

  // Formatting helpers for deltas (independent +/- signs via shared formatters)
  const fmtD = (val: number, isCount: boolean) => {
    if (!val) return isCount ? '0' : '$0'
    return isCount ? formatSignedCount(val) : formatSignedACV(val)
  }

  const deltaSpan = (d: any, isCount: boolean) => {
    if (!d || d.count == null || d.acv == null) {
      return <span className="text-slate-400 dark:text-slate-500 font-normal text-xs">No baseline available</span>
    }
    const v = isCount ? d.count : d.acv
    if (!v) return <span className="text-[var(--text-muted)]">{isCount ? '0' : '$0'}</span>
    const color = v > 0 ? 'text-teal-700 dark:text-teal-300' : 'text-rose-600 dark:text-rose-400'
    return <span className={`font-mono font-semibold tabular-nums ${color}`}>{fmtD(v, isCount)}</span>
  }

  // Stat metrics
  const sortedRowsByAcv = [...rows].sort((a: any, b: any) => (b.acv || 0) - (a.acv || 0))
  const largestBu = sortedRowsByAcv[0] || null
  const numBUs = rows.length
  const totalCommit = totals?.categories?.['Commit']?.acv || 0
  const commitCov = total.acv > 0 ? ((totalCommit / total.acv) * 100).toFixed(1) : '0.0'
  const largestBuPct = total.acv > 0 && largestBu ? ((largestBu.acv / total.acv) * 100).toFixed(1) : '0.0'

  // Heatmap rows - build categories dynamically from snapshot response, omitting categories with no deals
  const rawCategories = categories && categories.length > 0 ? categories : Object.keys(totals?.categories || {})
  const displayCategories = rawCategories.filter((c: string) => {
    const catTotal = totals?.categories?.[c]
    return catTotal ? (catTotal.count > 0 || (catTotal.acv != null && catTotal.acv !== 0)) : true
  })
  const nonCommitCategories = displayCategories.filter((c: string) => c !== 'Commit')
  const gridRows = rows.map((r: any) => ({
    id: r.bu,
    label: r.bu,
    cells: r.cells || {},
    total: { count: r.count, acv: r.acv }
  }))
  const gridDeltas = {
    category: totals?.categories || {},
    grand: totals?.grand || {},
    rows: Object.fromEntries(rows.map((r: any) => [r.bu, {
      delta_yesterday: r.delta_yesterday,
      delta_lastweek: r.delta_lastweek,
      cells: Object.fromEntries((categories || []).map((c: string) => [c, {
        delta_yesterday: r.cells?.[c]?.delta_yesterday,
        delta_lastweek: r.cells?.[c]?.delta_lastweek,
      }]))
    }]))
  }

  // Filter top opportunities
  const topDeals = topOppsData?.deals || []
  const filteredTopDeals = topDeals.filter((d: any) =>
    d.opportunity_name?.toLowerCase().includes(topSearch.toLowerCase()) ||
    d.account_name?.toLowerCase().includes(topSearch.toLowerCase())
  )

  return (
    <div className="space-y-6 w-full pb-12">
      <SectionNav sections={buSections} />

      {/* 1. Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-2">
        <div className="flex items-center gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[var(--text-primary)]">
                Business Units
              </h1>
              <span className="px-2 py-0.5 rounded-md bg-[var(--bg-secondary)] border border-[var(--border)] text-[var(--text-secondary)] text-xs font-mono font-medium">
                {data_slice}
              </span>
              {/* Source Check Badge (hidden for KAM users) */}
              {!isKam && summary?.source_check && (() => {
                const total = summary.source_check.total_cells_checked || 0
                const diffCount = summary.source_check.diffs?.length || (summary.source_check.status === 'reconciles' ? 0 : 1)
                const passed = Math.max(0, total - diffCount)
                const isAllPassed = summary.source_check.status === 'reconciles' && diffCount === 0
                return (
                  <div
                    className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-xs font-semibold border ${
                      isAllPassed
                        ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                        : 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30'
                    }`}
                    title={
                      isAllPassed
                        ? `${total} of ${total} checks passed against raw snapshot rows`
                        : `Checks failed: ${summary.source_check.diffs?.map((d: any) => `${d.cell}: exp ${JSON.stringify(d.expected)}, got ${JSON.stringify(d.actual)}`).join('; ') || summary.source_check.message}`
                    }
                  >
                    {isAllPassed ? (
                      <>
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        <span>{total} of {total} checks passed</span>
                      </>
                    ) : (
                      <>
                        <AlertCircle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400" />
                        <span>{passed} of {total} checks passed, {diffCount} failed</span>
                      </>
                    )}
                  </div>
                )
              })()}
            </div>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Portfolio distribution, category coverage, and multi-unit performance
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 self-start sm:self-auto">
          {/* Period Scope Toggle */}
          <div className="flex items-center bg-[var(--bg-secondary)] border border-[var(--border)] rounded-lg p-0.5 text-xs">
            <button
              onClick={() => setGlobalFilters({ period: 'current_quarter' })}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                globalFilters?.period !== 'all' && globalFilters?.period !== 'all_periods'
                  ? 'bg-[var(--bg-card)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
              }`}
            >
              Current Quarter
            </button>
            <button
              onClick={() => setGlobalFilters({ period: 'all_periods' })}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                globalFilters?.period === 'all' || globalFilters?.period === 'all_periods'
                  ? 'bg-[var(--bg-card)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
              }`}
            >
              All Periods
            </button>
          </div>

          {/* Compare toggle */}
          <div className="flex items-center bg-[var(--bg-secondary)] border border-[var(--border)] rounded-lg p-0.5 text-xs">
            <button
              onClick={() => setCompare('yesterday')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                compare === 'yesterday'
                  ? 'bg-[var(--bg-card)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
              }`}
            >
              vs Yesterday
            </button>
            <button
              onClick={() => setCompare('last_week')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors ${
                compare === 'last_week'
                  ? 'bg-[var(--bg-card)] text-[var(--text-primary)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-secondary)]'
              }`}
            >
              vs Last Week
            </button>
          </div>

          <MetricToggle />
        </div>
      </div>

      <ExcludedTypesNote
        excluded={summary?.other_types_excluded}
        onViewDeals={() => {
          setModalTitle('Other Types Excluded')
          setModalFilters({ kind: 'other_types' } as any)
          setModalOpen(true)
        }}
      />

      {(!isLoading && (total?.count ?? 0) === 0) && (
        <div className="card p-8 text-center text-sm text-[var(--text-muted)]">
          No deals for this selection
        </div>
      )}

      {/* 2. KPI Strip: 4 equal cards on 12-col grid */}
      {(() => {
        const top3BUs = sortedRowsByAcv.slice(0, 3)
        const top3SumAcv = top3BUs.reduce((sum: number, r: any) => sum + (r.acv || 0), 0)
        const top3Share = total.acv > 0 ? ((top3SumAcv / total.acv) * 100).toFixed(1) : '0.0'
        const top3Summary = top3BUs.map((r: any) => `${r.bu} ${total.acv > 0 ? ((r.acv / total.acv) * 100).toFixed(0) : 0}%`).join(' · ')

        return (
          <div id="bu-kpi-summary" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 scroll-mt-24">
            {/* Card 1: Total Portfolio ACV */}
            <Tile
              tone="total"
              title="Total Portfolio ACV"
              amount={formatACV(total.acv)}
              count={total.count}
              subtitle={data_slice}
              deltaYesterday={totals?.grand?.delta_yesterday ?? null}
              deltaLastWeek={totals?.grand?.delta_lastweek ?? null}
              onDeltaYesterdayClick={() => handleCellClick(null, null, 'Changed deals - Total Portfolio ACV vs yesterday', 'delta_yesterday')}
              onDeltaLastWeekClick={() => handleCellClick(null, null, 'Changed deals - Total Portfolio ACV vs last week', 'delta_lastweek')}
              onClick={() => handleCellClick(null, null, 'All Business Units · All Categories')}
              onDealsClick={() => handleCellClick(null, null, 'All Business Units · All Categories')}
            />

            {/* Card 2: Active Business Units */}
            <Tile
              tone="active_units"
              title="Active Business Units"
              amount={numBUs}
              badge={<span className="text-xs font-medium text-[var(--text-muted)] flex-shrink-0 px-1.5 py-0.5 rounded bg-[var(--bg-secondary)] border border-[var(--border-subtle)]">{numBUs} unit groups</span>}
              subtitle={
                <span title="Deals with several business units are counted as their own group" className="cursor-help">
                  Tracked individually ℹ
                </span>
              }
              footer={
                <div className="space-y-1 text-xs sm:text-sm text-[var(--text-secondary)] pt-1.5 border-t border-[var(--border)]">
                  <div className="truncate" title={`Top: ${top3Summary}`}>
                    <span className="font-semibold text-[var(--text-secondary)]">Top:</span> {top3Summary}
                  </div>
                  <div className="font-semibold text-[var(--text-primary)] font-mono">
                    Share of top 3: {top3Share}%
                  </div>
                </div>
              }
              onClick={() => handleCellClick(null, null, 'All Business Units Deals')}
              onDealsClick={() => handleCellClick(null, null, 'All Business Units Deals')}
            />

            {/* Card 3: Largest Business Unit */}
            <Tile
              tone="largest_bu"
              title="Largest Business Unit"
              amount={largestBu?.bu || '—'}
              badge={<span className="text-xs font-medium text-[var(--text-muted)] flex-shrink-0 px-1.5 py-0.5 rounded bg-[var(--bg-secondary)] border border-[var(--border-subtle)]">{largestBuPct}% of total</span>}
              subtitle={formatACV(largestBu?.acv || 0)}
              deltaYesterday={largestBu?.delta_yesterday ?? null}
              deltaLastWeek={largestBu?.delta_lastweek ?? null}
              onDeltaYesterdayClick={() => largestBu?.bu && handleCellClick(largestBu.bu, null, `Changed deals - ${largestBu.bu} vs yesterday`, 'delta_yesterday')}
              onDeltaLastWeekClick={() => largestBu?.bu && handleCellClick(largestBu.bu, null, `Changed deals - ${largestBu.bu} vs last week`, 'delta_lastweek')}
              onClick={() => largestBu?.bu && handleBuShareClick(largestBu.bu)}
              onDealsClick={() => largestBu?.bu && handleBuShareClick(largestBu.bu)}
            />

            {/* Card 4: Commit Coverage */}
            <Tile
              tone="coverage"
              title="Commit Coverage"
              amount={`${commitCov}%`}
              badge={<span className="text-xs font-medium text-[var(--text-muted)] flex-shrink-0 px-1.5 py-0.5 rounded bg-[var(--bg-secondary)] border border-[var(--border-subtle)]">{formatACV(totalCommit)} Commit</span>}
              subtitle="Commit / Total ACV"
              deltaYesterday={totals?.categories?.['Commit']?.delta_yesterday ?? null}
              deltaLastWeek={totals?.categories?.['Commit']?.delta_lastweek ?? null}
              onDeltaYesterdayClick={() => handleCellClick(null, 'Commit', 'Changed deals - Commit Coverage vs yesterday', 'delta_yesterday')}
              onDeltaLastWeekClick={() => handleCellClick(null, 'Commit', 'Changed deals - Commit Coverage vs last week', 'delta_lastweek')}
              onClick={() => handleCellClick(null, 'Commit', 'All Business Units · Commit Deals')}
              onDealsClick={() => handleCellClick(null, 'Commit', 'All Business Units · Commit Deals')}
            />
          </div>
        )
      })()}

      {/* 3. Equal-Height Grid: Heatmap + BU Signals & Commit Coverage + BU Share Donut */}
      <div id="bu-heatmap-share" className="scroll-mt-24">
        <CardRow cols="minmax(0, 1.35fr) minmax(0, 1fr) minmax(270px, 320px)" gap="gap-6">
          {/* Heatmap Card */}
          <div className="card p-4 sm:p-5 border border-[var(--border)] shadow-xs flex flex-col justify-between h-full w-full max-w-full">
            <div className="flex-1 min-h-0 flex flex-col">
              <h3 className="text-sm font-semibold text-[var(--text-primary)] mb-3 shrink-0">
                BU x Forecast Category Heatmap
              </h3>
              <div className="flex-1 min-h-0 overflow-hidden flex flex-col my-1">
                <CompactGrid
                  title="BU x Forecast Category Heatmap"
                  rowLabelName="Business Unit"
                  columns={displayCategories}
                  columnLabels={{ 'Blank': 'Deleted / lost' }}
                  rows={gridRows}
                  totals={{ category: totals.categories, grand: totals.grand }}
                  deltas={gridDeltas}
                  metricMode={metricMode}
                  onCellClick={handleCellClick}
                  onDeltaClick={(rowId, colId, kind, t) => handleCellClick(rowId, colId, t, kind)}
                  compareDate={prevDate}
                  yesterdayDate={summary.yesterday_date}
                  lastweekDate={summary.lastweek_date}
                  heatMode={heatMode}
                  hideCardWrapper={true}
                  fillHeight={true}
                />
              </div>
            </div>

            {/* Stat strip below the table pinned to bottom */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2.5 mt-auto border-t border-[var(--border-subtle)] text-xs shrink-0">
              <div
                onClick={() => handleCellClick(null, null, 'All Business Units Deals')}
                className="p-2.5 rounded-lg bg-[var(--bg-secondary)]/50 hover:bg-[var(--bg-secondary)] cursor-pointer transition-colors"
                title="Click to view all deals"
              >
                <span className="text-[var(--text-muted)] block text-xs font-semibold uppercase tracking-wider">Business Units</span>
                <span className="font-bold text-sm text-[var(--text-primary)] font-mono">{numBUs} units</span>
              </div>
              <div
                onClick={() => handleCellClick(null, null, 'All Business Units Deals')}
                className="p-2.5 rounded-lg bg-[var(--bg-secondary)]/50 hover:bg-[var(--bg-secondary)] cursor-pointer transition-colors"
                title="Click to view all deals"
              >
                <span className="text-[var(--text-muted)] block text-xs font-semibold uppercase tracking-wider">Total Deals</span>
                <span className="font-bold text-sm text-[var(--text-primary)] font-mono">{formatCount(total.count)} deals</span>
              </div>
              <div
                onClick={() => largestBu?.bu && handleBuShareClick(largestBu.bu)}
                className="p-2.5 rounded-lg bg-[var(--bg-secondary)]/50 hover:bg-[var(--bg-secondary)] cursor-pointer transition-colors"
                title={`Click to view ${largestBu?.bu} deals`}
              >
                <span className="text-[var(--text-muted)] block text-xs font-semibold uppercase tracking-wider">Top BU Share</span>
                <span className="font-bold text-sm text-indigo-600 dark:text-indigo-400 font-mono">{largestBuPct}% ({largestBu?.bu || '—'})</span>
              </div>
              <div
                onClick={() => handleCellClick(null, 'Commit', 'All Business Units · Commit Deals')}
                className="p-2.5 rounded-lg bg-[var(--bg-secondary)]/50 hover:bg-[var(--bg-secondary)] cursor-pointer transition-colors"
                title="Click to view Commit deals"
              >
                <span className="text-[var(--text-muted)] block text-xs font-semibold uppercase tracking-wider">Commit Coverage</span>
                <span className="font-bold text-sm text-blue-600 dark:text-blue-400 font-mono">{commitCov}%</span>
              </div>
            </div>
          </div>

          {/* Middle: BU Signals */}
          <div className="h-full min-w-0 flex flex-col">
            <InsightCard
              title="Business unit signals"
              subtitle="Key signals and commitment trajectory"
              insights={getBusinessUnitsInsights(summary, (title, p) => handleCellClick(p?.bu, p?.category, title))}
              spread={true}
              className="h-full"
            />
          </div>

          {/* Right: Ranked BU Share Donut Chart with scrollable legend */}
          <ChartCard
            type="donut"
            title="BU Share of Total ACV"
            subtitle="Ranked portfolio weight"
            total={total.acv}
            data={sortedRowsByAcv.map((r: any, idx: number) => {
              const pct = total.acv > 0 ? (r.acv / total.acv) * 100 : 0
              const colors = ['#00A3AD', '#1B365D', '#4B6B94', '#2563EB', '#6366F1', '#8B5CF6', '#EC4899', '#F58220', '#10B981', '#64748B']
              return {
                label: r.bu,
                value: r.acv || 0,
                formattedValue: formatACV(r.acv),
                percentage: pct,
                color: colors[idx % colors.length],
                onClick: () => handleBuShareClick(r.bu),
              }
            })}
            className="w-full max-w-[340px] min-w-0"
          />
        </CardRow>
      </div>

      {/* 4. Portfolio Coverage & Movement Table */}
      <div id="bu-coverage-table" className="space-y-4 scroll-mt-24">
        <ChartCard
          type="vertical-bars"
          title="Commit coverage by BU"
          subtitle="Share of total BU ACV in Closed + Commit (full track = 100% of BU)"
          scaleByPercentage={true}
          legend={[
            { label: 'Closed', color: '#059669' },
            { label: 'Commit', color: '#2563EB' },
            { label: 'Other / Open Pipeline', color: '#CBD5E1' },
          ]}
          data={sortedRowsByAcv.slice(0, 8).map((r: any) => {
            const cAcv = r.cells?.['Commit']?.acv || 0
            const cCnt = r.cells?.['Commit']?.count || 0
            const clAcv = r.cells?.['Closed']?.acv || 0
            const clCnt = r.cells?.['Closed']?.count || 0
            const cov = r.acv > 0 ? ((cAcv + clAcv) / r.acv) * 100 : 0
            return {
              label: r.bu,
              value: cAcv + clAcv,
              formattedValue: `${cov.toFixed(1)}%`,
              percentage: cov,
              sublabel: r.count ? `All ${formatCount(r.count)} ${r.count === 1 ? 'deal' : 'deals'}` : undefined,
              dealsCount: r.count,
              color: '#2563EB',
              onClick: () => handleBuShareClick(r.bu),
              series: [
                {
                  name: 'Closed',
                  value: clAcv,
                  count: clCnt,
                  formattedValue: formatACV(clAcv),
                  color: '#059669',
                  onClick: () => handleCellClick(r.bu, 'Closed', `${r.bu} · Closed Deals`),
                },
                {
                  name: 'Commit',
                  value: cAcv,
                  count: cCnt,
                  formattedValue: formatACV(cAcv),
                  color: '#2563EB',
                  onClick: () => handleCellClick(r.bu, 'Commit', `${r.bu} · Commit Deals`),
                },
              ],
            }
          })}
          className="min-h-[240px]"
        />

        <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-xl shadow-xs overflow-hidden">
        <div className="p-4 border-b border-[var(--border)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              Portfolio Coverage & Movement by Business Unit
            </h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">
              Category commitments, pipeline reserves, and delta trajectory per unit
            </p>
          </div>
          <div className="text-xs text-[var(--text-muted)] flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-indigo-500"></span>
            <span>Click any row to view deals</span>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="data-table w-full table-fixed text-xs sm:text-sm text-left" style={{ width: '100%' }}>
            <colgroup>
              <col style={{ width: '19%' }} />
              <col style={{ width: `${((100 - 19 - 7 - 8) / (2 + nonCommitCategories.length + 2)).toFixed(2)}%` }} />
              <col style={{ width: '7%' }} />
              <col style={{ width: `${((100 - 19 - 7 - 8) / (2 + nonCommitCategories.length + 2)).toFixed(2)}%` }} />
              <col style={{ width: '8%' }} />
              {nonCommitCategories.map((c: string) => (
                <col key={c} style={{ width: `${((100 - 19 - 7 - 8) / (2 + nonCommitCategories.length + 2)).toFixed(2)}%` }} />
              ))}
              <col style={{ width: `${((100 - 19 - 7 - 8) / (2 + nonCommitCategories.length + 2)).toFixed(2)}%` }} />
              <col style={{ width: `${((100 - 19 - 7 - 8) / (2 + nonCommitCategories.length + 2)).toFixed(2)}%` }} />
            </colgroup>
            <thead className="bg-[var(--bg-secondary)] text-[var(--text-muted)] border-b border-[var(--border)] sticky top-0 z-10">
              <tr>
                <th className="py-2.5 px-3 text-left font-semibold border-r border-[var(--border)]">Business Unit</th>
                <th className="py-2.5 px-2 font-semibold text-center">Total ACV</th>
                <th className="py-2.5 px-2 font-semibold text-center">% Share</th>
                <th className="py-2.5 px-2 font-semibold text-center">Commit ACV</th>
                <th className="py-2.5 px-2 font-semibold text-center">Commit Cov %</th>
                {nonCommitCategories.map((c: string) => (
                  <th key={c} className="py-2.5 px-2 font-semibold text-center whitespace-normal leading-tight">
                    {c === 'Blank' ? 'Deleted / lost' : c}
                  </th>
                ))}
                <th className="py-2.5 px-2 font-semibold text-center">Δ vs YDay</th>
                <th className="py-2.5 px-2 font-semibold text-center">Δ vs 7d</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {sortedRowsByAcv.map((r: any) => {
                const sharePct = total.acv > 0 ? (r.acv / total.acv) * 100 : 0
                const commitAcv = r.cells?.['Commit']?.acv || 0
                const commitCovPct = r.acv > 0 ? (commitAcv / r.acv) * 100 : 0

                return (
                  <tr
                    key={r.bu}
                    onClick={() => handleCellClick(r.bu, null, `${r.bu} · All Categories`)}
                    className="hover:bg-[var(--bg-muted)]/60 cursor-pointer transition-colors group"
                  >
                    <td className="py-2.5 px-3 text-left font-semibold text-[var(--text-primary)] group-hover:text-indigo-600 dark:group-hover:text-indigo-400 border-r border-[var(--border)] truncate" title={r.bu}>
                      {r.bu}
                    </td>
                    <td className="py-2.5 px-2 text-center font-mono font-bold tabular-nums text-[var(--text-primary)]">
                      {formatCurrency(r.acv)}
                    </td>
                    <td className="py-2.5 px-2 text-center font-mono tabular-nums text-[var(--text-secondary)]">
                      {sharePct.toFixed(1)}%
                    </td>
                    <td
                      onClick={(e) => {
                        e.stopPropagation()
                        handleCellClick(r.bu, 'Commit', `${r.bu} · Commit Deals`)
                      }}
                      className="py-2.5 px-2 text-center font-mono tabular-nums text-sky-600 dark:text-sky-400 font-semibold hover:underline cursor-pointer"
                      title={`View ${r.bu} Commit deals`}
                    >
                      {formatCurrency(commitAcv)}
                    </td>
                    <td className="py-2.5 px-2 text-center font-mono tabular-nums text-[var(--text-secondary)]">
                      <span className={`inline-block px-1.5 py-0.5 rounded text-xs ${
                        commitCovPct >= 50
                          ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 font-semibold'
                          : 'text-[var(--text-secondary)]'
                      }`}>
                        {commitCovPct.toFixed(1)}%
                      </span>
                    </td>
                    {nonCommitCategories.map((c: string) => (
                      <td
                        key={c}
                        onClick={(e) => {
                          e.stopPropagation()
                          handleCellClick(r.bu, c, `${r.bu} · ${c} Deals`)
                        }}
                        className="py-2.5 px-2 text-center font-mono tabular-nums text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:underline cursor-pointer"
                        title={`View ${r.bu} ${c} deals`}
                      >
                        {formatCurrency(r.cells?.[c]?.acv || 0)}
                      </td>
                    ))}
                    <td
                      onClick={(e) => {
                        e.stopPropagation()
                        if (r.delta_yesterday && r.delta_yesterday.count != null) {
                          handleCellClick(r.bu, null, `Changed deals - ${r.bu} vs yesterday`, 'delta_yesterday')
                        }
                      }}
                      className={`py-2.5 px-2 text-center font-mono tabular-nums ${r.delta_yesterday && r.delta_yesterday.count != null ? 'hover:underline cursor-pointer' : 'cursor-default'}`}
                      title={r.delta_yesterday && r.delta_yesterday.count != null ? `View ${r.bu} deals changed vs yesterday` : 'No baseline available'}
                    >
                      {deltaSpan(r.delta_yesterday, false)}
                    </td>
                    <td
                      onClick={(e) => {
                        e.stopPropagation()
                        if (r.delta_lastweek && r.delta_lastweek.count != null) {
                          handleCellClick(r.bu, null, `Changed deals - ${r.bu} vs last week`, 'delta_lastweek')
                        }
                      }}
                      className={`py-2.5 px-2 text-center font-mono tabular-nums ${r.delta_lastweek && r.delta_lastweek.count != null ? 'hover:underline cursor-pointer' : 'cursor-default'}`}
                      title={r.delta_lastweek && r.delta_lastweek.count != null ? `View ${r.bu} deals changed vs last week` : 'No baseline available'}
                    >
                      {deltaSpan(r.delta_lastweek, false)}
                    </td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot className="bg-[var(--bg-secondary)] border-t-2 border-[var(--border)] font-bold">
              <tr
                onClick={() => handleCellClick(null, null, 'All Business Units · All Categories')}
                className="hover:bg-[var(--bg-muted)]/80 cursor-pointer"
              >
                <td className="py-2.5 px-3 text-left font-bold text-[var(--text-primary)] border-r border-[var(--border)]">TOTAL</td>
                <td className="py-2.5 px-2 text-center font-mono font-bold tabular-nums text-[var(--text-primary)]">
                  {formatCurrency(total.acv)}
                </td>
                <td className="py-2.5 px-2 text-center font-mono tabular-nums text-[var(--text-primary)]">
                  100.0%
                </td>
                <td
                  onClick={(e) => {
                    e.stopPropagation()
                    handleCellClick(null, 'Commit', 'All Business Units · Commit Deals')
                  }}
                  className="py-2.5 px-2 text-center font-mono font-bold tabular-nums text-sky-600 dark:text-sky-400 hover:underline cursor-pointer"
                  title="View All Commit deals"
                >
                  {formatCurrency(totalCommit)}
                </td>
                <td className="py-2.5 px-2 text-center font-mono font-bold tabular-nums text-[var(--text-primary)]">
                  {commitCov}%
                </td>
                {nonCommitCategories.map((c: string) => (
                  <td
                    key={c}
                    onClick={(e) => {
                      e.stopPropagation()
                      handleCellClick(null, c, `All Business Units · ${c} Deals`)
                    }}
                    className="py-2.5 px-2 text-center font-mono font-bold tabular-nums text-[var(--text-primary)] hover:underline cursor-pointer"
                    title={`View All ${c} deals`}
                  >
                    {formatCurrency(totals.categories[c]?.acv || 0)}
                  </td>
                ))}
                <td
                  onClick={(e) => {
                    e.stopPropagation()
                    if (totals.grand.delta_yesterday && totals.grand.delta_yesterday.count != null) {
                      handleCellClick(null, null, 'Changed deals - All Business Units vs yesterday', 'delta_yesterday')
                    }
                  }}
                  className={`py-2.5 px-2 text-center font-mono font-bold tabular-nums ${totals.grand.delta_yesterday && totals.grand.delta_yesterday.count != null ? 'hover:underline cursor-pointer' : 'cursor-default'}`}
                  title={totals.grand.delta_yesterday && totals.grand.delta_yesterday.count != null ? 'View All deals changed vs yesterday' : 'No baseline available'}
                >
                  {deltaSpan(totals.grand.delta_yesterday, false)}
                </td>
                <td
                  onClick={(e) => {
                    e.stopPropagation()
                    if (totals.grand.delta_lastweek && totals.grand.delta_lastweek.count != null) {
                      handleCellClick(null, null, 'Changed deals - All Business Units vs last week', 'delta_lastweek')
                    }
                  }}
                  className={`py-2.5 px-2 text-center font-mono font-bold tabular-nums ${totals.grand.delta_lastweek && totals.grand.delta_lastweek.count != null ? 'hover:underline cursor-pointer' : 'cursor-default'}`}
                  title={totals.grand.delta_lastweek && totals.grand.delta_lastweek.count != null ? 'View All deals changed vs last week' : 'No baseline available'}
                >
                  {deltaSpan(totals.grand.delta_lastweek, false)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>

      {/* 5. Top Opportunities Section */}
      <div id="bu-top-opps" className="scroll-mt-24">
        <CardRow cols="minmax(0, 1.45fr) minmax(320px, 1fr)" gap="gap-6">
          {/* Opportunities Table Card (max-content) */}
          <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-xl shadow-xs p-5 flex flex-col justify-between h-full w-full max-w-full">
            <div>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between mb-4 gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                    Top Opportunities by Business Unit
                  </h2>
                  <p className="text-xs text-[var(--text-muted)] mt-0.5">
                    High-value renewals sorted by ACV
                  </p>
                </div>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[var(--text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Search by deal or account..."
                    value={topSearch}
                    onChange={e => setTopSearch(e.target.value)}
                    className="pl-8 pr-3 py-1.5 text-xs bg-[var(--bg-secondary)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-1 focus:ring-indigo-500 w-64"
                  />
                </div>
              </div>

              {/* BU Filter Chips */}
              <div className="flex gap-1.5 overflow-x-auto pb-3 mb-3 scrollbar-thin">
                <button
                  onClick={() => setTopBuFilter('All')}
                  className={`px-3 py-1 text-xs font-medium rounded-lg whitespace-nowrap transition-colors border ${
                    topBuFilter === 'All'
                      ? 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/30'
                      : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] border-[var(--border)] hover:bg-[var(--bg-muted)]'
                  }`}
                >
                  All Units
                </button>
                {rows.map((r: any) => (
                  <button
                    key={r.bu}
                    onClick={() => setTopBuFilter(r.bu)}
                    className={`px-3 py-1 text-xs font-medium rounded-lg whitespace-nowrap transition-colors border ${
                      topBuFilter === r.bu
                        ? 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 border-indigo-500/30'
                        : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] border-[var(--border)] hover:bg-[var(--bg-muted)]'
                    }`}
                  >
                    {r.bu}
                  </button>
                ))}
              </div>

              {/* Opportunities Table */}
              <div className="overflow-hidden rounded-lg border border-[var(--border)]">
                <table className="data-table w-full table-fixed text-left text-xs sm:text-sm" style={{ width: '100%' }}>
                  <colgroup>
                    <col style={{ width: '34%' }} />
                    <col style={{ width: '22%' }} />
                    <col style={{ width: '15%' }} />
                    <col style={{ width: '15%' }} />
                    <col style={{ width: '14%' }} />
                  </colgroup>
                  <thead className="bg-[var(--bg-secondary)] text-[var(--text-muted)] border-b border-[var(--border)] sticky top-0">
                    <tr>
                      <th className="py-2.5 px-3 font-semibold text-left border-r border-[var(--border)]">Opportunity</th>
                      <th className="py-2.5 px-2 font-semibold text-center">Account</th>
                      <th className="py-2.5 px-2 font-semibold text-center">ACV</th>
                      <th className="py-2.5 px-2 font-semibold text-center">Forecast</th>
                      <th className="py-2.5 px-2 font-semibold text-center">Close Date</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border)]">
                    {filteredTopDeals.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-8 text-center text-[var(--text-muted)]">
                          No opportunities found
                        </td>
                      </tr>
                    ) : (
                      filteredTopDeals.map((d: any) => (
                        <tr
                          key={d.opportunity_id_18}
                          onClick={() => setSelectedOppId(d.opportunity_id_18)}
                          className="hover:bg-[var(--bg-muted)]/60 cursor-pointer transition-colors group"
                        >
                          <td className="py-2.5 px-3 text-left font-medium text-[var(--text-primary)] truncate group-hover:text-indigo-600 dark:group-hover:text-indigo-400 border-r border-[var(--border)]" title={d.opportunity_name}>
                            {d.opportunity_name}
                          </td>
                          <td className="py-2.5 px-2 text-center text-[var(--text-secondary)] truncate" title={d.account_name}>{d.account_name}</td>
                          <td className="py-2.5 px-2 text-center font-mono font-bold tabular-nums text-[var(--text-primary)] whitespace-nowrap">
                            {formatCurrency(d.forecast_acv_amount)}
                          </td>
                          <td className="py-2.5 px-2 text-center">
                            <span className={`px-2 py-0.5 rounded text-xs font-medium ${getCategoryBadgeStyle(d.forecast_category)}`}>
                              {d.forecast_category}
                            </span>
                          </td>
                          <td className="py-2.5 px-2 text-center text-[var(--text-muted)] font-mono whitespace-nowrap">
                            {d.close_date ? new Date(d.close_date).toLocaleDateString() : '—'}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Right: Highlights Card + Top deals by category chart (D) */}
          {(() => {
            const deals = filteredTopDeals || []
            const catMap: Record<string, number> = {}
            deals.forEach((d: any) => {
              const c = d.forecast_category || 'Other'
              catMap[c] = (catMap[c] || 0) + (d.forecast_acv_amount || 0)
            })
            const catData = Object.entries(catMap).map(([c, val]) => ({
              label: c,
              value: val,
              formattedValue: formatACV(val),
              color: c === 'Commit' ? '#10B981' : c === 'Best Case' ? '#F59E0B' : '#64748B',
              onClick: () => {
                const catDeals = deals.filter((d: any) => (d.forecast_category || 'Other') === c)
                setModalTitle(`${c} Opportunities · ${topBuFilter === 'All' ? 'All BUs' : topBuFilter}`)
                setCustomDeals(catDeals)
                setModalOpen(true)
              }
            }))

            return (
              <div className="h-full flex flex-col gap-4 min-w-0">
                <InsightCard
                  title="BU opportunity signals"
                  subtitle="Deal concentration and key upside signals"
                  insights={getBuTopDealsInsights(topOppsData?.deals || [], total.acv, (id) => setSelectedOppId(id))}
                  className="shrink-0"
                />
                {catData.length > 0 && (
                  <ChartCard
                    title="Top deals by category"
                    subtitle="ACV distribution among listed opportunities"
                    type="horizontal-bars"
                    data={catData}
                    className="flex-1"
                  />
                )}
              </div>
            )
          })()}
        </CardRow>
      </div>

      {/* 6. Click-Through Deals Slide-Out Drawer */}
      {/* 6. Click-Through Deals Centered Modal */}
      {modalOpen && (
        <DealListModal
          key={`${modalTitle}:${JSON.stringify(modalFilters)}`}
          title={modalTitle}
          isLoading={!customDeals && isDealsLoading}
          deals={(customDeals || dealsData?.deals || []).map((d: any) => ({
            ...d,
            owner: d.opportunity_owner || d.owner,
            stage: d.stage_number || d.stage,
          }))}
          deltaGroups={customDeals ? undefined : dealsData?.delta_groups}
          initialFilters={customDeals ? undefined : {
            business_unit_primary: modalFilters?.kind ? undefined : (modalFilters?.bu || undefined),
            forecast_category: modalFilters?.kind ? undefined : (modalFilters?.category || undefined),
          }}
          onSelectOpp={(id) => {
            setSelectedOppId(id)
          }}
          onClose={() => {
            setModalOpen(false)
            setCustomDeals(null)
          }}
        />
      )}

      {/* Opportunity Detail Drawer */}
      {!insideShell && (
        <OpportunityDrawer
          oppId={selectedOppId}
          onClose={closeOppDrawer}
        />
      )}
    </div>
  )
}

export default function BusinessUnits() {
  return (
    <ErrorBoundary>
      <BusinessUnitsContent />
    </ErrorBoundary>
  )
}
