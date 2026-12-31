import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FilterX,
  Globe2,
  Info,
  Star,
  X,
} from 'lucide-react'
import {
  exportPrioritizedDealsXlsx,
  exportPrioritizedSummaryXlsx,
  getPrioritizedDeals,
  getPrioritizedSummary,
  PrioritizedBaselineSummary,
  PrioritizedDealItem,
  PrioritizedDealsResponse,
  PrioritizedSummaryBlock,
  PrioritizedSummaryResponse,
} from '@/api/client'
import { useAppStore } from '@/store/appStore'
import {
  formatCurrency,
  formatDate,
  formatNumber,
  formatSignedACV,
  formatSignedCount,
  formatYearMonth,
  getApprovalStatusLabel,
  getDeltaTextColor,
  getForecastCategoryLabel,
} from '@/utils/format'
import OpportunityDrawer from '@/components/overview/OpportunityDrawer'
import MultiSelectDropdown, { MultiSelectOption } from '@/components/common/MultiSelectDropdown'
import { useIsInsideShell, useUrlDealState } from '@/hooks/useDealUrlState'
import { showToast } from '@/components/ui/Toast'

function _triggerBlobDownload(blob: Blob, filename: string) {
  const url = window.URL.createObjectURL(
    new Blob([blob], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  )
  const link = document.createElement('a')
  link.href = url
  link.setAttribute('download', filename)
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  window.URL.revokeObjectURL(url)
}

function getApprovalBadgeClasses(label: string): string {
  const l = label.toLowerCase()
  if (l === 'approved' || l === 'approved - 2nd') {
    return 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
  }
  if (l.includes('pending')) {
    return 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/30'
  }
  if (l.includes('rejected')) {
    return 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/30'
  }
  return 'bg-slate-500/10 text-slate-600 dark:text-slate-300 border-slate-500/25'
}

/**
 * Pair summary blocks dynamically into the 3 Excel 2-column rows without hardcoding quarter/year:
 * Row 1: Booking | Proposal Pending
 * Row 2: Forecast (incl won) | Forecast (excl won)
 * Row 3: Slippage | Delayed renewals
 */
function arrangeSummaryRows(blocks: PrioritizedSummaryBlock[]): PrioritizedSummaryBlock[][] {
  if (!blocks || blocks.length === 0) return []
  const used = new Set<string>()
  const pick = (pred: (t: string) => boolean) => {
    const found = blocks.find((b) => !used.has(b.block_key) && pred(b.block_title.toLowerCase()))
    if (found) used.add(found.block_key)
    return found
  }

  const booking = pick((t) => t.includes('booking'))
  const proposal = pick((t) => t.includes('proposal'))
  const fcIncl = pick((t) => t.includes('forecast') && (t.includes('includ') || t.includes('incl')))
  const fcExcl = pick((t) => t.includes('forecast') && (t.includes('exclud') || t.includes('excl')))
  const slippage = pick((t) => t.includes('slippage'))
  const delayed = pick((t) => t.includes('delayed'))

  const rows: PrioritizedSummaryBlock[][] = []
  const r1 = [booking, proposal].filter(Boolean) as PrioritizedSummaryBlock[]
  const r2 = [fcIncl, fcExcl].filter(Boolean) as PrioritizedSummaryBlock[]
  const r3 = [slippage, delayed].filter(Boolean) as PrioritizedSummaryBlock[]
  if (r1.length > 0) rows.push(r1)
  if (r2.length > 0) rows.push(r2)
  if (r3.length > 0) rows.push(r3)

  // Preserve any extra dynamic blocks in pairs of 2
  const leftovers = blocks.filter((b) => !used.has(b.block_key))
  for (let i = 0; i < leftovers.length; i += 2) {
    rows.push(leftovers.slice(i, i + 2))
  }
  return rows
}

function _readFilterArray(sp: URLSearchParams, key: string): string[] {
  const raw = sp.get(key)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) return parsed.map((x) => String(x)).filter(Boolean)
  } catch {
    return raw.split(',').map((x) => x.trim()).filter(Boolean)
  }
  return []
}

function _setFilterArray(sp: URLSearchParams, key: string, vals: string[]) {
  if (vals.length > 0) sp.set(key, JSON.stringify(vals))
  else sp.delete(key)
}

function _dealCloseMonthKey(d: PrioritizedDealItem): string {
  if (d.close_date && d.close_date.length >= 7) return d.close_date.slice(0, 7)
  return 'Unscheduled'
}

