import React, { useState, useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import clsx from 'clsx'
import {
  Globe2,
  AlertOctagon,
  Search,
  ArrowUpRight,
  ArrowDownRight,
  ArrowUpDown,
  TrendingUp,
  Clock,
  ShieldCheck,
  Building2,
  Calendar,
  CalendarX2,
  PieChart,
  Lightbulb,
  ExternalLink,
  MousePointerClick,
  Check,
  ArrowUp
} from 'lucide-react'
import { useAppStore } from '@/store/appStore'
import { useIsInsideShell, useUrlDealState } from '@/hooks/useDealUrlState'
import api, { buildFilterParams } from '@/api/client'
import { formatACV, formatCount, formatSignedACV, formatSignedCount } from '@/utils/format'
import Card from '@/components/ui/Card'
import { Skeleton } from '@/components/ui/Skeleton'
import { PageNoSnapshotState } from '@/components/ui/PageNoSnapshotState'
import { PageErrorState } from '@/components/ui/PageErrorState'
import DealListModal from '@/components/common/DealListModal'
import OpportunityDrawer from '@/components/overview/OpportunityDrawer'
import CompactGrid from '@/components/common/CompactGrid'
import MetricToggle from '@/components/common/MetricToggle'
import SummaryLine from '@/components/common/SummaryLine'
import NotSubmittedNote from '@/components/common/NotSubmittedNote'
import ErrorBoundary from '@/components/common/ErrorBoundary'
import SectionNav from '@/components/common/SectionNav'
import ExcludedTypesNote from '@/components/common/ExcludedTypesNote'
import Tile from '@/components/common/Tile'
import { getRegionColor, CONCEPT_COLORS } from '@/design/conceptColors'
import { FORECAST_COLORS } from '@/design/tokens'
import CardRow from '@/components/common/CardRow'
import ScrollList from '@/components/common/ScrollList'
import InsightCard from '@/components/common/InsightCard'
import { getRegionsMatrixInsights, getRegionDeepDiveInsights } from '@/insights/generators'

const cn = (...classes: (string | undefined | null | false)[]) => classes.filter(Boolean).join(' ')

type MetricMode = 'Amount' | 'Count' | 'Both'

const ALL_FC = ['Closed', 'Commit', 'Best Case', 'Pipeline', 'Blank']
const FUNNEL_STAGES = ['Approved', 'Pending Approval', 'Not submitted']

function RegionsContent() {
  const { activeSnapshotId } = useAppStore()
  const metricMode = (useAppStore((s: any) => s.metricMode) || 'Amount') as MetricMode

  const [compare] = useState<'yesterday' | 'last_week'>('yesterday')
  const [heatMode, setHeatMode] = useState<'Value' | 'Yesterday' | 'LastWeek'>('Value')
  const [selectedRegion, setSelectedRegion] = useState<string | null>(null)
  
  // Drill-through state
  const [modalOpen, setModalOpen] = useState(false)
  const [modalTitle, setModalTitle] = useState('')
  const [modalFilters, setModalFilters] = useState<any>({})
  
  /* const [selectedOppId, setSelectedOppId] = useState<string | null>(null) */
  const insideShell = useIsInsideShell()
  const { dealId: selectedOppId, openDeal: setSelectedOppId, closeDeal: closeOppDrawer } = useUrlDealState()
  const [topSearch, setTopSearch] = useState('')
  const [moveCompare, setMoveCompare] = useState<'yesterday' | 'last_week'>('yesterday')

  // Sorting state for Region Comparison Table
  const [sortCol, setSortCol] = useState<string>('acv')
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc')

  const { globalFilters } = useAppStore()

  // Fetch Summary
  const { data: summary, isLoading, error, refetch } = useQuery({
    queryKey: ['v2-regions-summary', activeSnapshotId, compare, globalFilters],
    queryFn: async () => {
      const params = buildFilterParams({
        ...globalFilters,
        as_of: activeSnapshotId ?? undefined,
        compare,
      })
      const res = await api.get('/v2/regions/summary', { params })
      return res.data
    },
  })

  // Fetch Selected Region details if a region is selected
  const { data: regionDetail, isLoading: isDetailLoading } = useQuery({
    queryKey: ['v2-regions-detail', activeSnapshotId, selectedRegion, globalFilters],
    queryFn: async () => {
      if (!selectedRegion) return null
      const params = buildFilterParams({
        ...globalFilters,
        as_of: activeSnapshotId ?? undefined,
      })
      const res = await api.get(`/v2/regions/${encodeURIComponent(selectedRegion)}/summary`, { params })
      return res.data
    },
    enabled: Boolean(selectedRegion)
  })

  // Fetch Movements for selected region
  const { data: movementsData } = useQuery({
    queryKey: ['v2-regions-movements', activeSnapshotId, selectedRegion, moveCompare],
    queryFn: async () => {
      if (!selectedRegion) return null
      const res = await api.get(`/v2/regions/${encodeURIComponent(selectedRegion)}/movements`, {
        params: { as_of: activeSnapshotId ?? undefined, compare: moveCompare }
      })
      return res.data
    },
    enabled: Boolean(selectedRegion)
  })

  // Fetch Top Opps for selected region
  const { data: topOppsData } = useQuery({
    queryKey: ['v2-regions-top', activeSnapshotId, selectedRegion],
    queryFn: async () => {
      if (!selectedRegion) return null
      const res = await api.get(`/v2/regions/${encodeURIComponent(selectedRegion)}/top-opportunities`, {
        params: { as_of: activeSnapshotId ?? undefined }
      })
      return res.data
    },
    enabled: Boolean(selectedRegion)
  })

  // Fetch Deals for Modal
  const { data: dealsData, isLoading: isDealsLoading } = useQuery({
    queryKey: ['v2-regions-deals', activeSnapshotId, modalFilters, globalFilters],
    queryFn: async () => {
      const baseParams = buildFilterParams({
        ...globalFilters,
        as_of: activeSnapshotId ?? undefined,
      })
      const res = await api.get('/v2/regions/deals', {
        params: { ...baseParams, ...modalFilters }
      })
      return res.data
    },
    enabled: modalOpen && !modalFilters.deals
  })

  // Sorted region comparison table rows
  const sortedRegions = useMemo(() => {
    if (!summary?.regions) return []
    const list = [...summary.regions].filter(Boolean)
    list.sort((a: any, b: any) => {
      let vA: any = a?.[sortCol]
      let vB: any = b?.[sortCol]
      if (sortCol === 'delta_yesterday') {
        vA = a?.delta_yesterday?.acv ?? 0
        vB = b?.delta_yesterday?.acv ?? 0
      } else if (sortCol === 'delta_lastweek') {
        vA = a?.delta_lastweek?.acv ?? 0
        vB = b?.delta_lastweek?.acv ?? 0
      } else if (sortCol === 'approved_count') {
        vA = a?.approval?.Approved?.count ?? 0
        vB = b?.approval?.Approved?.count ?? 0
      } else if (sortCol === 'pending_approval_count') {
        vA = a?.approval?.['Pending Approval']?.count ?? 0
        vB = b?.approval?.['Pending Approval']?.count ?? 0
      } else if (sortCol === 'pending_proposal_acv') {
        vA = a?.approval?.['Not submitted']?.acv ?? 0
        vB = b?.approval?.['Not submitted']?.acv ?? 0
      } else if (sortCol === 'pending_proposal_count') {
        vA = a?.approval?.['Not submitted']?.count ?? 0
        vB = b?.approval?.['Not submitted']?.count ?? 0
      }
      if (typeof vA === 'string' || typeof vB === 'string') {
        return sortDir === 'asc' 
          ? String(vA ?? '').localeCompare(String(vB ?? '')) 
          : String(vB ?? '').localeCompare(String(vA ?? ''))
      }
      return sortDir === 'asc' ? (Number(vA) || 0) - (Number(vB) || 0) : (Number(vB) || 0) - (Number(vA) || 0)
    })
    return list
  }, [summary?.regions, sortCol, sortDir])

  const toggleSort = (col: string) => {
    if (sortCol === col) {
      setSortDir(d => d === 'asc' ? 'desc' : 'asc')
    } else {
      setSortCol(col)
      setSortDir('desc')
    }
  }

  const regionsSections = useMemo(() => {
    const list: { id: string; title: string }[] = []
    if (summary?.regions && summary.regions.length > 0) {
      list.push({ id: 'regions-tiles', title: 'Regional Overview' })
    }
    if (selectedRegion) {
      list.push({ id: 'regions-deep-dive', title: `${selectedRegion} Deep Dive` })
    }
    if (summary?.regions && summary.regions.length > 0) {
      list.push({ id: 'regions-matrix-section', title: 'Region Matrix' })
      list.push({ id: 'regions-matrix', title: 'Comparison Matrix' })
    }
    return list
  }, [summary?.regions, selectedRegion])

  if (!activeSnapshotId) {
    return <PageNoSnapshotState />
  }

  if (error || (summary && summary.error)) {
    return <PageErrorState message={error ? error.message : (summary?.error || "Couldn't load this page. Try again")} onRetry={() => refetch()} />
  }

  if (isLoading) {
    return (
      <div className="space-y-6 animate-pulse">
        <Skeleton className="h-10 w-48" />
        <Skeleton className="h-48 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    )
  }

  if (!summary || !summary.regions) {
    return <PageNoSnapshotState />
  }

  const { data_slice, yesterday_date, lastweek_date, regions, unmapped } = summary

  const handleDrill = (title: string, filters: any) => {
    setModalTitle(title)
    setModalFilters(filters)
    setModalOpen(true)
  }

  const renderDelta = (
    countDelta?: number | null,
    acvDelta?: number | null,
    isLastWeek: boolean = false,
    compact: boolean = false,
    onDeltaClick?: (e: React.MouseEvent | React.KeyboardEvent) => void
  ) => {
    const label = compact ? (isLastWeek ? 'vs 7d' : 'vs yday') : (isLastWeek ? 'vs last week' : 'vs yesterday')
    if (countDelta === null || countDelta === undefined || acvDelta === null || acvDelta === undefined) {
      return (
        <div
          onClick={(e) => e.stopPropagation()}
          className={cn("flex items-center justify-between text-[var(--text-muted)] opacity-60 cursor-default", compact ? "text-xs leading-tight" : "text-xs")}
        >
          <span>{label}</span>
          <span className="tabular-nums text-slate-400 dark:text-slate-500 font-normal">No baseline available</span>
        </div>
      )
    }

    const clickable = Boolean(onDeltaClick)
    const countZero = countDelta === 0
    const acvZero = acvDelta === 0

    if (countZero && acvZero) {
      return (
        <div
          role={clickable ? 'button' : undefined}
          tabIndex={clickable ? 0 : undefined}
          onClick={(e) => {
            e.stopPropagation()
            onDeltaClick?.(e)
          }}
          onKeyDown={clickable ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onDeltaClick?.(e) } } : undefined}
          className={cn(
            "flex items-center justify-between text-[var(--text-muted)]",
            clickable ? "cursor-pointer hover:underline" : "opacity-80",
            compact ? "text-xs leading-tight" : "text-xs"
          )}
        >
          <span>{label}</span>
          <span className="tabular-nums text-slate-500 dark:text-slate-400 font-medium">
            {metricMode === 'Amount' ? '$0' : metricMode === 'Count' ? '0' : '0 · $0'}
          </span>
        </div>
      )
    }

    const countColor = countZero
      ? 'text-slate-500 dark:text-slate-400 font-medium'
      : countDelta > 0
      ? 'text-teal-700 dark:text-teal-300 font-semibold'
      : 'text-rose-600 dark:text-rose-400 font-semibold'
    const acvColor = acvZero
      ? 'text-slate-500 dark:text-slate-400 font-medium'
      : acvDelta > 0
      ? 'text-teal-700 dark:text-teal-300 font-semibold'
      : 'text-rose-600 dark:text-rose-400 font-semibold'

    return (
      <div
        role={clickable ? 'button' : undefined}
        tabIndex={clickable ? 0 : undefined}
        onClick={(e) => {
          e.stopPropagation()
          onDeltaClick?.(e)
        }}
        onKeyDown={clickable ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onDeltaClick?.(e) } } : undefined}
        className={cn(
          "flex items-center justify-between gap-2 transition-colors",
          compact ? "text-xs leading-tight" : "text-xs",
          clickable && "cursor-pointer hover:underline rounded px-1 -mx-1"
        )}
        title={clickable ? `Click to view changed deals ${label}` : undefined}
      >
        <span className="text-[var(--text-muted)] font-normal">{label}</span>
        <span className="tabular-nums font-semibold">
          {metricMode === 'Amount' ? (
            <span className={acvColor}>{formatSignedACV(acvDelta)}</span>
          ) : metricMode === 'Count' ? (
            <span className={countColor}>{formatSignedCount(countDelta)}</span>
          ) : (
            <>
              <span className={countColor}>{formatSignedCount(countDelta)}</span>
              <span className="text-[var(--text-muted)] mx-1">·</span>
              <span className={acvColor}>{formatSignedACV(acvDelta)}</span>
            </>
          )}
        </span>
      </div>
    )
  }

  const formatUI = (dstr: string | null, fb: string) => dstr ? new Date(dstr).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : fb
  const yDayStr = formatUI(yesterday_date, 'yesterday')
  const lwStr = formatUI(lastweek_date, 'last week')

  const knownRegions = ["North America", "LATAM", "Middle East and North Africa", "APAC", "Europe", "Africa"]
  const presentRegions = (regions || []).map((r: any) => r?.region).filter(Boolean)
  const otherRegions = presentRegions.filter((r: string) => !knownRegions.includes(r) && r !== 'Other' && r !== 'Other / Unmapped')
  const unmappedRegions = presentRegions.filter((r: string) => r === 'Other' || r === 'Other / Unmapped')
  const tileOrder = [...knownRegions, ...otherRegions, ...unmappedRegions]
  // Generate Insight Lines
  const getInsightLines = () => {
    if (!summary || !summary.regions || summary.regions.length === 0) return []
    const lines: string[] = []
    
    const deltaKey = compare === 'yesterday' ? 'delta_yesterday' : 'delta_lastweek'
    const validRegions = (summary.regions || []).filter((r: any) => r && r.region !== 'Other')
    if (validRegions.length === 0) return []

    const sorted = [...validRegions].sort((a: any, b: any) => {
      const aDelta = a?.[deltaKey]
      const bDelta = b?.[deltaKey]
      const aVal = metricMode === 'Count' ? (aDelta?.count ?? 0) : (aDelta?.acv ?? 0)
      const bVal = metricMode === 'Count' ? (bDelta?.count ?? 0) : (bDelta?.acv ?? 0)
      return bVal - aVal
    })
    
    if (sorted.length > 0) {
      const best = sorted[0]
      const bestDelta = best?.[deltaKey]
      if (bestDelta) {
        const bestVal = metricMode === 'Count' ? (bestDelta.count ?? 0) : (bestDelta.acv ?? 0)
        if (bestVal > 0) {
          const valStr = metricMode === 'Amount' 
            ? '+' + formatACV(bestVal) 
            : metricMode === 'Count' 
            ? '+' + formatCount(bestVal) 
            : `+${formatCount(bestDelta.count ?? 0)} · +${formatACV(bestDelta.acv ?? 0)}`
          lines.push(`${best.region || 'Region'} gained ${valStr} vs ${compare === 'yesterday' ? yDayStr : lwStr}, the largest regional gain`)
        }
      }
    }
    return lines
  }
  
  const insightLines = getInsightLines()

  return (
    <div className="space-y-6 pb-20">
      <SectionNav sections={regionsSections} />

      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          {/* Decorative icon commented out:
          <div className="p-2.5 bg-blue-500/10 text-blue-600 dark:text-blue-400 rounded-xl border border-blue-500/20 shadow-sm">
            <Globe2 className="w-6 h-6" />
          </div> */}
          <div>
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white tracking-tight">Regions</h1>
            <p className="text-sm text-gray-500 dark:text-gray-400 flex items-center gap-2 mt-0.5">
              <span>{data_slice}</span>
              <span>•</span>
              <span className="px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-800 text-xs font-medium">YDay: {yDayStr}</span>
              <span className="px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-800 text-xs font-medium">Wk: {lwStr}</span>
            </p>
          </div>
        </div>
        <MetricToggle />
      </div>

      <ExcludedTypesNote
        excluded={summary?.other_types_excluded}
        onViewDeals={() => handleDrill('Other Types Excluded', { kind: 'other_types' })}
      />

      {unmapped?.count > 0 && (
        <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-xl p-4 flex items-center justify-between">
          <div className="flex items-center gap-3 text-amber-700 dark:text-amber-400">
            <AlertOctagon className="w-5 h-5 flex-shrink-0" />
            <span className="text-sm font-medium">
              {unmapped.count} deals have an unmapped region: {unmapped.values.join(', ')}
            </span>
          </div>
          <button 
            onClick={() => handleDrill('Unmapped Region Deals', { region: 'Other' })}
            className="text-sm font-medium text-amber-600 dark:text-amber-500 hover:underline"
          >
            View deals →
          </button>
        </div>
      )}

      {(!isLoading && (summary?.total?.count ?? 0) === 0) && (
        <div className="card p-8 text-center text-sm text-[var(--text-muted)]">
          No deals for this selection
        </div>
      )}

      {/* Top Territory Overview Bar commented out above region tiles (kept below under Region Matrix heading):
      <div className="p-3.5 rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
        <div>
          <span className="text-[10px] text-[var(--text-muted)] block uppercase font-medium">Top Region</span>
          <span className="font-bold text-[var(--text-primary)]">
            {summary.regions?.[0]?.region || '—'} ({formatACV(summary.regions?.[0]?.acv || 0)})
          </span>
        </div>
        <div className="flex items-center gap-4 text-right">
          <div>
            <span className="text-[10px] text-[var(--text-muted)] block uppercase font-medium">Active Territories</span>
            <span className="font-bold text-[var(--text-primary)] tabular-nums">
              {summary.regions?.length || 0} regions
            </span>
          </div>
          <div className="h-5 w-px bg-[var(--border)] hidden sm:block" />
          <button
            onClick={() => handleDrill(`All Regions (${data_slice})`, {})}
            className="text-[var(--brand-teal)] hover:underline font-semibold text-xs inline-flex items-center gap-1 cursor-pointer"
          >
            View all deals ({formatCount(summary?.total?.count ?? 0)}) →
          </button>
        </div>
      </div> */}

      {/* 3 Region Tiles per row */}
      <div id="regions-tiles" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 scroll-mt-24">
        {tileOrder.map(rname => {
          const reg = regions.find((r: any) => r.region === rname)
          if (!reg) return null
          const isSelected = selectedRegion === rname
          const regColor = getRegionColor(rname)
          const fcList = ['Closed', 'Commit', 'Best Case', 'Pipeline'] as const
          const fcSum = fcList.reduce((s, fc) => s + Math.max(0, reg.cells?.[fc]?.acv ?? 0), 0) || Math.max(reg.acv || 0, 1)

          return (
            <div
              key={rname}
              onClick={() => {
                if (isSelected) {
                  setSelectedRegion(null)
                } else {
                  setSelectedRegion(rname)
                  setTimeout(() => {
                    document.getElementById('regions-deep-dive')?.scrollIntoView({ behavior: 'smooth' })
                  }, 60)
                }
              }}
              style={{
                borderLeftColor: regColor,
                backgroundImage: `linear-gradient(135deg, ${regColor}12 0%, transparent 55%)`,
                ...(isSelected ? { boxShadow: `0 0 0 2px ${regColor}` } : {}),
              }}
              className={cn(
                'rounded-xl bg-[var(--bg-card)] border border-[var(--border)] border-l-4 shadow-[var(--card-shadow)]',
                'p-3 sm:p-3.5 flex flex-col justify-between h-full transition-all duration-150 select-none cursor-pointer hover:-translate-y-0.5 hover:shadow-md'
              )}
            >
              <div className="flex items-stretch justify-between gap-2.5 h-full">
                {/* Left side: Region name, ACV, share badge, thin stacked bar, View deals, compact vs yday / vs 7d */}
                <div className="min-w-0 flex-1 flex flex-col justify-between gap-1.5">
                  <div>
                    <div className="flex items-center justify-between gap-1.5 mb-0.5">
                      <span
                        className="text-xs sm:text-sm font-bold uppercase tracking-wider truncate"
                        style={{ color: regColor }}
                        title={rname}
                      >
                        {rname}
                      </span>
                      {isSelected && (
                        <span
                          className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-bold border shrink-0"
                          style={{ backgroundColor: `${regColor}20`, color: regColor, borderColor: `${regColor}40` }}
                        >
                          <Check className="w-3 h-3" /> Selected
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-baseline gap-1.5">
                      <span className="text-lg sm:text-xl font-extrabold tracking-tight text-[var(--text-primary)] tabular-nums">
                        {metricMode === 'Count'
                          ? formatCount(reg.count)
                          : metricMode === 'Amount'
                            ? formatACV(reg.acv)
                            : `${formatCount(reg.count)} · ${formatACV(reg.acv)}`}
                      </span>
                      <span className="text-[11px] font-semibold px-1.5 py-0.5 rounded-full bg-[var(--bg-secondary)] border border-[var(--border)] text-[var(--text-secondary)] tabular-nums">
                        {reg.pct_acv}% share
                      </span>
                    </div>

                    {/* Thin stacked horizontal bar showing Closed/Commit/Best Case/Pipeline mix commented out per polish request:
                    <div
                      className="h-1.5 w-full rounded-full overflow-hidden flex bg-[var(--bg-secondary)] mt-1.5"
                      aria-hidden="true"
                    >
                      {fcList.map((fc) => {
                        const val = Math.max(0, reg.cells?.[fc]?.acv ?? 0)
                        const widthPct = fcSum > 0 ? (val / fcSum) * 100 : 0
                        if (widthPct <= 0) return null
                        return (
                          <div
                            key={fc}
                            style={{ width: `${widthPct}%`, backgroundColor: FORECAST_COLORS[fc] }}
                            title={`${fc}: ${formatACV(val)}`}
                          />
                        )
                      })}
                    </div> */}

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation()
                        handleDrill(`${rname} Deals`, { region: rname })
                      }}
                      className="mt-1 text-xs font-bold text-[var(--brand-teal)] hover:underline inline-flex items-center gap-1 cursor-pointer"
                    >
                      View deals →
                    </button>
                  </div>

                  <div className="space-y-0.5 pt-1 border-t border-[var(--border-subtle)] max-w-[190px]">
                    {renderDelta(reg.delta_yesterday?.count, reg.delta_yesterday?.acv, false, true, () => handleDrill(`Changed deals - ${rname} vs yesterday`, { region: rname, kind: 'delta_yesterday', compare: 'yesterday' }))}
                    {renderDelta(reg.delta_lastweek?.count, reg.delta_lastweek?.acv, true, true, () => handleDrill(`Changed deals - ${rname} vs last week`, { region: rname, kind: 'delta_lastweek', compare: 'last_week' }))}
                  </div>
                </div>

                {/* Right side: Closed, Commit, Best Case, Pipeline compact rows */}
                <div className="shrink-0 w-40 sm:w-44 pl-3 border-l border-[var(--border-subtle)] flex flex-col justify-center gap-1">
                  {fcList.map((fc) => {
                    const fcAcv = reg.cells?.[fc]?.acv ?? 0
                    return (
                      <button
                        key={fc}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          handleDrill(`${rname} - ${fc}`, { region: rname, category: fc })
                        }}
                        className="flex items-center justify-between gap-2 py-0.5 px-1 rounded-md hover:bg-[var(--bg-secondary)] transition-colors cursor-pointer text-left"
                        title={`${rname} · ${fc}: ${formatACV(fcAcv)}`}
                      >
                        <span className="inline-flex items-center gap-1.5 text-xs font-normal text-[var(--text-secondary)] truncate">
                          <span
                            className="w-2 h-2 rounded-full shrink-0"
                            style={{ backgroundColor: FORECAST_COLORS[fc] }}
                          />
                          {fc}
                        </span>
                        {/* Old bold dark category value class commented out: text-sm font-extrabold text-[var(--text-primary)] */}
                        <span className="text-xs font-normal text-[var(--text-secondary)] tabular-nums shrink-0">
                          {formatACV(fcAcv)}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          )
        })}
      </div>

      {/* Callout chip with down arrow directly under the tiles row */}
      <div className="flex justify-center my-2">
        <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 text-xs font-medium shadow-xs">
          <MousePointerClick className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
          <span>Click a region to see its details below</span>
          <span className="text-blue-500 font-bold">↓</span>
        </div>
      </div>

      {/* SELECTED REGION DEEP DIVE */}
      {selectedRegion && (() => {
        const selectedRegionRow = summary?.regions?.find((r: any) => r.region === selectedRegion)
        const delayedCount = (selectedRegionRow?.delayed_count ?? 0) > 0
          ? selectedRegionRow.delayed_count
          : (regionDetail?.delayed_count || regionDetail?.delayed_deals?.count || 0)

        const delayedAcv = (selectedRegionRow?.delayed_acv ?? 0) > 0
          ? selectedRegionRow.delayed_acv
          : (regionDetail?.delayed_acv || regionDetail?.delayed_deals?.acv || 0)

        const slippageCount = (selectedRegionRow?.slippage_count ?? 0) > 0
          ? selectedRegionRow.slippage_count
          : (regionDetail?.slippage_count || regionDetail?.slippage_deals?.count || 0)

        const slippageAcv = (selectedRegionRow?.slippage_acv ?? 0) > 0
          ? selectedRegionRow.slippage_acv
          : (regionDetail?.slippage_acv || regionDetail?.slippage_deals?.acv || 0)

        const resolvedRegionDetail = regionDetail ? {
          ...regionDetail,
          delayed_count: delayedCount,
          delayed_acv: delayedAcv,
          delayed_deals: {
            count: delayedCount,
            acv: delayedAcv,
            deals: regionDetail.delayed_deals?.deals || [],
          },
          slippage_count: slippageCount,
          slippage_acv: slippageAcv,
        } : null

        return (
          <div id="regions-deep-dive" className="space-y-6 scroll-mt-24">
            <Card className="p-6 border border-gray-200 dark:border-gray-700 shadow-sm space-y-6">
              {/* Header with Title and Quick Exit */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-4 border-b border-gray-100 dark:border-gray-800 gap-3">
                <div className="flex items-center gap-3">
                  <div>
                    <h2 className="text-xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
                      {selectedRegion} Deep Dive
                    </h2>
                    <p className="text-xs text-gray-500">Comprehensive regional breakdown and performance indicators</p>
                  </div>
                </div>
                <button
                  onClick={() => {
                    setSelectedRegion(null)
                    document.getElementById('regions-tiles')?.scrollIntoView({ behavior: 'smooth' })
                  }}
                  className="text-xs font-semibold px-2.5 py-1.5 rounded-md border border-[var(--border)] bg-[var(--bg-secondary)] hover:bg-[var(--bg-card)] text-[var(--text-primary)] transition-colors flex items-center gap-1.5 self-start sm:self-auto cursor-pointer"
                  title="Return to regional tiles summary"
                >
                  <ArrowUp className="w-3.5 h-3.5 text-[var(--brand-teal)]" />
                  <span>↑ Back to regions</span>
                </button>
              </div>

              {/* Top Stat Cards */}
              {resolvedRegionDetail && (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
                  {/* 1. Region ACV & Deals */}
                  <Tile
                    title="Total ACV"
                    tone="total"
                    amount={formatACV(resolvedRegionDetail.acv)}
                    count={resolvedRegionDetail.count}
                    dealsLabel="deals"
                    subtitle={`${resolvedRegionDetail.pct_acv}% of portfolio`}
                    onClick={() => handleDrill(`${selectedRegion} Deals`, { region: selectedRegion })}
                    viewDealsText="View deals →"
                    deltaYesterday={resolvedRegionDetail.delta_yesterday ?? null}
                    deltaLastWeek={resolvedRegionDetail.delta_lastweek ?? null}
                    onDeltaYesterdayClick={() => handleDrill(`Changed deals - ${selectedRegion} vs yesterday`, { region: selectedRegion, kind: 'delta_yesterday', compare: 'yesterday' })}
                    onDeltaLastWeekClick={() => handleDrill(`Changed deals - ${selectedRegion} vs last week`, { region: selectedRegion, kind: 'delta_lastweek', compare: 'last_week' })}
                  />

                  {/* 2. Commit Coverage & Portfolio Gap */}
                  <Tile
                    title="Commit Coverage"
                    tone="commit"
                    amount={`${resolvedRegionDetail.commit_pct}%`}
                    subtitle={`Portfolio: ${resolvedRegionDetail.commit_coverage?.portfolio_pct}%`}
                    badge={
                      <span className={cn(
                        "text-[10px] font-bold px-1.5 py-0.5 rounded",
                        (resolvedRegionDetail.commit_coverage?.gap || 0) >= 0 ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" : "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                      )}>
                        {(resolvedRegionDetail.commit_coverage?.gap || 0) >= 0 ? '+' : ''}{resolvedRegionDetail.commit_coverage?.gap} pts
                      </span>
                    }
                    onClick={() => handleDrill(`${selectedRegion} Commit Coverage Deals`, { region: selectedRegion, categories: 'Commit,Closed' })}
                    viewDealsText="View deals →"
                    footer={<div className="text-[11px] text-[var(--text-muted)]">Closed + Commit ACV</div>}
                  />

                  {/* 3. Approved % & Portfolio Gap */}
                  <Tile
                    title="Approved Status"
                    tone="approved"
                    amount={`${resolvedRegionDetail.approved_pct}%`}
                    subtitle={`Portfolio: ${resolvedRegionDetail.approved_pct_detail?.portfolio_pct}%`}
                    badge={
                      <span className={cn(
                        "text-[10px] font-bold px-1.5 py-0.5 rounded",
                        (resolvedRegionDetail.approved_pct_detail?.gap || 0) >= 0 ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400" : "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                      )}>
                        {(resolvedRegionDetail.approved_pct_detail?.gap || 0) >= 0 ? '+' : ''}{resolvedRegionDetail.approved_pct_detail?.gap} pts
                      </span>
                    }
                    onClick={() => handleDrill(`${selectedRegion} Approved Deals`, { region: selectedRegion, status: 'Approved' })}
                    viewDealsText="View deals →"
                    footer={<div className="text-[11px] text-[var(--text-muted)]">Formal opportunity approvals</div>}
                  />

                  {/* 4. Delayed Renewals Tile */}
                  <Tile
                    title="Delayed"
                    tone="delayed"
                    amount={formatACV(delayedAcv)}
                    count={delayedCount}
                    dealsLabel="deals"
                    subtitle="Service start in past"
                    onClick={() => handleDrill(`${selectedRegion} Delayed Renewals`, { region: selectedRegion, kind: 'delayed' })}
                    viewDealsText="View deals →"
                  />

                  {/* 5. Slippage Tile */}
                  <Tile
                    title="Slippage to 2027"
                    tone="slippage"
                    amount={formatACV(slippageAcv)}
                    count={slippageCount}
                    dealsLabel="deals"
                    subtitle="Close slipped to 2027"
                    onClick={() => handleDrill(`${selectedRegion} Slippage to 2027 Deals`, { region: selectedRegion, kind: 'slippage' })}
                    viewDealsText="View deals →"
                  />
                </div>
              )}

            {/* Plain-Language Insights Box */}
            {regionDetail && regionDetail.insights && regionDetail.insights.length > 0 && (
              <div className="bg-gradient-to-r from-blue-50/80 to-indigo-50/60 dark:from-blue-950/20 dark:to-indigo-950/10 border border-blue-200/60 dark:border-blue-900/40 rounded-xl p-4">
                <div className="flex items-center gap-2 mb-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-blue-900 dark:text-blue-300">
                    Regional Insights & Signals
                  </span>
                  {regionDetail.concentration && (
                    <span className="ml-auto text-xs px-2 py-0.5 rounded-full bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300 font-medium">
                      {regionDetail.concentration.summary_text}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  {regionDetail.insights.map((ins: string, idx: number) => (
                    <div key={idx} className="flex items-start gap-2 bg-white/80 dark:bg-gray-900/60 p-2.5 rounded-lg border border-blue-100/60 dark:border-blue-900/30 text-xs text-gray-800 dark:text-gray-200">
                      <div className="w-1.5 h-1.5 rounded-full bg-blue-500 mt-1.5 flex-shrink-0" />
                      <span>{ins}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Reorganized into 4 balanced equal-height rows */}
            <div className="space-y-6 pt-2">
              {/* ROW 1: [Forecast Category Breakdown | Top 10 Accounts by ACV] */}
              <CardRow cols="1fr 1fr" gap="gap-6">
                {/* 1. Forecast Category Split Table */}
                <div className="card p-5 flex flex-col justify-between h-full border border-[var(--border)] shadow-xs">
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <h3 className="text-sm font-bold text-[var(--text-primary)]">
                        Forecast Category Breakdown
                      </h3>
                      <span className="text-xs text-[var(--text-muted)]">% of {selectedRegion} ACV</span>
                    </div>
                    <ScrollList maxHeight="280px">
                      <table className="w-full text-left text-xs data-table">
                        <thead className="bg-[var(--bg-secondary)] text-[var(--text-muted)] font-medium border-b border-[var(--border-subtle)] sticky top-0">
                          <tr>
                            <th className="py-2 px-3 text-left">Category</th>
                            <th className="py-2 px-3 text-center">Deals</th>
                            <th className="py-2 px-3 text-center">ACV</th>
                            <th className="py-2 px-3 text-center">% Region ACV</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border-subtle)]">
                          {regionDetail?.forecast_categories?.map((fc: any) => (
                            <tr 
                              key={fc.category}
                              onClick={() => handleDrill(`${selectedRegion} - ${fc.category}`, { region: selectedRegion, category: fc.category })}
                              className="hover:bg-[var(--bg-secondary)] cursor-pointer transition-colors group"
                            >
                              <td className="py-2 px-3 font-medium text-left text-[var(--text-primary)] group-hover:text-blue-600">
                                {fc.category}
                              </td>
                              <td className="py-2 px-3 text-center text-[var(--text-secondary)] font-mono">
                                {formatCount(fc.count)}
                              </td>
                              <td className="py-2 px-3 text-center font-semibold text-[var(--text-primary)] font-mono">
                                {formatACV(fc.acv)}
                              </td>
                              <td className="py-2 px-3 text-center font-medium text-blue-600 dark:text-blue-400 font-mono">
                                {fc.pct_acv}%
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        {regionDetail && (
                          <tfoot className="bg-[var(--bg-secondary)] font-bold border-t border-[var(--border)] sticky bottom-0">
                            <tr>
                              <td className="py-2 px-3 text-left text-[var(--text-primary)]">Total</td>
                              <td className="py-2 px-3 text-center font-mono">{formatCount(regionDetail.count)}</td>
                              <td className="py-2 px-3 text-center font-mono">{formatACV(regionDetail.acv)}</td>
                              <td className="py-2 px-3 text-center font-mono">100.0%</td>
                            </tr>
                          </tfoot>
                        )}
                      </table>
                    </ScrollList>
                  </div>
                </div>

                {/* 2. Top 10 Accounts by ACV */}
                <div className="card p-5 flex flex-col justify-between h-full border border-[var(--border)] shadow-xs">
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <h3 className="text-sm font-bold text-[var(--text-primary)]">
                        Top 10 Accounts by ACV
                      </h3>
                      <span className="text-xs text-[var(--text-muted)]">Account concentration</span>
                    </div>
                    <ScrollList maxHeight="280px">
                      <table className="w-full text-left text-xs data-table">
                        <thead className="bg-[var(--bg-secondary)] text-[var(--text-muted)] font-medium border-b border-[var(--border-subtle)] sticky top-0">
                          <tr>
                            <th className="py-2 px-2.5 w-8 text-left">#</th>
                            <th className="py-2 px-3 text-left">Account</th>
                            <th className="py-2 px-3 text-center">Deals</th>
                            <th className="py-2 px-3 text-center">ACV</th>
                            <th className="py-2 px-3 text-center">% Share</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border-subtle)]">
                          {regionDetail?.top_accounts?.map((acc: any, i: number) => (
                            <tr 
                              key={acc.account_name}
                              onClick={() => handleDrill(`${selectedRegion} - ${acc.account_name}`, { region: selectedRegion, account_name: acc.account_name })}
                              className="hover:bg-[var(--bg-secondary)] cursor-pointer transition-colors group"
                            >
                              <td className="py-2 px-2.5 text-left text-[var(--text-muted)] font-bold">{i + 1}</td>
                              <td className="py-2 px-3 text-left font-medium text-[var(--text-primary)] truncate max-w-[180px] group-hover:text-blue-600" title={acc.account_name}>
                                {acc.account_name}
                              </td>
                              <td className="py-2 px-3 text-center text-[var(--text-secondary)] font-mono">
                                {formatCount(acc.count)}
                              </td>
                              <td className="py-2 px-3 text-center font-semibold text-[var(--text-primary)] font-mono">
                                {formatACV(acc.acv)}
                              </td>
                              <td className="py-2 px-3 text-center font-medium text-blue-600 dark:text-blue-400 font-mono">
                                {acc.pct_acv}%
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </ScrollList>
                  </div>
                </div>
              </CardRow>

              {/* ROW 2: [Approval Status Breakdown | Business Unit Mix & Share] */}
              <CardRow cols="1fr 1fr" gap="gap-6">
                {/* 3. Approval Status Split Table */}
                <div className="card p-5 flex flex-col justify-between h-full border border-[var(--border)] shadow-xs">
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <h3 className="text-sm font-bold text-[var(--text-primary)]">
                        Approval Status Breakdown
                      </h3>
                      <span className="text-xs text-[var(--text-muted)]">Governance flow</span>
                    </div>
                    <ScrollList maxHeight="280px">
                      <table className="w-full text-left text-xs data-table">
                        <thead className="bg-[var(--bg-secondary)] text-[var(--text-muted)] font-medium border-b border-[var(--border-subtle)] sticky top-0">
                          <tr>
                            <th className="py-2 px-3 text-left">Approval Status</th>
                            <th className="py-2 px-3 text-center">Deals</th>
                            <th className="py-2 px-3 text-center">ACV</th>
                            <th className="py-2 px-3 text-center">% Region ACV</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border-subtle)]">
                          {regionDetail?.approval_statuses?.map((st: any) => (
                            <tr 
                              key={st.status}
                              onClick={() => handleDrill(`${selectedRegion} - ${st.status}`, { region: selectedRegion, status: st.status })}
                              className="hover:bg-[var(--bg-secondary)] cursor-pointer transition-colors group"
                            >
                              <td className="py-2 px-3 text-left font-medium text-[var(--text-primary)] group-hover:text-blue-600">
                                {st.status}
                              </td>
                              <td className="py-2 px-3 text-center text-[var(--text-secondary)] font-mono">
                                {formatCount(st.count)}
                              </td>
                              <td className="py-2 px-3 text-center font-semibold text-[var(--text-primary)] font-mono">
                                {formatACV(st.acv)}
                              </td>
                              <td className="py-2 px-3 text-center font-medium text-blue-600 dark:text-blue-400 font-mono">
                                {st.pct_acv}%
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </ScrollList>
                  </div>
                </div>

                {/* 4. Top Business Units with Share */}
                <div className="card p-5 flex flex-col justify-between h-full border border-[var(--border)] shadow-xs">
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <h3 className="text-sm font-bold text-[var(--text-primary)]">
                        Business Unit Mix & Share
                      </h3>
                      <span className="text-xs text-[var(--text-muted)]">By contribution</span>
                    </div>
                    <ScrollList maxHeight="280px">
                      <div className="space-y-2.5">
                        {regionDetail?.business_units?.map((bu: any) => {
                          const pct = bu.share_pct ?? (regionDetail.acv > 0 ? Math.round((bu.acv / regionDetail.acv) * 100) : 0)
                          return (
                            <div 
                              key={bu.bu}
                              className="cursor-pointer group p-2 rounded-lg hover:bg-[var(--bg-secondary)] transition-colors"
                              onClick={() => handleDrill(`${selectedRegion} - ${bu.bu}`, { region: selectedRegion, bu: bu.bu })}
                            >
                              <div className="flex justify-between text-xs mb-1">
                                <span className="font-semibold text-[var(--text-primary)] group-hover:text-blue-600 transition-colors">
                                  {bu.bu}
                                </span>
                                <span className="text-[var(--text-muted)] font-medium font-mono">
                                  {formatCount(bu.count)} deals • {formatACV(bu.acv)} ({pct}%)
                                </span>
                              </div>
                              <div className="h-2 w-full bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                                <div 
                                  className="h-full bg-gradient-to-r from-blue-500 to-indigo-500 rounded-full transition-all group-hover:from-blue-400 group-hover:to-indigo-400"
                                  style={{ width: `${Math.min(pct, 100)}%` }}
                                />
                              </div>
                            </div>
                          )
                        })}
                      </div>
                    </ScrollList>
                  </div>
                </div>
              </CardRow>

              {/* ROW 3: [Expiry Schedule by Quarter | What Changed vs Prior Snapshot] (F1-F5) */}
              <CardRow cols="1fr 1fr" gap="gap-6">
                {/* 5. Expiry Schedule by Quarter */}
                {(() => {
                  const quartersShown = resolvedRegionDetail?.expiry_quarters?.length || 0
                  const totalDeals = resolvedRegionDetail?.expiry_quarters?.reduce((s: number, q: any) => s + (q.count || 0), 0) || resolvedRegionDetail?.count || 0
                  const totalAcv = resolvedRegionDetail?.expiry_quarters?.reduce((s: number, q: any) => s + (q.acv || 0), 0) || resolvedRegionDetail?.acv || 0
                  const closedAcv = resolvedRegionDetail?.categories?.find((c: any) => c.category === 'Closed')?.acv || 0
                  const closedShare = resolvedRegionDetail?.acv > 0 ? ((closedAcv / resolvedRegionDetail.acv) * 100).toFixed(1) : '0.0'
                  const commitCoverage = resolvedRegionDetail?.commit_pct ?? (resolvedRegionDetail?.acv > 0 ? (((closedAcv + (resolvedRegionDetail?.categories?.find((c: any) => c.category === 'Commit')?.acv || 0)) / resolvedRegionDetail.acv) * 100).toFixed(1) : '0.0')

                  return (
                    <div className="card p-5 flex flex-col justify-between h-full border border-[var(--border)] shadow-xs">
                      <div className="flex-1 flex flex-col min-h-0">
                        <div className="flex items-center justify-between mb-3 shrink-0">
                          <div>
                            <h3 className="text-sm font-bold text-[var(--text-primary)]">
                              Expiry Schedule by Quarter
                            </h3>
                            <p className="text-[11px] text-[var(--text-muted)] mt-0.5">Service period schedule for {selectedRegion}</p>
                          </div>
                          <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-[var(--bg-secondary)] border border-[var(--border-subtle)] text-[var(--text-secondary)]">
                            {quartersShown} {quartersShown === 1 ? 'Quarter' : 'Quarters'}
                          </span>
                        </div>

                        {/* Table */}
                        <div className="flex-1 min-h-0 overflow-y-auto mb-2">
                          <table className="w-full text-left text-xs border border-[var(--border-subtle)] rounded-lg overflow-hidden">
                            <thead className="bg-[var(--bg-secondary)] text-[var(--text-muted)] font-medium border-b border-[var(--border-subtle)] sticky top-0">
                              <tr>
                                <th className="py-2.5 px-3 text-left">Quarter</th>
                                <th className="py-2.5 px-3 text-center">Deals</th>
                                <th className="py-2.5 px-3 text-center">ACV</th>
                                <th className="py-2.5 px-3 text-center">% Region ACV</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--border-subtle)]">
                              {resolvedRegionDetail?.expiry_quarters?.map((eq: any) => (
                                <tr 
                                  key={eq.quarter}
                                  onClick={() => handleDrill(`${selectedRegion} - ${eq.quarter}`, { region: selectedRegion, quarter: eq.quarter })}
                                  className="hover:bg-[var(--bg-secondary)] cursor-pointer transition-colors group"
                                >
                                  <td className="py-2.5 px-3 text-left font-semibold text-[var(--text-primary)] group-hover:text-blue-600">
                                    {eq.quarter}
                                  </td>
                                  <td className="py-2.5 px-3 text-center text-[var(--text-secondary)] font-mono">
                                    {formatCount(eq.count)} deals
                                  </td>
                                  <td className="py-2.5 px-3 text-center font-bold text-[var(--text-primary)] font-mono">
                                    {formatACV(eq.acv)}
                                  </td>
                                  <td className="py-2.5 px-3 text-center font-semibold text-blue-600 dark:text-blue-400 font-mono">
                                    {eq.pct_acv}%
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>

                        {/* Stat strip under table */}
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 py-2 border-t border-[var(--border-subtle)] text-[11px] shrink-0">
                          <div className="p-2.5 rounded-lg bg-[var(--bg-secondary)]/50 border border-[var(--border-subtle)]">
                            <span className="text-[var(--text-muted)] block text-[10px] uppercase font-medium">Quarters / Deals</span>
                            <span className="font-bold text-[var(--text-primary)] font-mono text-xs">{quartersShown} Qtrs · {formatCount(totalDeals)} deals</span>
                          </div>
                          <div className="p-2.5 rounded-lg bg-[var(--bg-secondary)]/50 border border-[var(--border-subtle)]">
                            <span className="text-[var(--text-muted)] block text-[10px] uppercase font-medium">Total Expiry ACV</span>
                            <span className="font-bold text-[var(--text-primary)] font-mono text-xs">{formatACV(totalAcv)}</span>
                          </div>
                          <div className="p-2.5 rounded-lg bg-[var(--bg-secondary)]/50 border border-[var(--border-subtle)]">
                            <span className="text-[var(--text-muted)] block text-[10px] uppercase font-medium">Closed Share</span>
                            <span className="font-bold text-teal-600 dark:text-teal-400 font-mono text-xs">{closedShare}%</span>
                          </div>
                          <div className="p-2.5 rounded-lg bg-[var(--bg-secondary)]/50 border border-[var(--border-subtle)]">
                            <span className="text-[var(--text-muted)] block text-[10px] uppercase font-medium">Commit Coverage</span>
                            <span className="font-bold text-blue-600 dark:text-blue-400 font-mono text-xs">{commitCoverage}%</span>
                          </div>
                        </div>

                        {/* Category distribution summary (Period Category Distribution) */}
                        {resolvedRegionDetail?.forecast_categories && resolvedRegionDetail.forecast_categories.length > 0 && (
                          <div className="pt-2.5 border-t border-[var(--border-subtle)] shrink-0">
                            <div className="flex items-center justify-between mb-2">
                              <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">Period Category Distribution</span>
                              <span className="text-[10px] text-[var(--text-muted)]">Click category to inspect</span>
                            </div>
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                              {resolvedRegionDetail.forecast_categories
                                .filter((c: any) => ['Closed', 'Commit', 'Best Case', 'Pipeline'].includes(c.category))
                                .map((c: any) => {
                                  const catMax = Math.max(...resolvedRegionDetail.forecast_categories.map((x: any) => x.acv || 0), 1)
                                  const pct = catMax > 0 ? ((c.acv || 0) / catMax) * 100 : 0
                                  const color = c.category === 'Closed' ? '#00A3AD' : c.category === 'Commit' ? '#1B365D' : c.category === 'Best Case' ? '#4B6B94' : '#F58220'
                                  return (
                                    <div
                                      key={c.category}
                                      onClick={() => handleDrill(`${selectedRegion} - ${c.category} Deals`, { region: selectedRegion, category: c.category })}
                                      className="p-2.5 rounded-lg bg-[var(--bg-secondary)]/60 hover:bg-[var(--bg-secondary)] cursor-pointer border border-[var(--border-subtle)] hover:border-[var(--brand-teal)] transition-all flex flex-col justify-between group shadow-xs"
                                    >
                                      <div className="flex items-center justify-between mb-1.5">
                                        <div className="flex items-center gap-1.5 min-w-0">
                                          <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
                                          <span className="text-[11px] font-semibold text-[var(--text-secondary)] group-hover:text-[var(--text-primary)] truncate">{c.category}</span>
                                        </div>
                                        <span className="text-[10px] font-semibold text-[var(--text-muted)] tabular-nums shrink-0">
                                          {formatCount(c.count || 0)} deals
                                        </span>
                                      </div>
                                      <div className="text-xs font-bold font-mono text-[var(--text-primary)] tabular-nums mb-2">
                                        {formatACV(c.acv)}
                                      </div>
                                      <div className="h-1.5 w-full bg-[var(--border-subtle)] rounded-full overflow-hidden">
                                        <div className="h-full rounded-full transition-all duration-300" style={{ width: `${Math.max(c.acv > 0 ? 8 : 0, pct)}%`, backgroundColor: color }} />
                                      </div>
                                    </div>
                                  )
                                })}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })()}

                {/* 6. What Changed vs Prior Snapshot */}
                {(() => {
                  const newAcv = movementsData?.new_to_slice?.acv || 0
                  const leftAcv = movementsData?.slipped_out?.acv || movementsData?.left_slice?.acv || 0
                  const posMoves = movementsData?.positive_moves?.reduce((s: number, m: any) => s + (m.acv || 0), 0) || 0
                  const negMoves = movementsData?.negative_moves?.reduce((s: number, m: any) => s + (m.acv || 0), 0) || 0
                  const acvChangesList: any[] = movementsData?.acv_changes || []
                  const acvChangesNet = movementsData?.acv_changes_summary?.acv ?? acvChangesList.reduce((s: number, d: any) => s + (d.delta_acv_change ?? d.acv_diff ?? 0), 0)
                  const netChange = movementsData?.net_acv_change ?? ((newAcv - leftAcv) + (posMoves - negMoves) + acvChangesNet)
                  const newDealsCount = movementsData?.new_to_slice?.count || 0
                  const leftDealsCount = movementsData?.left_slice?.count || movementsData?.slipped_out?.count || 0
                  const catMovesCount = movementsData?.category_moves?.length || 0
                  const appMovesCount = movementsData?.approval_moves?.length || 0
                  const totalMovements = catMovesCount + appMovesCount + (newDealsCount > 0 ? 1 : 0) + (leftDealsCount > 0 ? 1 : 0) + (acvChangesList.length > 0 ? 1 : 0)

                  return (
                    <div className="card p-5 flex flex-col justify-between h-full border border-[var(--border)] shadow-xs">
                      <div className="flex-1 flex flex-col min-h-0">
                        <div className="flex items-center justify-between mb-3 shrink-0">
                          <div>
                            <h3 className="text-sm font-bold text-[var(--text-primary)]">What Changed vs Prior Snapshot</h3>
                            <p className="text-[11px] text-[var(--text-muted)] mt-0.5">Movements and status transitions in {selectedRegion}</p>
                          </div>
                          <div className="flex bg-[var(--bg-secondary)] p-0.5 rounded-lg border border-[var(--border)]">
                            <button
                              onClick={() => setMoveCompare('yesterday')}
                              className={cn(
                                "px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer",
                                moveCompare === 'yesterday' ? "bg-[var(--bg-card)] shadow-xs text-[var(--text-primary)]" : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                              )}
                            >
                              Vs YDay
                            </button>
                            <button
                              onClick={() => setMoveCompare('last_week')}
                              className={cn(
                                "px-2.5 py-1 text-xs font-medium rounded-md transition-colors cursor-pointer",
                                moveCompare === 'last_week' ? "bg-[var(--bg-card)] shadow-xs text-[var(--text-primary)]" : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                              )}
                            >
                              Vs 7d
                            </button>
                          </div>
                        </div>

                        {!movementsData ? (
                          <div className="h-28 flex items-center justify-center my-auto">
                            <div className="w-5 h-5 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
                          </div>
                        ) : (
                          <div className="flex-1 min-h-0 overflow-y-auto space-y-2.5 pr-0.5">
                            {movementsData.category_moves.map((m: any, i: number) => (
                              <div 
                                key={`c-${i}`} 
                                className="flex justify-between items-center p-3 rounded-xl bg-[var(--bg-secondary)]/60 hover:bg-[var(--bg-secondary)] cursor-pointer transition-colors border border-[var(--border)] hover:border-[var(--brand-teal)] text-xs shadow-xs"
                                onClick={() => handleDrill(`Moved ${m.from_category} → ${m.to_category}`, { region: selectedRegion, deals: m.deals })}
                              >
                                <div className="flex items-center gap-2">
                                  <span className="font-semibold px-2 py-0.5 bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md text-[var(--text-primary)]">{m.from_category}</span>
                                  <span className="text-[var(--text-muted)] font-bold">→</span>
                                  <span className="font-semibold px-2 py-0.5 bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md text-[var(--brand-teal)]">{m.to_category}</span>
                                </div>
                                <div className="text-right">
                                  <div className="font-bold text-[var(--text-primary)] font-mono text-xs">
                                    {formatACV(m.acv)}
                                  </div>
                                  <span className="text-[10px] text-[var(--text-muted)] font-medium">
                                    {formatCount(m.count)} {m.count === 1 ? 'deal' : 'deals'}
                                  </span>
                                </div>
                              </div>
                            ))}
                            {movementsData.approval_moves.map((m: any, i: number) => (
                              <div 
                                key={`a-${i}`} 
                                className="flex justify-between items-center p-3 rounded-xl bg-[var(--bg-secondary)]/60 hover:bg-[var(--bg-secondary)] cursor-pointer transition-colors border border-[var(--border)] hover:border-blue-500 text-xs shadow-xs"
                                onClick={() => handleDrill(`Moved ${m.from_status} → ${m.to_status}`, { region: selectedRegion, deals: m.deals })}
                              >
                                <div className="flex items-center gap-2">
                                  <span className="font-semibold px-2 py-0.5 bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md text-[var(--text-primary)]">{m.from_status}</span>
                                  <span className="text-[var(--text-muted)] font-bold">→</span>
                                  <span className="font-semibold px-2 py-0.5 bg-[var(--bg-card)] border border-[var(--border-subtle)] rounded-md text-emerald-600 dark:text-emerald-400">{m.to_status}</span>
                                </div>
                                <div className="text-right">
                                  <div className="font-bold text-[var(--text-primary)] font-mono text-xs">
                                    {formatACV(m.acv)}
                                  </div>
                                  <span className="text-[10px] text-[var(--text-muted)] font-medium">
                                    {formatCount(m.count)} {m.count === 1 ? 'deal' : 'deals'}
                                  </span>
                                </div>
                              </div>
                            ))}
                            {movementsData.new_to_slice?.count > 0 && (
                              <div 
                                className="flex justify-between items-center p-3 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/15 cursor-pointer transition-colors border border-emerald-500/30 text-xs shadow-xs"
                                onClick={() => handleDrill(`Newly In-Scope Deals`, { region: selectedRegion, deals: movementsData.new_to_slice.deals })}
                              >
                                <span className="font-bold flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300">
                                  <ArrowUpRight className="w-4 h-4 text-emerald-600 dark:text-emerald-400" /> Newly In-Scope
                                </span>
                                <div className="text-right">
                                  <span className="font-bold font-mono text-xs text-emerald-700 dark:text-emerald-300 block">
                                    {formatACV(movementsData.new_to_slice.acv)}
                                  </span>
                                  <span className="text-[10px] text-emerald-600/80 dark:text-emerald-400/80 font-medium">
                                    {formatCount(movementsData.new_to_slice.count)} {movementsData.new_to_slice.count === 1 ? 'deal' : 'deals'}
                                  </span>
                                </div>
                              </div>
                            )}
                            {movementsData.slipped_out?.count > 0 && (
                              <div 
                                className="flex justify-between items-center p-3 rounded-xl bg-rose-500/10 hover:bg-rose-500/15 cursor-pointer transition-colors border border-rose-500/30 text-xs shadow-xs"
                                onClick={() => handleDrill(`Slipped Out Deals`, { region: selectedRegion, deals: movementsData.slipped_out.deals })}
                              >
                                <span className="font-bold flex items-center gap-1.5 text-rose-700 dark:text-rose-300">
                                  <ArrowDownRight className="w-4 h-4 text-rose-600 dark:text-rose-400" /> Slipped Out of Quarter
                                </span>
                                <div className="text-right">
                                  <span className="font-bold font-mono text-xs text-rose-700 dark:text-rose-300 block">
                                    {formatACV(movementsData.slipped_out.acv)}
                                  </span>
                                  <span className="text-[10px] text-rose-600/80 dark:text-rose-400/80 font-medium">
                                    {formatCount(movementsData.slipped_out.count)} {movementsData.slipped_out.count === 1 ? 'deal' : 'deals'}
                                  </span>
                                </div>
                              </div>
                            )}
                            {acvChangesList.length > 0 && (
                              <div
                                className="flex justify-between items-center p-3 rounded-xl bg-amber-500/10 hover:bg-amber-500/15 cursor-pointer transition-colors border border-amber-500/30 text-xs shadow-xs"
                                onClick={() => handleDrill(`${selectedRegion} · ACV Amount Changes`, { region: selectedRegion, deals: acvChangesList })}
                              >
                                <span className="font-bold flex items-center gap-1.5 text-amber-700 dark:text-amber-300">
                                  ACV Amount Changes (Existing Deals)
                                </span>
                                <div className="text-right">
                                  <span className={cn("font-bold font-mono text-xs block", acvChangesNet >= 0 ? "text-emerald-700 dark:text-emerald-300" : "text-rose-700 dark:text-rose-300")}>
                                    {acvChangesNet >= 0 ? `+${formatACV(acvChangesNet)}` : `-${formatACV(Math.abs(acvChangesNet))}`}
                                  </span>
                                  <span className="text-[10px] text-amber-700/80 dark:text-amber-300/80 font-medium">
                                    {formatCount(acvChangesList.length)} {acvChangesList.length === 1 ? 'deal' : 'deals'}
                                  </span>
                                </div>
                              </div>
                            )}
                            {totalMovements === 0 && (
                              <div className="text-xs text-[var(--text-muted)] italic p-6 text-center my-auto rounded-xl bg-[var(--bg-secondary)]/30 border border-dashed border-[var(--border)]">
                                No deal movements recorded since {moveCompare === 'yesterday' ? yDayStr : lwStr}
                              </div>
                            )}
                            {totalMovements > 0 && totalMovements <= 2 && (
                              <div className="p-3 rounded-xl bg-[var(--bg-secondary)]/40 border border-dashed border-[var(--border)] text-[11px] text-[var(--text-muted)] flex items-center gap-2">
                                <span className="w-1.5 h-1.5 rounded-full bg-[var(--brand-teal)] shrink-0" />
                                <span>High baseline stability: only {totalMovements} movement{totalMovements > 1 ? 's' : ''} detected since {moveCompare === 'yesterday' ? 'yesterday' : 'last week'}.</span>
                              </div>
                            )}
                          </div>
                        )}

                        {/* Stat strip (F2) */}
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2.5 mt-2 border-t border-[var(--border-subtle)] text-[11px] shrink-0">
                          <div className="p-2 rounded-lg bg-[var(--bg-secondary)]/50 border border-[var(--border-subtle)]">
                            <span className="text-[var(--text-muted)] block text-[10px] uppercase font-medium">Net ACV Change</span>
                            <span className={clsx("font-bold font-mono text-xs", netChange >= 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400")}>
                              {netChange >= 0 ? `+${formatACV(netChange)}` : `-${formatACV(Math.abs(netChange))}`}
                            </span>
                          </div>
                          <div className="p-2 rounded-lg bg-[var(--bg-secondary)]/50 border border-[var(--border-subtle)]">
                            <span className="text-[var(--text-muted)] block text-[10px] uppercase font-medium">Deals In / Out</span>
                            <span className="font-bold text-[var(--text-primary)] font-mono text-xs">+{newDealsCount} / -{leftDealsCount}</span>
                          </div>
                          <div className="p-2 rounded-lg bg-[var(--bg-secondary)]/50 border border-[var(--border-subtle)]">
                            <span className="text-[var(--text-muted)] block text-[10px] uppercase font-medium">Category Shifts</span>
                            <span className="font-bold text-[var(--text-primary)] font-mono text-xs">{catMovesCount}</span>
                          </div>
                          <div className="p-2 rounded-lg bg-[var(--bg-secondary)]/50 border border-[var(--border-subtle)]">
                            <span className="text-[var(--text-muted)] block text-[10px] uppercase font-medium">Approval Shifts</span>
                            <span className="font-bold text-[var(--text-primary)] font-mono text-xs">{appMovesCount}</span>
                          </div>
                        </div>
                      </div>
                    </div>
                  )
                })()}
              </CardRow>

              {/* ROW 4: [Top Deals Search | Region signals] */}
              <CardRow cols="1fr 1fr" gap="gap-6">
                {/* 7. Top Deals Search */}
                <div className="card p-5 flex flex-col justify-between h-full border border-[var(--border)] shadow-xs">
                  <div>
                    <div className="flex items-center justify-between pb-3 mb-3 border-b border-[var(--border-subtle)]">
                      <div>
                        <h3 className="text-sm font-bold text-[var(--text-primary)]">Top Deals Search</h3>
                        <p className="text-[11px] text-[var(--text-muted)] mt-0.5">High-value opportunities in {selectedRegion}</p>
                      </div>
                      <div className="relative">
                        <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-gray-400" />
                        <input
                          type="text"
                          placeholder="Search deals..."
                          value={topSearch}
                          onChange={(e) => setTopSearch(e.target.value)}
                          className="pl-8 pr-3 py-1.5 text-xs bg-[var(--bg-secondary)] border border-[var(--border)] rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-500 w-48 transition-all"
                        />
                      </div>
                    </div>

                    {!topOppsData ? (
                      <div className="h-28 flex items-center justify-center">
                        <div className="w-5 h-5 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
                      </div>
                    ) : (
                      <ScrollList maxHeight="285px">
                        <div className="space-y-2 pr-1">
                          {topOppsData
                            .filter((o: any) => o.opportunity_name?.toLowerCase().includes(topSearch.toLowerCase()) || o.account_name?.toLowerCase().includes(topSearch.toLowerCase()))
                            .map((opp: any, idx: number) => (
                              <div 
                                key={opp.id || idx}
                                onClick={() => setSelectedOppId(opp.id)}
                                className="p-3 bg-[var(--bg-card)] hover:bg-[var(--bg-secondary)]/80 rounded-xl border border-[var(--border)] hover:border-[var(--brand-teal)] shadow-xs hover:shadow-sm cursor-pointer transition-all flex items-center gap-3 text-xs group"
                              >
                                <span className="w-6 h-6 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border-subtle)] flex items-center justify-center text-[11px] font-bold text-[var(--text-secondary)] group-hover:bg-[var(--brand-teal)] group-hover:text-white transition-colors shrink-0">
                                  {idx + 1}
                                </span>
                                <div className="flex-1 min-w-0">
                                  <div className="font-semibold text-[var(--text-primary)] group-hover:text-[var(--brand-teal)] transition-colors truncate">
                                    {opp.opportunity_name}
                                  </div>
                                  <div className="text-[var(--text-muted)] truncate flex items-center gap-2 mt-1">
                                    <span className="truncate">{opp.account_name}</span>
                                    <span className="text-[var(--border)]">•</span>
                                    <span className={cn(
                                      "px-1.5 py-0.5 rounded text-[10px] font-semibold",
                                      opp.forecast_category === 'Closed' ? "bg-teal-500/10 text-teal-700 dark:text-teal-400" :
                                      opp.forecast_category === 'Commit' ? "bg-blue-500/10 text-blue-700 dark:text-blue-400" :
                                      opp.forecast_category === 'Best Case' ? "bg-indigo-500/10 text-indigo-700 dark:text-indigo-400" :
                                      "bg-amber-500/10 text-amber-700 dark:text-amber-400"
                                    )}>
                                      {opp.forecast_category}
                                    </span>
                                  </div>
                                </div>
                                <span className="font-bold text-[var(--text-primary)] whitespace-nowrap font-mono text-xs tabular-nums">
                                  {formatACV(opp.forecast_acv_amount)}
                                </span>
                              </div>
                            ))}
                          {topOppsData.length === 0 && (
                            <div className="text-center py-6 text-[var(--text-muted)] text-xs">No opportunities found</div>
                          )}
                        </div>
                      </ScrollList>
                    )}
                  </div>
                </div>

                {/* 8. Region signals (InsightCard) */}
                <InsightCard
                  title={`${selectedRegion} signals`}
                  subtitle="Territory dynamics & governance"
                  insights={getRegionDeepDiveInsights(selectedRegion, resolvedRegionDetail, summary.total?.acv || 1, (title, p) => handleDrill(title, p))}
                  className="h-full"
                  spread={true}
                  footer={
                    delayedCount > 0 ? (
                      <div className="flex items-center justify-between text-xs pt-2 border-t border-[var(--border)]">
                        <span className="text-rose-600 dark:text-rose-400 font-semibold flex items-center gap-1">
                          {delayedCount} delayed {delayedCount === 1 ? 'deal' : 'deals'} ({formatACV(delayedAcv)})
                        </span>
                        <button
                          type="button"
                          onClick={() => handleDrill(`${selectedRegion} Delayed Deals`, { region: selectedRegion, kind: 'delayed' })}
                          className="text-xs font-semibold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                        >
                          View all →
                        </button>
                      </div>
                    ) : undefined
                  }
                />
              </CardRow>
            </div>
          </Card>
        </div>
      )
    })()}

      {/* REGION COMPARISON TABLE ACROSS ALL REGIONS */}
      {/* Region Matrix (Forecast Category & Approval Status grids + Regional ACV Share) */}
      <div id="regions-matrix-section" className="space-y-4 scroll-mt-24">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-[var(--text-primary)] flex items-center gap-2">
              {/* Decorative icon commented out: <Globe2 className="w-5 h-5 text-blue-500" /> */}
              Region Matrix
            </h2>
            <p className="text-xs text-[var(--text-muted)] mt-0.5">Two-dimensional cross tabs by forecast category and approval status across regions</p>
          </div>
          <div className="flex items-center gap-2 bg-[var(--bg-secondary)] p-1 rounded-lg border border-[var(--border)]">
            {['Value', 'Yesterday', 'LastWeek'].map(hm => (
              <button
                key={hm}
                onClick={() => setHeatMode(hm as any)}
                className={cn(
                  "px-3 py-1.5 text-xs font-medium rounded-md transition-all",
                  heatMode === hm
                    ? "bg-[var(--bg-card)] text-[var(--text-primary)] shadow-xs"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                )}
              >
                {hm === 'Yesterday' ? 'vs YDay' : hm === 'LastWeek' ? 'vs 7d' : hm}
              </button>
            ))}
          </div>
        </div>

        {/* Territory Overview Strip at top of Region Matrix */}
        <div className="p-3.5 rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div>
            <span className="text-xs text-[var(--text-muted)] block uppercase font-medium">Top Region</span>
            <span className="font-bold text-[var(--text-primary)]">
              {summary.regions?.[0]?.region || '—'} ({formatACV(summary.regions?.[0]?.acv || 0)})
            </span>
          </div>
          <div className="flex items-center gap-4 text-right">
            <div>
              <span className="text-xs text-[var(--text-muted)] block uppercase font-medium">Active Territories</span>
              <span className="font-bold text-[var(--text-primary)] tabular-nums">
                {summary.regions?.length || 0} regions
              </span>
            </div>
            <div className="h-5 w-px bg-[var(--border)] hidden sm:block" />
            <button
              onClick={() => handleDrill(`All Regions (${data_slice})`, {})}
              className="text-[var(--brand-teal)] hover:underline font-semibold text-xs inline-flex items-center gap-1 cursor-pointer"
            >
              View all deals ({formatCount(summary?.total?.count ?? 0)}) →
            </button>
          </div>
        </div>

        {/* Split into two horizontal CardRow pairs so sibling cards match height cleanly without stretching table rows */}
        <CardRow cols="minmax(0, 1.18fr) minmax(0, 1fr)" gap="gap-6">
          <div className="card p-4 sm:p-5 border border-[var(--border)] shadow-xs h-full flex flex-col">
            <h3 className="text-sm font-semibold text-[var(--text-primary)] mb-3 shrink-0">Forecast category by region</h3>
            <div className="flex flex-col">
              {(() => {
                const rawFc = summary.categories && summary.categories.length > 0 ? summary.categories : Object.keys(summary.totals?.categories || {})
                const displayFc = rawFc.filter((fc: string) => {
                  const s = summary.totals?.categories?.[fc]
                  return s ? (s.count > 0 || (s.acv != null && s.acv !== 0)) : true
                })
                const gridDeltasFc = {
                  yesterday: {
                    rows: regions.reduce((acc: any, r: any) => ({ ...acc, [r.region]: r.delta_yesterday }), {}),
                    category: Object.fromEntries(
                      Object.entries(summary.totals?.categories || {}).map(([c, v]: [string, any]) => [c, v?.delta_yesterday ?? null])
                    ),
                    grand: summary.total?.delta_yesterday,
                    matrix: regions.reduce((acc: any, r: any) => ({
                      ...acc,
                      [r.region]: Object.fromEntries(
                        Object.entries(r.cells || {}).map(([c, v]: [string, any]) => [c, v?.delta_yesterday || { count: 0, acv: 0 }])
                      )
                    }), {})
                  },
                  lastweek: {
                    rows: regions.reduce((acc: any, r: any) => ({ ...acc, [r.region]: r.delta_lastweek }), {}),
                    category: Object.fromEntries(
                      Object.entries(summary.totals?.categories || {}).map(([c, v]: [string, any]) => [c, v?.delta_lastweek ?? null])
                    ),
                    grand: summary.total?.delta_lastweek,
                    matrix: regions.reduce((acc: any, r: any) => ({
                      ...acc,
                      [r.region]: Object.fromEntries(
                        Object.entries(r.cells || {}).map(([c, v]: [string, any]) => [c, v?.delta_lastweek || { count: 0, acv: 0 }])
                      )
                    }), {})
                  }
                }

                return (
                  <CompactGrid
                    title="Forecast category by region"
                    rowLabelName="Region"
                    columns={displayFc}
                    columnLabels={{ 'Blank': 'Deleted / lost' }}
                    rows={regions.map((r: any) => ({
                      id: r.region,
                      label: r.region,
                      cells: r.cells,
                      total: { count: r.count, acv: r.acv }
                    }))}
                    totals={{ category: summary.totals.categories, grand: summary.total }}
                    deltas={gridDeltasFc}
                    metricMode={metricMode}
                    heatMode={heatMode}
                    onCellClick={(rowLabel, col) => {
                      if (!col && !rowLabel) handleDrill(`All Regions`, {})
                      else if (!col) handleDrill(`${rowLabel} Deals`, { region: rowLabel })
                      else if (!rowLabel) handleDrill(`All Regions - ${col}`, { category: col })
                      else handleDrill(`${rowLabel} - ${col}`, { region: rowLabel, category: col })
                    }}
                    onDeltaClick={(rowLabel, col, kind, t) => handleDrill(
                      t.startsWith('Changed deals') ? t : `Changed deals - ${rowLabel || 'All Regions'}${col ? ` · ${col}` : ''} vs ${kind === 'delta_lastweek' ? 'last week' : 'yesterday'}`,
                      {
                        ...(rowLabel ? { region: rowLabel } : {}),
                        ...(col ? { category: col } : {}),
                        kind,
                        compare: kind === 'delta_lastweek' ? 'last_week' : 'yesterday',
                      }
                    )}
                    compareDate={compare === 'yesterday' ? summary.yesterday_date : summary.lastweek_date}
                    yesterdayDate={summary.yesterday_date}
                    lastweekDate={summary.lastweek_date}
                    hideCardWrapper={true}
                    fillHeight={false}
                  />
                )
              })()}
            </div>
          </div>

          <Card id="regions-acv-share-chart" className="p-4 sm:p-5 border border-[var(--border)] border-l-4 border-l-[#00A3AD] shadow-[var(--card-shadow)] h-full flex flex-col justify-between">
            <div className="pb-2 border-b border-[var(--border-subtle)] shrink-0">
              <h3 className="text-sm font-bold uppercase tracking-wider text-[var(--text-primary)]">
                Regional ACV share
              </h3>
              <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                ACV contribution and deal volume by territory
              </p>
            </div>
            {(() => {
              const sortedShareRegions = [...(summary.regions || [])].sort(
                (a: any, b: any) => (b.acv || 0) - (a.acv || 0)
              )
              const maxShareAcv = Math.max(...sortedShareRegions.map((r: any) => r.acv || 0), 1)
              const colCount = Math.max(1, sortedShareRegions.length)
              const colTemplate = `repeat(${colCount}, minmax(0, 1fr))`

              return (
                <div className="flex-1 flex flex-col justify-between pt-2 min-h-[220px]">
                  {/* Plot area sized to match compact Forecast category table height */}
                  <div className="relative flex-1 min-h-[150px] flex items-end pt-6 pb-0.5 border-b border-[var(--border)]">
                    {/* Subtle horizontal gridlines */}
                    <div className="absolute inset-x-0 inset-y-4 flex flex-col justify-between pointer-events-none opacity-65">
                      <div className="w-full border-b border-dashed border-slate-200/90 dark:border-slate-700/60" />
                      <div className="w-full border-b border-dashed border-slate-200/90 dark:border-slate-700/60" />
                      <div className="w-full border-b border-dashed border-slate-200/90 dark:border-slate-700/60" />
                    </div>

                    <div
                      className="relative z-10 w-full h-full grid gap-2 sm:gap-3 items-end"
                      style={{ gridTemplateColumns: colTemplate }}
                    >
                      {sortedShareRegions.map((r: any) => {
                        const pct = r.pct_acv ?? (summary.total?.acv ? Number(((r.acv / summary.total.acv) * 100).toFixed(1)) : 0)
                        const barHeightPct = Math.max(8, Math.min(100, ((r.acv || 0) / maxShareAcv) * 100))
                        const rColor = getRegionColor(r.region)
                        return (
                          <button
                            key={r.region}
                            type="button"
                            data-region-col={r.region}
                            data-acv={r.acv || 0}
                            data-pct={pct}
                            data-count={r.count || 0}
                            onClick={() => handleDrill(`${r.region} Deals`, { region: r.region })}
                            className="h-full flex flex-col items-center justify-end group cursor-pointer min-w-0 px-0.5"
                            title={`${r.region}: ${formatACV(r.acv)} (${pct}%) · ${formatCount(r.count || 0)} deals`}
                          >
                            <span className="text-xs sm:text-sm font-extrabold text-[var(--text-primary)] tabular-nums mb-1.5 whitespace-nowrap group-hover:-translate-y-0.5 transition-transform">
                              {formatACV(r.acv)}
                            </span>
                            <div className="w-full flex-1 flex items-end justify-center min-h-0">
                              <div
                                className="w-full max-w-[54px] rounded-t-lg shadow-xs transition-all duration-300 group-hover:brightness-105 relative overflow-hidden"
                                style={{
                                  height: `${barHeightPct}%`,
                                  backgroundColor: rColor,
                                  backgroundImage: 'linear-gradient(to top, rgba(0,0,0,0.08), rgba(255,255,255,0.18))',
                                }}
                              >
                                <div className="absolute top-0 inset-x-0 h-[2px] bg-white/40" />
                              </div>
                            </div>
                          </button>
                        )
                      })}
                    </div>
                  </div>

                  {/* Labels aligned directly below each column: wrapped full name, share %, deal count */}
                  <div
                    className="w-full grid gap-2 sm:gap-3 pt-2 shrink-0 items-start"
                    style={{ gridTemplateColumns: colTemplate }}
                  >
                    {sortedShareRegions.map((r: any) => {
                      const pct = r.pct_acv ?? (summary.total?.acv ? Number(((r.acv / summary.total.acv) * 100).toFixed(1)) : 0)
                      const rColor = getRegionColor(r.region)
                      return (
                        <button
                          key={r.region}
                          type="button"
                          onClick={() => handleDrill(`${r.region} Deals`, { region: r.region })}
                          className="flex flex-col items-center text-center min-w-0 px-0.5 cursor-pointer group"
                          title={`${r.region}: ${formatACV(r.acv)} (${pct}%) · ${formatCount(r.count || 0)} deals`}
                        >
                          <div className="flex items-start justify-center gap-1 text-xs font-bold text-[var(--text-primary)] group-hover:underline leading-snug break-words whitespace-normal">
                            <span
                              className="w-2 h-2 rounded-full shrink-0 mt-1"
                              style={{ backgroundColor: rColor }}
                            />
                            <span>{r.region}</span>
                          </div>
                          <span className="text-xs font-semibold text-[var(--text-secondary)] tabular-nums mt-0.5 whitespace-nowrap">
                            {pct}%
                          </span>
                          <span className="text-xs font-medium text-[var(--text-muted)] tabular-nums whitespace-nowrap">
                            {formatCount(r.count || 0)} {r.count === 1 ? 'deal' : 'deals'}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )
            })()}
          </Card>
        </CardRow>

        <CardRow cols="minmax(0, 1.18fr) minmax(0, 1fr)" gap="gap-6">
          <div className="card p-4 sm:p-5 border border-[var(--border)] shadow-xs h-full flex flex-col justify-between">
            <div>
              <h3 className="text-sm font-semibold text-[var(--text-primary)] mb-3 shrink-0">Approval status by region</h3>
              <div className="flex flex-col">
              {(() => {
                const gridDeltasAppr = {
                  yesterday: {
                    rows: regions.reduce((acc: any, r: any) => ({ ...acc, [r.region]: r.delta_yesterday }), {}),
                    category: Object.fromEntries(
                      Object.entries(summary.totals?.approval || {}).map(([c, v]: [string, any]) => [c, v?.delta_yesterday ?? null])
                    ),
                    grand: summary.total?.delta_yesterday,
                    matrix: regions.reduce((acc: any, r: any) => ({
                      ...acc,
                      [r.region]: Object.fromEntries(
                        Object.entries(r.approval || {}).map(([c, v]: [string, any]) => [c, v?.delta_yesterday || { count: 0, acv: 0 }])
                      )
                    }), {})
                  },
                  lastweek: {
                    rows: regions.reduce((acc: any, r: any) => ({ ...acc, [r.region]: r.delta_lastweek }), {}),
                    category: Object.fromEntries(
                      Object.entries(summary.totals?.approval || {}).map(([c, v]: [string, any]) => [c, v?.delta_lastweek ?? null])
                    ),
                    grand: summary.total?.delta_lastweek,
                    matrix: regions.reduce((acc: any, r: any) => ({
                      ...acc,
                      [r.region]: Object.fromEntries(
                        Object.entries(r.approval || {}).map(([c, v]: [string, any]) => [c, v?.delta_lastweek || { count: 0, acv: 0 }])
                      )
                    }), {})
                  }
                }

                return (
                  <CompactGrid
                    title="Approval status by region"
                    rowLabelName="Region"
                    columns={FUNNEL_STAGES}
                    rows={regions.map((r: any) => ({
                      id: r.region,
                      label: r.region,
                      cells: r.approval,
                      total: { count: r.count, acv: r.acv }
                    }))}
                    totals={{ category: summary.totals.approval, grand: summary.total }}
                    deltas={gridDeltasAppr}
                    metricMode={metricMode}
                    heatMode={heatMode}
                    onCellClick={(rowLabel, col) => {
                      if (!col && !rowLabel) handleDrill(`All Regions`, {})
                      else if (!col) handleDrill(`${rowLabel} Deals`, { region: rowLabel })
                      else if (!rowLabel) handleDrill(`All Regions - ${col}`, { status: col })
                      else handleDrill(`${rowLabel} - ${col}`, { region: rowLabel, status: col })
                    }}
                    onDeltaClick={(rowLabel, col, kind, t) => handleDrill(
                      t.startsWith('Changed deals') ? t : `Changed deals - ${rowLabel || 'All Regions'}${col ? ` · ${col}` : ''} vs ${kind === 'delta_lastweek' ? 'last week' : 'yesterday'}`,
                      {
                        ...(rowLabel ? { region: rowLabel } : {}),
                        ...(col ? { status: col } : {}),
                        kind,
                        compare: kind === 'delta_lastweek' ? 'last_week' : 'yesterday',
                      }
                    )}
                    compareDate={compare === 'yesterday' ? summary.yesterday_date : summary.lastweek_date}
                    yesterdayDate={summary.yesterday_date}
                    lastweekDate={summary.lastweek_date}
                    hideCardWrapper={true}
                    fillHeight={false}
                  />
                )
              })()}
              </div>
            </div>
            <NotSubmittedNote
              variant="banner"
              websiteCount={summary.totals?.approval?.['Not submitted']?.count ?? 0}
              websiteAcv={summary.totals?.approval?.['Not submitted']?.acv ?? 0}
              className="mt-3 shrink-0"
            />
          </div>

          <div className="h-full min-w-0 flex flex-col">
            <InsightCard
              title="Regional signals"
              subtitle="Key movements and territory signals"
              insights={getRegionsMatrixInsights(summary, summary, (title, p) => handleDrill(title, p))}
              className="h-full"
              spread={true}
            />
          </div>
        </CardRow>
      </div>

      {/* Regional Comparison Matrix */}
      <Card id="regions-matrix" className="p-6 border border-gray-200 dark:border-gray-700 shadow-sm space-y-4 scroll-mt-24">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2">
              {/* Decorative icon commented out: <Globe2 className="w-5 h-5 text-blue-500" /> */}
              Regional Comparison Matrix
            </h2>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
              Comprehensive performance comparison across all regions. Click column headers to sort, or click any figure to open matching deals.
            </p>
          </div>
          <div className="text-xs text-gray-500 bg-gray-50 dark:bg-gray-800 px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 self-start sm:self-auto">
            {regions.length} regions reporting
          </div>
        </div>

        <div className="rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden">
          <table className="w-full table-fixed text-left text-xs sm:text-sm">
            <colgroup>
              <col style={{ width: '17%' }} />
              <col style={{ width: '12%' }} />
              <col style={{ width: '7.5%' }} />
              <col style={{ width: '8.5%' }} />
              <col style={{ width: '10.5%' }} />
              <col style={{ width: '11%' }} />
              <col style={{ width: '11%' }} />
              <col style={{ width: '11.5%' }} />
              <col style={{ width: '11%' }} />
            </colgroup>
            <thead className="bg-gray-50 dark:bg-gray-900/60 text-gray-600 dark:text-gray-300 font-semibold border-b border-gray-200 dark:border-gray-700 select-none">
              <tr>
                <th
                  onClick={() => toggleSort('region')}
                  className="py-3 px-3 text-left cursor-pointer hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors border-r border-gray-200 dark:border-gray-700"
                >
                  <div className="flex items-center gap-1.5">
                    <span>Region</span>
                    <ArrowUpDown className={cn("w-3.5 h-3.5", sortCol === 'region' ? "text-blue-500" : "text-gray-400")} />
                  </div>
                </th>
                <th
                  onClick={() => toggleSort('acv')}
                  className="py-3.5 px-3 text-center cursor-pointer hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                >
                  <div className="flex items-center justify-center gap-1.5">
                    <span>ACV</span>
                    <ArrowUpDown className={cn("w-3.5 h-3.5", sortCol === 'acv' ? "text-blue-500" : "text-gray-400")} />
                  </div>
                </th>
                <th
                  onClick={() => toggleSort('count')}
                  className="py-3.5 px-3 text-center cursor-pointer hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                >
                  <div className="flex items-center justify-center gap-1.5">
                    <span>Deals</span>
                    <ArrowUpDown className={cn("w-3.5 h-3.5", sortCol === 'count' ? "text-blue-500" : "text-gray-400")} />
                  </div>
                </th>
                <th
                  onClick={() => toggleSort('approved_count')}
                  className="py-3.5 px-3 text-center cursor-pointer hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                >
                  <div className="flex items-center justify-center gap-1.5">
                    <span>Approved</span>
                    <ArrowUpDown className={cn("w-3.5 h-3.5", sortCol === 'approved_count' ? "text-blue-500" : "text-gray-400")} />
                  </div>
                </th>
                <th
                  onClick={() => toggleSort('pending_approval_count')}
                  className="py-3.5 px-3 text-center cursor-pointer hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                >
                  <div className="flex items-center justify-center gap-1.5">
                    <span>Pending Approval</span>
                    <ArrowUpDown className={cn("w-3.5 h-3.5", sortCol === 'pending_approval_count' ? "text-blue-500" : "text-gray-400")} />
                  </div>
                </th>
                <th
                  onClick={() => toggleSort('pending_proposal_acv')}
                  className="py-3.5 px-3 text-center cursor-pointer hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                >
                  <div className="flex items-center justify-center gap-1.5">
                    <span>Pending Proposal ($)</span>
                    <ArrowUpDown className={cn("w-3.5 h-3.5", sortCol === 'pending_proposal_acv' ? "text-blue-500" : "text-gray-400")} />
                  </div>
                </th>
                <th
                  onClick={() => toggleSort('pending_proposal_count')}
                  className="py-3.5 px-3 text-center cursor-pointer hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                >
                  <div className="flex items-center justify-center gap-1.5">
                    <span>Pending Proposal (count)</span>
                    <ArrowUpDown className={cn("w-3.5 h-3.5", sortCol === 'pending_proposal_count' ? "text-blue-500" : "text-gray-400")} />
                  </div>
                </th>
                <th
                  onClick={() => toggleSort('delayed_acv')}
                  className="py-3.5 px-3 text-center cursor-pointer hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                >
                  <div className="flex items-center justify-center gap-1.5">
                    <span>Delayed</span>
                    <ArrowUpDown className={cn("w-3.5 h-3.5", sortCol === 'delayed_acv' ? "text-blue-500" : "text-gray-400")} />
                  </div>
                </th>
                <th
                  onClick={() => toggleSort('slippage_acv')}
                  className="py-3.5 px-3 text-center cursor-pointer hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
                >
                  <div className="flex items-center justify-center gap-1.5">
                    <span>Slippage to 2027</span>
                    <ArrowUpDown className={cn("w-3.5 h-3.5", sortCol === 'slippage_acv' ? "text-blue-500" : "text-gray-400")} />
                  </div>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-800 bg-white dark:bg-gray-800/80">
              {sortedRegions.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-8 text-center text-sm text-[var(--text-muted)]">
                    No deals for this selection
                  </td>
                </tr>
              ) : (
                sortedRegions.map((r: any) => {
                  const isSelected = selectedRegion === r.region
                  const approvedCnt = r.approval?.Approved?.count ?? 0
                  const pendingApprCnt = r.approval?.['Pending Approval']?.count ?? 0
                  const pendingPropAcv = r.approval?.['Not submitted']?.acv ?? 0
                  const pendingPropCnt = r.approval?.['Not submitted']?.count ?? 0
                  return (
                    <tr
                      key={r.region}
                      className={cn(
                        "transition-colors hover:bg-blue-50/50 dark:hover:bg-blue-900/20",
                        isSelected && "bg-blue-50/80 dark:bg-blue-900/30 font-medium"
                      )}
                    >
                      {/* Region */}
                      <td className="py-2.5 px-3 text-left border-r border-gray-200 dark:border-gray-700">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <button
                            onClick={() => setSelectedRegion(r.region)}
                            title={r.region}
                            className={cn(
                              "font-semibold text-left hover:underline truncate",
                              isSelected ? "text-blue-600 dark:text-blue-400" : "text-gray-900 dark:text-white"
                            )}
                          >
                            {r.region}
                          </button>
                          {isSelected && (
                            <span className="text-xs uppercase font-bold px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-800 text-blue-700 dark:text-blue-300 shrink-0">
                              Selected
                            </span>
                          )}
                        </div>
                      </td>

                      {/* ACV ($M with total share in brackets) */}
                      <td
                        onClick={() => handleDrill(`${r.region} Deals`, { region: r.region })}
                        className="py-2.5 px-3 text-center font-bold text-gray-900 dark:text-white cursor-pointer hover:text-blue-600 hover:underline tabular-nums whitespace-nowrap"
                      >
                        {formatACV(r.acv)} <span className="text-xs font-medium text-gray-500 dark:text-gray-400">({r.pct_acv}%)</span>
                      </td>

                      {/* Deals */}
                      <td
                        onClick={() => handleDrill(`${r.region} Deals`, { region: r.region })}
                        className="py-2.5 px-3 text-center font-medium text-gray-700 dark:text-gray-300 cursor-pointer hover:text-blue-600 hover:underline tabular-nums"
                      >
                        {formatCount(r.count)}
                      </td>

                      {/* Approved (count) */}
                      <td
                        onClick={() => handleDrill(`${r.region} Approved Deals`, { region: r.region, status: 'Approved' })}
                        className="py-2.5 px-3 text-center font-semibold text-emerald-600 dark:text-emerald-400 cursor-pointer hover:underline tabular-nums"
                      >
                        {formatCount(approvedCnt)}
                      </td>

                      {/* Pending Approval (count) */}
                      <td
                        onClick={() => handleDrill(`${r.region} Pending Approval Deals`, { region: r.region, status: 'Pending Approval' })}
                        className="py-2.5 px-3 text-center font-semibold text-amber-600 dark:text-amber-400 cursor-pointer hover:underline tabular-nums"
                      >
                        {formatCount(pendingApprCnt)}
                      </td>

                      {/* Pending Proposal ($ value) */}
                      <td
                        onClick={() => handleDrill(`${r.region} Pending Proposal Deals`, { region: r.region, status: 'Not submitted' })}
                        className="py-2.5 px-3 text-center font-semibold text-slate-700 dark:text-slate-300 cursor-pointer hover:underline tabular-nums"
                      >
                        {formatACV(pendingPropAcv)}
                      </td>

                      {/* Pending Proposal (count) */}
                      <td
                        onClick={() => handleDrill(`${r.region} Pending Proposal Deals`, { region: r.region, status: 'Not submitted' })}
                        className="py-2.5 px-3 text-center font-semibold text-slate-600 dark:text-slate-400 cursor-pointer hover:underline tabular-nums"
                      >
                        {formatCount(pendingPropCnt)}
                      </td>

                      {/* Delayed */}
                      <td
                        onClick={() => handleDrill(`${r.region} Delayed Renewals`, { region: r.region, kind: 'delayed' })}
                        className={cn(
                          "py-2.5 px-3 text-center font-medium cursor-pointer hover:underline tabular-nums whitespace-nowrap",
                          (r.delayed_count || 0) > 0 ? "text-amber-600 dark:text-amber-400" : "text-gray-400"
                        )}
                      >
                        {(r.delayed_count || 0) > 0 ? `${formatACV(r.delayed_acv || 0)} (${r.delayed_count})` : '-'}
                      </td>

                      {/* Slippage to 2027 */}
                      <td
                        onClick={() => handleDrill(`${r.region} Slippage to 2027 Deals`, { region: r.region, kind: 'slippage' })}
                        className={cn(
                          "py-2.5 px-3 text-center font-medium cursor-pointer hover:underline tabular-nums whitespace-nowrap",
                          (r.slippage_count || 0) > 0 ? "text-purple-600 dark:text-purple-400" : "text-gray-400"
                        )}
                      >
                        {(r.slippage_count || 0) > 0 ? `${formatACV(r.slippage_acv || 0)} (${r.slippage_count})` : '-'}
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
            {/* Total / Portfolio Row */}
            <tfoot className="bg-gray-50 dark:bg-gray-900 font-bold border-t-2 border-gray-300 dark:border-gray-700 text-gray-900 dark:text-white">
              <tr>
                <td className="py-3.5 px-3 text-left border-r border-gray-200 dark:border-gray-700">
                  <div className="flex items-center gap-1.5">
                    <span>Portfolio Total</span>
                    <span className="text-xs text-gray-500 uppercase tracking-wider font-semibold bg-gray-200 dark:bg-gray-800 px-1.5 py-0.5 rounded">
                      All
                    </span>
                  </div>
                </td>
                <td
                  onClick={() => handleDrill(`All Regions Total Deals`, {})}
                  className="py-3.5 px-3 text-center cursor-pointer hover:text-blue-500 hover:underline tabular-nums whitespace-nowrap"
                >
                  {formatACV(summary.total.acv)} <span className="text-xs font-medium text-gray-500 dark:text-gray-400">(100.0%)</span>
                </td>
                <td
                  onClick={() => handleDrill(`All Regions Total Deals`, {})}
                  className="py-3.5 px-3 text-center cursor-pointer hover:text-blue-500 hover:underline tabular-nums"
                >
                  {formatCount(summary.total.count)}
                </td>
                <td
                  onClick={() => handleDrill(`All Regions Approved Deals`, { status: 'Approved' })}
                  className="py-3.5 px-3 text-center text-emerald-600 dark:text-emerald-400 cursor-pointer hover:underline tabular-nums"
                >
                  {formatCount(summary.totals?.approval?.Approved?.count ?? 0)}
                </td>
                <td
                  onClick={() => handleDrill(`All Regions Pending Approval Deals`, { status: 'Pending Approval' })}
                  className="py-3.5 px-3 text-center text-amber-600 dark:text-amber-400 cursor-pointer hover:underline tabular-nums"
                >
                  {formatCount(summary.totals?.approval?.['Pending Approval']?.count ?? 0)}
                </td>
                <td
                  onClick={() => handleDrill(`All Regions Pending Proposal Deals`, { status: 'Not submitted' })}
                  className="py-3.5 px-3 text-center text-slate-700 dark:text-slate-300 cursor-pointer hover:underline tabular-nums"
                >
                  {formatACV(summary.totals?.approval?.['Not submitted']?.acv ?? 0)}
                </td>
                <td
                  onClick={() => handleDrill(`All Regions Pending Proposal Deals`, { status: 'Not submitted' })}
                  className="py-3.5 px-3 text-center text-slate-600 dark:text-slate-400 cursor-pointer hover:underline tabular-nums"
                >
                  {formatCount(summary.totals?.approval?.['Not submitted']?.count ?? 0)}
                </td>
                <td
                  onClick={() => handleDrill(`Portfolio Delayed Renewals`, { kind: 'delayed' })}
                  className={cn(
                    "py-3.5 px-3 text-center cursor-pointer hover:underline tabular-nums whitespace-nowrap",
                    (summary.total.delayed_count || 0) > 0 ? "text-amber-600 dark:text-amber-400" : "text-gray-400"
                  )}
                >
                  {(summary.total.delayed_count || 0) > 0 ? `${formatACV(summary.total.delayed_acv)} (${summary.total.delayed_count})` : '-'}
                </td>
                <td
                  onClick={() => handleDrill(`Portfolio Slippage to 2027 Deals`, { kind: 'slippage' })}
                  className={cn(
                    "py-3.5 px-3 text-center cursor-pointer hover:underline tabular-nums whitespace-nowrap",
                    (summary.total.slippage_count || 0) > 0 ? "text-purple-600 dark:text-purple-400" : "text-gray-400"
                  )}
                >
                  {(summary.total.slippage_count || 0) > 0 ? `${formatACV(summary.total.slippage_acv)} (${summary.total.slippage_count})` : '-'}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
        <NotSubmittedNote
          variant="banner"
          websiteCount={summary.totals?.approval?.['Not submitted']?.count ?? 0}
          websiteAcv={summary.totals?.approval?.['Not submitted']?.acv ?? 0}
          className="m-4 mt-2"
        />
      </Card>

      {modalOpen && (
        <DealListModal
          key={`${modalTitle}:${JSON.stringify({ ...modalFilters, deals: undefined })}`}
          title={modalTitle}
          isLoading={!modalFilters.deals && isDealsLoading}
          deals={(modalFilters.deals || dealsData?.deals || []).map((d: any) => ({
            ...d,
            owner: d.opportunity_owner || d.owner,
            stage: d.stage_number || d.stage,
          }))}
          deltaGroups={modalFilters.deals ? undefined : dealsData?.delta_groups}
          onSelectOpp={setSelectedOppId}
          onClose={() => setModalOpen(false)}
        />
      )}

      {!insideShell && (
        <OpportunityDrawer
          oppId={selectedOppId}
          onClose={closeOppDrawer}
        />
      )}
    </div>
  )
}

export default function Regions() {
  return (
    <ErrorBoundary>
      <RegionsContent />
    </ErrorBoundary>
  )
}
