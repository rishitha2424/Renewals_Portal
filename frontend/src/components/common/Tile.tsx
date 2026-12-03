import React from 'react'
import { formatCount, formatACV, formatSignedCount, formatSignedACV, getMetricPolarity, getDeltaTextColor, MetricPolarity } from '@/utils/format'
import { ConceptTone, CONCEPT_COLORS, resolveConceptTone } from '@/design/conceptColors'

export interface DeltaValue {
  count?: number | null
  acv?: number | null
  label?: string
}

export interface TileProps {
  id?: string
  title: string
  titleAction?: React.ReactNode
  amount: React.ReactNode
  count?: number | string | null
  dealsLabel?: string
  badge?: React.ReactNode
  subtitle?: React.ReactNode
  breakdown?: React.ReactNode
  deltaYesterday?: DeltaValue | null | React.ReactNode
  deltaLastWeek?: DeltaValue | null | React.ReactNode
  polarity?: MetricPolarity
  accentColor?: string
  tone?: ConceptTone
  isSelected?: boolean
  isNA?: boolean
  onClick?: () => void
  onDealsClick?: (e: React.MouseEvent) => void
  onDeltaYesterdayClick?: (e: React.MouseEvent | React.KeyboardEvent) => void
  onDeltaLastWeekClick?: (e: React.MouseEvent | React.KeyboardEvent) => void
  viewDealsText?: string
  footer?: React.ReactNode
  className?: string
}

