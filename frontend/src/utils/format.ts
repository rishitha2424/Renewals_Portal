/**
 * Unified formatting and label module for Horizon Renewals Intelligence.
 * Strictly adheres to design system rules across all pages.
 */

export const MISSING_FORECAST_CATEGORY = 'Not yet proposed'
export const MISSING_APPROVAL_STATUS = 'Not submitted'

/** Format a USD ACV number: $120.51M, $500.00K, $999, $0 */
export function formatACV(val: number | null | undefined, showSign = false): string {
  if (val == null) return '—'
  if (Math.abs(val) < 0.001) return '$0'
  const sign = showSign ? (val >= 0 ? '+' : '') : ''
  const abs = Math.abs(val)
  if (abs >= 1_000_000) return `${sign}${val < 0 ? '-' : ''}$${(abs / 1_000_000).toFixed(2)}M`
  if (abs >= 1_000) return `${sign}${val < 0 ? '-' : ''}$${(abs / 1_000).toFixed(2)}K`
  return `${sign}${val < 0 ? '-' : ''}$${abs.toFixed(0)}`
}

export function acvM(v: number | null | undefined): string {
  if (v == null) return '—'
  if (Math.abs(v) < 0.001) return '$0'
  const abs = Math.abs(v)
  const sign = v < 0 ? '-' : ''
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(0)}K`
  return `${sign}$${abs.toFixed(0)}`
}

/** Format count with thousands separator: 1234567 → "1,234,567", 0 → "0" */
export function formatCount(val: number | null | undefined): string {
  if (val == null) return '—'
  return val.toLocaleString('en-US')
}

/** Format percentage: always one decimal (e.g. 52.4%) */
export function formatPct(val: number | null | undefined): string {
  if (val == null) return '—'
  const n = typeof val === 'number' ? val : Number(val)
  if (!Number.isFinite(n)) return '—'
  return `${n.toFixed(1)}%`
}

/**
 * Format months_delayed float into human-readable duration:
 * - <= 0 -> zeroLabel ('On schedule' by default)
 * - < 1 month -> rounded days using 30.4 days/month ('26 days', '1 day')
 * - >= 1 month -> 1 decimal ('3.0 months'), or '1 month' when 1.0
 */
export function formatMonthsDelayed(
  val: number | string | null | undefined,
  options?: { zeroLabel?: string }
): string {
  const zeroLabel = options?.zeroLabel ?? 'On schedule'
  if (val == null || val === '') return zeroLabel
  const num = typeof val === 'number' ? val : parseFloat(String(val))
  if (!Number.isFinite(num)) return String(val)
  if (num <= 0) return zeroLabel
  if (num < 1) {
    const days = Math.round(num * 30.4)
    if (days <= 0) return zeroLabel
    return days === 1 ? '1 day' : `${days} days`
  }
  const roundedStr = num.toFixed(1)
  return roundedStr === '1.0' ? '1 month' : `${roundedStr} months`
}

/** Normalize ISO timestamp string so naive UTC strings are parsed as UTC ('Z'). */
export function parseUtcDate(iso: string | null | undefined): Date | null {
  if (!iso) return null
  const raw = String(iso).trim()
  if (!raw) return null
  if (raw.length === 10) {
    const d = new Date(`${raw}T00:00:00Z`)
    return isNaN(d.getTime()) ? null : d
  }
  const hasOffset = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw)
  const normalized = hasOffset ? raw : `${raw.replace(' ', 'T')}Z`
  const d = new Date(normalized)
  return isNaN(d.getTime()) ? null : d
}

/** Format timestamp consistently in configured IANA timezone or browser local timezone. */
export function formatDateTime(iso: string | null | undefined, configuredTz?: string | null): string {
  const d = parseUtcDate(iso)
  if (!d) return iso ? String(iso) : '—'
  const opts: Intl.DateTimeFormatOptions = {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }
  if (configuredTz && configuredTz.trim()) {
    try {
      return d.toLocaleString('en-US', { ...opts, timeZone: configuredTz.trim() })
    } catch {
      // Fallback to browser timezone if configuredTz is invalid
    }
  }
  return d.toLocaleString('en-US', opts)
}

/** Format time-of-day consistently in configured IANA timezone or browser local timezone. */
export function formatTime(iso: string | null | undefined, configuredTz?: string | null): string {
  const d = parseUtcDate(iso)
  if (!d) return ''
  const opts: Intl.DateTimeFormatOptions = {
    hour: '2-digit',
    minute: '2-digit',
  }
  if (configuredTz && configuredTz.trim()) {
    try {
      return d.toLocaleTimeString('en-US', { ...opts, timeZone: configuredTz.trim() })
    } catch {
      // Fallback
    }
  }
  return d.toLocaleTimeString('en-US', opts)
}

/** Format date string to standard "Nov 13, 2026" */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  const dateStr = iso.length === 10 ? iso + 'T00:00:00' : iso
  const d = iso.length === 10 ? new Date(dateStr) : (parseUtcDate(iso) ?? new Date(dateStr))
  if (isNaN(d.getTime())) return String(iso)
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

/** Short date for top bar dropdown chips: "Nov 13" */
export function formatDateShort(iso: string | null | undefined): string {
  if (!iso) return '—'
  const dateStr = iso.length === 10 ? iso + 'T00:00:00' : iso
  const d = new Date(dateStr)
  if (isNaN(d.getTime())) return String(iso)
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

/** Get arrow prefix for delta */
export function deltaArrow(val: number | null | undefined): string {
  if (val == null || Math.abs(val) < 0.0001) return ''
  return val > 0 ? '↑ ' : '↓ '
}

/** Determine CSS class for delta.
 * isRiskMetric: true for Delayed, Slippage, Past Close Date, Lost, etc. where an increase is bad (red)
 */
export function deltaColorClass(val: number | null | undefined, isRiskMetric = false): string {
  if (val == null || Math.abs(val) < 0.0001) return 'text-slate-400 dark:text-slate-500'
  if (val > 0) {
    /* return isRiskMetric ? 'text-rose-600 dark:text-rose-400 font-medium' : 'text-emerald-600 dark:text-emerald-400 font-medium' */
    return isRiskMetric ? 'text-rose-600 dark:text-rose-400 font-semibold' : 'text-teal-700 dark:text-teal-300 font-semibold'
  }
  /* return isRiskMetric ? 'text-emerald-600 dark:text-emerald-400 font-medium' : 'text-rose-600 dark:text-rose-400 font-medium' */
  return isRiskMetric ? 'text-teal-700 dark:text-teal-300 font-semibold' : 'text-rose-600 dark:text-rose-400 font-semibold'
}

export type MetricPolarity = 'good_when_higher' | 'bad_when_higher' | 'neutral'

export function getMetricPolarity(metricName: string): MetricPolarity {
  const m = metricName.toLowerCase()
  if (m.includes('jan 1') || m.includes('jan1')) {
    return 'neutral'
  }
  if (
    m.includes('pending') ||
    m.includes('delay') ||
    m.includes('overdue') ||
    m.includes('slip') ||
    m.includes('lost') ||
    m.includes('removed') ||
    m.includes('not submitted') ||
    m.includes('not yet proposed')
  ) {
    return 'bad_when_higher'
  }
  return 'good_when_higher'
}

export function getDeltaTextColor(val: number | null | undefined, polarity: MetricPolarity = 'good_when_higher'): string {
  if (val == null || Math.abs(val) < 0.0001) {
    return 'text-slate-400 dark:text-slate-500 font-normal'
  }
  if (polarity === 'neutral') {
    return 'text-amber-600 dark:text-amber-400 font-semibold'
  }
  if (polarity === 'bad_when_higher') {
    /* return val > 0 ? 'text-rose-600 dark:text-rose-400 font-medium' : 'text-emerald-600 dark:text-emerald-400 font-medium' */
    return val > 0 ? 'text-rose-600 dark:text-rose-400 font-semibold' : 'text-teal-700 dark:text-teal-300 font-semibold'
  }
  /* return val > 0 ? 'text-emerald-600 dark:text-emerald-400 font-medium' : 'text-rose-600 dark:text-rose-400 font-medium' */
  return val > 0 ? 'text-teal-700 dark:text-teal-300 font-semibold' : 'text-rose-600 dark:text-rose-400 font-semibold'
}

/** Legacy delta class compatibility */
export function deltaClass(val: number): string {
  if (val > 0) return 'delta-positive'
  if (val < 0) return 'delta-negative'
  return 'delta-neutral'
}

export function deltaIcon(val: number): string {
  return deltaArrow(val)
}

/** Format signed count with explicit +/- and thousands separator (never +- or --) */
export function formatSignedCount(val: number | null | undefined): string {
  if (val == null) return '—'
  if (val === 0) return '0'
  return val > 0 ? `+${formatCount(val)}` : `-${formatCount(Math.abs(val))}`
}

/** Format signed ACV ($M/$K) with explicit +/- */
export function formatSignedACV(val: number | null | undefined): string {
  if (val == null) return '—'
  if (Math.abs(val) < 0.001) return '$0'
  const abs = Math.abs(val)
  const sign = val > 0 ? '+' : '-'
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(2)}K`
  return `${sign}$${abs.toFixed(0)}`
}

