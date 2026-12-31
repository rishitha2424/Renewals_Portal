import React, { useState } from 'react'
import { clsx } from 'clsx'
import { useQuery } from '@tanstack/react-query'
import { motion } from 'framer-motion'
import { useAppStore } from '@/store/appStore'
import { useAuthStore } from '@/store/authStore'
import { useIsInsideShell } from '@/hooks/useDealUrlState'
import { getApprovalsDistribution, getApprovalsDeals } from '@/api/client'
import { formatCurrency, formatNumber, acvM, formatACV, formatDate, getApprovalStatusLabel, getForecastCategoryLabel } from '@/utils/format'
import { DEFINITIONS } from '@/config/definitions'
import EmptyState from '@/components/ui/EmptyState'
import { PageNoSnapshotState } from '@/components/ui/PageNoSnapshotState'
import Tile from '@/components/common/Tile'
import { PageErrorState } from '@/components/ui/PageErrorState'
import MetricToggle from '@/components/common/MetricToggle'
import CompactGrid from '@/components/common/CompactGrid'
import DealListModal from '@/components/common/DealListModal'
import OpportunityDrawer from '@/components/overview/OpportunityDrawer'
import Card from '@/components/ui/Card'
import SectionNav from '@/components/common/SectionNav'
import SectionHeading from '@/components/common/SectionHeading'
import ExcludedTypesNote from '@/components/common/ExcludedTypesNote'
import CardRow from '@/components/common/CardRow'
import InsightCard from '@/components/common/InsightCard'
import ChartCard from '@/components/common/ChartCard'
import ScrollList from '@/components/common/ScrollList'
import NotSubmittedNote, { NotSubmittedNoteEditIcon, useNotSubmittedNotice } from '@/components/common/NotSubmittedNote'
import { getApprovalsInsights } from '@/insights/generators'

function formatDelta(val: number, isCount: boolean) {
  if (val == null) return null
  const sign = val > 0 ? '+' : ''
  const color = val > 0 ? 'text-emerald-600 dark:text-emerald-400' : val < 0 ? 'text-red-600 dark:text-red-400' : 'text-[var(--text-muted)]'
  const text = isCount ? `${sign}${val}` : `${sign}${acvM(val)}`
  return <span className={color}>{text}</span>
}

function StatChip({ label, data, icon: Icon, metricMode, compareDate, compareSetting, tooltip, pctOfPeriod, tone, footer, titleAction, hasBreakdownRow, onDeltaYesterdayClick, onDeltaLastWeekClick }: any) {
  const isCount = metricMode === 'Count'
  const isBoth = metricMode === 'Both'
  const isAmount = metricMode === 'Amount'

  return (
    <Tile
      tone={tone}
      title={label}
      titleAction={titleAction}
      amount={isBoth || isAmount ? acvM(data.acv) : `${formatNumber(data.count)} deals`}
      count={data.count}
      /* Only reserve a blank placeholder breakdown line when at least one sibling tile has a breakdown row */
      breakdown={data.breakdown_text || (data.approved_2nd_count > 0 ? `incl. ${data.approved_2nd_count} Approved 2nd (${acvM(data.approved_2nd_acv)})` : (hasBreakdownRow ? '\u00A0' : undefined))}
      deltaYesterday={data.delta_yesterday}
      deltaLastWeek={data.delta_lastweek}
      onDeltaYesterdayClick={onDeltaYesterdayClick}
      onDeltaLastWeekClick={onDeltaLastWeekClick}
      subtitle={pctOfPeriod != null ? `${pctOfPeriod.toFixed(1)}% of period ACV` : undefined}
      footer={footer}
      className="h-full"
    />
  )
}