export const Tile: React.FC<TileProps> = ({
  id,
  title,
  titleAction,
  amount,
  count,
  dealsLabel = 'deals',
  badge,
  subtitle,
  breakdown,
  deltaYesterday,
  deltaLastWeek,
  polarity,
  accentColor,
  tone,
  isSelected,
  isNA,
  onClick,
  onDealsClick,
  onDeltaYesterdayClick,
  onDeltaLastWeekClick,
  viewDealsText,
  footer,
  className = '',
}) => {
  const resolvedPolarity: MetricPolarity = polarity || getMetricPolarity(title)
  const resolvedTone: ConceptTone = tone || (accentColor ? 'neutral' : resolveConceptTone(title))
  const conceptDef = CONCEPT_COLORS[resolvedTone] || CONCEPT_COLORS.neutral
  const borderCol = accentColor || conceptDef.hex

  const renderDeltaItem = (
    label: string,
    delta: DeltaValue | null | undefined | React.ReactNode,
    onDeltaClick?: (e: React.MouseEvent | React.KeyboardEvent) => void
  ) => {
    if (React.isValidElement(delta)) {
      return delta
    }

    const d = delta as DeltaValue | null | undefined
    if (!d || (d.count == null && d.acv == null)) {
      return (
        <div
          onClick={(e) => e.stopPropagation()}
          className="flex items-center justify-between text-xs sm:text-sm text-[var(--text-muted)] opacity-60 cursor-default"
        >
          <span>{label}</span>
          <span className="tabular-nums text-slate-400 dark:text-slate-500 font-normal">No baseline available</span>
        </div>
      )
    }

    const countVal = d.count ?? 0
    const acvVal = d.acv ?? 0
    const primaryVal = (d.acv != null && d.acv !== 0) ? d.acv : (d.count ?? 0)
    const clickable = Boolean(onDeltaClick)

    const countColor = countVal === 0 ? 'text-slate-500 dark:text-slate-400 font-medium' : getDeltaTextColor(countVal, resolvedPolarity)
    const acvColor = acvVal === 0 ? 'text-slate-500 dark:text-slate-400 font-medium' : getDeltaTextColor(acvVal, resolvedPolarity)
    const fallbackColor = getDeltaTextColor(primaryVal, resolvedPolarity)

    if (countVal === 0 && acvVal === 0) {
      return (
        <div
          role={clickable ? 'button' : undefined}
          tabIndex={clickable ? 0 : undefined}
          onClick={(e) => {
            e.stopPropagation()
            onDeltaClick?.(e)
          }}
          onKeyDown={clickable ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onDeltaClick?.(e) } } : undefined}
          className={`flex items-center justify-between text-xs sm:text-sm text-[var(--text-muted)] ${clickable ? 'cursor-pointer hover:underline' : 'opacity-75'}`}
          title={clickable ? `Click to view deals changed (${label})` : undefined}
        >
          <span>{label}</span>
          <span className="tabular-nums text-slate-500 dark:text-slate-400 font-medium">
            {d.acv != null && d.count != null ? '0 · $0' : d.acv != null ? '$0' : '0'}
          </span>
        </div>
      )
    }

    return (
      <div
        role={clickable ? 'button' : undefined}
        tabIndex={clickable ? 0 : undefined}
        onClick={(e) => {
          e.stopPropagation()
          onDeltaClick?.(e)
        }}
        onKeyDown={clickable ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); onDeltaClick?.(e) } } : undefined}
        className={`flex items-center justify-between text-xs sm:text-sm ${
          clickable ? 'cursor-pointer hover:underline rounded px-1 -mx-1 hover:bg-[var(--bg-secondary)] transition-colors' : ''
        }`}
        title={clickable ? `Click to view deals changed (${label})` : undefined}
      >
        <span className="text-[var(--text-muted)] font-normal">{label}</span>
        {d.acv != null && d.count != null ? (
          <span className="tabular-nums font-semibold">
            <span className={countColor}>{formatSignedCount(countVal)}</span>
            <span className="text-[var(--text-muted)] mx-1">·</span>
            <span className={acvColor}>{formatSignedACV(acvVal)}</span>
          </span>
        ) : (
          <span className={`tabular-nums font-semibold ${fallbackColor}`}>
            {d.acv != null ? formatSignedACV(acvVal) : formatSignedCount(countVal)}
          </span>
        )}
      </div>
    )
  }

  const Component = onClick ? 'button' : 'div'

  return (
    <Component
      id={id}
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      style={{ borderLeft: `4px solid ${borderCol}` }}
      className={`card p-4 sm:p-5 text-left flex flex-col justify-between gap-3 transition-all rounded-xl border border-[var(--border)] bg-[var(--bg-card)] ${
        onClick ? 'cursor-pointer hover:border-[var(--brand-teal)]' : ''
      } ${
        isSelected
          ? 'border-[var(--brand-teal)] ring-1 ring-[var(--brand-teal)] bg-[var(--brand-teal)]/5'
          : ''
      } ${className}`}
    >
      <div className="space-y-2 w-full">
        {/* Title and Deals Badge Row */}
        <div className="flex justify-between items-center gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={`text-sm font-bold uppercase tracking-wider truncate ${accentColor ? '' : conceptDef.titleClass}`}
              style={accentColor ? { color: accentColor } : undefined}
              title={title}
            >
              {title}
            </span>
            {titleAction}
          </div>
          {badge ? (
            <div className="flex-shrink-0">{badge}</div>
          ) : count != null ? (
            <span
              className={`text-xs sm:text-sm font-semibold flex-shrink-0 px-2.5 py-1 rounded-md border tabular-nums ${
                accentColor
                  ? 'border-[var(--border-subtle)]'
                  : `${conceptDef.badgeBgClass} ${conceptDef.badgeTextClass} ${conceptDef.badgeBorderClass}`
              }`}
              style={accentColor ? { backgroundColor: `${accentColor}18`, color: accentColor, borderColor: `${accentColor}35` } : undefined}
            >
              {typeof count === 'number' ? `${formatCount(count)} ${count === 1 && dealsLabel === 'deals' ? 'deal' : dealsLabel}` : count}
            </span>
          ) : null}
        </div>

        {/* Big Bold Amount */}
        <div className="text-2xl sm:text-3xl font-extrabold tabular-nums text-[var(--text-primary)] tracking-tight">
          {isNA ? <span className="text-slate-400 font-normal text-xl">n/a</span> : amount}
        </div>

        {/* Breakdown line, e.g. incl. n Approved 2nd ($X) */}
        {breakdown && (
          <div className="text-xs text-[var(--text-secondary)] font-medium -mt-1">
            {breakdown}
          </div>
        )}

        {/* Subtitle / View Deals */}
        {(subtitle || viewDealsText || onDealsClick) && (
          <div className="flex items-center justify-between pt-0.5 min-h-[20px]">
            {subtitle && (
              <div className="text-xs sm:text-sm text-[var(--text-secondary)] truncate">
                {subtitle}
              </div>
            )}
            {onDealsClick && (
              <span
                role="button"
                tabIndex={0}
                className="text-xs sm:text-sm text-[var(--brand-teal)] hover:underline font-semibold cursor-pointer ml-auto flex-shrink-0"
                onClick={(e) => {
                  e.stopPropagation()
                  onDealsClick(e)
                }}
              >
                {viewDealsText || 'View deals →'}
              </span>
            )}
          </div>
        )}

        {/* Middle slot for footer (e.g. SFDC note) when bottom comparison rows exist */}
        {footer && (deltaYesterday !== undefined || deltaLastWeek !== undefined) && (
          <div className="pt-1.5 w-full">
            {footer}
          </div>
        )}
      </div>

      {/* Deltas / Comparison Footer (pinned to bottom so sibling KPI rows align)
      {(deltaYesterday !== undefined || deltaLastWeek !== undefined || footer) && ( ... footer was below deltas ... )} */}
      {(deltaYesterday !== undefined || deltaLastWeek !== undefined || (footer && deltaYesterday === undefined && deltaLastWeek === undefined)) && (
        <div className="mt-auto pt-2.5 border-t border-[var(--border-subtle)] space-y-1.5 w-full">
          {deltaYesterday !== undefined && renderDeltaItem('vs yesterday', deltaYesterday, onDeltaYesterdayClick)}
          {deltaLastWeek !== undefined && renderDeltaItem('vs last week', deltaLastWeek, onDeltaLastWeekClick)}
          {deltaYesterday === undefined && deltaLastWeek === undefined && footer}
        </div>
      )}
    </Component>
  )
}

export default Tile