/** Format compact signed ACV ($M/$0K) with explicit +/- */
export function formatSignedACVM(val: number | null | undefined): string {
  if (val == null) return '—'
  if (Math.abs(val) < 0.001) return '$0'
  return val > 0 ? `+${acvM(val)}` : acvM(val)
}

/** Format delta value with sign and units (count & amount carry independent signs, no arrow glitches) */
export function formatDelta(
  val: number | null | undefined,
  isCurrency = true,
  countDelta?: number | null
): string {
  if (val == null) return 'No baseline available'
  const base = isCurrency ? formatSignedACV(val) : formatSignedCount(val)
  if (countDelta != null) {
    const noun = Math.abs(countDelta) === 1 ? 'deal' : 'deals'
    return `${base} (${formatSignedCount(countDelta)} ${noun})`
  }
  return base
}

/** Format Year-Month (e.g. "2026-01" -> "Jan 2026") */
export function formatYearMonth(ym: string | null | undefined): string {
  if (!ym) return '—'
  const trimmed = ym.trim()
  if (['unscheduled', 'no date', 'unknown', '—'].includes(trimmed.toLowerCase())) {
    return 'Unscheduled'
  }
  const match = trimmed.match(/^(\d{4})-(\d{2})/)
  if (match) {
    const year = parseInt(match[1], 10)
    const month = parseInt(match[2], 10) - 1
    const d = new Date(year, month, 1)
    if (!isNaN(d.getTime())) {
      return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' })
    }
  }
  return trimmed
}