export default function Approvals() {
  const insideShell = useIsInsideShell()
  const { activeSnapshotId, compareSnapshotId, includeDeletedLost, snapshots, metricMode, selectedOppId, setSelectedOppId } = useAppStore()
  const { currentUser } = useAuthStore()
  const isKam = currentUser?.role === 'kam'
  const { data: notSubmittedNotice } = useNotSubmittedNotice()
  const hasSfdcNote = !isKam && Boolean(notSubmittedNotice?.enabled && notSubmittedNotice?.active_text)
  const showApprovalRegions = !isKam || (currentUser?.kam_region_count ?? 0) >= 2
  
  const [modalOpen, setModalOpen] = useState(false)
  const [modalTitle, setModalTitle] = useState('')
  const [modalFilters, setModalFilters] = useState<any>({})
  const [coverageTab, setCoverageTab] = useState<'category' | 'region' | 'bu'>('category')
  const [movementsMode, setMovementsMode] = useState<'yesterday' | 'lastweek'>('yesterday')
  const [commitFilter, setCommitFilter] = useState<'All' | 'Not submitted' | 'Waiting for approval'>('All')
  const [transitionChartType, setTransitionChartType] = useState<'flow' | 'donut'>('flow')

  const activeSnapshot = snapshots.find(s => s.id === activeSnapshotId)
  const compareSnapshot = snapshots.find(s => s.id === compareSnapshotId)

  const effectiveAsOf = activeSnapshot?.snapshot_date || activeSnapshotId || undefined

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['approvals_v2', activeSnapshotId, effectiveAsOf, compareSnapshotId, includeDeletedLost],
    queryFn: async () => {
      if (!activeSnapshotId) return null
      return getApprovalsDistribution(effectiveAsOf, compareSnapshot?.snapshot_date, includeDeletedLost)
    },
    enabled: !!activeSnapshotId,
  })

  const { data: dealsData, isLoading: isDealsLoading } = useQuery({
    queryKey: ['approvals_deals_v2', activeSnapshotId, effectiveAsOf, modalFilters, includeDeletedLost],
    queryFn: () => getApprovalsDeals(
      effectiveAsOf || '', 
      modalFilters.approval_status || undefined, 
      modalFilters.forecast_category || undefined, 
      includeDeletedLost,
      modalFilters.sub_region || undefined,
      modalFilters.business_unit_primary || undefined,
      undefined,
      modalFilters.min_acv,
      modalFilters.max_acv,
      modalFilters.deal_ids,
      modalFilters.kind,
      modalFilters.compare,
      modalFilters.movement_group
    ),
    enabled: modalOpen && !!activeSnapshotId,
  })

  const approvalsSections = React.useMemo(() => {
    const list: { id: string; title: string }[] = []
    if (data?.total?.count != null) {
      list.push({ id: 'approvals-overview', title: 'Approval Overview' })
    }
    if (data?.deal_size_split?.statuses?.length > 0) {
      list.push({ id: 'approvals-deal-size', title: 'Approval by Deal Size' })
    }
    if (data?.approval_coverage) {
      list.push({ id: 'approvals-coverage', title: 'Approval Rate vs Benchmark' })
    }
    if ((data?.commit_not_approved?.count ?? 0) > 0 || (data?.pending_ageing?.count ?? 0) > 0) {
      list.push({ id: 'approvals-commit-risk', title: 'Commit Deals & Ageing' })
    }
    if (data?.approved_trend && data.approved_trend.length > 0) {
      list.push({ id: 'approvals-trend', title: 'Approval Trend' })
    }
    if ((data?.movements_yesterday && data.movements_yesterday.length > 0) || (data?.movements_lastweek && data.movements_lastweek.length > 0) || (data?.movements_custom && data.movements_custom.length > 0)) {
      list.push({ id: 'approvals-movements', title: 'Approval Movements' })
    }
    return list
  }, [data])

  if (!activeSnapshotId || snapshots.length === 0) return <PageNoSnapshotState />
  if (isLoading) return <div className="p-8 text-center text-slate-500 animate-pulse">Loading approval data...</div>
  if (error || data?.error) return <PageErrorState message={(error as any)?.message || data?.error || "Couldn’t load this page. Try again"} onRetry={() => refetch()} />
  if (!data || !data.total) return <PageNoSnapshotState />

  const total = data.total || { count: 0, acv: 0 }
  const statuses = data.statuses || []
  const matrix = data.matrix || {}
  const categories = data.categories || []
  const movements_yesterday = data.movements_yesterday || []
  const movements_lastweek = data.movements_lastweek || []
  const movements_custom = data.movements_custom || []
  const pending_deals = data.pending_deals || []
  const data_slice = data.data_slice || ''
  const data_slice_key = data.data_slice_key || ''
  const yesterday_date = data.yesterday_date
  const lastweek_date = data.lastweek_date

  // New rich sections from backend
  const funnel = data.funnel || []
  const deal_size_split = data.deal_size_split || { threshold_label: '', statuses: [] }
  const approval_coverage = data.approval_coverage || { portfolio_average_pct: 0, by_category: [], by_region: [], by_bu: [] }
  const commit_not_approved = data.commit_not_approved || { count: 0, acv: 0, deals: [] }
  const pending_ageing = data.pending_ageing || { count: 0, acv: 0, deals: [] }
  const approved_trend = data.approved_trend || []
  
  const getStatus = (name: string) => statuses.find((s: any) => s.status === name) || { count: 0, acv: 0, delta_yesterday: {}, delta_lastweek: {}, delta_custom: {} }
  const attachDates = (obj: any) => ({ ...obj, yesterday_date, lastweek_date })

  const handleCellClick = (filters: any, title?: string) => {
    setModalFilters(filters)
    setModalTitle(title || `Deals`)
    setModalOpen(true)
  }

  const colSums = categories.reduce((acc: any, c: string) => {
    acc[c] = { count: 0, acv: 0 }
    Object.values(matrix).forEach((row: any) => {
      acc[c].count += row[c]?.count || 0
      acc[c].acv += row[c]?.acv || 0
    })
    return acc
  }, {})

  const rowsForGrid = Object.entries(matrix).map(([st, cells]: [string, any]) => ({
    id: st,
    label: st,
    cells: cells || {},
    total: getStatus(st)
  }))

  const deltasForGrid = {
    yesterday: {
      rows: statuses.reduce((acc: any, s: any) => ({ ...acc, [s.status]: s.delta_yesterday }), {}),
      grand: total.delta_yesterday
    },
    lastweek: {
      rows: statuses.reduce((acc: any, s: any) => ({ ...acc, [s.status]: s.delta_lastweek }), {}),
      grand: total.delta_lastweek
    },
    custom: {
      rows: statuses.reduce((acc: any, s: any) => ({ ...acc, [s.status]: s.delta_custom }), {}),
      grand: total.delta_custom
    }
  }

  // Donut chart logic
  let cumulativePct = 0
  const donutSegments = statuses.map((r: any) => {
    const pct = total.acv ? (r.acv / total.acv) * 100 : 0
    const startPct = cumulativePct
    cumulativePct += pct
    const color = r.status === 'Approved' ? '#10B981' : r.status === 'Pending Approval' ? '#F59E0B' : r.status === 'Blank' ? '#94A3B8' : '#ef4444'
    return { ...r, pct, startPct, color }
  })

  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      className="space-y-6 pb-20"
    >
      <SectionNav sections={approvalsSections} />

      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-black text-[var(--text-primary)] tracking-tight">Approvals</h1>
          <p className="text-[var(--text-muted)] mt-1 flex items-center gap-2 text-sm font-medium">
            <span className="px-2 py-0.5 rounded-md bg-[var(--bg-secondary)] border border-[var(--border)]">{data_slice}</span>
            {data_slice_key && (
              <span className="px-2 py-0.5 rounded-md bg-[var(--bg-secondary)] border border-[var(--border)]">{data_slice_key}</span>
            )}
            <span>As of {formatDate(activeSnapshot?.snapshot_date)}</span>
          </p>
        </div>
        <MetricToggle />
      </div>

      <ExcludedTypesNote
        excluded={data?.other_types_excluded}
        onViewDeals={() => handleCellClick({ kind: 'other_types' }, 'Other Types Excluded')}
      />

      {(!isLoading && (total?.count ?? 0) === 0) && (
        <div className="card p-8 text-center text-sm text-[var(--text-muted)]">
          No deals for this selection
        </div>
      )}

      {/* 1. Approval overview */}
      <div id="approvals-overview" className="space-y-4 scroll-mt-24">
        <SectionHeading
          title="Approval overview"
          subtitle={`Approved, pending and not submitted deals for ${data_slice} as of ${formatDate(activeSnapshot?.snapshot_date)}`}
          badge={
            data.overview_reconciliation ? (
              <span className={`px-2 py-0.5 rounded text-[11px] font-bold ${
                data.overview_reconciliation.matches
                  ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/20'
                  : 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20'
              }`}>
                {data.overview_reconciliation.matches ? 'Matches Overview' : `Differs from Overview: ${formatCurrency(data.overview_reconciliation.diff_acv || 0)}`}
              </span>
            ) : undefined
          }
        />

        {/* 4 summary tiles: items-stretch equalizes height and keeps inner rows aligned */}
        {/* <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 items-start"> */}
        {(() => {
          const hasAnyBreakdown = ['Approved', 'Pending Approval', 'Blank'].some((st) => {
            const s = getStatus(st)
            return Boolean(s?.breakdown_text) || (s?.approved_2nd_count || 0) > 0
          }) || Boolean(total?.breakdown_text) || (total?.approved_2nd_count || 0) > 0
          return (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 items-stretch">
          <div className="cursor-pointer h-full" onClick={() => handleCellClick({ approval_status: 'Approved' }, 'Approved Deals')}>
            <StatChip
              tone="approved"
              label="Approved"
              data={attachDates(getStatus('Approved'))}
              metricMode={metricMode}
              compareDate={compareSnapshot?.snapshot_date}
              compareSetting={movementsMode}
              tooltip={DEFINITIONS.approvals_approved}
              pctOfPeriod={total.acv ? (getStatus('Approved').acv / total.acv) * 100 : 0}
              hasBreakdownRow={hasAnyBreakdown}
              onDeltaYesterdayClick={() => handleCellClick({ approval_status: 'Approved', kind: 'delta_yesterday', compare: 'yesterday' }, 'Changed deals - Approved vs yesterday')}
              onDeltaLastWeekClick={() => handleCellClick({ approval_status: 'Approved', kind: 'delta_lastweek', compare: 'last_week' }, 'Changed deals - Approved vs last week')}
            />
          </div>
          <div className="cursor-pointer h-full" onClick={() => handleCellClick({ approval_status: 'Pending Approval' }, 'Pending Deals')}>
            <StatChip
              tone="pending"
              label="Pending approval"
              data={attachDates(getStatus('Pending Approval'))}
              metricMode={metricMode}
              compareDate={compareSnapshot?.snapshot_date}
              compareSetting={movementsMode}
              tooltip={DEFINITIONS.approvals_pending}
              pctOfPeriod={total.acv ? (getStatus('Pending Approval').acv / total.acv) * 100 : 0}
              hasBreakdownRow={hasAnyBreakdown}
              onDeltaYesterdayClick={() => handleCellClick({ approval_status: 'Pending Approval', kind: 'delta_yesterday', compare: 'yesterday' }, 'Changed deals - Pending approval vs yesterday')}
              onDeltaLastWeekClick={() => handleCellClick({ approval_status: 'Pending Approval', kind: 'delta_lastweek', compare: 'last_week' }, 'Changed deals - Pending approval vs last week')}
            />
          </div>
          <div className="cursor-pointer h-full" onClick={() => handleCellClick({ approval_status: 'Blank' }, 'Not Submitted Deals')}>
            <StatChip
              tone="not_submitted"
              label="Not submitted"
              titleAction={
                !isKam ? (
                  <NotSubmittedNoteEditIcon
                    websiteCount={getStatus('Blank').count}
                    websiteAcv={getStatus('Blank').acv}
                  />
                ) : undefined
              }
              data={attachDates(getStatus('Blank'))}
              metricMode={metricMode}
              compareDate={compareSnapshot?.snapshot_date}
              compareSetting={movementsMode}
              tooltip={DEFINITIONS.approvals_not_submitted}
              pctOfPeriod={total.acv ? (getStatus('Blank').acv / total.acv) * 100 : 0}
              hasBreakdownRow={hasAnyBreakdown}
              onDeltaYesterdayClick={() => handleCellClick({ approval_status: 'Blank', kind: 'delta_yesterday', compare: 'yesterday' }, 'Changed deals - Not submitted vs yesterday')}
              onDeltaLastWeekClick={() => handleCellClick({ approval_status: 'Blank', kind: 'delta_lastweek', compare: 'last_week' }, 'Changed deals - Not submitted vs last week')}
              footer={
                hasSfdcNote ? (
                  <NotSubmittedNote
                    variant="tile"
                    websiteCount={getStatus('Blank').count}
                    websiteAcv={getStatus('Blank').acv}
                  />
                ) : undefined
              }
            />
          </div>
          <div className="cursor-pointer h-full" onClick={() => handleCellClick({}, 'All Deals')}>
            <StatChip
              tone="total"
              label="Total"
              data={attachDates(total)}
              metricMode={metricMode}
              compareDate={compareSnapshot?.snapshot_date}
              compareSetting={movementsMode}
              tooltip={DEFINITIONS.approvals_total}
              pctOfPeriod={100}
              hasBreakdownRow={hasAnyBreakdown}
              onDeltaYesterdayClick={() => handleCellClick({ kind: 'delta_yesterday', compare: 'yesterday' }, 'Changed deals - Approvals Total vs yesterday')}
              onDeltaLastWeekClick={() => handleCellClick({ kind: 'delta_lastweek', compare: 'last_week' }, 'Changed deals - Approvals Total vs last week')}
            />
          </div>
        </div>
          )
        })()}

        {/* Under tiles: one row */}
        <CardRow template="minmax(260px, 300px) minmax(0, 1.45fr) minmax(0, 1fr)" id="approvals-matrix">
          {/* Left: Donut Chart */}
          <Card className="p-5 flex flex-col justify-between hover:border-[var(--primary)] transition-colors h-full">
            <div className="flex-1 flex flex-col min-h-0">
              <div className="mb-3 pb-2.5 border-b border-[var(--border-subtle)] shrink-0 cursor-pointer" onClick={() => handleCellClick({}, 'All Approvals')}>
                <h2 className="text-sm font-bold uppercase tracking-wider text-[var(--text-primary)]">
                  Approval status mix
                </h2>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  Share of period ACV by approval status
                </p>
              </div>
              <div className="flex-1 min-h-0 flex flex-col justify-between gap-2 pt-1">
                {/* Slightly more compact donut & legend rows so full expanded SFDC note fits cleanly without tall stretch */}
                <div className="flex items-center justify-center py-1">
                  <div className="relative w-36 h-36 xl:w-40 xl:h-40 flex-shrink-0 flex items-center justify-center cursor-pointer" onClick={() => handleCellClick({}, 'All Approvals')}>
                    <svg className="w-full h-full -rotate-90" viewBox="0 0 100 100">
                      <circle cx="50" cy="50" r="40" fill="none" stroke="var(--bg-secondary)" strokeWidth="14" style={{ pointerEvents: 'none' }} />
                      {donutSegments.map((seg: any) => {
                        const circumference = 2 * Math.PI * 40
                        const strokeDasharray = `${(seg.pct / 100) * circumference} ${circumference}`
                        const strokeDashoffset = -((seg.startPct / 100) * circumference)
                        if (seg.pct === 0) return null
                        return (
                          <circle
                            key={seg.status}
                            cx="50" cy="50" r="40"
                            fill="none"
                            stroke={seg.color}
                            strokeWidth="14"
                            strokeDasharray={strokeDasharray}
                            strokeDashoffset={strokeDashoffset}
                            style={{ pointerEvents: 'stroke' }}
                            className="transition-all hover:opacity-80 cursor-pointer"
                            onClick={(e) => { e.stopPropagation(); handleCellClick({ approval_status: seg.status, expectedCount: seg.count }, `${getApprovalStatusLabel(seg.status)} Deals`) }}
                          >
                            <title>
                              {`${getApprovalStatusLabel(seg.status)}: ${seg.pct.toFixed(1)}%`}
                            </title>
                          </circle>
                        )
                      })}
                    </svg>
                    <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-3">
                      <span className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">Total</span>
                      <span className="text-xl font-black text-[var(--text-primary)] font-mono tabular-nums leading-tight mt-0.5" title={formatCurrency(total?.acv ?? 0)}>
                        {acvM(total?.acv ?? 0)}
                      </span>
                      <span className="text-xs sm:text-sm font-semibold text-[var(--text-muted)] font-mono tabular-nums leading-tight mt-0.5">
                        {formatNumber(total?.count ?? 0)} deals
                      </span>
                    </div>
                  </div>
                </div>

                {/* Legend evenly spread without over-stretching card height */}
                <div className="w-full flex flex-col justify-between gap-2 pt-0.5">
                  {donutSegments.map((seg: any) => {
                    const displayStatus = getApprovalStatusLabel(seg.status)
                    const pctOfAcv = seg.pct.toFixed(0)

                    return (
                      <div
                        key={seg.status}
                        className="flex flex-col justify-center gap-0.5 bg-[var(--bg-secondary)] px-3 py-2 rounded-lg border border-[var(--border)] cursor-pointer hover:border-[var(--primary)] transition-colors"
                        onClick={() => handleCellClick({ approval_status: seg.status, expectedCount: seg.count }, `${displayStatus} Deals`)}
                      >
                        <div className="flex items-center justify-between gap-2 w-full">
                          <div className="flex items-center gap-2 font-bold text-sm text-[var(--text-primary)]">
                            <div className="w-3 h-3 rounded-full flex-shrink-0" style={{ backgroundColor: seg.color }}></div>
                            <span>{displayStatus}</span>
                          </div>
                          <span className="text-sm font-extrabold text-[var(--text-primary)] font-mono tabular-nums shrink-0">
                            {pctOfAcv}%
                          </span>
                        </div>
                        <div className="text-xs text-[var(--text-muted)] font-mono tabular-nums pl-5">
                          {acvM(seg.acv)} · {formatNumber(seg.count)} {seg.count === 1 ? 'deal' : 'deals'}
                        </div>
                      </div>
                    )
                  })}
                </div>
                <NotSubmittedNote
                  variant="banner"
                  websiteCount={getStatus('Blank').count}
                  websiteAcv={getStatus('Blank').acv}
                  className="mt-2.5 shrink-0"
                />
              </div>
            </div>
          </Card>

          {/* Middle: Approval status by forecast category */}
          <Card className="p-5 flex flex-col justify-between hover:border-[var(--primary)] transition-colors h-full">
            <div className="flex-1 flex flex-col min-h-0">
              <div className="mb-3 pb-2.5 border-b border-[var(--border-subtle)] shrink-0">
                <h2 className="text-sm font-bold uppercase tracking-wider text-[var(--text-primary)]">
                  Approval status by forecast category
                </h2>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  Matrix of approval states across forecast buckets
                </p>
              </div>
              {/* Removed flex-1 stretching between CompactGrid TOTAL row and bottom KPI boxes; rows grow moderately up to ~56-64px */}
              {/* <div className="flex-1 min-h-0 flex flex-col overflow-hidden my-1"> */}
              <div className="overflow-hidden">
                {(() => {
                  const rawCategories = categories && categories.length > 0 ? categories : Object.keys(colSums || {})
                  const displayCategories = rawCategories.filter((c: string) => {
                    const s = colSums[c]
                    return s ? (s.count > 0 || (s.acv != null && s.acv !== 0)) : true
                  })
                  return (
                    <CompactGrid
                      title="Approval status"
                      hideCardWrapper={true}
                      fillHeight={false}
                      comfortableRows={true}
                      columns={displayCategories}
                      columnLabels={{ 'Blank': 'Deleted / lost' }}
                      rows={rowsForGrid}
                      totals={{ category: colSums, grand: { count: total.count, acv: total.acv } }}
                      deltas={deltasForGrid}
                      metricMode={metricMode}
                      onCellClick={(r, c, title) => handleCellClick({ approval_status: r === 'Total' ? null : r, forecast_category: c === 'Total' ? null : c }, title)}
                      onDeltaClick={(r, c, kind, t) => handleCellClick({
                        approval_status: (r && r !== 'Total') ? r : undefined,
                        forecast_category: (c && c !== 'Total') ? c : undefined,
                        kind,
                        compare: kind === 'delta_lastweek' ? 'last_week' : 'yesterday',
                      }, t)}
                      rowLabelName="Status"
                      compareDate={compareSnapshot?.snapshot_date}
                      yesterdayDate={yesterday_date}
                      lastweekDate={lastweek_date}
                    />
                  )
                })()}
              </div>

              {/* Governance Summary Strip pinned to bottom */}
              <div className="grid grid-cols-2 gap-3 mt-3 pt-3 border-t border-[var(--border-subtle)] text-center shrink-0">
                <div
                  className="flex flex-col items-center justify-center p-3.5 rounded-lg bg-[var(--bg-secondary)]/50 border border-[var(--border-subtle)] cursor-pointer hover:border-emerald-500 transition-colors"
                  onClick={() => handleCellClick({ approval_status: 'Approved' }, 'Approved Deals')}
                >
                  <span className="text-xs uppercase font-bold tracking-wider text-[var(--text-muted)]">Approved Rate</span>
                  <span className="text-lg sm:text-xl font-extrabold text-emerald-600 dark:text-emerald-400 font-mono tabular-nums mt-0.5">
                    {total.acv ? ((getStatus('Approved').acv / total.acv) * 100).toFixed(1) : '0'}%
                  </span>
                  <span className="text-xs sm:text-sm text-[var(--text-muted)] font-mono mt-0.5">
                    {acvM(getStatus('Approved').acv)} · {getStatus('Approved').count} deals
                  </span>
                </div>
                <div
                  className="flex flex-col items-center justify-center p-3.5 rounded-lg bg-[var(--bg-secondary)]/50 border border-[var(--border-subtle)] cursor-pointer hover:border-amber-500 transition-colors"
                  onClick={() => handleCellClick({ approval_status: 'Pending Approval' }, 'Pending Deals')}
                >
                  <span className="text-xs uppercase font-bold tracking-wider text-[var(--text-muted)]">Pending Review</span>
                  <span className="text-lg sm:text-xl font-extrabold text-amber-600 dark:text-amber-400 font-mono tabular-nums mt-0.5">
                    {acvM(getStatus('Pending Approval').acv)}
                  </span>
                  <span className="text-xs sm:text-sm text-[var(--text-muted)] font-mono mt-0.5">
                    {getStatus('Pending Approval').count} deals
                  </span>
                </div>
              </div>
              <NotSubmittedNote
                variant="banner"
                websiteCount={getStatus('Blank').count}
                websiteAcv={getStatus('Blank').acv}
                className="mt-3 shrink-0"
              />
            </div>
          </Card>

          {/* Right: Approval watchlist (tighter spacing so middle row isn't forced taller than needed) */}
          <div className="h-full min-w-0 flex flex-col">
            <InsightCard
              title="Approval watchlist"
              subtitle="Approval risks and governance pace"
              insights={getApprovalsInsights(data, (title, p) => handleCellClick(p, title))}
              compact={true}
              spread={false}
              className="h-full"
            />
          </div>
        </CardRow>
      </div>

      {/* 2. Deal-Size Split Card & Grouped Column Chart */}
      {deal_size_split.statuses?.length > 0 && (
        <div id="approvals-deal-size" className="space-y-4 scroll-mt-24">
          <SectionHeading
            title="Approval by deal size"
            subtitle={deal_size_split.threshold_label ? `Deals ≥ ${deal_size_split.threshold_label} vs < ${deal_size_split.threshold_label}` : undefined}
          />
          <CardRow template="minmax(0, 1.25fr) minmax(0, 1fr)">
            <Card className="p-5 border border-[var(--border)] hover:border-[var(--primary)] transition-colors h-full flex flex-col justify-between">
              <div className="flex-1 flex flex-col min-h-0">
                <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 mb-3 pb-2 border-b border-[var(--border-subtle)] shrink-0">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">
                    Deal Size Split ({deal_size_split.threshold_label})
                  </h3>
                  <span className="text-xs font-semibold text-[var(--text-muted)]">
                    Click any cell to inspect deals
                  </span>
                </div>

                <div className="overflow-hidden flex flex-col">
                  {/* Removed h-full / height: 100% so table rows stay compact */}
                  <table className="data-table table-fixed w-full text-xs sm:text-sm text-left" style={{ width: '100%' }}>
                    <thead>
                      {metricMode === 'Both' ? (
                        <>
                          <tr className="border-b border-[var(--border)] bg-[var(--bg-secondary)]/50 text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                            <th className="py-2 !px-1.5 text-left" rowSpan={2}>Status</th>
                            <th className="py-1.5 !px-1 text-center border-l border-[var(--border)]" colSpan={3}>
                              Large Deals (≥ {deal_size_split.threshold_label})
                            </th>
                            <th className="py-1.5 !px-1 text-center border-l border-[var(--border)]" colSpan={3}>
                              Small Deals (&lt; {deal_size_split.threshold_label})
                            </th>
                            <th className="py-1.5 !px-1 text-center border-l border-[var(--border)]" colSpan={3}>
                              Total Status
                            </th>
                          </tr>
                          <tr className="border-b border-[var(--border)] bg-[var(--bg-secondary)]/30 text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                            <th className="py-1.5 !px-1 text-center border-l border-[var(--border)]">Deals</th>
                            <th className="py-1.5 !px-1 text-center">ACV</th>
                            <th className="py-1.5 !px-1 text-center">% Share</th>
                            <th className="py-1.5 !px-1 text-center border-l border-[var(--border)]">Deals</th>
                            <th className="py-1.5 !px-1 text-center">ACV</th>
                            <th className="py-1.5 !px-1 text-center">% Share</th>
                            <th className="py-1.5 !px-1 text-center border-l border-[var(--border)]">Deals</th>
                            <th className="py-1.5 !px-1 text-center">ACV</th>
                            <th className="py-1.5 !px-1 text-center">% of Total</th>
                          </tr>
                        </>
                      ) : metricMode === 'Amount' ? (
                        <tr className="border-b border-[var(--border)] bg-[var(--bg-secondary)]/50 text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                          <th className="py-2.5 px-3 text-left">Status</th>
                          <th className="py-2.5 px-2 text-center">Large ACV (≥ {deal_size_split.threshold_label})</th>
                          <th className="py-2.5 px-2 text-center">Large % Share</th>
                          <th className="py-2.5 px-2 text-center border-l border-[var(--border)]">Small ACV (&lt; {deal_size_split.threshold_label})</th>
                          <th className="py-2.5 px-2 text-center">Small % Share</th>
                          <th className="py-2.5 px-2 text-center border-l border-[var(--border)]">Total ACV</th>
                          <th className="py-2.5 px-2 text-center">% of Total</th>
                        </tr>
                      ) : (
                        <tr className="border-b border-[var(--border)] bg-[var(--bg-secondary)]/50 text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                          <th className="py-2.5 px-3 text-left">Status</th>
                          <th className="py-2.5 px-2 text-center">Large Deals (≥ {deal_size_split.threshold_label})</th>
                          <th className="py-2.5 px-2 text-center">Large % Share</th>
                          <th className="py-2.5 px-2 text-center border-l border-[var(--border)]">Small Deals (&lt; {deal_size_split.threshold_label})</th>
                          <th className="py-2.5 px-2 text-center">Small % Share</th>
                          <th className="py-2.5 px-2 text-center border-l border-[var(--border)]">Total Deals</th>
                          <th className="py-2.5 px-2 text-center">% of Total</th>
                        </tr>
                      )}
                    </thead>
                    {(() => {
                      const renderDealSizeRow = (st: any) => {
                        const isTotal = st.status === 'Total'
                        const displayStatus = getApprovalStatusLabel(st.status)
                        const largeCountPct = st.total.count > 0 ? ((st.large.count / st.total.count) * 100).toFixed(1) : '0.0'
                        const smallCountPct = st.total.count > 0 ? ((st.small.count / st.total.count) * 100).toFixed(1) : '0.0'
                        const totalCountPct = total.count > 0 ? ((st.total.count / total.count) * 100).toFixed(1) : '0.0'
                        const totalAcvPct = total.acv > 0 ? ((st.total.acv / total.acv) * 100).toFixed(1) : '0.0'

                        if (metricMode === 'Both') {
                          return (
                            <tr
                              key={st.status}
                              className={`hover:bg-[var(--bg-secondary)]/70 transition-colors ${isTotal ? 'font-black bg-[var(--bg-secondary)]/30 h-11' : ''}`}
                            >
                              <td className="py-2 !px-1.5 text-left font-sans font-semibold text-[var(--text-primary)]">
                                {displayStatus}
                              </td>
                              <td
                                className="py-2 !px-1 text-center border-l border-[var(--border)] cursor-pointer hover:text-[var(--primary)] font-bold text-[var(--text-primary)] transition-colors whitespace-nowrap"
                                onClick={() => handleCellClick({ approval_status: st.status_key || undefined, min_acv: deal_size_split.threshold }, `${displayStatus} Large Deals (≥ ${deal_size_split.threshold_label})`)}
                              >
                                {formatNumber(st.large.count)}
                              </td>
                              <td
                                className="py-2 !px-1 text-center cursor-pointer hover:text-[var(--primary)] font-bold text-emerald-600 dark:text-emerald-400 transition-colors whitespace-nowrap"
                                onClick={() => handleCellClick({ approval_status: st.status_key || undefined, min_acv: deal_size_split.threshold }, `${displayStatus} Large Deals (≥ ${deal_size_split.threshold_label})`)}
                              >
                                {formatCurrency(st.large.acv)}
                              </td>
                              <td className="py-2 !px-1 text-center text-[var(--text-muted)] font-sans whitespace-nowrap">
                                {st.large.pct_acv}%
                              </td>
                              <td
                                className="py-2 !px-1 text-center border-l border-[var(--border)] cursor-pointer hover:text-[var(--primary)] font-bold text-[var(--text-primary)] transition-colors whitespace-nowrap"
                                onClick={() => handleCellClick({ approval_status: st.status_key || undefined, max_acv: deal_size_split.threshold }, `${displayStatus} Small Deals (< ${deal_size_split.threshold_label})`)}
                              >
                                {formatNumber(st.small.count)}
                              </td>
                              <td
                                className="py-2 !px-1 text-center cursor-pointer hover:text-[var(--primary)] font-bold text-[var(--text-primary)] transition-colors whitespace-nowrap"
                                onClick={() => handleCellClick({ approval_status: st.status_key || undefined, max_acv: deal_size_split.threshold }, `${displayStatus} Small Deals (< ${deal_size_split.threshold_label})`)}
                              >
                                {formatCurrency(st.small.acv)}
                              </td>
                              <td className="py-2 !px-1 text-center text-[var(--text-muted)] font-sans whitespace-nowrap">
                                {st.small.pct_acv}%
                              </td>
                              <td
                                className="py-2 !px-1 text-center border-l border-[var(--border)] cursor-pointer hover:text-[var(--primary)] font-bold text-[var(--text-primary)] transition-colors whitespace-nowrap"
                                onClick={() => handleCellClick({ approval_status: st.status_key || undefined }, `${displayStatus} All Deals`)}
                              >
                                {formatNumber(st.total.count)}
                              </td>
                              <td
                                className="py-2 !px-1 text-center cursor-pointer hover:text-[var(--primary)] font-bold text-[var(--text-primary)] transition-colors whitespace-nowrap"
                                onClick={() => handleCellClick({ approval_status: st.status_key || undefined }, `${displayStatus} All Deals`)}
                              >
                                {formatCurrency(st.total.acv)}
                              </td>
                              <td className="py-2 !px-1 text-center text-[var(--text-muted)] font-sans whitespace-nowrap">
                                {totalAcvPct}%
                              </td>
                            </tr>
                          )
                        }

                        if (metricMode === 'Amount') {
                          return (
                            <tr
                              key={st.status}
                              className={`hover:bg-[var(--bg-secondary)]/70 transition-colors ${isTotal ? 'font-black bg-[var(--bg-secondary)]/30 h-11' : ''}`}
                            >
                              <td className="py-2.5 px-3 text-left font-sans font-semibold text-[var(--text-primary)]">
                                {displayStatus}
                              </td>
                              <td
                                className="py-2.5 px-2 text-center cursor-pointer hover:text-[var(--primary)] font-bold text-emerald-600 dark:text-emerald-400 transition-colors whitespace-nowrap"
                                onClick={() => handleCellClick({ approval_status: st.status_key || undefined, min_acv: deal_size_split.threshold }, `${displayStatus} Large Deals (≥ ${deal_size_split.threshold_label})`)}
                              >
                                {formatCurrency(st.large.acv)}
                              </td>
                              <td className="py-2.5 px-2 text-center text-[var(--text-muted)] font-sans whitespace-nowrap">
                                {st.large.pct_acv}%
                              </td>
                              <td
                                className="py-2.5 px-2 text-center border-l border-[var(--border)] cursor-pointer hover:text-[var(--primary)] font-bold text-[var(--text-primary)] transition-colors whitespace-nowrap"
                                onClick={() => handleCellClick({ approval_status: st.status_key || undefined, max_acv: deal_size_split.threshold }, `${displayStatus} Small Deals (< ${deal_size_split.threshold_label})`)}
                              >
                                {formatCurrency(st.small.acv)}
                              </td>
                              <td className="py-2.5 px-2 text-center text-[var(--text-muted)] font-sans whitespace-nowrap">
                                {st.small.pct_acv}%
                              </td>
                              <td
                                className="py-2.5 px-2 text-center border-l border-[var(--border)] cursor-pointer hover:text-[var(--primary)] font-bold text-[var(--text-primary)] transition-colors whitespace-nowrap"
                                onClick={() => handleCellClick({ approval_status: st.status_key || undefined }, `${displayStatus} All Deals`)}
                              >
                                {formatCurrency(st.total.acv)}
                              </td>
                              <td className="py-2.5 px-2 text-center text-[var(--text-muted)] font-sans whitespace-nowrap">
                                {totalAcvPct}%
                              </td>
                            </tr>
                          )
                        }

                        return (
                          <tr
                            key={st.status}
                            className={`hover:bg-[var(--bg-secondary)]/70 transition-colors ${isTotal ? 'font-black bg-[var(--bg-secondary)]/30 h-11' : ''}`}
                          >
                            <td className="py-2.5 px-3 text-left font-sans font-semibold text-[var(--text-primary)]">
                              {displayStatus}
                            </td>
                            <td
                              className="py-2.5 px-2 text-center cursor-pointer hover:text-[var(--primary)] font-bold text-[var(--text-primary)] transition-colors whitespace-nowrap"
                              onClick={() => handleCellClick({ approval_status: st.status_key || undefined, min_acv: deal_size_split.threshold }, `${displayStatus} Large Deals (≥ ${deal_size_split.threshold_label})`)}
                            >
                              {formatNumber(st.large.count)}
                            </td>
                            <td className="py-2.5 px-2 text-center text-[var(--text-muted)] font-sans whitespace-nowrap">
                              {largeCountPct}%
                            </td>
                            <td
                              className="py-2.5 px-2 text-center border-l border-[var(--border)] cursor-pointer hover:text-[var(--primary)] font-bold text-[var(--text-primary)] transition-colors whitespace-nowrap"
                              onClick={() => handleCellClick({ approval_status: st.status_key || undefined, max_acv: deal_size_split.threshold }, `${displayStatus} Small Deals (< ${deal_size_split.threshold_label})`)}
                            >
                              {formatNumber(st.small.count)}
                            </td>
                            <td className="py-2.5 px-2 text-center text-[var(--text-muted)] font-sans whitespace-nowrap">
                              {smallCountPct}%
                            </td>
                            <td
                              className="py-2.5 px-2 text-center border-l border-[var(--border)] cursor-pointer hover:text-[var(--primary)] font-bold text-[var(--text-primary)] transition-colors whitespace-nowrap"
                              onClick={() => handleCellClick({ approval_status: st.status_key || undefined }, `${displayStatus} All Deals`)}
                            >
                              {formatNumber(st.total.count)}
                            </td>
                            <td className="py-2.5 px-2 text-center text-[var(--text-muted)] font-sans whitespace-nowrap">
                              {totalCountPct}%
                            </td>
                          </tr>
                        )
                      }

                      const bodyRows = deal_size_split.statuses.filter((s: any) => s.status !== 'Total')
                      const totalRows = deal_size_split.statuses.filter((s: any) => s.status === 'Total')

                      return (
                        <>
                          <tbody className="divide-y divide-[var(--border)] font-mono">
                            {bodyRows.map(renderDealSizeRow)}
                          </tbody>
                          {totalRows.length > 0 && (
                            <tfoot className="font-mono border-t-2 border-[var(--border)]">
                              {totalRows.map(renderDealSizeRow)}
                            </tfoot>
                          )}
                        </>
                      )
                    })()}
                  </table>
                </div>
                <NotSubmittedNote
                  variant="banner"
                  websiteCount={getStatus('Blank').count}
                  websiteAcv={getStatus('Blank').acv}
                  className="mt-3 shrink-0"
                />
              </div>
            </Card>

            {(() => {
              const totalSplitStatus = deal_size_split.statuses.find((s: any) => s.status === 'Total')
              const largeTotalAcv = totalSplitStatus?.large?.acv ?? 0
              const largeTotalCount = totalSplitStatus?.large?.count ?? 0
              const smallTotalAcv = totalSplitStatus?.small?.acv ?? 0
              const smallTotalCount = totalSplitStatus?.small?.count ?? 0

              return (
                <ChartCard
                  title="Deal-Size Distribution"
                  subtitle={`Large (≥ ${deal_size_split.threshold_label}) vs Small (< ${deal_size_split.threshold_label})`}
                  type="grouped-columns"
                  data={deal_size_split.statuses
                    .filter((s: any) => s.status !== 'Total')
                    .map((st: any) => {
                      const totalAcv = (st.large?.acv || 0) + (st.small?.acv || 0)
                      const totalDeals = (st.large?.count || 0) + (st.small?.count || 0)
                      const statusLabel = getApprovalStatusLabel(st.status)
                      return {
                        label: statusLabel,
                        value: totalAcv,
                        formattedValue: formatACV(totalAcv),
                        dealsCount: totalDeals,
                        sublabel: `${totalDeals} ${totalDeals === 1 ? 'deal' : 'deals'}`,
                        onClick: () => handleCellClick({
                          approval_status: st.status_key || undefined,
                          expectedCount: totalDeals,
                        }, `${statusLabel} All Deals (${totalDeals} deals · ${formatACV(totalAcv)})`),
                        series: [
                          {
                            name: `Large (≥ ${deal_size_split.threshold_label})`,
                            value: st.large?.acv || 0,
                            formattedValue: formatACV(st.large?.acv || 0),
                            dealsCount: st.large?.count || 0,
                            color: '#2563EB',
                            onClick: () => handleCellClick({
                              approval_status: st.status_key || undefined,
                              min_acv: deal_size_split.threshold,
                              expectedCount: st.large?.count || 0,
                            }, `${statusLabel} Large Deals (${st.large?.count || 0} deals · ${formatACV(st.large?.acv || 0)})`),
                          },
                          {
                            name: `Small (< ${deal_size_split.threshold_label})`,
                            value: st.small?.acv || 0,
                            formattedValue: formatACV(st.small?.acv || 0),
                            dealsCount: st.small?.count || 0,
                            color: '#93C5FD',
                            onClick: () => handleCellClick({
                              approval_status: st.status_key || undefined,
                              max_acv: deal_size_split.threshold,
                              expectedCount: st.small?.count || 0,
                            }, `${statusLabel} Small Deals (${st.small?.count || 0} deals · ${formatACV(st.small?.acv || 0)})`),
                          },
                        ],
                      }
                    })}
                  footer={
                    <div className="text-xs sm:text-sm text-[var(--text-secondary)] flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]">
                      <div className="flex items-center gap-4">
                        <div className="flex items-center gap-1.5">
                          <span className="w-2.5 h-2.5 rounded-sm bg-[#2563EB]" />
                          <span>Large (≥ {deal_size_split.threshold_label}): <strong className="text-[var(--text-primary)] font-mono">{formatACV(largeTotalAcv)} ({largeTotalCount} deals)</strong></span>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <span className="w-2.5 h-2.5 rounded-sm bg-[#93C5FD]" />
                          <span>Small (&lt; {deal_size_split.threshold_label}): <strong className="text-[var(--text-primary)] font-mono">{formatACV(smallTotalAcv)} ({smallTotalCount} deals)</strong></span>
                        </div>
                      </div>
                      <span>Total: <strong className="text-[var(--text-primary)] font-mono">{formatACV(total?.acv || 0)} ({total?.count || 0} deals)</strong></span>
                    </div>
                  }
                />
              )
            })()}
          </CardRow>
        </div>
      )}

      {/* 3. Approval Coverage per FC, Region, BU Card & Benchmark Chart */}
      <div id="approvals-coverage" className="space-y-4 scroll-mt-24">
        <SectionHeading
          title="Approval rate vs portfolio average"
          subtitle={`Portfolio benchmark: ${metricMode === 'Count' ? approval_coverage.portfolio_average_count_pct : approval_coverage.portfolio_average_pct}% approved`}
          action={
            <div className="flex bg-[var(--bg-secondary)] rounded-lg p-0.5 border border-[var(--border)] text-xs font-semibold">
              <button
                className={`px-3 py-1 rounded-md transition-colors ${coverageTab === 'category' ? 'bg-[var(--bg-primary)] text-[var(--text-primary)] shadow-xs' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}`}
                onClick={() => setCoverageTab('category')}
              >
                Forecast Category
              </button>
              {showApprovalRegions && (
                <button
                  className={`px-3 py-1 rounded-md transition-colors ${coverageTab === 'region' ? 'bg-[var(--bg-primary)] text-[var(--text-primary)] shadow-xs' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}`}
                  onClick={() => setCoverageTab('region')}
                >
                  Region
                </button>
              )}
              <button
                className={`px-3 py-1 rounded-md transition-colors ${coverageTab === 'bu' ? 'bg-[var(--bg-primary)] text-[var(--text-primary)] shadow-xs' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}`}
                onClick={() => setCoverageTab('bu')}
              >
                Business Unit
              </button>
            </div>
          }
        />
        <CardRow template="minmax(0, 1.25fr) minmax(0, 1fr)">
          <Card className="p-5 border border-[var(--border)] hover:border-[var(--primary)] transition-colors h-full flex flex-col justify-between">
            <div className="flex-1 flex flex-col min-h-0">
              <div className="flex items-center justify-between gap-3 mb-3 pb-2 border-b border-[var(--border-subtle)] shrink-0">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">
                  Coverage Breakdown ({coverageTab === 'category' ? 'Forecast Category' : coverageTab === 'region' ? 'Region' : 'Business Unit'})
                </h3>
              </div>

            <div className="overflow-hidden flex-1 flex flex-col">
              <table className="data-table table-fixed w-full text-xs sm:text-sm text-left h-full" style={{ width: '100%', height: '100%' }}>
                <thead>
                  {metricMode === 'Both' ? (
                    <tr className="border-b border-[var(--border)] bg-[var(--bg-secondary)]/50 text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                      <th className="py-2.5 px-3 text-left">{coverageTab === 'category' ? 'Forecast Category' : coverageTab === 'region' ? 'Region' : 'Business Unit'}</th>
                      <th className="py-2.5 px-2 text-center">Approved Deals</th>
                      <th className="py-2.5 px-2 text-center">Approved ACV</th>
                      <th className="py-2.5 px-2 text-center border-l border-[var(--border)]">Total Deals</th>
                      <th className="py-2.5 px-2 text-center">Total ACV</th>
                      <th className="py-2.5 px-2 text-center border-l border-[var(--border)]">Approval %</th>
                      <th className="py-2.5 px-2 text-center">Gap to Benchmark</th>
                    </tr>
                  ) : metricMode === 'Amount' ? (
                    <tr className="border-b border-[var(--border)] bg-[var(--bg-secondary)]/50 text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                      <th className="py-2.5 px-3 text-left">{coverageTab === 'category' ? 'Forecast Category' : coverageTab === 'region' ? 'Region' : 'Business Unit'}</th>
                      <th className="py-2.5 px-2 text-center">Approved ACV</th>
                      <th className="py-2.5 px-2 text-center border-l border-[var(--border)]">Total ACV</th>
                      <th className="py-2.5 px-2 text-center border-l border-[var(--border)]">Approval %</th>
                      <th className="py-2.5 px-2 text-center">Gap to Benchmark</th>
                    </tr>
                  ) : (
                    <tr className="border-b border-[var(--border)] bg-[var(--bg-secondary)]/50 text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
                      <th className="py-2.5 px-3 text-left">{coverageTab === 'category' ? 'Forecast Category' : coverageTab === 'region' ? 'Region' : 'Business Unit'}</th>
                      <th className="py-2.5 px-2 text-center">Approved Deals</th>
                      <th className="py-2.5 px-2 text-center border-l border-[var(--border)]">Total Deals</th>
                      <th className="py-2.5 px-2 text-center border-l border-[var(--border)]">Approval %</th>
                      <th className="py-2.5 px-2 text-center">Gap to Benchmark</th>
                    </tr>
                  )}
                </thead>
                <tbody className="divide-y divide-[var(--border)] font-mono">
                  {(() => {
                    const list =
                      coverageTab === 'category'
                        ? approval_coverage.by_category
                        : coverageTab === 'region'
                        ? approval_coverage.by_region
                        : approval_coverage.by_bu

                    if (!list || list.length === 0) {
                      const colCount = metricMode === 'Both' ? 7 : 5
                      return (
                        <tr>
                          <td colSpan={colCount} className="py-6 text-center text-[var(--text-muted)] italic">
                            No coverage data available
                          </td>
                        </tr>
                      )
                    }

                    return list.map((item: any) => {
                      const displayName = coverageTab === 'category' ? getForecastCategoryLabel(item.name) : item.name
                      const isPositive = item.gap >= 0
                      const gapBadge = isPositive
                        ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                        : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'

                      const dealApprovalPct = item.total_count > 0 ? Number(((item.approved_count / item.total_count) * 100).toFixed(1)) : 0
                      const countGap = Number((dealApprovalPct - (approval_coverage.portfolio_average_count_pct || 0)).toFixed(1))
                      const isCountPositive = countGap >= 0
                      const countGapBadge = isCountPositive
                        ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                        : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'

                      const filterParam =
                        coverageTab === 'category'
                          ? { forecast_category: item.name }
                          : coverageTab === 'region'
                          ? { sub_region: item.name }
                          : { business_unit_primary: item.name }

                      if (metricMode === 'Both') {
                        return (
                          <tr
                            key={item.name}
                            className="hover:bg-[var(--bg-secondary)]/70 transition-colors"
                          >
                            <td
                              className="py-2.5 px-3 text-left font-sans font-semibold text-[var(--text-primary)] cursor-pointer hover:text-[var(--primary)]"
                              onClick={() => handleCellClick({ ...filterParam }, `${displayName} All Deals`)}
                            >
                              {displayName}
                            </td>
                            <td
                              className="py-2.5 px-2 text-center font-bold cursor-pointer hover:text-[var(--primary)] text-emerald-600 dark:text-emerald-400 transition-colors"
                              onClick={() => handleCellClick({ ...filterParam, approval_status: 'Approved' }, `${displayName} Approved Deals`)}
                            >
                              {formatNumber(item.approved_count)}
                            </td>
                            <td
                              className="py-2.5 px-2 text-center font-bold cursor-pointer hover:text-[var(--primary)] text-emerald-600 dark:text-emerald-400 transition-colors"
                              onClick={() => handleCellClick({ ...filterParam, approval_status: 'Approved' }, `${displayName} Approved Deals`)}
                            >
                              {formatCurrency(item.approved_acv)}
                            </td>
                            <td
                              className="py-2.5 px-2 text-center border-l border-[var(--border)] cursor-pointer hover:text-[var(--primary)] text-[var(--text-secondary)] transition-colors"
                              onClick={() => handleCellClick({ ...filterParam }, `${displayName} All Deals`)}
                            >
                              {formatNumber(item.total_count)}
                            </td>
                            <td
                              className="py-2.5 px-2 text-center cursor-pointer hover:text-[var(--primary)] text-[var(--text-secondary)] transition-colors"
                              onClick={() => handleCellClick({ ...filterParam }, `${displayName} All Deals`)}
                            >
                              {formatCurrency(item.total_acv)}
                            </td>
                            <td
                              className="py-2 px-2 text-center border-l border-[var(--border)] cursor-pointer hover:text-[var(--primary)] transition-colors"
                              onClick={() => handleCellClick({ ...filterParam, approval_status: 'Approved' }, `${displayName} Approved Deals`)}
                            >
                              <span className="font-bold text-[var(--text-primary)] tabular-nums">{item.coverage_pct}%</span>
                            </td>
                            <td
                              className="py-2 px-2 text-center cursor-pointer hover:text-[var(--primary)] transition-colors"
                              onClick={() => handleCellClick({ ...filterParam, approval_status: 'Approved' }, `${displayName} Approved Deals`)}
                            >
                              <span className={`px-2 py-0.5 rounded text-xs font-bold ${gapBadge}`}>
                                {item.gap > 0 ? `+${item.gap}%` : `${item.gap}%`}
                              </span>
                            </td>
                          </tr>
                        )
                      }

                      if (metricMode === 'Amount') {
                        return (
                          <tr
                            key={item.name}
                            className="hover:bg-[var(--bg-secondary)]/70 transition-colors"
                          >
                            <td
                              className="py-2 px-3 text-left font-sans font-semibold text-[var(--text-primary)] cursor-pointer hover:text-[var(--primary)]"
                              onClick={() => handleCellClick({ ...filterParam }, `${displayName} All Deals`)}
                            >
                              {displayName}
                            </td>
                            <td
                              className="py-2 px-2 text-center font-bold cursor-pointer hover:text-[var(--primary)] text-emerald-600 dark:text-emerald-400 transition-colors"
                              onClick={() => handleCellClick({ ...filterParam, approval_status: 'Approved' }, `${displayName} Approved Deals`)}
                            >
                              {formatCurrency(item.approved_acv)}
                            </td>
                            <td
                              className="py-2 px-2 text-center border-l border-[var(--border)] cursor-pointer hover:text-[var(--primary)] text-[var(--text-secondary)] transition-colors"
                              onClick={() => handleCellClick({ ...filterParam }, `${displayName} All Deals`)}
                            >
                              {formatCurrency(item.total_acv)}
                            </td>
                            <td
                              className="py-2 px-2 text-center border-l border-[var(--border)] cursor-pointer hover:text-[var(--primary)] transition-colors"
                              onClick={() => handleCellClick({ ...filterParam, approval_status: 'Approved' }, `${displayName} Approved Deals`)}
                            >
                              <span className="font-bold text-[var(--text-primary)] tabular-nums">{item.coverage_pct}%</span>
                            </td>
                            <td
                              className="py-2 px-2 text-center cursor-pointer hover:text-[var(--primary)] transition-colors"
                              onClick={() => handleCellClick({ ...filterParam, approval_status: 'Approved' }, `${displayName} Approved Deals`)}
                            >
                              <span className={`px-2 py-0.5 rounded text-xs font-bold ${gapBadge}`}>
                                {item.gap > 0 ? `+${item.gap}%` : `${item.gap}%`}
                              </span>
                            </td>
                          </tr>
                        )
                      }

                      return (
                        <tr
                          key={item.name}
                          className="hover:bg-[var(--bg-secondary)]/70 transition-colors"
                        >
                          <td
                            className="py-2 px-3 text-left font-sans font-semibold text-[var(--text-primary)] cursor-pointer hover:text-[var(--primary)]"
                            onClick={() => handleCellClick({ ...filterParam }, `${displayName} All Deals`)}
                          >
                            {displayName}
                          </td>
                          <td
                            className="py-2 px-2 text-center font-bold cursor-pointer hover:text-[var(--primary)] text-emerald-600 dark:text-emerald-400 transition-colors"
                            onClick={() => handleCellClick({ ...filterParam, approval_status: 'Approved' }, `${displayName} Approved Deals`)}
                          >
                            {formatNumber(item.approved_count)}
                          </td>
                          <td
                            className="py-2 px-2 text-center border-l border-[var(--border)] cursor-pointer hover:text-[var(--primary)] text-[var(--text-secondary)] transition-colors"
                            onClick={() => handleCellClick({ ...filterParam }, `${displayName} All Deals`)}
                          >
                            {formatNumber(item.total_count)}
                          </td>
                          <td
                            className="py-2 px-2 text-center border-l border-[var(--border)] cursor-pointer hover:text-[var(--primary)] transition-colors"
                            onClick={() => handleCellClick({ ...filterParam, approval_status: 'Approved' }, `${displayName} Approved Deals`)}
                          >
                            <span className="font-bold text-[var(--text-primary)] tabular-nums">{dealApprovalPct}%</span>
                          </td>
                          <td
                            className="py-2.5 px-2 text-center cursor-pointer hover:text-[var(--primary)] transition-colors"
                            onClick={() => handleCellClick({ ...filterParam, approval_status: 'Approved' }, `${displayName} Approved Deals`)}
                          >
                            <span className={`px-2 py-0.5 rounded text-xs font-bold ${countGapBadge}`}>
                              {countGap > 0 ? `+${countGap}%` : `${countGap}%`}
                            </span>
                          </td>
                        </tr>
                      )
                    })
                  })()}
                </tbody>
              </table>
            </div>
          </div>
        </Card>

        <ChartCard
          title="Coverage Benchmark Variance"
          subtitle={`Portfolio benchmark: ${metricMode === 'Count' ? approval_coverage.portfolio_average_count_pct : approval_coverage.portfolio_average_pct}% approved`}
          type="benchmark-bars"
          benchmark={metricMode === 'Count' ? approval_coverage.portfolio_average_count_pct : approval_coverage.portfolio_average_pct}
          benchmarkLabel="Portfolio Benchmark"
          data={(() => {
            const list =
              coverageTab === 'category'
                ? approval_coverage.by_category
                : coverageTab === 'region'
                ? approval_coverage.by_region
                : approval_coverage.by_bu

            const benchmarkVal = metricMode === 'Count'
              ? (approval_coverage.portfolio_average_count_pct || 0)
              : (approval_coverage.portfolio_average_pct || 0)

            return (list || []).map((item: any) => {
              const displayName = coverageTab === 'category' ? getForecastCategoryLabel(item.name) : item.name
              const dealApprovalPct = item.total_count > 0 ? Number(((item.approved_count / item.total_count) * 100).toFixed(1)) : 0
              const countGap = Number((dealApprovalPct - (approval_coverage.portfolio_average_count_pct || 0)).toFixed(1))
              const actualRate = metricMode === 'Count' ? dealApprovalPct : (item.coverage_pct || 0)
              const gapVal = metricMode === 'Count' ? countGap : (item.gap || 0)

              const sub = metricMode === 'Count'
                ? `${item.approved_count}/${item.total_count} deals`
                : `${formatCurrency(item.approved_acv)} of ${formatCurrency(item.total_acv)}`

              const filterParam =
                coverageTab === 'category'
                  ? { forecast_category: item.name }
                  : coverageTab === 'region'
                  ? { sub_region: item.name }
                  : { business_unit_primary: item.name }

              return {
                label: displayName,
                value: actualRate,
                benchmark: benchmarkVal,
                gap: gapVal,
                formattedValue: `${actualRate}%`,
                sublabel: sub,
                onClick: () => handleCellClick({ ...filterParam, approval_status: 'Approved' }, `${displayName} Approved Deals`),
              }
            })
          })()}
          footer={
            <div className="text-[11px] text-[var(--text-muted)] flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-[var(--border-subtle)]">
              <div className="flex items-center gap-3">
                <span className="flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-semibold">
                  <span className="w-2 h-2 rounded-full bg-emerald-500" /> Above benchmark
                </span>
                <span className="flex items-center gap-1.5 text-rose-600 dark:text-rose-400 font-semibold">
                  <span className="w-2 h-2 rounded-full bg-rose-500" /> Below benchmark
                </span>
              </div>
              <div className="flex items-center gap-1.5 text-indigo-600 dark:text-indigo-400 font-medium">
                <span className="w-2 h-2 rounded-full bg-indigo-500" />
                <span>Target line: {metricMode === 'Count' ? approval_coverage.portfolio_average_count_pct : approval_coverage.portfolio_average_pct}%</span>
              </div>
            </div>
          }
        />
      </CardRow>
    </div>

      {/* 4. Row: Commit Not Approved & Pending Ageing */}
      {(() => {
        const commitDeals = commit_not_approved.deals || []
        const commitNotSubmitted = commitDeals.filter((d: any) => d.approval_status_key === 'Blank' || d.approval_status === 'Not submitted' || !d.approval_status || d.approval_status === 'Blank')
        const commitWaiting = commitDeals.filter((d: any) => d.approval_status_key === 'Pending Approval' || d.approval_status === 'Pending Approval')
        const commitNotSubmittedAcv = commitNotSubmitted.reduce((s: number, d: any) => s + (d.forecast_acv_amount || 0), 0)
        const commitWaitingAcv = commitWaiting.reduce((s: number, d: any) => s + (d.forecast_acv_amount || 0), 0)

        const filteredCommitDeals = commitDeals.filter((d: any) => {
          if (commitFilter === 'Not submitted') {
            return d.approval_status_key === 'Blank' || d.approval_status === 'Not submitted' || !d.approval_status || d.approval_status === 'Blank'
          }
          if (commitFilter === 'Waiting for approval') {
            return d.approval_status_key === 'Pending Approval' || d.approval_status === 'Pending Approval'
          }
          return true
        })

        return (
          <div id="approvals-commit-risk" className="space-y-4 scroll-mt-24">
            <SectionHeading
              title="Commit deals awaiting approval & ageing"
              subtitle="Unapproved commit contracts and review duration SLA"
            />
            <CardRow template="minmax(0, 1fr) minmax(0, 1fr)">
              {/* Commit But Not Approved Table */}
              <Card className="p-5 flex flex-col justify-between hover:border-[var(--primary)] transition-colors h-full">
                <div className="flex-1 flex flex-col min-h-0">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 mb-2 pb-2 border-b border-[var(--border-subtle)] shrink-0">
                    <div>
                      <h3 className="font-bold text-sm uppercase tracking-wider text-[var(--text-primary)]">Commit deals awaiting approval</h3>
                      <p className="text-xs text-[var(--text-muted)] mt-0.5">
                        {commitNotSubmitted.length} not submitted ({formatCurrency(commitNotSubmittedAcv)}) · {commitWaiting.length} waiting for approval ({formatCurrency(commitWaitingAcv)})
                      </p>
                    </div>
                    <button
                      className="text-xs font-bold px-2.5 py-1 rounded-md bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20 hover:bg-rose-500/20 transition-colors self-start sm:self-auto font-mono flex-shrink-0"
                      onClick={() => handleCellClick({ forecast_category: 'Commit', approval_status: 'not_approved' }, 'All Commit Deals Still To Be Approved')}
                    >
                      {commit_not_approved.count} Deals · {formatCurrency(commit_not_approved.acv)}
                    </button>
                  </div>

                  {/* Single compact inline SFDC note under card header/subtitle */}
                  <NotSubmittedNote
                    variant="inline"
                    websiteCount={getStatus('Blank').count}
                    websiteAcv={getStatus('Blank').acv}
                    className="mb-2 shrink-0"
                  />

                  {/* Sub-filter tabs */}
                  <div className="flex items-center gap-1.5 mb-2 shrink-0">
                    {(['All', 'Not submitted', 'Waiting for approval'] as const).map(f => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setCommitFilter(f)}
                        className={`px-2.5 py-1 rounded text-xs font-semibold transition-colors ${
                          commitFilter === f
                            ? 'bg-[#12284C] text-white shadow-sm'
                            : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:bg-[var(--bg-card)] border border-[var(--border)]'
                        }`}
                      >
                        {f}
                      </button>
                    ))}
                  </div>

                  <div className="flex-1 min-h-0 flex flex-col">
                    <ScrollList maxHeight="360px" className="flex-1 overflow-x-hidden pr-2.5">
                      <table className="data-table w-full table-fixed text-xs text-left" style={{ width: '100%' }}>
                        <colgroup>
                          <col style={{ width: isKam ? '20%' : '17%' }} />
                          <col style={{ width: isKam ? '13%' : '12%' }} />
                          <col style={{ width: isKam ? '16%' : '14%' }} />
                          <col style={{ width: isKam ? '15%' : '13%' }} />
                          {!isKam && <col style={{ width: '11%' }} />}
                          <col style={{ width: isKam ? '12%' : '11%' }} />
                          <col style={{ width: isKam ? '12%' : '11%' }} />
                          <col style={{ width: isKam ? '12%' : '11%' }} />
                        </colgroup>
                        <thead className="sticky top-0 bg-[var(--bg-card)] border-b border-[var(--border)] text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                          <tr>
                            <th className="py-2 px-2 text-left">Opportunity</th>
                            <th className="py-2 px-1.5 text-left">Account</th>
                            <th className="py-2 pl-1.5 pr-3 text-right whitespace-nowrap">ACV</th>
                            <th className="py-2 px-2 text-center whitespace-nowrap">Approval</th>
                            {!isKam && <th className="py-2 px-1.5 text-center whitespace-nowrap">Owner</th>}
                            <th className="py-2 px-1.5 text-center whitespace-nowrap">Region</th>
                            <th className="py-2 px-1.5 text-center whitespace-nowrap">Close Date</th>
                            <th className="py-2 px-1.5 text-center whitespace-nowrap">Days to close</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border)] font-mono text-xs">
                          {filteredCommitDeals.length === 0 ? (
                            <tr>
                              <td colSpan={isKam ? 7 : 8} className="py-8 text-center text-[var(--text-muted)] italic font-sans">
                                No matching Commit deals.
                              </td>
                            </tr>
                          ) : (
                            filteredCommitDeals.map((d: any) => {
                              const isPendingAppr = d.approval_status_key === 'Pending Approval' || d.approval_status === 'Pending Approval'
                              return (
                              <tr
                                key={d.opportunity_id_18}
                                className="hover:bg-[var(--bg-secondary)] transition-colors cursor-pointer"
                                onClick={() => setSelectedOppId(d.opportunity_id_18)}
                              >
                                <td className="py-2 px-2 text-left font-sans font-semibold text-[var(--text-primary)]" title={d.opportunity_name}>
                                  <div className="line-clamp-2 whitespace-normal break-words leading-snug">{d.opportunity_name}</div>
                                </td>
                                <td className="py-2 px-1.5 text-left font-sans text-[var(--text-secondary)]" title={d.account_name}>
                                  <div className="line-clamp-2 whitespace-normal break-words leading-snug">{d.account_name}</div>
                                </td>
                                <td className="py-2 pl-1.5 pr-3 text-right font-bold whitespace-nowrap tabular-nums text-rose-600 dark:text-rose-400">
                                  {formatCurrency(d.forecast_acv_amount)}
                                </td>
                                <td className="py-2 px-2 text-center font-sans whitespace-nowrap leading-tight">
                                  <span className={`inline-block px-1.5 py-0.5 rounded text-[11px] font-bold whitespace-nowrap ${
                                    isPendingAppr ? 'bg-amber-500/10 text-amber-600' : 'bg-slate-500/10 text-slate-600'
                                  }`}>
                                    {isPendingAppr ? 'Pending' : getApprovalStatusLabel(d.approval_status)}
                                  </span>
                                </td>
                                {!isKam && (
                                  <td className="py-2 px-1.5 text-center font-sans text-[var(--text-muted)] whitespace-normal break-words leading-tight">
                                    {d.owner || d.opportunity_owner}
                                  </td>
                                )}
                                <td className="py-2 px-1.5 text-center font-sans text-[var(--text-muted)] whitespace-normal leading-tight">
                                  {d.region || d.sub_region}
                                </td>
                                <td className="py-2 px-1.5 text-center whitespace-nowrap text-[var(--text-muted)]">
                                  {d.close_date || '—'}
                                </td>
                                <td className="py-2 px-1.5 text-center whitespace-nowrap">
                                  {d.days_to_close != null ? (
                                    <span className={`px-1.5 py-0.5 rounded text-xs font-bold ${
                                      d.days_to_close < 0 ? 'bg-red-500/10 text-red-600' : d.days_to_close <= 14 ? 'bg-amber-500/10 text-amber-600' : 'bg-slate-500/10 text-slate-600'
                                    }`}>
                                      {d.days_to_close < 0 ? 'Past due' : `${d.days_to_close}d`}
                                    </span>
                                  ) : '—'}
                                </td>
                              </tr>
                            )})
                          )}
                        </tbody>
                      </table>
                    </ScrollList>
                  </div>
                  {/* Large bottom SFDC note box commented out so table fills the full card height cleanly:
                  <NotSubmittedNote
                    variant="banner"
                    websiteCount={getStatus('Blank').count}
                    websiteAcv={getStatus('Blank').acv}
                    className="mt-3 shrink-0"
                  /> */}
                </div>
              </Card>

              {/* Pending Ageing Card */}
              <Card className="p-5 flex flex-col justify-between hover:border-[var(--primary)] transition-colors h-full">
                <div className="flex-1 flex flex-col min-h-0">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 mb-3 pb-2 border-b border-[var(--border-subtle)] shrink-0">
                    <div>
                      <h3 className="font-bold text-sm uppercase tracking-wider text-[var(--text-primary)]">Approval ageing</h3>
                      <p className="text-xs text-[var(--text-muted)] mt-0.5">
                        Deals undergoing review, oldest first
                      </p>
                    </div>
                    <button
                      className="text-xs font-bold px-2.5 py-1 rounded-md bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 hover:bg-amber-500/20 transition-colors self-start sm:self-auto font-mono flex-shrink-0"
                      onClick={() => handleCellClick({ approval_status: 'Pending Approval' }, 'All Deals Waiting for Approval')}
                    >
                      {pending_ageing.count} Pending · {formatCurrency(pending_ageing.acv)}
                    </button>
                  </div>

                  <div className="flex-1 min-h-0 flex flex-col">
                    <ScrollList maxHeight="440px" className="flex-1 h-full overflow-x-hidden pr-2.5">
                      <table className="data-table w-full table-fixed text-xs text-left" style={{ width: '100%' }}>
                        <colgroup>
                          <col style={{ width: isKam ? '42%' : '34%' }} />
                          <col style={{ width: isKam ? '19%' : '16%' }} />
                          <col style={{ width: isKam ? '19%' : '15%' }} />
                          <col style={{ width: isKam ? '20%' : '18%' }} />
                          {!isKam && <col style={{ width: '17%' }} />}
                        </colgroup>
                        <thead className="sticky top-0 bg-[var(--bg-card)] border-b border-[var(--border)] text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                          <tr>
                            <th className="py-2 px-2.5 text-left">Deal</th>
                            <th className="py-2 px-2 text-center whitespace-nowrap">ACV</th>
                            <th className="py-2 px-2 text-center whitespace-nowrap">Ageing</th>
                            <th className="py-2 px-2 text-center whitespace-nowrap">Waiting Since</th>
                            {!isKam && <th className="py-2 px-2 text-center whitespace-nowrap">Owner</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border)] font-mono text-xs">
                          {pending_ageing.deals?.length === 0 ? (
                            <tr>
                              <td colSpan={isKam ? 4 : 5} className="py-8 text-center text-[var(--text-muted)] italic font-sans">
                                No pending approvals recorded.
                              </td>
                            </tr>
                          ) : (
                            pending_ageing.deals.map((d: any) => (
                              <tr
                                key={d.opportunity_id_18}
                                className="hover:bg-[var(--bg-secondary)] transition-colors cursor-pointer"
                                onClick={() => setSelectedOppId(d.opportunity_id_18)}
                              >
                                <td className="py-2 px-2.5 text-left font-sans font-semibold text-[var(--text-primary)]" title={d.opportunity_name}>
                                  <div className="line-clamp-2 whitespace-normal break-words leading-snug">{d.opportunity_name}</div>
                                  <div className="text-xs font-normal text-[var(--text-muted)] line-clamp-1 whitespace-normal break-words">{d.account_name}</div>
                                </td>
                                <td className="py-2 px-2 text-center font-bold whitespace-nowrap text-amber-600 dark:text-amber-400">
                                  {formatCurrency(d.forecast_acv_amount)}
                                </td>
                                <td className="py-2 px-2 text-center whitespace-nowrap">
                                  <span className={`px-1.5 py-0.5 rounded text-xs font-bold ${
                                    d.days_pending >= 14 ? 'bg-rose-500/10 text-rose-600' : 'bg-amber-500/10 text-amber-600'
                                  }`}>
                                    {d.days_pending}d pending
                                  </span>
                                </td>
                                <td className="py-2 px-2 text-center whitespace-nowrap text-[var(--text-muted)]">
                                  {d.pending_since ? formatDate(d.pending_since) : '—'}
                                </td>
                                {!isKam && (
                                  <td className="py-2 px-2 text-center font-sans text-[var(--text-muted)] whitespace-normal leading-tight">
                                    {d.owner || d.opportunity_owner}
                                  </td>
                                )}
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </ScrollList>
                  </div>
                </div>
              </Card>
            </CardRow>
          </div>
        )
      })()}

      {/* 5. Trend of Approved % over recent snapshots Card */}
      {approved_trend.length > 0 && (
        <div id="approvals-trend" className="space-y-4 scroll-mt-24">
          <SectionHeading
            title="Approval rate trend"
            subtitle="Trajectory of Approved % over historical snapshots (% of ACV and % of Deals)"
          />
          <Card className="p-5 border border-[var(--border)] hover:border-[var(--primary)] transition-colors">
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3">
              {approved_trend.map((ts: any) => (
                <div
                  key={ts.snapshot_date}
                  className="bg-[var(--bg-secondary)]/60 p-3 rounded-lg border border-[var(--border)] flex flex-col justify-between"
                >
                  <div className="text-[11px] font-semibold text-[var(--text-muted)]">
                    {ts.snapshot_date}
                  </div>
                  <div className="my-2">
                    <div className="text-xl font-black text-emerald-600 dark:text-emerald-400 font-mono tabular-nums">
                      {ts.approved_pct_acv}%
                    </div>
                    <div className="text-[10px] text-[var(--text-muted)] font-semibold uppercase tracking-wider">
                      {ts.unit_acv}
                    </div>
                  </div>
                  <div className="pt-2 border-t border-[var(--border)] flex justify-between items-center text-[10px] font-mono">
                    <span className="text-[var(--text-muted)]">{ts.approved_pct_count}% ({ts.unit_count})</span>
                  </div>
                  <div className="text-[10px] text-[var(--text-muted)] mt-1 truncate">
                    {formatCurrency(ts.approved_acv)} / {formatCurrency(ts.total_acv)}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {/* 6. Approval movements since prior snapshot */}
      <div id="approvals-movements" className="space-y-4 scroll-mt-24">
        {(() => {
          const rawMoves = compareSnapshotId ? movements_custom : (movementsMode === 'yesterday' ? movements_yesterday : movements_lastweek);
          const moves = (rawMoves || []).map((m: any) => ({
            ...m,
            from_status: m.from_status === 'Pending-Approval' ? 'Pending Approval' : m.from_status,
            to_status: m.to_status === 'Pending-Approval' ? 'Pending Approval' : m.to_status,
          })).filter((m: any) => m.from_status !== m.to_status);

          const newlyAppr = moves.filter((m: any) => m.to_status === 'Approved');
          const newlyPend = moves.filter((m: any) => m.to_status === 'Pending Approval');
          const otherChanges = moves.filter((m: any) => m.to_status !== 'Approved' && m.to_status !== 'Pending Approval');

          const newlyApprIds = Array.from(new Set(newlyAppr.flatMap((m: any) => m.deal_ids || [])));
          const newlyPendIds = Array.from(new Set(newlyPend.flatMap((m: any) => m.deal_ids || [])));
          const otherIds = Array.from(new Set(otherChanges.flatMap((m: any) => m.deal_ids || [])));
          const moveCompare = compareSnapshot?.snapshot_date || (movementsMode === 'lastweek' ? 'last_week' : 'yesterday');

          const totalDeals = moves.reduce((sum: number, m: any) => sum + (m.count || 0), 0);
          const totalACV = moves.reduce((sum: number, m: any) => sum + (m.acv || 0), 0);

          const newlyApprCount = newlyAppr.reduce((s: number, m: any) => s + (m.count || 0), 0);
          const newlyApprAcv = newlyAppr.reduce((s: number, m: any) => s + (m.acv || 0), 0);
          const newlyPendCount = newlyPend.reduce((s: number, m: any) => s + (m.count || 0), 0);
          const newlyPendAcv = newlyPend.reduce((s: number, m: any) => s + (m.acv || 0), 0);
          const otherCount = otherChanges.reduce((s: number, m: any) => s + (m.count || 0), 0);
          const otherAcv = otherChanges.reduce((s: number, m: any) => s + (m.acv || 0), 0);

          const compareDateStr = compareSnapshot?.snapshot_date 
            ? formatDate(compareSnapshot.snapshot_date)
            : (movementsMode === 'yesterday' 
                ? (yesterday_date ? formatDate(yesterday_date) : 'yesterday')
                : (lastweek_date ? formatDate(lastweek_date) : 'last week'));

          const renderStatus = (st: string) => {
            const isNewly = st === 'Newly in this period' || st === 'New to slice'
            const isNotSubmitted = st === 'Not submitted' || st === 'Blank'
            const label = isNewly ? 'Newly in this period' : (isNotSubmitted ? 'Not submitted' : st)
            const tooltip = isNewly
              ? DEFINITIONS.newly_in_period
              : isNotSubmitted
              ? DEFINITIONS.not_submitted
              : undefined

            return (
              <span className="inline-flex items-center gap-1.5 font-semibold text-[11px] text-[var(--text-primary)]" title={tooltip}>
                <span className={isNewly ? 'text-teal-600 dark:text-teal-400 font-bold' : ''}>{label}</span>
                {tooltip && (
                  <span
                    className="inline-flex items-center justify-center w-3 h-3 rounded-full bg-slate-200 dark:bg-slate-700 text-[8px] font-bold text-slate-600 dark:text-slate-300 cursor-help"
                    title={tooltip}
                  >
                    i
                  </span>
                )}
              </span>
            );
          };

          const renderGroup = (title: string, helper: string, items: any[], badgeColor: string) => {
            const grpCount = items.reduce((s: number, m: any) => s + (m.count || 0), 0);
            const grpACV = items.reduce((s: number, m: any) => s + (m.acv || 0), 0);

            return (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between pt-2 pb-1 border-b border-[var(--border)]">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className={`px-2 py-0.5 rounded text-xs font-bold uppercase tracking-wider ${badgeColor}`}>
                        {title}
                      </span>
                      <span className="text-xs font-semibold text-[var(--text-muted)]">
                        ({grpCount} {grpCount === 1 ? 'deal' : 'deals'})
                      </span>
                    </div>
                    <p className="text-xs text-[var(--text-muted)] mt-0.5">{helper}</p>
                  </div>
                  {items.length > 0 && (
                    <span className="text-xs font-bold text-[var(--text-primary)] font-mono">
                      {formatCurrency(grpACV)}
                    </span>
                  )}
                </div>

                {items.length === 0 ? (
                  <div className="text-[11px] text-[var(--text-muted)] italic py-1.5 px-2">
                    No status movements in this group
                  </div>
                ) : (
                  <div className="divide-y divide-[var(--border)]">
                    {items.map((m: any, idx: number) => (
                      <div 
                        key={idx}
                        className="grid grid-cols-[1fr_24px_1fr_64px_110px] items-center gap-x-2.5 py-1.5 px-2 rounded-md hover:bg-[var(--bg-secondary)] transition-colors cursor-pointer text-xs"
                        onClick={() => {
                          const ids = (m.deal_ids && m.deal_ids.length > 0) ? m.deal_ids.join(',') : '__NONE__';
                          // Open only exact transition deal IDs (commented out old all-status filter):
                          // handleCellClick({ approval_status: m.to_status }, `${title}: From ${m.from_status} → ${m.to_status}`);
                          handleCellClick({
                            deal_ids: ids,
                            kind: 'approval_movement',
                            compare: moveCompare,
                            expectedCount: m.count,
                          }, `${title}: From ${m.from_status} → ${m.to_status}`);
                        }}
                      >
                        <div className="flex items-center justify-start min-w-0">
                          {renderStatus(m.from_status)}
                        </div>
                        <div className="flex items-center justify-center text-[var(--text-muted)] font-bold">
                          →
                        </div>
                        <div className="flex items-center justify-center min-w-0">
                          {renderStatus(m.to_status)}
                        </div>
                        <div className="text-center font-bold font-mono text-[var(--text-primary)] tabular-nums">
                          {m.count}
                        </div>
                        <div className="text-center font-bold font-mono text-[var(--text-primary)] tabular-nums">
                          {formatCurrency(m.acv)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          };

          return (
            <>
              <SectionHeading
                title={`Approval movements since ${compareDateStr}`}
                subtitle="Approval status transitions and net movement across governance states"
                action={
                  !compareSnapshotId ? (
                    <div className="flex bg-[var(--bg-secondary)] rounded-lg p-0.5 border border-[var(--border)]">
                      <button 
                        className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition-colors ${movementsMode === 'yesterday' ? 'bg-[var(--bg-primary)] shadow-sm text-[var(--text-primary)]' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}`} 
                        onClick={() => setMovementsMode('yesterday')}
                      >
                        Yesterday
                      </button>
                      <button 
                        className={`px-2.5 py-1 text-[11px] font-bold rounded-md transition-colors ${movementsMode === 'lastweek' ? 'bg-[var(--bg-primary)] shadow-sm text-[var(--text-primary)]' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'}`} 
                        onClick={() => setMovementsMode('lastweek')}
                      >
                        Last Week
                      </button>
                    </div>
                  ) : undefined
                }
              />
              <CardRow template="minmax(0, 1.15fr) minmax(0, 1fr)">
                {/* Table of changes */}
                <Card className="p-5 flex flex-col justify-between hover:border-[var(--primary)] transition-colors h-full min-w-0">
                  <div className="flex-1 flex flex-col min-h-0">
                    <div className="flex items-center justify-between gap-2 mb-3 pb-2.5 border-b border-[var(--border-subtle)] shrink-0">
                      <div>
                        <h3 className="font-bold text-sm uppercase tracking-wider text-[var(--text-primary)]">Status transition log</h3>
                        <p className="text-xs text-[var(--text-muted)] mt-0.5">Click any transition row to view deals</p>
                      </div>
                      <span className="text-xs font-mono text-[var(--text-muted)] shrink-0">
                        {totalDeals} shifts ({formatCurrency(totalACV)})
                      </span>
                    </div>

                    {/* Table Header */}
                    <div className="grid grid-cols-[1fr_24px_1fr_64px_110px] items-center gap-x-2.5 py-2 px-2 text-xs font-bold uppercase tracking-wider text-[var(--text-muted)] border-b border-[var(--border)] bg-[var(--bg-secondary)]/50 rounded-t-lg shrink-0">
                      <div className="text-left">From status</div>
                      <div className="text-center"></div>
                      <div className="text-center">To status</div>
                      <div className="text-center">Deals</div>
                      <div className="text-center">ACV</div>
                    </div>

                    <div className="flex-1 overflow-y-auto space-y-4 py-1 min-h-0">
                      {moves.length === 0 ? (
                        <div className="text-center py-8 text-[var(--text-muted)] text-xs italic">
                          No approval status changes recorded since {compareDateStr}.
                        </div>
                      ) : (
                        <>
                          {renderGroup(
                            'Newly approved',
                            'Deals that transitioned into Approved status',
                            newlyAppr,
                            'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                          )}
                          {renderGroup(
                            'Newly pending',
                            'Deals submitted and awaiting management approval',
                            newlyPend,
                            'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20'
                          )}
                          {renderGroup(
                            'Other changes',
                            'Deals with other status movements or adjustments',
                            otherChanges,
                            'bg-slate-500/10 text-slate-600 dark:text-slate-400 border border-slate-500/20'
                          )}
                        </>
                      )}
                    </div>

                    {/* Totals Row */}
                    <div className="mt-3 pt-2.5 border-t-2 border-[var(--border)] grid grid-cols-[1fr_24px_1fr_64px_110px] items-center gap-x-2.5 px-2 text-xs font-black text-[var(--text-primary)] bg-[var(--bg-secondary)]/30 rounded-b-lg shrink-0">
                      <div className="col-span-3 text-left">Total Changes</div>
                      <div className="text-center font-mono tabular-nums">{totalDeals}</div>
                      <div className="text-center font-mono tabular-nums">{formatCurrency(totalACV)}</div>
                    </div>
                  </div>
                </Card>

                {/* Movement ACV by Transition: Non-bar Flow / Donut visualization */}
                {transitionChartType === 'donut' ? (
                  <ChartCard
                    title="Movement ACV by Transition"
                    subtitle={`Transition volume since ${compareDateStr}`}
                    type="donut"
                    total={totalACV}
                    action={
                      <div className="flex bg-[var(--bg-secondary)] rounded-md p-0.5 border border-[var(--border)] text-xs font-bold">
                        <button
                          type="button"
                          className="px-2.5 py-0.5 rounded transition-colors text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                          onClick={() => setTransitionChartType('flow')}
                        >
                          Flow
                        </button>
                        <button
                          type="button"
                          className="px-2.5 py-0.5 rounded transition-colors bg-[var(--bg-card)] text-[var(--text-primary)] shadow-xs"
                          onClick={() => setTransitionChartType('donut')}
                        >
                          Donut
                        </button>
                      </div>
                    }
                    data={[
                      {
                        label: 'Newly approved',
                        value: newlyApprAcv,
                        formattedValue: formatCurrency(newlyApprAcv),
                        percentage: totalACV > 0 ? (newlyApprAcv / totalACV) * 100 : 0,
                        sublabel: `${newlyApprCount} deals`,
                        dealsCount: newlyApprCount,
                        color: '#10B981',
                        onClick: () => handleCellClick({
                          deal_ids: newlyApprIds.length > 0 ? newlyApprIds.join(',') : '__NONE__',
                          kind: 'approval_movement',
                          compare: moveCompare,
                          expectedCount: newlyApprCount,
                        }, 'Newly Approved Deals'),
                      },
                      {
                        label: 'Newly pending',
                        value: newlyPendAcv,
                        formattedValue: formatCurrency(newlyPendAcv),
                        percentage: totalACV > 0 ? (newlyPendAcv / totalACV) * 100 : 0,
                        sublabel: `${newlyPendCount} deals`,
                        dealsCount: newlyPendCount,
                        color: '#F59E0B',
                        onClick: () => handleCellClick({
                          deal_ids: newlyPendIds.length > 0 ? newlyPendIds.join(',') : '__NONE__',
                          kind: 'approval_movement',
                          compare: moveCompare,
                          expectedCount: newlyPendCount,
                        }, 'Newly Pending Deals'),
                      },
                      {
                        label: 'Other changes',
                        value: otherAcv,
                        formattedValue: formatCurrency(otherAcv),
                        percentage: totalACV > 0 ? (otherAcv / totalACV) * 100 : 0,
                        sublabel: `${otherCount} deals`,
                        dealsCount: otherCount,
                        color: '#64748B',
                        onClick: () => handleCellClick({
                          deal_ids: otherIds.length > 0 ? otherIds.join(',') : '__NONE__',
                          kind: 'approval_movement',
                          compare: moveCompare,
                          expectedCount: otherCount,
                        }, 'Other Approval Movements'),
                      },
                    ]}
                    footer={
                      <div className="text-[11px] text-[var(--text-muted)] flex items-center justify-between">
                        <span>Total shifted: {formatCurrency(totalACV)}</span>
                        <span>{totalDeals} deal shifts</span>
                      </div>
                    }
                  />
                ) : (
                  <Card className="p-5 flex flex-col justify-between hover:border-[var(--primary)] transition-colors h-full">
                    <div className="flex-1 flex flex-col min-h-0">
                      {/* Header */}
                      <div className="flex items-center justify-between gap-2 mb-3 pb-2.5 border-b border-[var(--border-subtle)] shrink-0">
                        <div>
                          <h3 className="font-bold text-sm uppercase tracking-wider text-[var(--text-primary)]">
                            Movement ACV by Transition
                          </h3>
                          <p className="text-xs text-[var(--text-muted)] mt-0.5">
                            Transition volume since {compareDateStr}
                          </p>
                        </div>
                        <div className="flex bg-[var(--bg-secondary)] rounded-md p-0.5 border border-[var(--border)] text-xs font-bold">
                          <button
                            type="button"
                            className="px-2.5 py-0.5 rounded transition-colors bg-[var(--bg-card)] text-[var(--text-primary)] shadow-xs"
                            onClick={() => setTransitionChartType('flow')}
                          >
                            Flow
                          </button>
                          <button
                            type="button"
                            className="px-2.5 py-0.5 rounded transition-colors text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                            onClick={() => setTransitionChartType('donut')}
                          >
                            Donut
                          </button>
                        </div>
                      </div>

                      {/* Proportional Segmented Flow Strip */}
                      {(() => {
                        const newlyApprPct = totalACV > 0 ? (newlyApprAcv / totalACV) * 100 : 0
                        const newlyPendPct = totalACV > 0 ? (newlyPendAcv / totalACV) * 100 : 0
                        const otherPct = totalACV > 0 ? (otherAcv / totalACV) * 100 : 0

                        return (
                          <div className="space-y-3 flex-1 flex flex-col min-h-0">
                            {/* Segmented Flow Bar */}
                            <div className="space-y-1 shrink-0">
                              <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)] font-mono">
                                <span>Volume distribution</span>
                                <span>100% of shifted ACV</span>
                              </div>
                              <div className="h-3.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden flex shadow-inner p-0.5 gap-0.5">
                                {newlyApprPct > 0 && (
                                  <div
                                    className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-400 transition-all duration-300 cursor-pointer hover:opacity-90"
                                    style={{ width: `${newlyApprPct}%` }}
                                    onClick={() => handleCellClick({
                                      deal_ids: newlyApprIds.length > 0 ? newlyApprIds.join(',') : '__NONE__',
                                      kind: 'approval_movement',
                                      compare: moveCompare,
                                      expectedCount: newlyApprCount,
                                    }, 'Newly Approved Deals')}
                                    title={`Newly approved: ${newlyApprPct.toFixed(1)}% (${formatCurrency(newlyApprAcv)})`}
                                  />
                                )}
                                {newlyPendPct > 0 && (
                                  <div
                                    className="h-full rounded-full bg-gradient-to-r from-amber-500 to-amber-400 transition-all duration-300 cursor-pointer hover:opacity-90"
                                    style={{ width: `${newlyPendPct}%` }}
                                    onClick={() => handleCellClick({
                                      deal_ids: newlyPendIds.length > 0 ? newlyPendIds.join(',') : '__NONE__',
                                      kind: 'approval_movement',
                                      compare: moveCompare,
                                      expectedCount: newlyPendCount,
                                    }, 'Newly Pending Deals')}
                                    title={`Newly pending: ${newlyPendPct.toFixed(1)}% (${formatCurrency(newlyPendAcv)})`}
                                  />
                                )}
                                {otherPct > 0 && (
                                  <div
                                    className="h-full rounded-full bg-gradient-to-r from-slate-500 to-slate-400 transition-all duration-300 cursor-pointer hover:opacity-90"
                                    style={{ width: `${otherPct}%` }}
                                    onClick={() => handleCellClick({
                                      deal_ids: otherIds.length > 0 ? otherIds.join(',') : '__NONE__',
                                      kind: 'approval_movement',
                                      compare: moveCompare,
                                      expectedCount: otherCount,
                                    }, 'Other Approval Movements')}
                                    title={`Other changes: ${otherPct.toFixed(1)}% (${formatCurrency(otherAcv)})`}
                                  />
                                )}
                              </div>
                            </div>

                            {/* 3 Interactive Transition Metric Cards */}
                            <div className="grid grid-cols-1 gap-2 flex-1 min-h-0 overflow-y-auto pr-1">
                              {/* Newly Approved Card */}
                              <div
                                className="p-2.5 rounded-lg border border-[var(--border)] border-l-4 border-l-emerald-500 bg-[var(--bg-secondary)]/40 hover:bg-[var(--bg-secondary)] transition-colors cursor-pointer flex items-center justify-between gap-3"
                                onClick={() => handleCellClick({
                                  deal_ids: newlyApprIds.length > 0 ? newlyApprIds.join(',') : '__NONE__',
                                  kind: 'approval_movement',
                                  compare: moveCompare,
                                  expectedCount: newlyApprCount,
                                }, 'Newly Approved Deals')}
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className="font-bold text-sm text-[var(--text-primary)] truncate">Newly Approved</span>
                                    <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 whitespace-nowrap">
                                      {newlyApprPct.toFixed(1)}% share
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                                    {newlyApprCount} {newlyApprCount === 1 ? 'deal' : 'deals'} moved into Approved
                                  </p>
                                </div>
                                <div className="text-right shrink-0">
                                  <div className="text-sm font-black text-emerald-600 dark:text-emerald-400 font-mono tabular-nums">
                                    {formatCurrency(newlyApprAcv)}
                                  </div>
                                  <span className="text-[10px] font-semibold text-emerald-600/80 hover:underline">
                                    View deals →
                                  </span>
                                </div>
                              </div>

                              {/* Newly Pending Card */}
                              <div
                                className="p-2.5 rounded-lg border border-[var(--border)] border-l-4 border-l-amber-500 bg-[var(--bg-secondary)]/40 hover:bg-[var(--bg-secondary)] transition-colors cursor-pointer flex items-center justify-between gap-3"
                                onClick={() => handleCellClick({
                                  deal_ids: newlyPendIds.length > 0 ? newlyPendIds.join(',') : '__NONE__',
                                  kind: 'approval_movement',
                                  compare: moveCompare,
                                  expectedCount: newlyPendCount,
                                }, 'Newly Pending Deals')}
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className="font-bold text-sm text-[var(--text-primary)] truncate">Newly Pending</span>
                                    <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 whitespace-nowrap">
                                      {newlyPendPct.toFixed(1)}% share
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                                    {newlyPendCount} {newlyPendCount === 1 ? 'deal' : 'deals'} awaiting approval
                                  </p>
                                </div>
                                <div className="text-right shrink-0">
                                  <div className="text-sm font-black text-amber-600 dark:text-amber-400 font-mono tabular-nums">
                                    {formatCurrency(newlyPendAcv)}
                                  </div>
                                  <span className="text-[10px] font-semibold text-amber-600/80 hover:underline">
                                    View deals →
                                  </span>
                                </div>
                              </div>

                              {/* Other Changes Card */}
                              <div
                                className="p-2.5 rounded-lg border border-[var(--border)] border-l-4 border-l-slate-400 bg-[var(--bg-secondary)]/40 hover:bg-[var(--bg-secondary)] transition-colors cursor-pointer flex items-center justify-between gap-3"
                                onClick={() => handleCellClick({
                                  deal_ids: otherIds.length > 0 ? otherIds.join(',') : '__NONE__',
                                  kind: 'approval_movement',
                                  compare: moveCompare,
                                  expectedCount: otherCount,
                                }, 'Other Approval Movements')}
                              >
                                <div className="min-w-0">
                                  <div className="flex items-center gap-2">
                                    <span className="font-bold text-sm text-[var(--text-primary)] truncate">Other Adjustments</span>
                                    <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-slate-500/10 text-slate-600 dark:text-slate-400 border border-slate-500/20 whitespace-nowrap">
                                      {otherPct.toFixed(1)}% share
                                    </span>
                                  </div>
                                  <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                                    {otherCount} {otherCount === 1 ? 'deal' : 'deals'} with other governance movements
                                  </p>
                                </div>
                                <div className="text-right shrink-0">
                                  <div className="text-sm font-black text-slate-700 dark:text-slate-300 font-mono tabular-nums">
                                    {formatCurrency(otherAcv)}
                                  </div>
                                  <span className="text-[10px] font-semibold text-slate-500 hover:underline">
                                    View deals →
                                  </span>
                                </div>
                              </div>
                            </div>
                          </div>
                        )
                      })()}
                    </div>

                    {/* Footer */}
                    <div className="mt-3 pt-2 border-t border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)] flex items-center justify-between shrink-0">
                      <span>Total shifted: <strong className="text-[var(--text-primary)] font-mono">{formatCurrency(totalACV)}</strong></span>
                      <span>{totalDeals} deal shifts</span>
                    </div>
                  </Card>
                )}
              </CardRow>
            </>
          );
        })()}
      </div>

      {modalOpen && (
        <DealListModal
          key={`${modalTitle}:${JSON.stringify(modalFilters)}`}
          title={modalTitle}
          isLoading={isDealsLoading}
          expectedCount={modalFilters?.expectedCount}
          deals={(
            (dealsData?.deals && dealsData.deals.length > 0)
              ? dealsData.deals
              : (modalFilters.approval_status === 'not_approved' ? (commit_not_approved.deals || []) : [])
          ).map((d: any) => ({
            ...d,
            owner: d.opportunity_owner || d.owner,
            stage: d.stage_number || d.stage,
          }))}
          deltaGroups={dealsData?.delta_groups}
          initialFilters={modalFilters?.kind ? undefined : modalFilters}
          onSelectOpp={setSelectedOppId}
          onClose={() => setModalOpen(false)}
        />
      )}
      {/* Fallback when rendered outside <Shell /> so Shell hosts only one shared OpportunityDrawer */}
      {!insideShell && <OpportunityDrawer oppId={selectedOppId} onClose={() => setSelectedOppId(null)} />}
    </motion.div>
  )
}
