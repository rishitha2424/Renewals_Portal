import React, { useState, useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertCircle,
  Clock,
  CalendarX2,
  ArrowRight,
  ArrowUpRight,
  ArrowDownRight,
  Minus,
  AlertTriangle,
  Settings,
  Check,
  RotateCcw,
  X,
} from 'lucide-react'
import { useAppStore } from '@/store/appStore'
import { useAuthStore } from '@/store/authStore'
import { useIsInsideShell, useUrlDealState } from '@/hooks/useDealUrlState'
import api from '@/api/client'
import { formatACV, formatCount, formatSignedACV, formatSignedCount, getMetricPolarity, getDeltaTextColor, formatDate, getForecastCategoryLabel } from '@/utils/format'
import Card from '@/components/ui/Card'
import SectionHeader from '@/components/ui/SectionHeader'
import { Skeleton } from '@/components/ui/Skeleton'
import { PageNoSnapshotState } from '@/components/ui/PageNoSnapshotState'
import { PageErrorState } from '@/components/ui/PageErrorState'
import DealListModal from '@/components/common/DealListModal'
import OpportunityDrawer from '@/components/overview/OpportunityDrawer'
import MetricToggle from '@/components/common/MetricToggle'
import ErrorBoundary from '@/components/common/ErrorBoundary'
import SectionNav from '@/components/common/SectionNav'
import ExcludedTypesNote from '@/components/common/ExcludedTypesNote'
import SectionHeading from '@/components/common/SectionHeading'
import Tile from '@/components/common/Tile'
import CardRow from '@/components/common/CardRow'
import InsightCard from '@/components/common/InsightCard'
import ChartCard from '@/components/common/ChartCard'
import ScrollList from '@/components/common/ScrollList'
import { getDelayedInsights, getTopDelayedDealsSignals } from '@/insights/generators'
import { format, parseISO } from 'date-fns'
import clsx from 'clsx'
import { useRuleDeals } from '@/hooks/useRuleDeals'
import SlippageBreakdown from '@/components/delayed/SlippageBreakdown'

const cn = (...classes: (string | undefined | null | false)[]) => classes.filter(Boolean).join(' ')
type MetricMode = 'Amount' | 'Count' | 'Both'