/** Format exact currency with standard USD locale formatting. Zero shows "$0" */
export function formatCurrency(val: number | null | undefined): string {
  if (val == null) return '—'
  if (Math.abs(val) < 0.001) return '$0'
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 2,
  }).format(val)
}

/** Format number with commas: 12345 → "12,345" */
export function formatNumber(val: number | null | undefined): string {
  if (val == null) return '—'
  return val.toLocaleString('en-US')
}

/** Format deal count with singular/plural: 1 → "1 deal", 2 → "2 deals" */
export function formatDealsCount(count: number | null | undefined): string {
  if (count == null) return '—'
  return `${formatCount(count)} ${count === 1 ? 'deal' : 'deals'}`
}

/** Display label for forecast category (Blank/null/empty/nan -> "Not yet proposed") */
export function getForecastCategoryLabel(cat: string | null | undefined): string {
  if (!cat) return MISSING_FORECAST_CATEGORY
  const trimmed = cat.trim()
  const lower = trimmed.toLowerCase()
  if (['blank', '(blank)', 'none', 'unassigned', 'null', 'nan', ''].includes(lower)) {
    return MISSING_FORECAST_CATEGORY
  }
  if (lower === 'not yet proposed') return MISSING_FORECAST_CATEGORY
  if (lower === 'closed') return 'Closed'
  if (lower === 'commit' || lower === 'committed') return 'Commit'
  if (lower === 'best case' || lower === 'bestcase') return 'Best Case'
  if (lower === 'pipeline') return 'Pipeline'
  return trimmed
}