export default function PrioritizedSummary() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { globalFilters, snapshots, compareSnapshotId } = useAppStore()
  const insideShell = useIsInsideShell()
  const { dealId: urlDealId, dealTab: urlDealTab, openDeal, closeDeal } = useUrlDealState()

  const topbarAsOf = globalFilters.as_of || undefined
  const compareSnap = snapshots.find((s: any) => s.id === compareSnapshotId)
  const compareAsOf = compareSnap?.snapshot_date || compareSnapshotId || undefined
  const defaultRegionFromTopbar =
    globalFilters.regions && globalFilters.regions.length === 1 ? globalFilters.regions[0] : 'All'

  const asOfParam = searchParams.get('as_of') || topbarAsOf
  const regionParam = searchParams.get('region') ?? defaultRegionFromTopbar
  const rowIdParam = searchParams.get('row') || ''
  const baselineParam: 'yesterday' | 'last_week' =
    searchParams.get('baseline') === 'last_week' ? 'last_week' : 'yesterday'
  const cmpOnlyNew = searchParams.get('cmp') === 'new'

  // 8 dynamic multi-select dropdown filter states synced to URL query params
  const filterAccounts = useMemo(() => _readFilterArray(searchParams, 'fa'), [searchParams])
  const filterOwners = useMemo(() => _readFilterArray(searchParams, 'fo'), [searchParams])
  const filterStages = useMemo(() => _readFilterArray(searchParams, 'fs'), [searchParams])
  const filterForecasts = useMemo(() => _readFilterArray(searchParams, 'ffc'), [searchParams])
  const filterApprovals = useMemo(() => _readFilterArray(searchParams, 'fap'), [searchParams])
  const filterRegions = useMemo(() => _readFilterArray(searchParams, 'fr'), [searchParams])
  const filterBUs = useMemo(() => _readFilterArray(searchParams, 'fb'), [searchParams])
  const filterMonths = useMemo(() => _readFilterArray(searchParams, 'fm'), [searchParams])

  const [offlineDeal, setOfflineDeal] = useState<PrioritizedDealItem | null>(null)
  const [leftModalInfo, setLeftModalInfo] = useState<{
    title: string
    baselineDate: string
    deals: PrioritizedDealItem[]
  } | null>(null)
  const [isExporting, setIsExporting] = useState(false)

  // Summary query
  const {
    data: summaryData,
    isLoading: summaryLoading,
    error: summaryError,
  } = useQuery<PrioritizedSummaryResponse>({
    queryKey: ['prioritized-summary', asOfParam || '', regionParam || 'All'],
    queryFn: () =>
      getPrioritizedSummary({
        as_of: asOfParam || undefined,
        region: regionParam && regionParam !== 'All' ? regionParam : undefined,
      }),
    staleTime: 60_000,
  })

  // Deal list query (active only when a summary row is selected)
  const {
    data: dealsData,
    isLoading: dealsLoading,
    error: dealsError,
  } = useQuery<PrioritizedDealsResponse>({
    queryKey: ['prioritized-deals', rowIdParam, asOfParam || '', regionParam || 'All', compareAsOf || ''],
    queryFn: () =>
      getPrioritizedDeals({
        row_id: rowIdParam,
        as_of: asOfParam || undefined,
        region: regionParam && regionParam !== 'All' ? regionParam : undefined,
        compare_as_of: compareAsOf,
      }),
    enabled: Boolean(rowIdParam),
    staleTime: 60_000,
  })

  useEffect(() => {
    if (!offlineDeal && !leftModalInfo) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOfflineDeal(null)
        setLeftModalInfo(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [offlineDeal, leftModalInfo])

  const updateFilterParam = useCallback(
    (key: string, vals: string[]) => {
      const next = new URLSearchParams(searchParams)
      _setFilterArray(next, key, vals)
      setSearchParams(next, { replace: true })
    },
    [searchParams, setSearchParams]
  )

  const clearAllDealFilters = () => {
    const next = new URLSearchParams(searchParams)
    for (const k of ['fa', 'fo', 'fs', 'ffc', 'fap', 'fr', 'fb', 'fm', 'cmp']) {
      next.delete(k)
    }
    setSearchParams(next, { replace: true })
  }

  const handleRegionChange = (nextRegion: string) => {
    const next = new URLSearchParams(searchParams)
    next.set('region', nextRegion || 'All')
    if (asOfParam) next.set('as_of', asOfParam)
    setSearchParams(next, { replace: true })
  }

  const handleRowClick = (rowId: string, count: number) => {
    if (!count || count <= 0) return
    const next = new URLSearchParams()
    next.set('row', rowId)
    next.set('region', regionParam || 'All')
    if (asOfParam) next.set('as_of', asOfParam)
    setSearchParams(next, { replace: false })
  }

  const handleBackToSummary = () => {
    const next = new URLSearchParams()
    if (regionParam) next.set('region', regionParam)
    if (asOfParam) next.set('as_of', asOfParam)
    setSearchParams(next, { replace: false })
  }

  const handleBaselineSwitch = (nextBaseline: 'yesterday' | 'last_week') => {
    const next = new URLSearchParams(searchParams)
    if (nextBaseline === 'last_week') next.set('baseline', 'last_week')
    else next.delete('baseline')
    setSearchParams(next, { replace: true })
  }

  const toggleNewFilter = (targetBaseline: 'yesterday' | 'last_week') => {
    const next = new URLSearchParams(searchParams)
    const isAlreadyActive = cmpOnlyNew && baselineParam === targetBaseline
    if (isAlreadyActive) {
      next.delete('cmp')
    } else {
      next.set('cmp', 'new')
      if (targetBaseline === 'last_week') next.set('baseline', 'last_week')
      else next.delete('baseline')
    }
    setSearchParams(next, { replace: true })
  }

  // Dynamic dropdown options built from the deals in the opened row
  const filterOptions = useMemo(() => {
    const deals = dealsData?.deals || []
    const uniqSorted = (arr: string[]) =>
      Array.from(new Set(arr.filter((v) => v && v.trim()))).sort((a, b) => a.localeCompare(b))

    const toOpts = (arr: string[]): MultiSelectOption[] => arr.map((v) => ({ value: v, label: v }))
    const closeMonthVals = Array.from(new Set(deals.map(_dealCloseMonthKey))).sort((a, b) => {
      if (a === 'Unscheduled') return 1
      if (b === 'Unscheduled') return -1
      return a.localeCompare(b)
    })

    return {
      accounts: toOpts(uniqSorted(deals.map((d) => d.account_name || ''))),
      owners: toOpts(uniqSorted(deals.map((d) => d.opportunity_owner || ''))),
      stages: toOpts(uniqSorted(deals.map((d) => d.stage || ''))),
      forecasts: toOpts(uniqSorted(deals.map((d) => getForecastCategoryLabel(d.forecast_category)))),
      approvals: toOpts(uniqSorted(deals.map((d) => getApprovalStatusLabel(d.approval_status)))),
      regions: toOpts(uniqSorted(deals.map((d) => d.region || ''))),
      businessUnits: toOpts(uniqSorted(deals.map((d) => d.business_unit || ''))),
      closeMonths: closeMonthVals.map((ym) => ({
        value: ym,
        label: ym === 'Unscheduled' ? 'Unscheduled' : formatYearMonth(ym),
      })),
    }
  }, [dealsData?.deals])

  const filteredDeals = useMemo(() => {
    const deals = dealsData?.deals || []
    return deals.filter((d) => {
      if (filterAccounts.length > 0 && !filterAccounts.includes(d.account_name || '')) return false
      if (filterOwners.length > 0 && !filterOwners.includes(d.opportunity_owner || '')) return false
      if (filterStages.length > 0 && !filterStages.includes(d.stage || '')) return false
      if (filterForecasts.length > 0 && !filterForecasts.includes(getForecastCategoryLabel(d.forecast_category))) {
        return false
      }
      if (filterApprovals.length > 0 && !filterApprovals.includes(getApprovalStatusLabel(d.approval_status))) {
        return false
      }
      if (filterRegions.length > 0 && !filterRegions.includes(d.region || '')) return false
      if (filterBUs.length > 0 && !filterBUs.includes(d.business_unit || '')) return false
      if (filterMonths.length > 0 && !filterMonths.includes(_dealCloseMonthKey(d))) return false
      if (cmpOnlyNew) {
        const chg = baselineParam === 'last_week' ? d.change_last_week : d.change_yesterday
        if (chg !== 'New') return false
      }
      return true
    })
  }, [
    dealsData?.deals,
    filterAccounts,
    filterOwners,
    filterStages,
    filterForecasts,
    filterApprovals,
    filterRegions,
    filterBUs,
    filterMonths,
    cmpOnlyNew,
    baselineParam,
  ])

  const filteredTotalAcv = useMemo(
    () => filteredDeals.reduce((acc, d) => acc + Number(d.forecast_acv || 0), 0),
    [filteredDeals]
  )

  const activeFilterChips = useMemo(() => {
    const chips: { id: string; groupLabel: string; value: string; onRemove: () => void }[] = []
    const pushList = (key: string, groupLabel: string, vals: string[], labelFn?: (v: string) => string) => {
      vals.forEach((v) =>
        chips.push({
          id: `${key}-${v}`,
          groupLabel,
          value: labelFn ? labelFn(v) : v,
          onRemove: () => updateFilterParam(key, vals.filter((x) => x !== v)),
        })
      )
    }
    pushList('fa', 'Account', filterAccounts)
    pushList('fo', 'Owner', filterOwners)
    pushList('fs', 'Stage', filterStages)
    pushList('ffc', 'Forecast', filterForecasts)
    pushList('fap', 'Approval', filterApprovals)
    pushList('fr', 'Region', filterRegions)
    pushList('fb', 'BU', filterBUs)
    pushList('fm', 'Close month', filterMonths, (ym) => (ym === 'Unscheduled' ? 'Unscheduled' : formatYearMonth(ym)))
    if (cmpOnlyNew) {
      chips.push({
        id: 'cmp-new',
        groupLabel: baselineParam === 'last_week' ? 'vs last week' : 'vs yesterday',
        value: 'New in this row',
        onRemove: () => {
          const next = new URLSearchParams(searchParams)
          next.delete('cmp')
          setSearchParams(next, { replace: true })
        },
      })
    }
    return chips
  }, [
    filterAccounts,
    filterOwners,
    filterStages,
    filterForecasts,
    filterApprovals,
    filterRegions,
    filterBUs,
    filterMonths,
    cmpOnlyNew,
    baselineParam,
    searchParams,
    setSearchParams,
    updateFilterParam,
  ])

  const handleExportSummary = async () => {
    setIsExporting(true)
    try {
      const { data, filename } = await exportPrioritizedSummaryXlsx({
        as_of: asOfParam || undefined,
        region: regionParam && regionParam !== 'All' ? regionParam : undefined,
      })
      _triggerBlobDownload(data, filename)
      showToast.success('Export ready', filename)
    } catch (err: any) {
      showToast.error('Export failed', err?.response?.data?.detail || err?.message || 'Could not export summary')
    } finally {
      setIsExporting(false)
    }
  }

  const handleExportDeals = async () => {
    if (!rowIdParam) return
    setIsExporting(true)
    try {
      const { data, filename } = await exportPrioritizedDealsXlsx({
        row_id: rowIdParam,
        as_of: asOfParam || undefined,
        region: regionParam && regionParam !== 'All' ? regionParam : undefined,
        compare_as_of: compareAsOf,
        accounts: filterAccounts,
        owners: filterOwners,
        stages: filterStages,
        forecast_categories: filterForecasts,
        approval_statuses: filterApprovals,
        filter_regions: filterRegions,
        business_units: filterBUs,
        close_months: filterMonths,
        baseline: baselineParam,
        only_new: cmpOnlyNew,
      })
      _triggerBlobDownload(data, filename)
      showToast.success('Export ready', filename)
    } catch (err: any) {
      showToast.error('Export failed', err?.response?.data?.detail || err?.message || 'Could not export deals')
    } finally {
      setIsExporting(false)
    }
  }

  const blockRows = useMemo(() => arrangeSummaryRows(summaryData?.blocks || []), [summaryData?.blocks])

  const renderSummaryBlock = (blk: PrioritizedSummaryBlock) => {
    const nonTotalRows = blk.rows.filter((r) => !r.is_total)
    const totalRows = blk.rows.filter((r) => r.is_total)
    return (
      <div
        key={blk.block_key}
        className="card h-full bg-[var(--bg-card)] border border-[var(--border)] rounded-md shadow-sm overflow-hidden flex flex-col"
      >
        <div className="px-4 py-2.5 bg-[#0F2C59] text-white flex items-center justify-between shrink-0">
          <h2 className="text-xs font-extrabold uppercase tracking-wider">{blk.block_title}</h2>
        </div>
        <div className="overflow-x-auto flex-1 flex flex-col">
          <table className="w-full text-xs text-left flex-1">
            <thead className="bg-[var(--bg-secondary)] text-[var(--text-muted)] font-bold uppercase text-[10px] border-b border-[var(--border)]">
              <tr>
                <th className="py-2 px-4">Category / Row</th>
                <th className="py-2 px-3 text-right w-24">Count</th>
                <th className="py-2 px-4 text-right w-40">Value</th>
                <th className="py-2 px-2 w-7" aria-hidden="true" />
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {nonTotalRows.map((r) => {
                const clickable = r.count > 0
                return (
                  <tr
                    key={r.id}
                    onClick={() => clickable && handleRowClick(r.id, r.count)}
                    role={clickable ? 'button' : undefined}
                    tabIndex={clickable ? 0 : undefined}
                    onKeyDown={(e) => {
                      if (clickable && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault()
                        handleRowClick(r.id, r.count)
                      }
                    }}
                    className={
                      clickable
                        ? 'cursor-pointer hover:bg-teal-500/8 transition-colors'
                        : 'opacity-50 text-[var(--text-muted)] cursor-default'
                    }
                  >
                    <td className="py-2.5 px-4 font-medium text-[var(--text-primary)]">{r.row_label}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[var(--text-secondary)]">
                      {formatNumber(r.count)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[var(--text-primary)]">
                      {formatCurrency(r.value)}
                    </td>
                    <td className="py-2.5 px-2 text-right">
                      {clickable ? <ChevronRight className="w-4 h-4 text-teal-600 dark:text-teal-400 inline" /> : null}
                    </td>
                  </tr>
                )
              })}
            </tbody>
            {totalRows.length > 0 && (
              <tfoot className="bg-[var(--bg-secondary)]/75 border-t border-[var(--border)]">
                {totalRows.map((r) => {
                  const clickable = r.count > 0
                  return (
                    <tr
                      key={r.id}
                      onClick={() => clickable && handleRowClick(r.id, r.count)}
                      role={clickable ? 'button' : undefined}
                      tabIndex={clickable ? 0 : undefined}
                      onKeyDown={(e) => {
                        if (clickable && (e.key === 'Enter' || e.key === ' ')) {
                          e.preventDefault()
                          handleRowClick(r.id, r.count)
                        }
                      }}
                      className={`font-bold ${
                        clickable
                          ? 'cursor-pointer hover:bg-teal-500/8 transition-colors'
                          : 'opacity-50 cursor-default'
                      }`}
                    >
                      <td className="py-2.5 px-4 font-extrabold text-[var(--text-primary)]">{r.row_label}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-extrabold text-[var(--text-primary)]">
                        {formatNumber(r.count)}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-extrabold text-[var(--text-primary)]">
                        {formatCurrency(r.value)}
                      </td>
                      <td className="py-2.5 px-2 text-right">
                        {clickable ? <ChevronRight className="w-4 h-4 text-teal-600 dark:text-teal-400 inline" /> : null}
                      </td>
                    </tr>
                  )
                })}
              </tfoot>
            )}
          </table>
        </div>
      </div>
    )
  }

  const renderComparisonCard = (
    title: string,
    targetKey: 'yesterday' | 'last_week',
    comp?: PrioritizedBaselineSummary
  ) => {
    const isFilteringNew = cmpOnlyNew && baselineParam === targetKey
    return (
      <div className="card p-3.5 bg-[var(--bg-card)] border border-[var(--border)] rounded-md shadow-xs space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">{title}</span>
          {comp?.baseline_date && (
            <span className="text-[11px] text-[var(--text-muted)] font-mono">{formatDate(comp.baseline_date)}</span>
          )}
        </div>

        {!comp || !comp.has_file ? (
          <p className="text-xs text-[var(--text-muted)] py-1">
            {comp?.baseline_date ? `No file uploaded for ${formatDate(comp.baseline_date)}` : 'No baseline available'}
          </p>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span
                className={`inline-flex items-center gap-1 font-bold tabular-nums ${getDeltaTextColor(
                  comp.count_delta ?? 0,
                  'neutral'
                )}`}
              >
                {(comp.count_delta ?? 0) > 0 && <ArrowUp className="w-3 h-3" />}
                {(comp.count_delta ?? 0) < 0 && <ArrowDown className="w-3 h-3" />}
                {formatSignedCount(comp.count_delta)} deals
              </span>
              <span className="text-[var(--text-muted)]">·</span>
              <span
                className={`inline-flex items-center gap-1 font-bold font-mono tabular-nums ${getDeltaTextColor(
                  comp.acv_delta ?? 0,
                  'neutral'
                )}`}
                title={comp.acv_delta != null ? formatCurrency(comp.acv_delta) : undefined}
              >
                {formatSignedACV(comp.acv_delta)}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <button
                type="button"
                disabled={comp.new_count === 0}
                onClick={() => toggleNewFilter(targetKey)}
                className={`px-2 py-0.5 rounded border font-semibold transition-colors ${
                  comp.new_count === 0
                    ? 'border-[var(--border-subtle)] text-[var(--text-muted)] opacity-60 cursor-default'
                    : isFilteringNew
                    ? 'border-teal-600 bg-teal-600 text-white cursor-pointer'
                    : 'border-teal-500/35 bg-teal-500/10 text-teal-700 dark:text-teal-300 hover:bg-teal-500/20 cursor-pointer'
                }`}
              >
                {comp.new_count} new in this row
              </button>

              <button
                type="button"
                disabled={comp.left_count === 0}
                onClick={() =>
                  comp.left_count > 0 &&
                  setLeftModalInfo({
                    title: `${title} — Left this row`,
                    baselineDate: comp.baseline_date,
                    deals: comp.left_deals || [],
                  })
                }
                className={`px-2 py-0.5 rounded border font-semibold transition-colors ${
                  comp.left_count === 0
                    ? 'border-[var(--border-subtle)] text-[var(--text-muted)] opacity-60 cursor-default'
                    : 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20 cursor-pointer'
                }`}
              >
                {comp.left_count} left this row
              </button>
            </div>
          </div>
        )}
      </div>
    )
  }

  // ── DEAL LIST VIEW (when a summary row is clicked) ────────────────────────────
  if (rowIdParam) {
    return (
      <div className="space-y-4 pb-10 w-full">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--border)]">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleBackToSummary}
              id="prioritized-back-to-summary-btn"
              className="h-9 px-3 rounded-md border border-[var(--border)] bg-[var(--bg-card)] hover:bg-[var(--bg-secondary)] text-xs font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Back to Summary
            </button>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-extrabold text-[var(--text-primary)] tracking-tight">
                  {dealsData?.row_label || 'Prioritized Deals'}
                </h1>
                {dealsData?.block_title && (
                  <span className="px-2 py-0.5 rounded bg-[var(--bg-secondary)] border border-[var(--border)] text-[11px] font-semibold text-[var(--text-secondary)]">
                    {dealsData.block_title}
                  </span>
                )}
                {dealsData?.selected_region && (
                  <span className="px-2 py-0.5 rounded bg-teal-500/10 border border-teal-500/25 text-[11px] font-semibold text-teal-700 dark:text-teal-300">
                    Region: {dealsData.selected_region}
                  </span>
                )}
              </div>
              {dealsData && (
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  <strong>{formatNumber(filteredDeals.length)}</strong> deals
                  {filteredDeals.length !== dealsData.count && ` (of ${formatNumber(dealsData.count)})`} · Total ACV:{' '}
                  <strong className="text-[var(--text-primary)]">{formatCurrency(filteredTotalAcv)}</strong> · Data
                  as of <strong>{formatDate(dealsData.snapshot_date)}</strong>
                  {/* Uploader/file name removed from Deal List header per Follow-up Item 2 */}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Baseline switch for Change column */}
            <div className="inline-flex items-center rounded-md border border-[var(--border)] bg-[var(--bg-card)] p-0.5 text-xs">
              <button
                type="button"
                onClick={() => handleBaselineSwitch('yesterday')}
                className={`px-2.5 py-1 rounded font-semibold transition-colors cursor-pointer ${
                  baselineParam === 'yesterday'
                    ? 'bg-[#0F2C59] text-white'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                Yesterday
              </button>
              <button
                type="button"
                onClick={() => handleBaselineSwitch('last_week')}
                className={`px-2.5 py-1 rounded font-semibold transition-colors cursor-pointer ${
                  baselineParam === 'last_week'
                    ? 'bg-[#0F2C59] text-white'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                Last week
              </button>
            </div>

            <button
              type="button"
              disabled={isExporting || !dealsData}
              onClick={handleExportDeals}
              className="h-9 px-3.5 rounded-md bg-[#0F2C59] hover:bg-[#163a70] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Download Excel
            </button>
          </div>
        </div>

        {/* Item 3: Comparison Cards ("vs yesterday" & "vs last week") */}
        {dealsData && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {renderComparisonCard('vs yesterday', 'yesterday', dealsData.vs_yesterday)}
            {renderComparisonCard('vs last week', 'last_week', dealsData.vs_last_week)}
          </div>
        )}

        {/* Item 4: 8 Multi-Select Searchable Dropdown Filters (replacing free-text search box) */}
        {/* Commented out legacy free-text search input:
        <input type="text" placeholder="Filter deals..." value={dealSearch} onChange={...} />
        */}
        {dealsData && (
          <div className="card p-3 bg-[var(--bg-card)] border border-[var(--border)] rounded-md space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              <MultiSelectDropdown
                label="Account"
                options={filterOptions.accounts}
                selected={filterAccounts}
                onChange={(v) => updateFilterParam('fa', v)}
                id="pri-filter-account"
              />
              <MultiSelectDropdown
                label="Owner"
                options={filterOptions.owners}
                selected={filterOwners}
                onChange={(v) => updateFilterParam('fo', v)}
                id="pri-filter-owner"
              />
              <MultiSelectDropdown
                label="Stage"
                options={filterOptions.stages}
                selected={filterStages}
                onChange={(v) => updateFilterParam('fs', v)}
                id="pri-filter-stage"
              />
              <MultiSelectDropdown
                label="Forecast category"
                options={filterOptions.forecasts}
                selected={filterForecasts}
                onChange={(v) => updateFilterParam('ffc', v)}
                id="pri-filter-fc"
              />
              <MultiSelectDropdown
                label="Approval status"
                options={filterOptions.approvals}
                selected={filterApprovals}
                onChange={(v) => updateFilterParam('fap', v)}
                id="pri-filter-approval"
              />
              <MultiSelectDropdown
                label="Region"
                options={filterOptions.regions}
                selected={filterRegions}
                onChange={(v) => updateFilterParam('fr', v)}
                id="pri-filter-region"
              />
              <MultiSelectDropdown
                label="Business Unit"
                options={filterOptions.businessUnits}
                selected={filterBUs}
                onChange={(v) => updateFilterParam('fb', v)}
                id="pri-filter-bu"
              />
              <MultiSelectDropdown
                label="Close month"
                options={filterOptions.closeMonths}
                selected={filterMonths}
                onChange={(v) => updateFilterParam('fm', v)}
                id="pri-filter-month"
              />

              {activeFilterChips.length > 0 && (
                <button
                  type="button"
                  onClick={clearAllDealFilters}
                  className="h-8 px-2.5 rounded-md border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ml-auto"
                >
                  <FilterX className="w-3.5 h-3.5" />
                  Clear all
                </button>
              )}
            </div>

            {activeFilterChips.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[var(--border-subtle)]">
                {activeFilterChips.map((chip) => (
                  <span
                    key={chip.id}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-teal-500/12 border border-teal-500/30 text-[11px] font-medium text-teal-800 dark:text-teal-200"
                  >
                    <span className="text-[var(--text-muted)]">{chip.groupLabel}:</span>
                    <span className="font-semibold">{chip.value}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${chip.groupLabel} ${chip.value}`}
                      onClick={chip.onRemove}
                      className="hover:text-rose-600 cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        {dealsLoading ? (
          <div className="card p-10 text-center text-xs text-[var(--text-muted)]">Loading Prioritized deals...</div>
        ) : dealsError ? (
          <div className="card p-6 bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
            Could not load Prioritized deal list.
          </div>
        ) : (
          <div className="card bg-[var(--bg-card)] border border-[var(--border)] rounded-md shadow-sm overflow-hidden">
            <div className="px-4 py-2 border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)]/40 text-[11px] text-[var(--text-muted)]">
              Click an opportunity to view its details.
            </div>
            <div className="overflow-x-auto max-h-[68vh]">
              <table className="w-full text-[13px] text-left table-fixed">
                <thead className="bg-[var(--bg-secondary)] text-[var(--text-muted)] font-bold uppercase text-[11px] border-b border-[var(--border)] sticky top-0 z-10">
                  <tr>
                    <th className="py-2.5 px-3 w-[19%]">Opportunity</th>
                    <th className="py-2.5 px-3 w-[13%]">Account</th>
                    <th className="py-2.5 px-3 w-[9%] text-right">ACV</th>
                    <th className="py-2.5 px-3 w-[10%]">Stage</th>
                    <th className="py-2.5 px-3 w-[9%]">Owner</th>
                    <th className="py-2.5 px-3 w-[8%]">Close Date</th>
                    <th className="py-2.5 px-3 w-[8%]">Forecast</th>
                    <th className="py-2.5 px-3 w-[11%]">Status</th>
                    <th className="py-2.5 px-3 w-[7%]">Region</th>
                    <th className="py-2.5 px-3 w-[6%] text-center">Change</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {filteredDeals.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-10 text-center text-xs text-[var(--text-muted)]">
                        No opportunities found for this selection.
                      </td>
                    </tr>
                  ) : (
                    filteredDeals.map((d) => {
                      const statusLbl = getApprovalStatusLabel(d.approval_status)
                      const fcLbl = getForecastCategoryLabel(d.forecast_category)
                      const changeVal =
                        baselineParam === 'last_week' ? d.change_last_week : d.change_yesterday
                      return (
                        <tr
                          key={`${d.tab_name}-${d.opportunity_id_18}`}
                          onClick={() => {
                            if (d.in_active_snapshot) {
                              openDeal(d.opportunity_id_18)
                            } else {
                              setOfflineDeal(d)
                            }
                          }}
                          className="cursor-pointer hover:bg-teal-500/8 transition-colors"
                        >
                          <td className="py-2 px-3 align-top">
                            <div className="font-semibold text-[var(--text-primary)] line-clamp-2" title={d.opportunity_name}>
                              {d.opportunity_name}
                            </div>
                            <div className="text-[11px] font-mono text-[var(--text-muted)] mt-0.5 flex items-center gap-1.5">
                              <span>{d.opportunity_id_18}</span>
                              {!d.in_active_snapshot && (
                                <span className="px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[10px] font-sans font-semibold">
                                  File only
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2 px-3 align-top">
                            <div className="line-clamp-2 text-[var(--text-secondary)]" title={d.account_name}>
                              {d.account_name || '—'}
                            </div>
                            {d.business_unit && (
                              <div className="text-[11px] text-[var(--text-muted)] truncate" title={d.business_unit}>
                                {d.business_unit}
                              </div>
                            )}
                          </td>
                          <td className="py-2 px-3 align-top text-right font-mono font-bold tabular-nums text-[var(--text-primary)]">
                            {formatCurrency(d.forecast_acv)}
                          </td>
                          <td className="py-2 px-3 align-top">
                            <div className="line-clamp-2 text-xs text-[var(--text-secondary)]" title={d.stage}>
                              {d.stage || '—'}
                            </div>
                          </td>
                          <td className="py-2 px-3 align-top">
                            <div className="truncate text-xs text-[var(--text-secondary)]" title={d.opportunity_owner}>
                              {d.opportunity_owner || '—'}
                            </div>
                          </td>
                          <td className="py-2 px-3 align-top whitespace-nowrap text-xs text-[var(--text-secondary)]">
                            {d.close_date ? formatDate(d.close_date) : '—'}
                          </td>
                          <td className="py-2 px-3 align-top whitespace-nowrap text-xs font-medium text-[var(--text-primary)]">
                            {fcLbl}
                          </td>
                          <td className="py-2 px-3 align-top whitespace-nowrap">
                            <span
                              className={`inline-block px-2 py-0.5 rounded-full border text-[11px] font-semibold whitespace-nowrap ${getApprovalBadgeClasses(
                                statusLbl
                              )}`}
                            >
                              {statusLbl}
                            </span>
                          </td>
                          <td className="py-2 px-3 align-top">
                            <div className="truncate text-xs text-[var(--text-secondary)]" title={d.region}>
                              {d.region || '—'}
                            </div>
                          </td>
                          <td className="py-2 px-3 align-top text-center whitespace-nowrap">
                            {changeVal === 'New' ? (
                              <span className="inline-block px-2 py-0.5 rounded-full text-[11px] font-bold bg-teal-500/15 text-teal-700 dark:text-teal-300 border border-teal-500/30">
                                New
                              </span>
                            ) : changeVal === 'Same' ? (
                              <span className="inline-block px-2 py-0.5 rounded-full text-[11px] font-medium bg-slate-500/10 text-slate-600 dark:text-slate-300 border border-slate-500/20">
                                Same
                              </span>
                            ) : (
                              <span className="text-xs text-[var(--text-muted)]">—</span>
                            )}
                          </td>
                        </tr>
                      )
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Render local OpportunityDrawer fallback ONLY when mounted outside <Shell /> (Shell hosts the global one) */}
        {!insideShell && (
          <OpportunityDrawer oppId={urlDealId} initialTab={urlDealTab} onClose={closeDeal} />
        )}

        {/* Read-only modal for deals that left this row relative to the baseline */}
        {leftModalInfo && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55"
            onClick={() => setLeftModalInfo(null)}
          >
            <div
              className="card max-w-4xl w-full max-h-[85vh] flex flex-col bg-[var(--bg-card)] border border-[var(--border)] rounded-xl shadow-2xl overflow-hidden"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3 px-5 py-3.5 border-b border-[var(--border)] bg-[var(--bg-secondary)]">
                <div>
                  <h3 className="text-sm font-extrabold text-[var(--text-primary)]">{leftModalInfo.title}</h3>
                  <p className="text-xs text-[var(--text-muted)]">
                    Baseline date: {formatDate(leftModalInfo.baselineDate)} · {leftModalInfo.deals.length} deals (read-only from baseline file)
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setLeftModalInfo(null)}
                  className="p-1.5 rounded hover:bg-[var(--bg-card)] text-[var(--text-muted)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="overflow-y-auto flex-1">
                <table className="w-full text-xs text-left">
                  <thead className="bg-[var(--bg-secondary)] text-[var(--text-muted)] font-bold uppercase text-[10px] border-b border-[var(--border)] sticky top-0">
                    <tr>
                      <th className="py-2 px-3">Opportunity</th>
                      <th className="py-2 px-3">Account</th>
                      <th className="py-2 px-3 text-right">ACV</th>
                      <th className="py-2 px-3">Stage</th>
                      <th className="py-2 px-3">Owner</th>
                      <th className="py-2 px-3">Close Date</th>
                      <th className="py-2 px-3">Forecast</th>
                      <th className="py-2 px-3">Status</th>
                      <th className="py-2 px-3">Region</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {leftModalInfo.deals.map((d) => (
                      <tr key={`left-${d.tab_name}-${d.opportunity_id_18}`}>
                        <td className="py-2 px-3">
                          <div className="font-semibold text-[var(--text-primary)]">{d.opportunity_name}</div>
                          <div className="text-[10px] font-mono text-[var(--text-muted)]">{d.opportunity_id_18}</div>
                        </td>
                        <td className="py-2 px-3 text-[var(--text-secondary)]">
                          <div>{d.account_name || '—'}</div>
                          {d.business_unit && <div className="text-[10px] text-[var(--text-muted)]">{d.business_unit}</div>}
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-bold tabular-nums">
                          {formatCurrency(d.forecast_acv)}
                        </td>
                        <td className="py-2 px-3 text-[var(--text-secondary)]">{d.stage || '—'}</td>
                        <td className="py-2 px-3 text-[var(--text-secondary)]">{d.opportunity_owner || '—'}</td>
                        <td className="py-2 px-3 whitespace-nowrap text-[var(--text-secondary)]">
                          {d.close_date ? formatDate(d.close_date) : '—'}
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          {getForecastCategoryLabel(d.forecast_category)}
                        </td>
                        <td className="py-2 px-3 whitespace-nowrap">
                          {getApprovalStatusLabel(d.approval_status)}
                        </td>
                        <td className="py-2 px-3 text-[var(--text-secondary)]">{d.region || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* Fallback centered modal when Opp ID is not present in the active portal snapshot */}
        {offlineDeal && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55"
            onClick={() => setOfflineDeal(null)}
          >
            <div
              className="card max-w-2xl w-full max-h-[85vh] overflow-y-auto bg-[var(--bg-card)] border border-[var(--border)] rounded-xl shadow-2xl p-6 space-y-4"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3 border-b border-[var(--border)] pb-3">
                <div>
                  <h3 className="text-base font-extrabold text-[var(--text-primary)]">
                    {offlineDeal.opportunity_name}
                  </h3>
                  <p className="text-xs font-mono text-[var(--text-muted)] mt-0.5">
                    {offlineDeal.opportunity_id_18}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setOfflineDeal(null)}
                  className="p-1.5 rounded hover:bg-[var(--bg-secondary)] text-[var(--text-muted)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="p-3 rounded-md bg-amber-500/10 border border-amber-500/30 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-500 flex-shrink-0" />
                <span>
                  This opportunity is <strong>not in current snapshot</strong>. Displaying fields stored from the
                  Prioritized Excel file ({offlineDeal.tab_name}).
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-2.5 rounded bg-[var(--bg-secondary)]/50">
                  <span className="text-[var(--text-muted)] block text-[11px]">Account Name</span>
                  <span className="font-semibold text-[var(--text-primary)]">{offlineDeal.account_name || '—'}</span>
                </div>
                <div className="p-2.5 rounded bg-[var(--bg-secondary)]/50">
                  <span className="text-[var(--text-muted)] block text-[11px]">Forecast ACV</span>
                  <span className="font-bold font-mono text-[var(--text-primary)]">
                    {formatCurrency(offlineDeal.forecast_acv)}
                  </span>
                </div>
                <div className="p-2.5 rounded bg-[var(--bg-secondary)]/50">
                  <span className="text-[var(--text-muted)] block text-[11px]">Opportunity Owner</span>
                  <span className="font-semibold text-[var(--text-primary)]">
                    {offlineDeal.opportunity_owner || '—'}
                  </span>
                </div>
                <div className="p-2.5 rounded bg-[var(--bg-secondary)]/50">
                  <span className="text-[var(--text-muted)] block text-[11px]">Region</span>
                  <span className="font-semibold text-[var(--text-primary)]">{offlineDeal.region || '—'}</span>
                </div>
                <div className="p-2.5 rounded bg-[var(--bg-secondary)]/50">
                  <span className="text-[var(--text-muted)] block text-[11px]">Business Unit</span>
                  <span className="font-semibold text-[var(--text-primary)]">{offlineDeal.business_unit || '—'}</span>
                </div>
                <div className="p-2.5 rounded bg-[var(--bg-secondary)]/50">
                  <span className="text-[var(--text-muted)] block text-[11px]">Stage</span>
                  <span className="font-semibold text-[var(--text-primary)]">{offlineDeal.stage || '—'}</span>
                </div>
                <div className="p-2.5 rounded bg-[var(--bg-secondary)]/50">
                  <span className="text-[var(--text-muted)] block text-[11px]">Forecast Category</span>
                  <span className="font-semibold text-[var(--text-primary)]">
                    {getForecastCategoryLabel(offlineDeal.forecast_category)}
                  </span>
                </div>
                <div className="p-2.5 rounded bg-[var(--bg-secondary)]/50">
                  <span className="text-[var(--text-muted)] block text-[11px]">Approval Status</span>
                  <span className="font-semibold text-[var(--text-primary)]">
                    {getApprovalStatusLabel(offlineDeal.approval_status)}
                  </span>
                </div>
                <div className="p-2.5 rounded bg-[var(--bg-secondary)]/50">
                  <span className="text-[var(--text-muted)] block text-[11px]">Close Date</span>
                  <span className="font-semibold text-[var(--text-primary)]">
                    {offlineDeal.close_date ? formatDate(offlineDeal.close_date) : '—'}
                  </span>
                </div>
                <div className="p-2.5 rounded bg-[var(--bg-secondary)]/50">
                  <span className="text-[var(--text-muted)] block text-[11px]">Service Period</span>
                  <span className="font-semibold text-[var(--text-primary)]">
                    {offlineDeal.service_start_date ? formatDate(offlineDeal.service_start_date) : '—'} →{' '}
                    {offlineDeal.service_end_date ? formatDate(offlineDeal.service_end_date) : '—'}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    )
  }

  // ── SUMMARY VIEW (2-column Excel layout: Booking | PP, FC Incl | FC Excl, Slippage | Delayed) ──
  return (
    <div className="space-y-5 pb-10 w-full">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-[var(--border)]">
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => navigate('/')}
            id="prioritized-back-to-overview-btn"
            className="h-9 px-3 rounded-md border border-[var(--border)] bg-[var(--bg-card)] hover:bg-[var(--bg-secondary)] text-xs font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Overview
          </button>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-extrabold text-[var(--text-primary)] tracking-tight inline-flex items-center gap-2">
                <Star className="w-5 h-5 text-amber-500 fill-amber-400" />
                Prioritized Summary
              </h1>
              {summaryData?.period_label && (
                <span className="px-2.5 py-0.5 rounded bg-teal-500/15 text-teal-700 dark:text-teal-300 border border-teal-500/30 text-xs font-bold">
                  {summaryData.period_label}
                </span>
              )}
            </div>
            {summaryData?.has_file && (
              <p className="text-xs text-[var(--text-muted)] mt-0.5">
                Data as of <strong>{formatDate(summaryData.snapshot_date)}</strong>
                {/* Uploader/file name removed from Summary header per Follow-up Item 2:
                · Uploaded by <strong>{summaryData.uploaded_by || 'Admin'}</strong>
                {summaryData.file_name ? ` (${summaryData.file_name})` : ''}
                */}
              </p>
            )}
          </div>
        </div>

        {summaryData?.has_file && (
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="inline-flex items-center gap-1.5 px-2.5 h-9 rounded-md border border-[var(--border)] bg-[var(--bg-card)] text-xs">
              <Globe2 className="w-3.5 h-3.5 text-teal-500" />
              <span className="text-[var(--text-muted)] font-semibold">Region:</span>
              <select
                aria-label="Region filter"
                id="prioritized-region-select"
                value={summaryData.selected_region || 'All'}
                onChange={(e) => handleRegionChange(e.target.value)}
                className="bg-transparent font-bold text-[var(--text-primary)] outline-none cursor-pointer pr-1"
              >
                <option value="All">All</option>
                {summaryData.regions.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              disabled={isExporting}
              onClick={handleExportSummary}
              className="h-9 px-3.5 rounded-md bg-[#0F2C59] hover:bg-[#163a70] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Download Excel
            </button>
          </div>
        )}
      </div>

      {summaryLoading ? (
        <div className="card p-10 text-center text-xs text-[var(--text-muted)]">Loading Prioritized Summary...</div>
      ) : summaryError ? (
        <div className="card p-6 bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
          Failed to load Prioritized Summary.
        </div>
      ) : !summaryData?.has_file ? (
        <div className="card p-10 text-center space-y-2 border border-dashed border-[var(--border)]">
          <FileSpreadsheet className="w-8 h-8 text-[var(--text-muted)] mx-auto" />
          <h3 className="text-sm font-bold text-[var(--text-primary)]">No Prioritized file uploaded</h3>
          <p className="text-xs text-[var(--text-muted)] max-w-md mx-auto">
            {summaryData?.note || 'No Prioritized workbook is currently available for this data date.'}
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {blockRows.map((rowBlocks, idx) => (
            <div key={`grid-row-${idx}`} className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-stretch">
              {rowBlocks.map((blk) => renderSummaryBlock(blk))}
            </div>
          ))}

          <div className="flex items-start gap-2 text-xs text-[var(--text-muted)] pt-1">
            <Info className="w-4 h-4 text-teal-500 flex-shrink-0 mt-0.5" />
            <span>{summaryData.note}</span>
          </div>
        </div>
      )}
    </div>
  )
}