function DelayedContent() {
  const queryClient = useQueryClient()
  const { activeSnapshotId, globalFilters } = useAppStore()
  const { currentUser } = useAuthStore()
  const isKam = currentUser?.role === 'kam'
  const showDelayedRegions = !isKam || (currentUser?.kam_region_count ?? 0) >= 2
  const metricMode = (useAppStore((s: any) => s.metricMode) || 'Amount') as MetricMode

  const [compare, setCompare] = useState<'yesterday' | 'last_week'>('yesterday')
  const { modalState, openRuleDeals, closeRuleDeals } = useRuleDeals()
  /* const [selectedOppId, setSelectedOppId] = useState<string | null>(null) */
  const insideShell = useIsInsideShell()
  const { dealId: selectedOppId, openDeal: setSelectedOppId, closeDeal: closeOppDrawer } = useUrlDealState()

  const { compare: _ignored, ...filters } = globalFilters

  const { data: summary, isLoading, error, refetch } = useQuery({
    queryKey: ['v2-delayed-summary', activeSnapshotId, compare, filters],
    queryFn: async () => {
      const res = await api.get('/v2/delayed/summary', {
        params: { ...filters, as_of: activeSnapshotId ?? undefined, compare },
      })
      return res.data
    },
  })

  // Fetch Lost deals to build lost tables by region & BU
  const { data: lostDealsData } = useQuery({
    queryKey: ['v2-delayed-lost-deals', activeSnapshotId, filters],
    queryFn: async () => {
      const res = await api.get('/v2/delayed/deals', {
        params: { ...filters, as_of: activeSnapshotId ?? undefined, kind: 'lost' },
      })
      return res.data
    },
    enabled: Boolean(summary?.lost?.count)
  })

  const { lostByRegion, lostByBu } = React.useMemo(() => {
    const deals = lostDealsData?.deals || []
    const totalAcv = summary?.lost?.acv || 1

    const regMap: Record<string, { count: number; acv: number }> = {}
    const buMap: Record<string, { count: number; acv: number }> = {}

    deals.forEach((d: any) => {
      const r = d.region || 'Unknown'
      const b = d.business_unit_primary || d.business_unit || d.bu || 'Unknown'
      const acv = d.forecast_acv_amount || 0

      if (!regMap[r]) regMap[r] = { count: 0, acv: 0 }
      regMap[r].count += 1
      regMap[r].acv += acv

      if (!buMap[b]) buMap[b] = { count: 0, acv: 0 }
      buMap[b].count += 1
      buMap[b].acv += acv
    })

    const lostByRegion = Object.entries(regMap)
      .map(([name, val]) => ({ name, count: val.count, acv: val.acv, pct: (val.acv / totalAcv) * 100 }))
      .sort((a, b) => b.acv - a.acv)

    const lostByBu = Object.entries(buMap)
      .map(([name, val]) => ({ name, count: val.count, acv: val.acv, pct: (val.acv / totalAcv) * 100 }))
      .sort((a, b) => b.acv - a.acv)

    return { lostByRegion, lostByBu }
  }, [lostDealsData?.deals, summary?.lost?.acv])

  const delayedSections = React.useMemo(() => {
    const list: { id: string; title: string }[] = []
    if (summary?.total) {
      list.push({ id: 'delayed-top-kpis', title: 'Delayed Overview' })
    }
    if (summary?.by_region?.length) {
      list.push({ id: 'delayed-breakdowns', title: showDelayedRegions ? 'Delayed by Region' : 'Delayed by Category' })
    }
    const overdueCount = summary?.delayed_renewals?.overdue?.count ?? summary?.overdue?.count ?? 0
    if (overdueCount > 0 && summary?.ageing_breakdown?.length) {
      list.push({ id: 'delayed-ageing', title: 'Overdue Ageing' })
    }
    if (summary?.top_deals?.length) {
      list.push({ id: 'delayed-top-deals', title: 'Top 10 Delayed Deals' })
    }
    const slipCount = summary?.slippage?.total?.count ?? summary?.slippage?.count ?? summary?.slipped?.count
    if (slipCount != null) {
      list.push({ id: 'delayed-slippage-group', title: `Slippage to ${summary?.slippage?.next_year || '2027'}` })
    }
    const pName = summary?.period_label || summary?.data_slice || 'quarter'
    if (summary?.lost) {
      list.push({ id: 'delayed-lost-group', title: `Lost since start of ${pName}` })
    }
    if (!isKam && summary?.reconciliation?.sheets?.length) {
      list.push({ id: 'delayed-reconciliation', title: 'Reconciliation vs Manual Sheets' })
    }
    if (summary?.needs_review?.items?.length || (summary?.needs_review?.has_exceptions && summary?.needs_review?.types?.some((t: any) => t.count > 0))) {
      list.push({ id: 'delayed-needs-review', title: 'Needs review' })
    }
    return list
  }, [summary])

  if (error || summary?.error) {
    return <PageErrorState message={summary?.error || error?.toString() || "Couldn’t load this page. Try again"} onRetry={() => refetch()} />
  }

  if (isLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    )
  }

  if (!summary || !summary.total) {
    return <PageNoSnapshotState />
  }

  const handleDrill = (title: string, filters: any = {}) => {
    openRuleDeals(title, filters)
  }

  const yDateStr = summary.yesterday_date ? format(parseISO(summary.yesterday_date), 'dd MMM') : 'Yday'
  const wDateStr = summary.lastweek_date ? format(parseISO(summary.lastweek_date), 'dd MMM') : 'Wk'

  const isFuture = summary?.is_future || summary?.slippage?.is_future
  const delRenewals = summary?.delayed_renewals
  const delTot = summary?.delayed_renewals_total || delRenewals?.total
  const overdue = delRenewals?.overdue || summary?.overdue
  const delayedAhead = delRenewals?.ahead || summary?.ahead || delRenewals?.later_close || summary?.later_close
  const slipTot = summary?.slippage_total || summary?.slippage?.total || summary?.slippage?.overall

  const DualBoxDisplay = ({
    data,
    isOverdue,
    catTitle,
    catKind,
  }: {
    data: any
    isOverdue: boolean
    catTitle: string
    catKind: string
  }) => {
    const isFuturePeriod = summary?.is_future

    const renderBox = (
      label: string,
      delta: { count: number; acv: number } | null | undefined,
      compPeriod: 'yesterday' | 'last_week',
      dateLabel: string
    ) => {
      if (delta === null || delta === undefined || isFuturePeriod) {
        return (
          <div className="p-2.5 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border)] opacity-60 cursor-default flex-1">
            <div className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)] truncate">{label}</div>
            <div className="font-bold text-xs text-slate-400 dark:text-slate-500 tabular-nums mt-0.5">
              {isFuturePeriod ? 'n/a' : 'No baseline available'}
            </div>
          </div>
        )
      }

      const count = Math.abs(delta.count || 0)
      const acvVal = Math.abs(delta.acv || 0)
      const hasDeals = count > 0 || acvVal > 0
      const polarity = 'bad_when_higher'

      const acvNum = delta.acv ?? 0
      const cntNum = delta.count ?? 0

      const acvColor = acvNum === 0 ? 'text-slate-500 dark:text-slate-400 font-medium' : getDeltaTextColor(acvNum, polarity)
      const cntColor = cntNum === 0 ? 'text-slate-500 dark:text-slate-400 font-medium' : getDeltaTextColor(cntNum, polarity)
      const acvTxt = formatSignedACV(acvNum)
      const cntTxt = `${formatSignedCount(cntNum)} ${Math.abs(cntNum) === 1 ? 'deal' : 'deals'}`

      const periodName = compPeriod === 'yesterday' ? 'yesterday' : 'last week'
      const drawerTitle = `Changed deals - ${catTitle} vs ${periodName}`

      return (
        <div
          className="p-2.5 rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)] transition-all flex-1 cursor-pointer hover:border-[var(--brand-teal)]"
          onClick={(e) => {
            e.stopPropagation()
            handleDrill(drawerTitle, {
              kind: catKind.endsWith('_delta') ? catKind : `${catKind}_delta`,
              compare: compPeriod,
            })
          }}
          title={`Click to view deals changed since ${dateLabel}`}
        >
          <div className="flex items-center justify-between gap-1">
            <span className="text-xs font-semibold uppercase tracking-wider truncate text-[var(--text-muted)]">
              {label}
            </span>
          </div>
          <div className={cn('font-bold text-sm sm:text-base tabular-nums mt-0.5', acvColor)}>{acvTxt}</div>
          <div className={cn('text-xs font-medium tabular-nums', cntColor)}>{cntTxt}</div>
        </div>
      )
    }

    return (
      <div className="grid grid-cols-2 gap-2 mt-2">
        {renderBox('vs yesterday', data?.delayed_vs_yesterday, 'yesterday', yDateStr)}
        {renderBox('vs last week', data?.delayed_vs_lastweek, 'last_week', wDateStr)}
      </div>
    )
  }


  const DelayedKpiCard = ({
    title,
    definition,
    data,
    icon: Icon,
    accent,
    kind,
    isOverdue = false,
    comparePeriod = 'period_start',
  }: any) => {
    const isFuture = summary?.is_future
    const isNA = isFuture || data?.count === null
    const cnt = data?.count ?? 0
    const acvVal = data?.acv ?? 0
    const hasDeals = cnt > 0 || acvVal > 0

    const accentBorder = {
      amber: 'border-l-amber-500',
      rose: 'border-l-rose-500',
      slate: 'border-l-slate-400',
      teal: 'border-l-[#00A3AD]',
    }[accent as 'amber' | 'rose' | 'slate' | 'teal'] || 'border-l-[#00A3AD]'

    const iconTileClass = {
      amber: 'bg-amber-500/10 text-amber-600 dark:text-amber-400',
      rose: 'bg-rose-500/10 text-rose-600 dark:text-rose-400',
      slate: 'bg-slate-500/10 text-slate-600 dark:text-slate-300',
      teal: 'bg-[#00A3AD]/10 text-[#00A3AD]',
    }[accent as 'amber' | 'rose' | 'slate' | 'teal'] || 'bg-[#00A3AD]/10 text-[#00A3AD]'

    const drawerTitle = `${title} · quarter to date (${cnt} ${cnt === 1 ? 'deal' : 'deals'} · ${formatACV(acvVal)})`

    return (
      <div
        className={cn(
          'rounded-xl bg-[var(--bg-card)] border border-[var(--border)] border-l-4 shadow-[var(--card-shadow)]',
          accentBorder,
          'p-4 flex flex-col justify-between h-full items-stretch transition-colors select-none'
        )}
      >
        <div>
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="text-sm font-bold uppercase tracking-wider text-[var(--text-secondary)] truncate" title={title}>
              {title}
            </span>
          </div>
          {definition && (
            <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-normal mb-2.5 min-h-[28px] line-clamp-2">
              {definition}
            </p>
          )}
          <div
            className={cn('space-y-0.5 mb-2.5', !isNA && hasDeals ? 'cursor-pointer group' : 'cursor-not-allowed opacity-75')}
            onClick={() => {
              if (!isNA && hasDeals) {
                handleDrill(drawerTitle, {
                  kind,
                  compare: isOverdue ? undefined : comparePeriod,
                })
              }
            }}
            title={hasDeals ? `Click to view all deals for ${title}` : `0 deals`}
          >
            <div className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[var(--text-primary)] tabular-nums group-hover:underline">
              {isNA ? 'n/a' : formatACV(acvVal)}
            </div>
            <div className="text-xs sm:text-sm font-medium text-[var(--text-muted)] tabular-nums flex items-center justify-between">
              <span>{isNA ? 'n/a' : `${formatCount(cnt)} deals`}</span>
              <span className="text-xs font-semibold text-[var(--text-muted)]">
                {isFuture ? 'n/a' : (data?.baseline_label || 'Current')}
              </span>
            </div>
          </div>
        </div>
        <div className="pt-2 border-t border-[var(--border-subtle)]">
          <DualBoxDisplay
            data={data}
            isOverdue={isOverdue}
            catTitle={title}
            catKind={kind}
          />
        </div>
      </div>
    )
  }

  const DelayedAheadCard = ({
    title,
    definition,
    data,
    kind,
    onDrillSplit,
  }: any) => {
    const isFuture = summary?.is_future
    const isNA = isFuture || data?.count === null
    const cnt = data?.count ?? 0
    const acvVal = data?.acv ?? 0
    const hasDeals = cnt > 0 || acvVal > 0
    const drawerTitle = `${title} · quarter to date (${cnt} ${cnt === 1 ? 'deal' : 'deals'} · ${formatACV(acvVal)})`

    return (
      <div
        className={cn(
          'rounded-xl bg-[var(--bg-card)] border border-[var(--border)] border-l-4 border-l-amber-500 shadow-[var(--card-shadow)]',
          'p-4 flex flex-col justify-between h-full items-stretch transition-colors select-none'
        )}
      >
        <div>
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="text-sm font-bold uppercase tracking-wider text-[var(--text-secondary)] truncate" title={title}>
              {title}
            </span>
          </div>
          {definition && (
            <p className="text-xs sm:text-sm text-[var(--text-secondary)] leading-normal mb-2.5 min-h-[28px] line-clamp-2">
              {definition}
            </p>
          )}
          <div
            className={cn('space-y-0.5 mb-2.5', !isNA && hasDeals ? 'cursor-pointer group' : 'cursor-not-allowed opacity-75')}
            onClick={() => {
              if (!isNA && hasDeals) {
                handleDrill(drawerTitle, {
                  kind,
                  compare: 'period_start',
                })
              }
            }}
            title={hasDeals ? `Click to view all deals for ${title}` : '0 deals'}
          >
            <div className="text-2xl sm:text-3xl font-extrabold tracking-tight text-[var(--text-primary)] tabular-nums group-hover:underline">
              {isNA ? 'n/a' : formatACV(acvVal)}
            </div>
            <div className="text-xs sm:text-sm font-medium text-[var(--text-muted)] tabular-nums flex items-center justify-between">
              <span>{isNA ? 'n/a' : `${formatCount(cnt)} deals`}</span>
              <span className="text-xs font-semibold text-[var(--text-muted)]">
                {isFuture ? 'n/a' : (data?.baseline_label || 'Current')}
              </span>
            </div>
          </div>
        </div>

        {/* Data-driven split by when close date falls */}
        {data?.splits && (
          <div className="my-2 pt-2 border-t border-[var(--border-subtle)]">
            <div className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)] mb-1.5">
              Close Date Breakdown
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {Object.entries(data.splits).map(([sKey, sVal]: [string, any]) => {
                const sCnt = sVal.count || 0
                const sAcv = sVal.acv || 0
                const hasS = sCnt > 0 || sAcv > 0
                return (
                  <div
                    key={sKey}
                    onClick={(e) => {
                      e.stopPropagation()
                      if (hasS) onDrillSplit(sVal.label, sKey)
                    }}
                    className={cn(
                      'p-2 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)]/50 transition-colors',
                      hasS ? 'cursor-pointer hover:border-amber-500/50 hover:bg-amber-500/5' : 'opacity-60 cursor-default'
                    )}
                    title={hasS ? `Click to view ${sVal.label}` : '0 deals'}
                  >
                    <div className="text-xs font-medium text-[var(--text-secondary)] truncate" title={sVal.label}>
                      {sVal.label}
                    </div>
                    <div className="font-bold text-xs sm:text-sm tabular-nums text-[var(--text-primary)]">
                      {formatACV(sAcv)}
                    </div>
                    <div className="text-xs text-[var(--text-muted)] tabular-nums">
                      {sCnt} {sCnt === 1 ? 'deal' : 'deals'}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        )}

        <div className="pt-2 border-t border-[var(--border-subtle)]">
          <DualBoxDisplay
            data={data}
            isOverdue={false}
            catTitle={title}
            catKind={kind}
          />
        </div>
      </div>
    )
  }

  const delayedByPeriod: { period: string; label: string; count: number; acv: number }[] = Array.isArray(summary?.by_period)
    ? summary.by_period
    : []
  const delayedByRegion: any[] = Array.isArray(summary?.by_region) ? summary.by_region : []

  return (
    <div className="space-y-6">
      <SectionNav sections={delayedSections} />

      {/* Aligned Section Header with integrated controls (no combined banner) */}
      <SectionHeader
        title="Delayed Renewals and Slippage"
        subtitle={`Renewals in ${summary.data_slice} tracked for timing delays, slippage to 2027, and removals.`}
        actions={
          <div className="flex flex-wrap items-center gap-3">
            <MetricToggle />
            <div className="h-9 inline-flex items-center rounded-md border border-[var(--border)] bg-[var(--bg-secondary)] p-0.5 text-xs font-medium">
              <button
                type="button"
                onClick={() => setCompare('yesterday')}
                className={clsx(
                  'h-full px-3 rounded-sm transition-colors flex items-center justify-center',
                  compare === 'yesterday'
                    ? 'bg-[var(--bg-card)] text-[var(--text-primary)] shadow-sm'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                )}
              >
                vs Yesterday
              </button>
              <button
                type="button"
                onClick={() => setCompare('last_week')}
                className={clsx(
                  'h-full px-3 rounded-sm transition-colors flex items-center justify-center',
                  compare === 'last_week'
                    ? 'bg-[var(--bg-card)] text-[var(--text-primary)] shadow-sm'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                )}
              >
                vs Last Week
              </button>
            </div>
          </div>
        }
      />

      <ExcludedTypesNote
        excluded={summary?.other_types_excluded}
        onViewDeals={() => handleDrill('Other Types Excluded', { kind: 'other_types' })}
      />

      {(!isLoading && (summary?.total?.count ?? 0) === 0 && (summary?.slippage_to_2027?.count ?? 0) === 0) && (
        <div className="card p-8 text-center text-sm text-[var(--text-muted)]">
          No deals for this selection
        </div>
      )}

      {/* ────────────────── 1. DELAYED BLOCK: SEPARATE ALIGNED CARDS ────────────────── */}
      {(() => {
        const overdueCount = overdue?.count ?? 0
        const overdueAcv = overdue?.acv ?? 0
        const aheadCount = delayedAhead?.count ?? 0
        const aheadAcv = delayedAhead?.acv ?? 0
        const totalDelayedAcv = delTot?.acv || 0
        const totalDelayedCnt = delTot?.count || 0
        const hasDelayedDeals = totalDelayedCnt > 0 || totalDelayedAcv > 0
        const maxPeriodAcv = Math.max(...delayedByPeriod.map((p) => p.acv || 0), 1)
        const largestPeriodKey = delayedByPeriod.reduce(
          (best, p) => ((p.acv || 0) > (best?.acv ?? -1) ? p : best),
          delayedByPeriod[0] as (typeof delayedByPeriod)[number] | undefined
        )?.period
        /* Card (c) maxRegAcv no longer needed after restoring By region pills inside Delayed Total:
        const maxRegAcv = Math.max(...delayedByRegion.map((r: any) => r.acv || 0), 1)
        const hasRegionCard = showDelayedRegions && delayedByRegion.length > 0 */

        return (
          /* Old single-container wrapper commented out — split into separate aligned cards:
          <div
            id="delayed-top-kpis"
            className="rounded-xl bg-[var(--bg-card)] border border-[var(--border)] border-l-4 border-l-[#F43F5E] shadow-[var(--card-shadow)] p-5 scroll-mt-24"
          > */
          <div
            id="delayed-top-kpis"
            className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch scroll-mt-24"
          >
            {/* Card (a): Delayed Summary Tile */}
            <Card
              className="lg:col-span-5 border-l-4 border-l-[#F43F5E] p-5 flex flex-col justify-between gap-4 h-full"
            >
              <div>
                <div
                  onClick={() => hasDelayedDeals && handleDrill(`Delayed Renewals Total (${formatCount(totalDelayedCnt)} deals · ${formatACV(totalDelayedAcv)})`, { kind: 'delayed_total' })}
                  className={cn(hasDelayedDeals ? 'cursor-pointer group' : 'cursor-default opacity-80')}
                  title={hasDelayedDeals ? 'Click to view all delayed deals' : '0 deals'}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-sm font-bold uppercase tracking-wider text-rose-700 dark:text-rose-300">
                      Delayed Total
                    </span>
                    <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/20 tabular-nums">
                      {formatCount(totalDelayedCnt)} {totalDelayedCnt === 1 ? 'deal' : 'deals'}
                    </span>
                  </div>
                  <div className="text-3xl sm:text-4xl font-extrabold tracking-tight text-[var(--text-primary)] tabular-nums group-hover:underline">
                    {formatACV(totalDelayedAcv)}
                  </div>
                </div>

                {/* Overdue / Close date ahead split — compact inline clickable text under total */}
                {/* Old 2-box grid commented out to reduce Delayed Total tile height:
                <div className="grid grid-cols-2 gap-2 mt-3">
                  <button
                    type="button"
                    disabled={overdueCount <= 0 && overdueAcv <= 0}
                    onClick={() => (overdueCount > 0 || overdueAcv > 0) && handleDrill(`Overdue Deals (${overdueCount} deals · ${formatACV(overdueAcv)})`, { kind: 'overdue' })}
                    className={cn(
                      'p-2.5 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)]/55 text-left transition-colors',
                      (overdueCount > 0 || overdueAcv > 0) ? 'cursor-pointer hover:border-rose-500/45' : 'opacity-60 cursor-default'
                    )}
                    title={overdueCount > 0 ? 'Click to view Overdue deals' : '0 overdue deals'}
                  >
                    <div className="text-xs font-semibold text-[var(--text-muted)] truncate">Overdue</div>
                    <div className="flex items-baseline justify-between gap-1 mt-0.5 tabular-nums">
                      <span className="text-sm font-extrabold text-[var(--text-primary)]">{formatACV(overdueAcv)}</span>
                      <span className="text-xs font-semibold text-rose-600 dark:text-rose-400">{overdueCount}d</span>
                    </div>
                  </button>
                  <button
                    type="button"
                    disabled={aheadCount <= 0 && aheadAcv <= 0}
                    onClick={() => (aheadCount > 0 || aheadAcv > 0) && handleDrill(`Delayed, close date ahead (${aheadCount} deals · ${formatACV(aheadAcv)})`, { kind: 'delayed_ahead', compare: 'period_start' })}
                    className={cn(
                      'p-2.5 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)]/55 text-left transition-colors',
                      (aheadCount > 0 || aheadAcv > 0) ? 'cursor-pointer hover:border-amber-500/45' : 'opacity-60 cursor-default'
                    )}
                    title={aheadCount > 0 ? 'Click to view close-date-ahead delayed deals' : '0 deals'}
                  >
                    <div className="text-xs font-semibold text-[var(--text-muted)] truncate">Close date ahead</div>
                    <div className="flex items-baseline justify-between gap-1 mt-0.5 tabular-nums">
                      <span className="text-sm font-extrabold text-[var(--text-primary)]">{formatACV(aheadAcv)}</span>
                      <span className="text-xs font-semibold text-amber-600 dark:text-amber-400">{aheadCount}d</span>
                    </div>
                  </button>
                </div> */}
                <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-[var(--text-secondary)] tabular-nums">
                  <button
                    type="button"
                    disabled={overdueCount <= 0 && overdueAcv <= 0}
                    onClick={() => (overdueCount > 0 || overdueAcv > 0) && handleDrill(`Overdue Deals (${overdueCount} deals · ${formatACV(overdueAcv)})`, { kind: 'overdue' })}
                    className={cn(
                      'inline-flex items-baseline gap-1 bg-transparent border-0 p-0',
                      (overdueCount > 0 || overdueAcv > 0) ? 'cursor-pointer hover:underline' : 'opacity-60 cursor-default'
                    )}
                    title={overdueCount > 0 ? `Overdue: ${formatACV(overdueAcv)} (${overdueCount} deals) — click to view` : '0 overdue deals'}
                  >
                    <span>Overdue</span>
                    <span className="font-bold text-rose-600 dark:text-rose-400">{overdueCount}</span>
                  </button>
                  <span className="text-[var(--text-muted)]" aria-hidden="true">·</span>
                  <button
                    type="button"
                    disabled={aheadCount <= 0 && aheadAcv <= 0}
                    onClick={() => (aheadCount > 0 || aheadAcv > 0) && handleDrill(`Delayed, close date ahead (${aheadCount} deals · ${formatACV(aheadAcv)})`, { kind: 'delayed_ahead', compare: 'period_start' })}
                    className={cn(
                      'inline-flex items-baseline gap-1 bg-transparent border-0 p-0',
                      (aheadCount > 0 || aheadAcv > 0) ? 'cursor-pointer hover:underline' : 'opacity-60 cursor-default'
                    )}
                    title={aheadCount > 0 ? `Close date ahead: ${formatACV(aheadAcv)} (${aheadCount} deals) — click to view` : '0 deals'}
                  >
                    <span>Close date ahead</span>
                    <span className="font-bold text-amber-600 dark:text-amber-400">{aheadCount}</span>
                  </button>
                </div>
              </div>

              {/* Deltas: vs yesterday / vs last week */}
              <div className="mt-auto pt-3 border-t border-[var(--border-subtle)]">
                <DualBoxDisplay
                  data={delTot}
                  isOverdue={true}
                  catTitle="Delayed Total"
                  catKind="delayed_total"
                />
              </div>

              {/* Region pill list inside Delayed Total tile (Management & multi-region KAM; hidden for 1-region KAM) */}
              {showDelayedRegions && delayedByRegion.length > 0 && (
                <div className="pt-3 border-t border-[var(--border-subtle)]">
                  <div className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)] mb-2">
                    By region
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {delayedByRegion.map((reg: any) => (
                      <button
                        key={reg.label}
                        type="button"
                        onClick={() => handleDrill(`Delayed Deals · ${reg.label} (${reg.count} deals · ${formatACV(reg.acv)})`, { kind: 'delayed_total', region: reg.label })}
                        className="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)]/60 hover:border-rose-500/40 text-xs transition-colors cursor-pointer"
                      >
                        <span className="font-semibold text-[var(--text-secondary)] truncate" title={reg.label}>{reg.label}</span>
                        <span className="tabular-nums shrink-0">
                          <span className="font-bold text-[var(--text-primary)]">{formatACV(reg.acv)}</span>{' '}
                          <span className="text-[var(--text-muted)]">({reg.count})</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </Card>

            {/* Card (b): Delayed renewals by period Chart Card */}
            <Card className="lg:col-span-7 p-5 flex flex-col justify-between h-full">
              <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2.5 mb-2 border-b border-[var(--border-subtle)] shrink-0">
                <div>
                  <h3 className="text-sm font-bold uppercase tracking-wider text-rose-700 dark:text-rose-300">
                    Delayed renewals by period
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                    Service start period that caused the delay
                  </p>
                </div>
                <span className="text-xs font-semibold text-[var(--text-muted)] tabular-nums">
                  {delayedByPeriod.length} {delayedByPeriod.length === 1 ? 'period' : 'periods'}
                </span>
              </div>

              {delayedByPeriod.length === 0 ? (
                <p className="text-sm text-[var(--text-muted)] py-6 text-center my-auto">
                  No delayed renewals by period for this selection.
                </p>
              ) : (
                <div className="relative flex-1 flex flex-col justify-evenly gap-2 py-1">
                  {/* Subtle vertical gridlines across the bar zone */}
                  <div className="grid grid-cols-[88px_1fr_70px_54px_44px] sm:grid-cols-[96px_1fr_74px_58px_46px] items-stretch gap-2 pointer-events-none absolute inset-0 py-1 px-1.5">
                    <div />
                    <div className="relative h-full">
                      <div className="absolute inset-y-0 left-1/4 border-l border-dashed border-slate-200/80 dark:border-slate-700/50" />
                      <div className="absolute inset-y-0 left-1/2 border-l border-dashed border-slate-200/80 dark:border-slate-700/50" />
                      <div className="absolute inset-y-0 left-3/4 border-l border-dashed border-slate-200/80 dark:border-slate-700/50" />
                      <div className="absolute inset-y-0 right-0 border-l border-dashed border-slate-200/80 dark:border-slate-700/50" />
                    </div>
                    <div />
                    <div />
                    <div />
                  </div>

                  {delayedByPeriod.map((p) => {
                    const pct = totalDelayedAcv > 0 ? ((p.acv || 0) / totalDelayedAcv) * 100 : 0
                    const barWidthPct = Math.max(4, Math.min(100, ((p.acv || 0) / maxPeriodAcv) * 100))
                    const isLargest = p.period === largestPeriodKey
                    return (
                      <button
                        key={p.period}
                        type="button"
                        onClick={() => handleDrill(`Delayed Renewals · ${p.label} (${p.count} deals · ${formatACV(p.acv)})`, { kind: 'delayed_total', start_period: p.period })}
                        data-largest={isLargest ? 'true' : 'false'}
                        className={cn(
                          'relative z-10 w-full grid grid-cols-[88px_1fr_70px_54px_44px] sm:grid-cols-[96px_1fr_74px_58px_46px] items-center gap-2 px-1.5 py-1.5 rounded-lg transition-colors cursor-pointer text-left',
                          isLargest
                            ? 'bg-rose-500/8 dark:bg-rose-500/12 ring-1 ring-rose-500/25 hover:bg-rose-500/12'
                            : 'hover:bg-[var(--bg-secondary)]/70'
                        )}
                        title={`${p.label}: ${formatACV(p.acv)} · ${p.count} deals (${pct.toFixed(1)}%)`}
                      >
                        <span className={cn(
                          'text-xs sm:text-sm whitespace-nowrap truncate text-left',
                          isLargest ? 'font-extrabold text-rose-700 dark:text-rose-300' : 'font-bold text-[var(--text-primary)]'
                        )}>
                          {p.label}
                        </span>
                        <div className="flex items-center min-w-0">
                          <div
                            className="h-6 rounded-md shadow-xs transition-all duration-300"
                            style={{
                              width: `${barWidthPct}%`,
                              background: isLargest
                                ? 'linear-gradient(90deg, #be123c 0%, #f43f5e 100%)'
                                : 'linear-gradient(90deg, #e11d48 0%, #fb7185 100%)',
                            }}
                          />
                        </div>
                        <span className="text-xs sm:text-sm font-extrabold text-[var(--text-primary)] tabular-nums text-right whitespace-nowrap">
                          {formatACV(p.acv)}
                        </span>
                        <span className="text-xs font-semibold text-rose-700 dark:text-rose-300 tabular-nums text-right whitespace-nowrap">
                          {p.count} {p.count === 1 ? 'deal' : 'deals'}
                        </span>
                        <span className="text-xs font-medium text-[var(--text-muted)] tabular-nums text-right whitespace-nowrap">
                          {pct.toFixed(1)}%
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}
            </Card>

            {/* Standalone Card (c): Delayed by region commented out per user request:
            {hasRegionCard && (
              <Card id="delayed-by-region-card" className="p-5 flex flex-col justify-between h-full">
                <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2.5 mb-2 border-b border-[var(--border-subtle)] shrink-0">
                  <div>
                    <h3 className="text-sm font-bold uppercase tracking-wider text-rose-700 dark:text-rose-300">
                      Delayed by region
                    </h3>
                    <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                      Territory share of delayed renewals
                    </p>
                  </div>
                  <span className="text-xs font-semibold text-[var(--text-muted)] tabular-nums">
                    {totalDelayedCnt} deals · {formatACV(totalDelayedAcv)}
                  </span>
                </div>

                <div className="relative flex-1 flex flex-col justify-evenly gap-2 py-1">
                  {delayedByRegion.map((reg: any, idx: number) => {
                    const pct = totalDelayedAcv > 0 ? ((reg.acv || 0) / totalDelayedAcv) * 100 : 0
                    const barWidthPct = Math.max(4, Math.min(100, ((reg.acv || 0) / maxRegAcv) * 100))
                    const isLargest = idx === 0 && (reg.acv || 0) > 0
                    return (
                      <button
                        key={reg.label}
                        type="button"
                        onClick={() => handleDrill(`Delayed Deals · ${reg.label} (${reg.count} deals · ${formatACV(reg.acv)})`, { kind: 'delayed_total', region: reg.label })}
                        className={cn(
                          'w-full grid grid-cols-[96px_1fr_70px_54px_44px] sm:grid-cols-[110px_1fr_74px_56px_46px] items-center gap-2 px-1.5 py-1.5 rounded-lg transition-colors cursor-pointer text-left',
                          isLargest
                            ? 'bg-rose-500/8 dark:bg-rose-500/12 ring-1 ring-rose-500/25 hover:bg-rose-500/12'
                            : 'hover:bg-[var(--bg-secondary)]/70'
                        )}
                        title={`${reg.label}: ${formatACV(reg.acv)} · ${reg.count} deals (${pct.toFixed(1)}%)`}
                      >
                        <span className={cn(
                          'text-xs sm:text-sm truncate text-left',
                          isLargest ? 'font-extrabold text-rose-700 dark:text-rose-300' : 'font-bold text-[var(--text-primary)]'
                        )} title={reg.label}>
                          {reg.label}
                        </span>
                        <div className="flex items-center min-w-0">
                          <div
                            className="h-5 rounded-md shadow-xs transition-all duration-300"
                            style={{
                              width: `${barWidthPct}%`,
                              background: isLargest
                                ? 'linear-gradient(90deg, #be123c 0%, #f43f5e 100%)'
                                : 'linear-gradient(90deg, #e11d48 0%, #fb7185 100%)',
                            }}
                          />
                        </div>
                        <span className="text-xs sm:text-sm font-extrabold text-[var(--text-primary)] tabular-nums text-right whitespace-nowrap">
                          {formatACV(reg.acv)}
                        </span>
                        <span className="text-xs font-semibold text-rose-700 dark:text-rose-300 tabular-nums text-right whitespace-nowrap">
                          {reg.count} {reg.count === 1 ? 'deal' : 'deals'}
                        </span>
                        <span className="text-xs font-medium text-[var(--text-muted)] tabular-nums text-right whitespace-nowrap">
                          {pct.toFixed(1)}%
                        </span>
                      </button>
                    )
                  })}
                </div>
              </Card>
            )}
            */}
          </div>
        )
      })()}

      {/* ────────────────── SECTION 1: DELAYED RENEWALS BY REGION (OR FORECAST CATEGORY FOR 1-REGION KAM) ────────────────── */}
      <div id="delayed-breakdowns" className="space-y-4 scroll-mt-24">
        <SectionHeading
          title={showDelayedRegions ? 'Delayed renewals by region' : 'Delayed renewals by forecast category'}
          subtitle={
            isKam
              ? 'Service started before this month and the deal is not yet closed (includes deals whose close date is still in the future; depends on snapshot as-of date).'
              : 'Service has ended, renewal not closed yet (depends on snapshot as-of date, not selected period).'
          }
          badge={
            delTot?.count != null ? (
              <span className="px-2 py-0.5 rounded text-xs font-semibold bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/20">
                {delTot.count} deals · {formatACV(delTot.acv)}
              </span>
            ) : undefined
          }
          action={
            summary.delayed_pct_of_quarter != null ? (
              <span className="text-xs font-semibold px-2.5 py-1 rounded-md bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-500/20 whitespace-nowrap">
                {summary.delayed_pct_of_quarter}% of Quarter Total ({formatACV(delTot?.acv || 0)} of {formatACV(summary.quarter_total_acv || 0)})
              </span>
            ) : undefined
          }
        />

        {/* Fallback Notice */}
        {Boolean(summary.fallback_used || summary.delayed_renewals?.fallback_used) && (
          <div className="flex items-center gap-2 px-3.5 py-2 rounded-lg bg-sky-500/10 border border-sky-500/25 text-sky-800 dark:text-sky-300 text-xs">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span><strong>Notice:</strong> Group column missing or matched no deals. Fallback rule active: showing open renewals with Service Expiry before start of the quarter.</span>
          </div>
        )}

        {/* Other types excluded notice */}
        {(() => {
          const othItem = summary.needs_review?.items?.find((i: any) => i.type === 'other_types')
          if (!othItem || othItem.count <= 0) return null
          return (
            <div className="flex items-center justify-between px-3.5 py-2.5 rounded-lg bg-slate-500/10 border border-slate-500/20 text-slate-700 dark:text-slate-300 text-xs">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-slate-500 shrink-0" />
                <span>
                  Other types excluded: <strong>{othItem.count} {othItem.count === 1 ? 'deal' : 'deals'} / {formatACV(othItem.acv)}</strong> (shown in Needs review)
                </span>
              </div>
              <button
                onClick={() => handleDrill('Other types excluded from Delayed', { kind: 'needs_review', review_type: 'other_types' })}
                className="underline hover:text-slate-900 dark:hover:text-white font-semibold cursor-pointer text-xs ml-3 whitespace-nowrap"
              >
                view deals →
              </button>
            </div>
          )
        })()}

        {/* Delayed ACV by Region (no forecast category split) + Delay Summary */}
        <CardRow cols="minmax(0, 1.35fr) minmax(0, 1fr)" gap="gap-5">
          <Card className="p-5 flex flex-col justify-between h-full border border-[var(--border)] shadow-xs">
            <div className="flex-1 flex flex-col min-h-0">
              <div className="flex items-center justify-between pb-2.5 mb-3 border-b border-[var(--border-subtle)] shrink-0">
                <h3 className="font-bold text-sm text-[var(--text-primary)] uppercase tracking-wider">
                  {showDelayedRegions ? 'Delayed ACV by region' : 'Delayed ACV by forecast category'}
                </h3>
                <span className="text-xs text-[var(--text-muted)] font-mono">
                  {metricMode === 'Count' ? 'Deals' : 'ACV & Deals'}
                </span>
              </div>
              <div className="rounded-lg border border-[var(--border-subtle)] overflow-hidden flex-1 flex flex-col my-1">
                <table id="delayed-by-region-table" className="data-table w-full table-fixed text-sm text-left h-full" style={{ width: '100%', height: '100%' }}>
                  <colgroup>
                    <col style={{ width: '26%' }} />
                    <col style={{ width: '20%' }} />
                    <col style={{ width: '14%' }} />
                    <col style={{ width: '14%' }} />
                    <col style={{ width: '26%' }} />
                  </colgroup>
                  <thead className="bg-[var(--bg-secondary)]">
                    <tr className="h-10">
                      <th className="px-3.5 py-2.5 text-left font-bold text-[var(--text-muted)]">
                        {showDelayedRegions ? 'Region' : 'Forecast Category'}
                      </th>
                      <th className="px-2.5 py-2.5 text-center font-bold text-rose-700 dark:text-rose-300">Delayed ACV</th>
                      <th className="px-2.5 py-2.5 text-center font-bold text-[var(--text-muted)]">Share</th>
                      <th className="px-2.5 py-2.5 text-center font-bold text-[var(--text-muted)]">Deals</th>
                      <th className="px-3 py-2.5 text-center font-bold text-[var(--text-muted)]">
                        {compare === 'yesterday' ? `vs ${yDateStr}` : `vs ${wDateStr}`}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {(showDelayedRegions ? delayedByRegion : (Array.isArray(summary?.by_category) ? summary.by_category : [])).map((r: any) => {
                      const share = delTot?.acv > 0 ? ((r.acv || 0) / delTot.acv) * 100 : 0
                      const dObj = compare === 'yesterday' ? r.delayed_vs_yesterday : r.delayed_vs_lastweek
                      const dAcv = dObj?.acv ?? 0
                      const dCnt = dObj?.count ?? 0
                      const displayLabel = showDelayedRegions ? r.label : getForecastCategoryLabel(r.label)
                      return (
                        <tr
                          key={r.label}
                          onClick={() =>
                            showDelayedRegions
                              ? handleDrill(`Delayed Deals · ${r.label} (${r.count} deals · ${formatACV(r.acv)})`, { kind: 'delayed_total', region: r.label })
                              : handleDrill(`Delayed Deals · ${displayLabel} (${r.count} deals · ${formatACV(r.acv)})`, { kind: 'delayed_total', category: r.label })
                          }
                          className="hover:bg-[var(--bg-secondary)]/70 cursor-pointer transition-colors"
                        >
                          <td className="px-3.5 py-3.5 text-left font-semibold text-[var(--text-primary)] truncate" title={displayLabel}>{displayLabel}</td>
                          <td className="px-2.5 py-3.5 text-center font-bold tabular-nums text-rose-700 dark:text-rose-300">{formatACV(r.acv)}</td>
                          <td className="px-2.5 py-3.5 text-center tabular-nums text-[var(--text-muted)] font-medium">
                            {share.toFixed(1)}%
                          </td>
                          <td className="px-2.5 py-3.5 text-center font-semibold tabular-nums text-[var(--text-primary)]">{formatCount(r.count)}</td>
                          <td
                            className={cn(
                              'px-3 py-3.5 text-center tabular-nums text-xs',
                              dObj != null && 'cursor-pointer hover:underline'
                            )}
                            onClick={(e) => {
                              e.stopPropagation()
                              if (dObj != null) {
                                const compP = compare === 'yesterday' ? 'yesterday' : 'last_week'
                                const periodWord = compare === 'yesterday' ? 'yesterday' : 'last week'
                                if (showDelayedRegions) {
                                  handleDrill(`Changed deals - Delayed ${r.label} vs ${periodWord}`, { kind: 'delayed_total_delta', compare: compP, region: r.label })
                                } else {
                                  handleDrill(`Changed deals - Delayed ${displayLabel} vs ${periodWord}`, { kind: 'delayed_total_delta', compare: compP, category: r.label })
                                }
                              }
                            }}
                          >
                            {dObj == null ? (
                              <span className="text-[var(--text-muted)]">{summary?.is_future ? 'n/a' : 'No baseline available'}</span>
                            ) : dAcv === 0 && dCnt === 0 ? (
                              <span className="text-[var(--text-muted)]">0 · $0</span>
                            ) : (
                              <span>
                                <span className={dAcv === 0 ? 'text-[var(--text-muted)]' : getDeltaTextColor(dAcv, 'bad_when_higher')}>{formatSignedACV(dAcv)}</span>
                                {' '}
                                <span className={dCnt === 0 ? 'text-[var(--text-muted)]' : getDeltaTextColor(dCnt, 'bad_when_higher')}>({formatSignedCount(dCnt)})</span>
                              </span>
                            )}
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                  <tfoot>
                    <tr
                      onClick={() => handleDrill(`Delayed Renewals Total (${formatCount(delTot?.count || 0)} deals · ${formatACV(delTot?.acv || 0)})`, { kind: 'delayed_total' })}
                      className="bg-[var(--bg-secondary)] font-bold border-t-2 border-[var(--border)] cursor-pointer hover:bg-[var(--bg-secondary)]/80 h-12"
                    >
                      <td className="px-3.5 py-3 text-left text-[var(--text-primary)]">Total</td>
                      <td className="px-2.5 py-3 text-center tabular-nums text-rose-700 dark:text-rose-300">{formatACV(delTot?.acv || 0)}</td>
                      <td className="px-2.5 py-3 text-center tabular-nums text-[var(--text-muted)]">100.0%</td>
                      <td className="px-2.5 py-3 text-center tabular-nums text-[var(--text-primary)]">{formatCount(delTot?.count || 0)}</td>
                      <td
                        className="px-3 py-3 text-center tabular-nums text-xs"
                        onClick={(e) => {
                          e.stopPropagation()
                          const totD = compare === 'yesterday' ? delTot?.delayed_vs_yesterday : delTot?.delayed_vs_lastweek
                          if (totD != null) {
                            const periodWord = compare === 'yesterday' ? 'yesterday' : 'last week'
                            handleDrill(`Changed deals - Delayed Renewals Total vs ${periodWord}`, { kind: 'delayed_total_delta', compare: compare === 'yesterday' ? 'yesterday' : 'last_week' })
                          }
                        }}
                      >
                        {(() => {
                          const totD = compare === 'yesterday' ? delTot?.delayed_vs_yesterday : delTot?.delayed_vs_lastweek
                          if (!totD) return <span className="text-[var(--text-muted)]">{summary?.is_future ? 'n/a' : 'No baseline available'}</span>
                          const tAcv = totD.acv ?? 0
                          const tCnt = totD.count ?? 0
                          if (tAcv === 0 && tCnt === 0) return <span className="text-[var(--text-muted)]">0 · $0</span>
                          return (
                            <span>
                              <span className={tAcv === 0 ? 'text-[var(--text-muted)]' : getDeltaTextColor(tAcv, 'bad_when_higher')}>{formatSignedACV(tAcv)}</span>
                              {' '}
                              <span className={tCnt === 0 ? 'text-[var(--text-muted)]' : getDeltaTextColor(tCnt, 'bad_when_higher')}>({formatSignedCount(tCnt)})</span>
                            </span>
                          )
                        })()}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {/* StatStrip pinned to bottom */}
              <div className="grid grid-cols-2 gap-2 mt-auto pt-3 border-t border-[var(--border-subtle)] text-xs shrink-0">
                <div className="p-2 rounded bg-[var(--bg-secondary)]/50">
                  <span className="text-xs text-[var(--text-muted)] block uppercase font-medium">
                    {showDelayedRegions ? 'Top Delayed Region' : 'Top Delayed Category'}
                  </span>
                  {showDelayedRegions ? (
                    <span className="font-bold text-[var(--text-primary)] truncate block" title={delayedByRegion[0]?.label}>
                      {delayedByRegion[0]?.label || '—'} ({formatACV(delayedByRegion[0]?.acv || 0)})
                    </span>
                  ) : (() => {
                    const topCat = Array.isArray(summary?.by_category) ? summary.by_category[0] : null
                    const topCatLbl = topCat ? getForecastCategoryLabel(topCat.label) : '—'
                    return (
                      <span className="font-bold text-[var(--text-primary)] truncate block" title={topCatLbl}>
                        {topCatLbl} ({formatACV(topCat?.acv || 0)})
                      </span>
                    )
                  })()}
                </div>
                <div className="p-2 rounded bg-[var(--bg-secondary)]/50 text-right">
                  <span className="text-xs text-[var(--text-muted)] block uppercase font-medium">Overdue Volume</span>
                  <span className="font-bold text-rose-600 dark:text-rose-400 font-mono">
                    {summary.overdue?.count ?? 0} ({formatACV(summary.overdue?.acv ?? 0)})
                  </span>
                </div>
              </div>
            </div>
          </Card>

          <div className="h-full min-w-0 flex flex-col">
            <InsightCard
              title="Delay summary"
              subtitle="Portfolio delay observations"
              insights={getDelayedInsights(summary, (title, p) => handleDrill(title, p), setSelectedOppId)}
              spread={true}
              className="h-full"
            />
          </div>
        </CardRow>
      </div>

      {/* Overdue Ageing Breakdown */}
      {((summary.delayed_renewals?.overdue?.count ?? summary.overdue?.count ?? 0) > 0) && summary.ageing_breakdown && summary.ageing_breakdown.length > 0 && (
        <Card id="delayed-ageing" padding="md" className="scroll-mt-24">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">Overdue Ageing Breakdown</h2>
              <p className="text-xs text-[var(--text-muted)]">
                Distribution of active overdue renewals by days past close date
              </p>
            </div>
            <div
              onClick={() => handleDrill('All Overdue Deals', { kind: 'overdue' })}
              className="text-xs text-[var(--text-muted)] font-medium cursor-pointer hover:text-[var(--text-primary)]"
            >
              Total Overdue: <span className="font-semibold text-rose-600 dark:text-rose-400 tabular-nums">{formatCount(summary.overdue?.count || 0)} deals ({formatACV(summary.overdue?.acv || 0)})</span>
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
            {summary.ageing_breakdown?.map((item: any) => {
              const severityClass = {
                '0-7': 'border-l-amber-400 bg-amber-50/40 dark:bg-amber-950/20 text-amber-800 dark:text-amber-300',
                '8-30': 'border-l-orange-500 bg-orange-50/40 dark:bg-orange-950/20 text-orange-800 dark:text-orange-300',
                '31-60': 'border-l-rose-500 bg-rose-50/40 dark:bg-rose-950/20 text-rose-800 dark:text-rose-300',
                '60+': 'border-l-red-700 bg-red-50/50 dark:bg-red-950/30 text-red-900 dark:text-red-200',
              }[item.bracket as string] || 'border-l-slate-400 bg-slate-50 dark:bg-slate-800'

              return (
                <div
                  key={item.bracket}
                  onClick={() => handleDrill(`${item.label} (${item.bracket} days overdue)`, { kind: 'overdue', ageing: item.bracket })}
                  className={cn(
                    'p-3.5 rounded-lg border border-[var(--border)] border-l-4 transition-all cursor-pointer hover:shadow-md select-none',
                    severityClass
                  )}
                >
                  <div className="flex items-center justify-between text-xs font-semibold mb-1">
                    <span>{item.label}</span>
                    <span className="text-[10px] font-normal opacity-75 uppercase tracking-wider">past close</span>
                  </div>
                  <div className="text-xl font-bold tabular-nums text-[var(--text-primary)]">
                    {metricMode === 'Amount' ? formatACV(item.acv) : formatCount(item.count)}
                  </div>
                  <div className="text-xs text-[var(--text-muted)] tabular-nums mt-0.5">
                    {metricMode === 'Amount' ? `${formatCount(item.count)} deals` : formatACV(item.acv)}
                  </div>
                </div>
              )
            })}
          </div>
        </Card>
      )}

      {/* ────────────────── 2. TOP 10 DELAYED DEALS + SIGNALS + OWNER (ABOVE SLIPPAGE) ────────────────── */}
      {(() => {
        const topDeals = summary.top_deals || []

        const ownerMap: Record<string, { count: number; acv: number }> = {}
        topDeals.forEach((d: any) => {
          const o = d.owner || d.opportunity_owner || 'Unassigned'
          if (!ownerMap[o]) ownerMap[o] = { count: 0, acv: 0 }
          ownerMap[o].count += 1
          ownerMap[o].acv += d.forecast_acv_amount || 0
        })
        const topOwnersList = Object.entries(ownerMap)
          .sort((a, b) => b[1].acv - a[1].acv)
          .slice(0, 4)
          .map(([owner, val]) => ({
            owner,
            count: val.count,
            acv: val.acv,
          }))
        const ownersTotalAcv = topOwnersList.reduce((acc, o) => acc + (o.acv || 0), 0)
        const maxOwnerAcv = Math.max(...topOwnersList.map((o) => o.acv || 0), 1)

        return (
          <div id="delayed-top-deals" className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch scroll-mt-24">
            <Card padding="none" className="lg:col-span-8 h-full flex flex-col justify-between border border-[var(--border)] shadow-xs overflow-hidden">
              <div className="flex-1 flex flex-col">
                <div className="px-5 py-4 border-b border-[var(--border)] flex items-center justify-between shrink-0">
                  <div>
                    <h2 className="text-base font-bold text-[var(--text-primary)]">Top 10 Delayed Deals by ACV</h2>
                    <p className="text-xs text-[var(--text-muted)] mt-0.5">Highest-value renewals requiring immediate attention</p>
                  </div>
                  <button
                    onClick={() => handleDrill('All Delayed Deals', { kind: 'delayed_total' })}
                    className="text-xs font-bold text-[var(--brand-teal)] hover:underline whitespace-nowrap"
                  >
                    View All ({formatCount(summary.total?.count || 0)}) →
                  </button>
                </div>
                <div className="px-2 pb-2 flex-1 flex flex-col">
                  <table className="data-table w-full table-fixed text-sm text-left flex-1" style={{ width: '100%' }}>
                    <colgroup>
                      {showDelayedRegions && !isKam ? (
                        <>
                          <col style={{ width: '33%' }} />
                          <col style={{ width: '14%' }} />
                          <col style={{ width: '15%' }} />
                          <col style={{ width: '14%' }} />
                          <col style={{ width: '11%' }} />
                          <col style={{ width: '13%' }} />
                        </>
                      ) : showDelayedRegions && isKam ? (
                        <>
                          <col style={{ width: '39%' }} />
                          <col style={{ width: '16%' }} />
                          <col style={{ width: '16%' }} />
                          <col style={{ width: '14%' }} />
                          <col style={{ width: '15%' }} />
                        </>
                      ) : (
                        <>
                          <col style={{ width: '48%' }} />
                          <col style={{ width: '18%' }} />
                          <col style={{ width: '16%' }} />
                          <col style={{ width: '18%' }} />
                        </>
                      )}
                    </colgroup>
                    <thead>
                      <tr>
                        <th className="text-left px-3 py-3">Opportunity & Account</th>
                        {showDelayedRegions && <th className="text-center px-2 py-3">Region</th>}
                        {!isKam && <th className="text-center px-2 py-3">Owner</th>}
                        <th className="text-center px-2 py-3">Status</th>
                        <th className="text-center px-2 py-3">Timing</th>
                        <th className="text-center px-3 pr-4 py-3">ACV</th>
                      </tr>
                    </thead>
                    <tbody>
                      {topDeals.map((deal: any) => (
                        <tr
                          key={deal.opportunity_id_18}
                          className="hover:bg-[var(--bg-secondary)]/60 cursor-pointer transition-colors"
                          onClick={() => setSelectedOppId(deal.opportunity_id_18)}
                        >
                          <td className="px-3 py-4 text-left font-semibold text-[var(--brand-teal)]" title={`${deal.opportunity_name} — ${deal.account_name}`}>
                            <div className="truncate text-sm sm:text-[15px] font-bold" title={deal.opportunity_name}>
                              {deal.opportunity_name}
                            </div>
                            <div className="text-xs text-[var(--text-muted)] truncate" title={deal.account_name}>
                              {deal.account_name}
                            </div>
                          </td>
                          {showDelayedRegions && (
                            <td className="px-2 py-4 text-center text-[var(--text-secondary)] truncate" title={deal.region}>
                              {deal.region}
                            </td>
                          )}
                          {!isKam && (
                            <td className="px-2 py-4 text-center text-[var(--text-secondary)] truncate" title={deal.owner || deal.opportunity_owner || ''}>
                              {deal.owner || deal.opportunity_owner || '—'}
                            </td>
                          )}
                          <td className="px-2 py-4 text-center whitespace-nowrap">
                            <span
                              className={cn(
                                'px-2 py-0.5 rounded-sm text-xs font-semibold border',
                                deal.reason === 'Overdue'
                                  ? 'bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-400 border-rose-200 dark:border-rose-900/30'
                                  : 'bg-teal-50 text-teal-700 dark:bg-teal-950/40 dark:text-teal-400 border-teal-200 dark:border-teal-900/30'
                              )}
                            >
                              {deal.reason || (deal.days_overdue > 0 ? 'Overdue' : 'Close date ahead')}
                            </span>
                          </td>
                          <td className="px-2 py-4 text-center tabular-nums whitespace-nowrap">
                            {deal.days_overdue > 0 ? (
                              <span className="font-semibold text-rose-600 dark:text-rose-400">
                                {deal.days_overdue}d overdue
                              </span>
                            ) : deal.days_to_close > 0 ? (
                              <span className="font-medium text-teal-600 dark:text-teal-400">
                                {deal.days_to_close}d to close
                              </span>
                            ) : (
                              <span className="text-[var(--text-muted)]">—</span>
                            )}
                          </td>
                          <td className="px-3 pr-4 py-4 text-center font-bold text-sm sm:text-[15px] text-[var(--text-primary)] tabular-nums whitespace-nowrap">
                            {formatACV(deal.forecast_acv_amount)}
                          </td>
                        </tr>
                      ))}
                      {topDeals.length === 0 && (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-[var(--text-muted)]">
                            No delayed deals found.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </Card>

            <div className="lg:col-span-4 h-full flex flex-col gap-5 min-w-0">
              <InsightCard
                title="Top delayed deals: signals"
                subtitle="Exposure concentration & critical dates"
                insights={getTopDelayedDealsSignals(summary, setSelectedOppId)}
                className="shrink-0"
              />
              {isKam ? (() => {
                const buRows = Array.isArray(summary?.by_bu) ? summary.by_bu.slice(0, 6) : []
                const buTotAcv = buRows.reduce((acc: number, b: any) => acc + (b.acv || 0), 0)
                const maxBuAcv = Math.max(...buRows.map((b: any) => b.acv || 0), 1)
                if (buRows.length === 0) return null
                return (
                  <Card
                    id="delayed-bu-concentration"
                    className="flex-1 flex flex-col justify-between p-5 border border-[var(--border)] border-l-4 border-l-[#00A3AD] shadow-[var(--card-shadow)]"
                  >
                    <div className="pb-2.5 border-b border-[var(--border-subtle)] shrink-0">
                      <h3 className="text-sm font-bold uppercase tracking-wider text-[var(--text-primary)]">
                        Delayed ACV by business unit
                      </h3>
                      <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                        Business unit mix across delayed renewals
                      </p>
                    </div>
                    <div className="flex-1 flex flex-col justify-evenly gap-2.5 pt-3">
                      {buRows.map((item: any) => {
                        const sharePct = buTotAcv > 0 ? ((item.acv || 0) / buTotAcv) * 100 : 0
                        const barPct = Math.max(4, Math.min(100, ((item.acv || 0) / maxBuAcv) * 100))
                        return (
                          <button
                            key={item.label}
                            type="button"
                            onClick={() =>
                              handleDrill(`Delayed Deals · ${item.label} (${item.count} deals · ${formatACV(item.acv)})`, {
                                kind: 'delayed_total',
                                bu: item.label,
                                business_unit: item.label,
                              })
                            }
                            className="w-full text-left p-2 rounded-lg hover:bg-[var(--bg-secondary)]/70 transition-colors cursor-pointer space-y-1.5"
                            title={`${item.label}: ${formatACV(item.acv)} · ${item.count} deals (${sharePct.toFixed(1)}%)`}
                          >
                            <div className="grid grid-cols-[minmax(90px,1fr)_auto] items-baseline gap-2">
                              <span className="text-xs sm:text-sm font-bold text-[var(--text-primary)] truncate" title={item.label}>
                                {item.label}
                              </span>
                              <div className="flex items-baseline gap-2 tabular-nums whitespace-nowrap shrink-0">
                                <span className="text-xs sm:text-sm font-extrabold text-[var(--text-primary)]">
                                  {formatACV(item.acv)}
                                </span>
                                <span className="text-xs font-semibold text-teal-700 dark:text-teal-400">
                                  {item.count} {item.count === 1 ? 'deal' : 'deals'}
                                </span>
                                <span className="text-xs font-medium text-[var(--text-muted)] w-11 text-right">
                                  {sharePct.toFixed(1)}%
                                </span>
                              </div>
                            </div>
                            <div className="h-3.5 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                              <div
                                className="h-full rounded-full transition-all duration-300"
                                style={{
                                  width: `${barPct}%`,
                                  background: 'linear-gradient(90deg, #0E7490 0%, #00A3AD 100%)',
                                }}
                              />
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  </Card>
                )
              })() : topOwnersList.length > 0 && (
                <Card
                  id="delayed-owner-concentration"
                  className="flex-1 flex flex-col justify-between p-5 border border-[var(--border)] border-l-4 border-l-[#00A3AD] shadow-[var(--card-shadow)]"
                >
                  <div className="pb-2.5 border-b border-[var(--border-subtle)] shrink-0">
                    <h3 className="text-sm font-bold uppercase tracking-wider text-[var(--text-primary)]">
                      Delayed ACV by owner (top 4)
                    </h3>
                    <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                      Owner concentration among top delayed contracts
                    </p>
                  </div>
                  <div className="flex-1 flex flex-col justify-evenly gap-2.5 pt-3">
                    {topOwnersList.map((item) => {
                      const sharePct = ownersTotalAcv > 0 ? (item.acv / ownersTotalAcv) * 100 : 0
                      const barPct = Math.max(4, Math.min(100, (item.acv / maxOwnerAcv) * 100))
                      return (
                        <button
                          key={item.owner}
                          type="button"
                          onClick={() =>
                            handleDrill(`Delayed Deals · ${item.owner} (${item.count} deals · ${formatACV(item.acv)})`, {
                              kind: 'delayed_total',
                              owner: item.owner,
                              expectedCount: item.count,
                            })
                          }
                          className="w-full text-left p-2 rounded-lg hover:bg-[var(--bg-secondary)]/70 transition-colors cursor-pointer space-y-1.5"
                          title={`${item.owner}: ${formatACV(item.acv)} · ${item.count} deals (${sharePct.toFixed(1)}%)`}
                        >
                          <div className="grid grid-cols-[minmax(90px,1fr)_auto] items-baseline gap-2">
                            <span className="text-xs sm:text-sm font-bold text-[var(--text-primary)] truncate" title={item.owner}>
                              {item.owner}
                            </span>
                            <div className="flex items-baseline gap-2 tabular-nums whitespace-nowrap shrink-0">
                              <span className="text-xs sm:text-sm font-extrabold text-[var(--text-primary)]">
                                {formatACV(item.acv)}
                              </span>
                              <span className="text-xs font-semibold text-teal-700 dark:text-teal-400">
                                {item.count} {item.count === 1 ? 'deal' : 'deals'}
                              </span>
                              <span className="text-xs font-medium text-[var(--text-muted)] w-11 text-right">
                                {sharePct.toFixed(1)}%
                              </span>
                            </div>
                          </div>
                          <div className="h-3.5 w-full rounded-full bg-slate-200 dark:bg-slate-700 overflow-hidden">
                            <div
                              className="h-full rounded-full transition-all duration-300"
                              style={{
                                width: `${barPct}%`,
                                background: 'linear-gradient(90deg, #0E7490 0%, #00A3AD 100%)',
                              }}
                            />
                          </div>
                        </button>
                      )
                    })}
                  </div>
                </Card>
              )}
            </div>
          </div>
        )
      })()}

      {/* ────────────────── 3. SLIPPAGE TO 2027 BLOCK (MERGED FULL-WIDTH TILE + SLIPPED FROM) ────────────────── */}
      {(() => {
        const slipCats = summary.slippage?.categories || (Array.isArray(summary.slippage?.by_category) ? Object.fromEntries(summary.slippage.by_category.map((x: any) => [x.category, x])) : summary.slippage?.by_category) || {}
        const slipByRegion: { region?: string; label?: string; count: number; acv: number }[] = Array.isArray(summary.slippage?.by_region)
          ? [...summary.slippage.by_region].sort((a, b) => (b.acv || 0) - (a.acv || 0))
          : []
        const totalSlipAcv = slipTot?.acv || 0
        const totalSlipCnt = slipTot?.count || 0
        const hasSlipDeals = totalSlipCnt > 0 || totalSlipAcv > 0
        const maxSlipRegionAcv = Math.max(...slipByRegion.map((r) => r.acv || 0), 1)
        const nextYrLabel = summary.slippage?.next_year || '2027'

        return (
          <div id="delayed-slippage-group" className="space-y-5 scroll-mt-24">
            <SectionHeading
              title={`Slippage to ${nextYrLabel}`}
              subtitle={summary.slippage?.rule_caption || 'Renewals whose service started in past or current year, but close date slipped to next year.'}
              badge={
                summary.slippage?.total?.count != null ? (
                  <span className="px-2 py-0.5 rounded text-xs font-semibold bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20">
                    {summary.slippage.total.count} deals · {formatACV(summary.slippage.total.acv)}
                  </span>
                ) : undefined
              }
              action={
                summary.slippage_pct_of_quarter != null ? (
                  <span className="text-xs font-semibold px-2.5 py-1 rounded-md bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20 whitespace-nowrap">
                    {summary.slippage_pct_of_quarter}% of Quarter Total ({formatACV(summary.slippage?.total?.acv || 0)} of {formatACV(summary.quarter_total_acv || 0)})
                  </span>
                ) : undefined
              }
            />

            {/* Split Slippage Row: Total Card (Left) + Slippage by region Card (Right) */}
            {/* Old combined card commented out:
            <div className="rounded-xl bg-[var(--bg-card)] border border-[var(--border)] border-l-4 border-l-[#F59E0B] shadow-[var(--card-shadow)] p-5">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch"> */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
              {/* Card (a): Slippage Total Tile with Forecast Category boxes + vs boxes */}
              <Card
                className={cn(
                  showDelayedRegions ? 'lg:col-span-5' : 'lg:col-span-12',
                  'border-l-4 border-l-[#F59E0B] p-5 flex flex-col justify-between gap-4 h-full'
                )}
              >
                <div
                  onClick={() => hasSlipDeals && handleDrill(`Slippage to ${nextYrLabel} Total · ${formatCount(totalSlipCnt)} deals · ${formatACV(totalSlipAcv)}`, { kind: 'slippage' })}
                  className={cn(hasSlipDeals ? 'cursor-pointer group' : 'cursor-default opacity-80')}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-sm font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                      Slippage to {nextYrLabel} Total
                    </span>
                    <span className="text-xs font-bold px-2.5 py-0.5 rounded-full bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20 tabular-nums">
                      {formatCount(totalSlipCnt)} {totalSlipCnt === 1 ? 'deal' : 'deals'}
                    </span>
                  </div>
                  <div className="text-3xl sm:text-4xl font-extrabold tracking-tight text-[var(--text-primary)] tabular-nums group-hover:underline">
                    {formatACV(totalSlipAcv)}
                  </div>
                </div>

                {/* Compact Commit / Best Case / Pipeline / Not yet proposed split */}
                <div className={cn('grid gap-2', showDelayedRegions ? 'grid-cols-2' : 'grid-cols-2 sm:grid-cols-4')}>
                  {['Commit', 'Best Case', 'Pipeline', 'Blank'].map((cat) => {
                    const cObj = slipCats[cat] || { count: 0, acv: 0 }
                    const label = cat === 'Blank' ? 'Not yet proposed' : cat
                    const cnt = cObj.count || 0
                    const acvVal = cObj.acv || 0
                    const clickable = cnt > 0 || acvVal > 0
                    return (
                      <button
                        key={cat}
                        type="button"
                        disabled={!clickable}
                        onClick={() => clickable && handleDrill(`Slippage to ${nextYrLabel} · ${label} (${cnt} ${cnt === 1 ? 'deal' : 'deals'} · ${formatACV(acvVal)})`, { kind: 'slippage', category: cat })}
                        className={cn(
                          'p-2.5 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)]/50 text-left transition-colors',
                          clickable ? 'cursor-pointer hover:border-amber-500/50 hover:bg-amber-500/5' : 'opacity-60 cursor-default'
                        )}
                      >
                        <div className="text-xs font-semibold text-[var(--text-secondary)] truncate">{label}</div>
                        <div className="flex items-baseline justify-between gap-2 mt-0.5 tabular-nums">
                          <span className="text-sm font-extrabold text-[var(--text-primary)]">{formatACV(acvVal)}</span>
                          <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">{cnt} {cnt === 1 ? 'deal' : 'deals'}</span>
                        </div>
                      </button>
                    )
                  })}
                </div>

                {/* Deltas */}
                <div className="mt-auto pt-3 border-t border-[var(--border-subtle)]">
                  <DualBoxDisplay
                    data={slipTot}
                    isOverdue={false}
                    catTitle={`Slippage to ${nextYrLabel}`}
                    catKind="slippage"
                  />
                </div>
              </Card>

              {/* Card (b): Standalone Slippage by region Card */}
              {showDelayedRegions && (
                <Card id="slippage-by-region-card" className="lg:col-span-7 p-5 flex flex-col justify-between h-full">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 pb-2.5 mb-2 border-b border-[var(--border-subtle)] shrink-0">
                    <div>
                      <h3 className="text-sm font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                        Slippage by region
                      </h3>
                      <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                        Territory breakdown summing to Slippage Total
                      </p>
                    </div>
                    <span className="text-xs font-semibold text-[var(--text-muted)] tabular-nums">
                      {totalSlipCnt} deals · {formatACV(totalSlipAcv)}
                    </span>
                  </div>

                  {slipByRegion.length === 0 ? (
                    <p className="text-sm text-[var(--text-muted)] py-6 text-center my-auto">
                      No slippage by region for this selection.
                    </p>
                  ) : (
                    <div className="relative flex-1 flex flex-col justify-evenly gap-2 py-1">
                      {/* Subtle vertical gridlines across the bar zone */}
                      <div className="grid grid-cols-[120px_1fr_76px_64px_52px] sm:grid-cols-[150px_1fr_84px_70px_54px] items-stretch gap-3 pointer-events-none absolute inset-0 py-1 px-2">
                        <div />
                        <div className="relative h-full">
                          <div className="absolute inset-y-0 left-1/4 border-l border-dashed border-slate-200/80 dark:border-slate-700/50" />
                          <div className="absolute inset-y-0 left-1/2 border-l border-dashed border-slate-200/80 dark:border-slate-700/50" />
                          <div className="absolute inset-y-0 left-3/4 border-l border-dashed border-slate-200/80 dark:border-slate-700/50" />
                          <div className="absolute inset-y-0 right-0 border-l border-dashed border-slate-200/80 dark:border-slate-700/50" />
                        </div>
                        <div />
                        <div />
                        <div />
                      </div>

                      {(() => {
                        const largestSlipRegionName = slipByRegion[0]?.region || slipByRegion[0]?.label
                        return slipByRegion.map((reg) => {
                          const rName = reg.region || reg.label || 'Unknown'
                          const pct = totalSlipAcv > 0 ? ((reg.acv || 0) / totalSlipAcv) * 100 : 0
                          const barWidthPct = Math.max(3, Math.min(100, ((reg.acv || 0) / maxSlipRegionAcv) * 100))
                          const isLargest = rName === largestSlipRegionName && (reg.acv || 0) > 0
                          return (
                            <button
                              key={rName}
                              type="button"
                              onClick={() => handleDrill(`Slippage to ${nextYrLabel} · ${rName} (${reg.count} ${reg.count === 1 ? 'deal' : 'deals'} · ${formatACV(reg.acv)})`, { kind: 'slippage', region: rName })}
                              className={cn(
                                'relative z-10 w-full grid grid-cols-[120px_1fr_76px_64px_52px] sm:grid-cols-[150px_1fr_84px_70px_54px] items-center gap-3 px-2 py-1.5 rounded-lg transition-colors cursor-pointer text-left',
                                isLargest
                                  ? 'bg-amber-500/8 dark:bg-amber-500/12 ring-1 ring-amber-500/25 hover:bg-amber-500/12'
                                  : 'hover:bg-[var(--bg-secondary)]/70'
                              )}
                              title={`${rName}: ${formatACV(reg.acv)} · ${reg.count} deals (${pct.toFixed(1)}%)`}
                            >
                              <span className={cn(
                                'text-xs sm:text-sm whitespace-nowrap truncate text-left',
                                isLargest ? 'font-extrabold text-amber-700 dark:text-amber-300' : 'font-bold text-[var(--text-primary)]'
                              )} title={rName}>
                                {rName}
                              </span>
                              <div className="flex items-center min-w-0">
                                <div
                                  className="h-6 sm:h-7 rounded-md shadow-xs transition-all duration-300"
                                  style={{
                                    width: `${barWidthPct}%`,
                                    background: isLargest
                                      ? 'linear-gradient(90deg, #b45309 0%, #f59e0b 100%)'
                                      : 'linear-gradient(90deg, #d97706 0%, #fbbf24 100%)',
                                  }}
                                />
                              </div>
                              <span className="text-xs sm:text-sm font-extrabold text-[var(--text-primary)] tabular-nums text-right whitespace-nowrap">
                                {formatACV(reg.acv)}
                              </span>
                              <span className="text-xs font-semibold text-amber-700 dark:text-amber-400 tabular-nums text-right whitespace-nowrap">
                                {reg.count} {reg.count === 1 ? 'deal' : 'deals'}
                              </span>
                              <span className="text-xs font-medium text-[var(--text-muted)] tabular-nums text-right whitespace-nowrap">
                                {pct.toFixed(1)}%
                              </span>
                            </button>
                          )
                        })
                      })()}
                    </div>
                  )}
                </Card>
              )}
            </div>

            {/* Slipped From Side-by-Side Year Cards */}
            <SlippageBreakdown
              slippageSec={summary.slippage}
              slipTot={summary.slippage_total || summary.slippage?.total}
              onDealsClick={handleDrill}
              hideTopCards={true}
            />
          </div>
        )
      })()}

      {/* ────────────────── SECTION 4: LOST SINCE START OF QUARTER ────────────────── */}
      {summary.lost && (
        <div id="delayed-lost-group" className="scroll-mt-24 space-y-4">
          <SectionHeading
            title={`Lost since start of ${summary.period_label || summary.data_slice || 'quarter'}`}
            subtitle="Deals deleted or lost since start of baseline (excluded from delayed totals)."
            badge={
              summary.lost.count != null ? (
                <span className="px-2 py-0.5 rounded text-[11px] font-semibold bg-slate-500/10 text-slate-700 dark:text-slate-300 border border-slate-500/20">
                  {summary.lost.count} deals · {formatACV(summary.lost.acv)}
                </span>
              ) : undefined
            }
          />
          <div className="rounded-xl bg-slate-500/5 dark:bg-slate-950/20 border border-slate-500/20 p-4 flex flex-wrap items-center justify-between gap-4">
            <div
              className={cn((summary.lost.count || 0) > 0 ? 'cursor-pointer group' : 'cursor-default')}
              onClick={() => (summary.lost.count || 0) > 0 && handleDrill(`Lost since start of ${summary.period_label || summary.data_slice || 'quarter'}`, { kind: 'lost', compare: 'period_start' })}
              title={(summary.lost.count || 0) > 0 ? `Click to view deals lost since start of ${summary.period_label || summary.data_slice || 'quarter'}` : '0 deals'}
            >
              <div className="text-xs font-bold text-slate-700 dark:text-slate-300 uppercase tracking-wider mb-1 flex items-center gap-2">
                <span>Lost Deals Total</span>
              </div>
              <div className="flex flex-wrap items-baseline gap-3">
                <span className={cn('text-2xl font-black text-[var(--text-primary)] tabular-nums', (summary.lost.count || 0) > 0 && 'group-hover:underline')}>
                  {formatACV(summary.lost.acv || 0)}
                </span>
                <span className="text-xs font-semibold text-[var(--text-muted)] tabular-nums">
                  {formatCount(summary.lost.count || 0)} deals
                </span>
                <span className="text-xs text-[var(--text-muted)]">
                  (Excluded from delayed totals)
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <DualBoxDisplay
                data={summary.lost}
                isOverdue={false}
                catTitle={`Lost since start of ${summary.period_label || summary.data_slice || 'quarter'}`}
                catKind="lost"
              />
            </div>
          </div>

          <CardRow template={showDelayedRegions ? 'minmax(0, 1.1fr) minmax(0, 1fr)' : 'minmax(0, 1fr)'}>
            {showDelayedRegions && (
            <Card padding="none" className="overflow-hidden h-full flex flex-col justify-between">
              <div>
                <div className="p-3.5 border-b border-[var(--border)] bg-[var(--bg-secondary)]/30 flex items-center justify-between">
                  <h3 className="text-sm font-bold uppercase tracking-wider text-[var(--text-secondary)]">Lost deals by region</h3>
                  <span className="text-xs text-[var(--text-muted)] font-mono">{lostByRegion.length} regions</span>
                </div>
                <div className="overflow-hidden">
                  <table className="data-table w-full table-fixed text-sm text-left" style={{ width: '100%' }}>
                    <colgroup>
                      <col style={{ width: '40%' }} />
                      <col style={{ width: '18%' }} />
                      <col style={{ width: '24%' }} />
                      <col style={{ width: '18%' }} />
                    </colgroup>
                    <thead>
                      <tr>
                        <th className="text-left px-4 py-2.5">Region</th>
                        <th className="text-center px-3 py-2.5">Deals</th>
                        <th className="text-center px-3 py-2.5">ACV</th>
                        <th className="text-center px-4 py-2.5">Share</th>
                      </tr>
                    </thead>
                    <tbody>
                      {lostByRegion.map((r) => (
                        <tr
                          key={r.name}
                          className="hover:bg-[var(--bg-secondary)]/50 cursor-pointer transition-colors"
                          onClick={() => handleDrill(`Lost Deals · ${r.name}`, { kind: 'lost', compare: 'period_start', region: r.name })}
                        >
                          <td className="px-4 py-3 text-left font-semibold text-[var(--text-primary)] truncate" title={r.name}>{r.name}</td>
                          <td className="px-3 py-3 text-center tabular-nums">{r.count}</td>
                          <td className="px-3 py-3 text-center tabular-nums font-bold">{formatACV(r.acv)}</td>
                          <td className="px-4 py-3 text-center tabular-nums text-[var(--text-muted)] font-medium">
                            {r.pct.toFixed(1)}%
                          </td>
                        </tr>
                      ))}
                      {lostByRegion.length === 0 && (
                        <tr>
                          <td colSpan={4} className="py-4 text-center text-[var(--text-muted)]">No lost deals</td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
              <div className="p-3 border-t border-[var(--border-subtle)] bg-[var(--bg-secondary)]/20 grid grid-cols-2 gap-2 text-xs">
                <div>
                  <span className="text-[10px] text-[var(--text-muted)] block uppercase font-medium">Top Lost Region</span>
                  <span className="font-bold text-[var(--text-primary)]">
                    {lostByRegion[0]?.name || '—'} ({formatACV(lostByRegion[0]?.acv || 0)})
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-[10px] text-[var(--text-muted)] block uppercase font-medium">Regional Concentration</span>
                  <span className="font-bold text-[var(--text-primary)]">
                    {lostByRegion[0]?.pct ? `${lostByRegion[0].pct.toFixed(1)}%` : '—'}
                  </span>
                </div>
              </div>
            </Card>
            )}

            <ChartCard
              title="Lost deals by business unit"
              subtitle="Distribution of lost renewal ACV across business units"
              type="vertical-bars"
              tone="neutral"
              data={lostByBu.map((bu) => ({
                label: bu.name,
                value: bu.acv,
                formattedValue: formatACV(bu.acv),
                percentage: bu.pct,
                sublabel: `${bu.count} ${bu.count === 1 ? 'deal' : 'deals'}`,
                dealsCount: bu.count,
                color: '#64748B',
                onClick: () => handleDrill(`Lost Deals · ${bu.name}`, { kind: 'lost', compare: 'period_start', bu: bu.name, business_unit: bu.name }),
              }))}
              footer={
                <div className="flex items-center justify-between text-xs">
                  <span className="text-[10px] text-[var(--text-muted)] uppercase font-medium">
                    Top Lost BU: <strong className="text-[var(--text-primary)]">{lostByBu[0]?.name || '—'}</strong> ({formatACV(lostByBu[0]?.acv || 0)})
                  </span>
                  <span className="font-bold text-[var(--text-primary)] tabular-nums">
                    {lostByBu[0]?.pct ? `${lostByBu[0].pct.toFixed(1)}% share` : '—'}
                  </span>
                </div>
              }
            />
          </CardRow>
        </div>
      )}

      {/* ────────────────── SECTION 5: NEEDS REVIEW ────────────────── */}
      {(() => {
        const rawItems = (summary.needs_review?.items || summary.needs_review?.types || [])
        const reviewList = rawItems.filter((t: any) => t.count > 0 && t.type !== 'expired_no_group')
        if (reviewList.length === 0) return null
        const totalAcv = summary.needs_review?.total_acv ?? reviewList.reduce((acc: number, x: any) => acc + (x.acv || 0), 0)
        const totalCount = summary.needs_review?.total_count || reviewList.reduce((acc: number, x: any) => acc + (x.count || 0), 0)

        return (
          <div id="delayed-needs-review" className="scroll-mt-24">
            <Card padding="none" className="w-full flex flex-col justify-between border border-[var(--border)] shadow-xs">
              <div>
                <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 border-b border-[var(--border)] px-5 py-4">
                  <div>
                    <div className="flex items-center gap-2.5">
                      <h2 className="text-base font-bold text-[var(--text-primary)]">
                        Needs review
                      </h2>
                      <span className="text-xs px-2.5 py-0.5 rounded-full font-semibold bg-amber-500/20 text-amber-800 dark:text-amber-300">
                        {totalCount} deals
                      </span>
                    </div>
                    <p className="text-xs text-[var(--text-muted)] mt-1">
                      Deals requiring inspection. Exceptions and data-quality checks tracked alongside renewals.
                    </p>
                  </div>
                  <div className="text-sm font-bold text-amber-700 dark:text-amber-400">
                    Total Exception ACV: {formatACV(totalAcv)}
                  </div>
                </div>

                <div className="p-4">
                  <table className="data-table w-full table-fixed text-sm text-left" style={{ width: '100%' }}>
                    <colgroup>
                      <col style={{ width: '24%' }} />
                      <col style={{ width: '10%' }} />
                      <col style={{ width: '13%' }} />
                      <col style={{ width: '39%' }} />
                      <col style={{ width: '14%' }} />
                    </colgroup>
                    <thead>
                      <tr className="bg-[var(--bg-secondary)]/50 text-[var(--text-secondary)]">
                        <th className="px-3 py-2.5 text-left font-bold">Review Type</th>
                        <th className="px-2 py-2.5 text-center font-bold">Deals</th>
                        <th className="px-2 py-2.5 text-center font-bold">ACV</th>
                        <th className="px-3 py-2.5 text-center font-bold">Explanation</th>
                        <th className="px-3 py-2.5 text-center font-bold">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border)]">
                      {reviewList.map((t: any) => (
                        <tr key={t.type || t.type_id || t.title} className="hover:bg-[var(--bg-secondary)]/50 transition-colors">
                          <td className="px-3 py-3 text-left font-bold text-[var(--text-primary)] truncate" title={t.title}>{t.title}</td>
                          <td className="px-2 py-3 text-center font-semibold tabular-nums whitespace-nowrap">{t.count}</td>
                          <td className="px-2 py-3 text-center font-semibold tabular-nums text-amber-700 dark:text-amber-300 whitespace-nowrap">{formatACV(t.acv)}</td>
                          <td className="px-3 py-3 text-center text-[var(--text-secondary)] text-xs leading-relaxed">{t.description || t.explanation}</td>
                          <td className="px-3 py-3 text-center whitespace-nowrap">
                            <button
                              onClick={() => handleDrill(t.title, { kind: 'needs_review', review_type: t.type || t.type_id })}
                              className="px-3 py-1.5 rounded-md bg-[var(--bg-primary)] border border-amber-500/30 text-amber-700 dark:text-amber-300 font-semibold hover:bg-amber-500/20 transition-colors cursor-pointer text-xs whitespace-nowrap"
                            >
                              View deals →
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
              <div className="px-5 py-3.5 border-t border-[var(--border-subtle)] bg-[var(--bg-secondary)]/20 grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
                <div>
                  <span className="text-xs text-[var(--text-muted)] block uppercase font-medium">Total Exceptions</span>
                  <span className="text-sm font-bold text-amber-600 dark:text-amber-400 tabular-nums">{totalCount} deals</span>
                </div>
                <div>
                  <span className="text-xs text-[var(--text-muted)] block uppercase font-medium">Exception Value</span>
                  <span className="text-sm font-bold text-[var(--text-primary)] tabular-nums">{formatACV(totalAcv)}</span>
                </div>
                <div>
                  <span className="text-xs text-[var(--text-muted)] block uppercase font-medium">Flagged Categories</span>
                  <span className="text-sm font-bold text-[var(--text-primary)] tabular-nums">{reviewList.length} categories</span>
                </div>
                <div>
                  <span className="text-xs text-[var(--text-muted)] block uppercase font-medium">Primary Flag</span>
                  <span className="text-sm font-bold text-[var(--text-primary)] truncate block" title={reviewList[0]?.title}>{reviewList[0]?.title || '—'}</span>
                </div>
              </div>
            </Card>
          </div>
        )
      })()}

      {/* ────────────────── ADMIN: RECONCILIATION VS MANUAL SHEETS ────────────────── */}
      {summary.reconciliation?.sheets?.length > 0 && (
        <div id="delayed-reconciliation" className="rounded-xl border border-slate-500/30 bg-slate-500/5 p-4 scroll-mt-24 space-y-3">
          <div className="flex items-center justify-between border-b border-slate-500/20 pb-2">
            <div>
              <h3 className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                <span>Admin: Reconciliation vs Manual Sheets</span>
              </h3>
              <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                Comparison of dynamically calculated deals vs manual reference sheets in workbook. Manual sheets are never used as numbers source.
              </p>
            </div>
          </div>
          <div className="overflow-hidden">
            <table className="data-table table-enterprise w-full text-xs">
              <thead>
                <tr>
                  <th className="text-left">Manual Sheet</th>
                  <th className="text-center">Rule Deals</th>
                  <th className="text-center">Sheet Deals</th>
                  <th className="text-center">Matched</th>
                  <th className="text-center">Missing in Rule</th>
                  <th className="text-center">Extra in Rule</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {summary.reconciliation.sheets.map((sh: any) => (
                  <tr key={sh.sheet_name}>
                    <td className="text-left font-semibold text-[var(--text-primary)]">{sh.sheet_name}</td>
                    <td className="text-center tabular-nums">{sh.rule_deals_count}</td>
                    <td className="text-center tabular-nums">{sh.sheet_deals_count}</td>
                    <td className="text-center tabular-nums font-semibold text-emerald-600">{sh.matched_count}</td>
                    <td className="text-center tabular-nums font-semibold text-rose-600">
                      {sh.missing_in_rule?.length || 0}
                    </td>
                    <td className="text-center tabular-nums font-semibold text-amber-600">
                      {sh.extra_in_rule?.length || 0}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {modalState.isOpen && (
        <DealListModal
          title={modalState.title}
          deals={modalState.deals}
          isLoading={modalState.isLoading}
          expectedCount={modalState.expectedCount}
          deltaGroups={modalState.deltaGroups}
          initialFilters={modalState.initialFilters || {}}
          onSelectOpp={setSelectedOppId}
          onClose={closeRuleDeals}
        />
      )}



      {!insideShell && <OpportunityDrawer oppId={selectedOppId} onClose={closeOppDrawer} />}
    </div>
  )
}

export default function Delayed() {
  return (
    <ErrorBoundary>
      <DelayedContent />
    </ErrorBoundary>
  )
}