/** Display label for approval status (Blank/null/empty/draft/nan -> "Not submitted") */
export function getApprovalStatusLabel(status: string | null | undefined): string {
  if (!status) return MISSING_APPROVAL_STATUS
  const trimmed = status.trim()
  const lower = trimmed.toLowerCase()
  if (['blank', '(blank)', 'none', 'unassigned', 'draft', 'null', 'nan', ''].includes(lower)) {
    return MISSING_APPROVAL_STATUS
  }
  if (lower === 'not submitted' || lower === 'not-submitted') return MISSING_APPROVAL_STATUS
  if (lower === 'approved - 2nd' || lower === 'approved 2nd' || lower === 'approved 2') return 'Approved - 2nd'
  if (lower === 'approved' || lower === 'approve') return 'Approved'
  if (lower === 'pending approval' || lower === 'pending' || lower === 'pending_approval' || lower === 'pending-approval') {
    return 'Pending Approval'
  }
  if (lower === 'rejected' || lower === 'reject') return 'Rejected'
  return trimmed
}

/** Normalize approval status into canonical grouping */
export function getApprovalGroup(status: string | null | undefined): string {
  if (!status) return MISSING_APPROVAL_STATUS
  const trimmed = status.trim()
  const lower = trimmed.toLowerCase()
  if (['blank', '(blank)', 'none', 'unassigned', 'draft', 'null', 'nan', ''].includes(lower)) {
    return MISSING_APPROVAL_STATUS
  }
  if (lower === 'not submitted' || lower === 'not-submitted') return MISSING_APPROVAL_STATUS
  if (lower === 'approved' || lower === 'approve' || lower === 'approved - 2nd' || lower === 'approved 2nd' || lower === 'approved 2') {
    return 'Approved'
  }
  if (lower === 'pending approval' || lower === 'pending' || lower === 'pending_approval' || lower === 'pending-approval') {
    return 'Pending Approval'
  }
  if (lower === 'rejected' || lower === 'reject') return 'Rejected'
  return trimmed
}

export function isApproved2nd(status: string | null | undefined): boolean {
  if (!status) return false
  const lower = status.trim().toLowerCase()
  return lower === 'approved - 2nd' || lower === 'approved 2nd' || lower === 'approved 2'
}

/** Derive quarter from date string (e.g. YYYY-MM-DD -> Qx-YYYY) */
export function getQuarterFromDate(dateStr?: string | null): string {
  if (!dateStr) return ''
  const d = new Date(dateStr.length === 10 ? dateStr + 'T00:00:00' : dateStr)
  if (isNaN(d.getTime())) return ''
  const month = d.getMonth() + 1
  const q = Math.ceil(month / 3)
  return `Q${q}-${d.getFullYear()}`
}

/** Return true if period value represents all periods / unrestricted deals. */
export function isAllPeriodsSelection(period?: string | null): boolean {
  const lower = (period || '').trim().toLowerCase()
  return ['all', 'all_open', 'all_open_deals', 'all_periods', 'all open deals', 'all periods'].includes(lower)
}

/** Human-readable period label matching the active top-bar selector. */
export function formatSelectedPeriodLabel(period?: string | null, snapshotDate?: string | null): string {
  const p = (period || 'current_quarter').trim()
  const lower = p.toLowerCase()
  const cq = getQuarterFromDate(snapshotDate)
  if (lower === 'current_quarter' || lower === '') {
    return cq ? `Current quarter (${cq})` : 'Current quarter'
  }
  if (lower === 'next_quarter') {
    if (cq) {
      const [qStr, yrStr] = cq.split('-')
      const q = Number(qStr.replace('Q', ''))
      const yr = Number(yrStr)
      if (!isNaN(q) && !isNaN(yr)) {
        const nq = q < 4 ? `Q${q + 1}-${yr}` : `Q1-${yr + 1}`
        return `Next quarter (${nq})`
      }
    }
    return 'Next quarter'
  }
  if (isAllPeriodsSelection(p)) {
    return 'All periods'
  }
  const fyMatch = p.match(/^FY(\d{4})$/i)
  if (fyMatch) {
    return `Full year FY${fyMatch[1]}`
  }
  return p
}
