import React from 'react'
import { motion } from 'framer-motion'
import clsx from 'clsx'
import { getForecastCategoryLabel, getApprovalStatusLabel, formatSignedCount, formatSignedACVM } from '@/utils/format'

function acvM(v: number | null | undefined): string {
  if (v == null) return '—'
  const abs = Math.abs(v)
  const sign = v < 0 ? '-' : ''
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`
  if (abs >= 1_000)     return `${sign}$${(abs / 1_000).toFixed(0)}K`
  return `${sign}$${abs.toFixed(0)}`
}

function formatDelta(val: number, isCount: boolean) {
  const color = val > 0 ? 'text-teal-700 dark:text-teal-300' : val < 0 ? 'text-rose-600 dark:text-rose-400' : 'text-[var(--text-muted)]'
  const text = isCount ? formatSignedCount(val) : formatSignedACVM(val)
  return <span className={color}>{text}</span>
}

export interface CellData { count: number; acv: number }

export interface CompactGridProps {
  title: string
  columns: string[]
  rows: {
    id: string
    label: string
    cells: Record<string, CellData>
    total: CellData
  }[]
  totals: {
    category: Record<string, CellData>
    grand: CellData
  }
  deltas?: any
  metricMode: 'Amount' | 'Count' | 'Both'
  onCellClick: (rowId: string | null, colId: string | null, title: string) => void
  onDeltaClick?: (
    rowId: string | null,
    colId: string | null,
    kind: 'delta_yesterday' | 'delta_lastweek',
    title: string
  ) => void
  rowLabelName?: string
  columnLabels?: Record<string, string>
  compareDate?: string | null
  yesterdayDate?: string | null
  lastweekDate?: string | null
  heatMode?: 'Value' | 'Yesterday' | 'LastWeek'
  hideCardWrapper?: boolean
  fillHeight?: boolean
  comfortableRows?: boolean
}

export default function CompactGrid({
  title, columns, rows, totals, deltas, metricMode, onCellClick, onDeltaClick, rowLabelName = 'Row', columnLabels, compareDate, yesterdayDate, lastweekDate, heatMode = 'Value', hideCardWrapper = false, fillHeight = false, comfortableRows = false
}: CompactGridProps) {
  
  // 1. Keep all columns passed (Pipeline and 0-value columns always shown)
  const activeColumns = columns

  // 2. Max value/delta for heatmap
  let maxVal = 0
  let maxAbsDelta = 0
  rows.forEach(r => {
    activeColumns.forEach(c => {
      const cell = r.cells?.[c]
      if (cell) {
        const val = metricMode === 'Count' ? (cell.count || 0) : (cell.acv || 0)
        if (val > maxVal) maxVal = val
      }
      if (heatMode === 'Yesterday' || heatMode === 'LastWeek') {
        const dObj = heatMode === 'Yesterday' ? deltas?.yesterday : deltas?.lastweek
        const dCell = dObj?.matrix?.[r.id]?.[c]
        if (dCell) {
          const dv = metricMode === 'Count' ? (dCell.count || 0) : (dCell.acv || 0)
          if (Math.abs(dv) > maxAbsDelta) maxAbsDelta = Math.abs(dv)
        }
      }
    })
  })

  const renderVal = (count: number, acv: number) => {
    if (count === 0 && acv === 0) return <span className="text-[var(--text-muted)] opacity-50">–</span>
    if (metricMode === 'Amount') return <span className={clsx('font-semibold tabular-nums', (fillHeight || comfortableRows) && 'text-sm sm:text-[15px]')}>{acvM(acv)}</span>
    if (metricMode === 'Count') return <span className={clsx('font-semibold tabular-nums', (fillHeight || comfortableRows) && 'text-sm sm:text-[15px]')}>{count} deals</span>
    return (
      <div className="flex flex-col items-center leading-tight">
        <span className={clsx('font-semibold tabular-nums', (fillHeight || comfortableRows) ? 'text-xs sm:text-sm' : 'text-xs')}>{acvM(acv)}</span>
        <span className={clsx('font-semibold tabular-nums', (fillHeight || comfortableRows) ? 'text-xs sm:text-sm' : 'text-xs')}>{count} deals</span>
      </div>
    )
  }

  const renderDeltas = (
    d: any,
    rowId: string | null = null,
    colId: string | null = null,
    labelPrefix: string = title
  ) => {
    if (!d) return null
    const parts: any[] = []
    const renderDeltaPart = (
      dObj: any,
      dateStr: string | null | undefined,
      fallbackLabel: string,
      deltaKind: 'delta_yesterday' | 'delta_lastweek',
      periodWord: string
    ) => {
      const hasCount = !!dObj?.count
      const hasAcv = !!dObj?.acv
      if (!hasCount && !hasAcv) return null

      const dateLabel = dateStr ? new Date(dateStr).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : fallbackLabel
      const countPart = formatDelta(dObj.count, true)
      const acvPart = formatDelta(dObj.acv, false)
      
      const valPart = metricMode === 'Count' ? countPart : metricMode === 'Amount' ? acvPart : <>{countPart} · {acvPart}</>
      const modalTitle = `Changed deals - ${labelPrefix} vs ${periodWord}`
      if (onDeltaClick) {
        return (
          <span
            key={fallbackLabel}
            role="button"
            tabIndex={0}
            onClick={(e) => {
              e.stopPropagation()
              onDeltaClick(rowId, colId, deltaKind, modalTitle)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                e.stopPropagation()
                onDeltaClick(rowId, colId, deltaKind, modalTitle)
              }
            }}
            className="cursor-pointer hover:underline rounded px-1 py-0.5 transition-colors inline-flex items-center gap-1"
            title={`Click to view deals changed vs ${dateLabel}`}
          >
            <span>vs {dateLabel}</span> {valPart}
          </span>
        )
      }
      return (
        <span
          key={fallbackLabel}
          className="inline-flex items-center gap-1 px-1 rounded"
        >
          <span>vs {dateLabel}</span> {valPart}
        </span>
      )
    }

    if (d.custom) {
      const part = renderDeltaPart(d.custom, compareDate, 'Custom', 'delta_yesterday', 'prior snapshot')
      if (part) parts.push(part)
    } else {
      if (d.yesterday) {
        const part = renderDeltaPart(d.yesterday, yesterdayDate, '1d', 'delta_yesterday', 'yesterday')
        if (part) parts.push(part)
      }
      if (d.lastweek) {
        const part = renderDeltaPart(d.lastweek, lastweekDate, '7d', 'delta_lastweek', 'last week')
        if (part) parts.push(part)
      }
    }
    
    if (parts.length === 0) return null
    return (
      <div className="text-xs text-[var(--text-muted)] mt-0.5 leading-tight flex flex-col items-center gap-0.5">
        {parts.map((p, i) => (
          <div key={i} className="whitespace-nowrap">{p}</div>
        ))}
      </div>
    )
  }

  const firstColPct = activeColumns.length >= 5 ? 18 : 20
  const totalColPct = activeColumns.length >= 5 ? 21 : 23
  const dataColPct = (100 - firstColPct - totalColPct) / Math.max(1, activeColumns.length)

  const tableElement = (
    <div className="w-full overflow-hidden">
      {/* Removed h-full / height: 100% on <table> so table rows stay compact and never stretch */}
      <table
        className={clsx('data-table w-full table-fixed', (fillHeight || comfortableRows) ? 'text-sm' : 'text-xs')}
        style={{ width: '100%' }}
      >
        <colgroup>
          <col style={{ width: `${firstColPct}%` }} />
          {activeColumns.map(c => (
            <col key={c} style={{ width: `${dataColPct.toFixed(2)}%` }} />
          ))}
          <col style={{ width: `${totalColPct}%` }} />
        </colgroup>
        <thead>
          <tr className={clsx('bg-[var(--bg-secondary)] border-b border-[var(--border)]', fillHeight && 'h-10')}>
            <th
              className="px-2 py-2 text-left font-bold text-xs uppercase tracking-wider text-[var(--text-muted)] border-r border-[var(--border)] truncate"
            >
              {rowLabelName}
            </th>
            {activeColumns.map(c => {
              const label = columnLabels?.[c] ?? (rowLabelName === 'Status' ? getForecastCategoryLabel(c) : (c === 'Blank' ? 'Deleted / lost' : c))
              return (
                <th
                  key={c}
                  className="px-1.5 py-2 !text-center font-bold text-xs uppercase tracking-wider text-[var(--text-muted)] whitespace-normal break-words leading-tight"
                >
                  {label}
                </th>
              )
            })}
            <th
              className="px-1.5 py-2 !text-center font-bold text-xs uppercase tracking-wider text-[var(--text-primary)] border-l border-[var(--border)] whitespace-normal leading-tight"
            >
              Total
            </th>
          </tr>
        </thead>
          <tbody>
            {rows.map(r => {
              const rowLabel = rowLabelName === 'Status' ? getApprovalStatusLabel(r.label) : r.label

              return (
                <tr key={r.id} className="border-b border-[var(--border)] last:border-0 group hover:bg-[var(--bg-secondary)]/40 transition-colors">
                  <td
                    className={clsx(
                      'text-left font-medium border-r border-[var(--border)] cursor-pointer hover:text-[var(--primary)] hover:underline transition-colors',
                      comfortableRows ? 'px-2.5 py-4 min-h-[56px] text-sm font-semibold' : fillHeight ? 'px-2.5 py-3 text-sm font-semibold' : 'px-2 py-2 min-h-[38px]'
                    )}
                    onClick={() => onCellClick(r.id, null, `${rowLabel} Deals`)}
                    title={`${rowLabel}: Click to view deals`}
                  >
                    <span className="block whitespace-normal break-words leading-tight" title={rowLabel}>{rowLabel}</span>
                  </td>
                  {activeColumns.map(c => {
                    const colLabel = columnLabels?.[c] ?? (rowLabelName === 'Status' ? getForecastCategoryLabel(c) : (c === 'Blank' ? 'Deleted / lost' : c))
                    const cell = r.cells[c] || { count: 0, acv: 0 }
                    const val = metricMode === 'Count' ? cell.count : cell.acv
                    
                    let bgColor = ''
                    let cellContent = renderVal(cell.count, cell.acv)
                    
                    if (heatMode === 'Value') {
                      const ratio = maxVal > 0 ? val / maxVal : 0
                      const intensity = Math.min(ratio * 0.4, 0.4)
                      if (val > 0) bgColor = `rgba(14, 165, 233, ${intensity})` // pale teal -> deep blue scale
                    } else {
                      // Change mode
                      const dObj = heatMode === 'Yesterday' ? deltas?.yesterday : deltas?.lastweek
                      const dCell = dObj?.matrix?.[r.id]?.[c] || { count: 0, acv: 0 }
                      const dVal = metricMode === 'Count' ? dCell.count : dCell.acv
                      if (dVal !== 0) {
                        const ratio = maxAbsDelta > 0 ? Math.abs(dVal) / maxAbsDelta : 0
                        const intensity = Math.min(ratio * 0.5, 0.5)
                        /* bgColor = dVal > 0 ? `rgba(16, 185, 129, ${intensity})` : `rgba(239, 68, 68, ${intensity})` */
                        bgColor = dVal > 0 ? `rgba(20, 184, 166, ${intensity})` : `rgba(244, 63, 94, ${intensity})`
                        
                        // Text: delta main, current value small (independent +/- sign, no arrow glitches)
                        cellContent = (
                          <div className="flex flex-col items-center leading-tight">
                            <span className="font-bold text-[var(--text-primary)]">
                              {metricMode === 'Count' ? formatSignedCount(dVal) : formatSignedACVM(dVal)}
                            </span>
                            <span className="text-[9px] text-[var(--text-muted)] opacity-80 mt-0.5">
                              {renderVal(cell.count, cell.acv)}
                            </span>
                          </div>
                        )
                      } else if (val > 0) {
                         cellContent = (
                          <div className="flex flex-col items-center leading-tight">
                            <span className="font-medium text-[var(--text-muted)] opacity-70">
                              No change
                            </span>
                            <span className="text-[9px] text-[var(--text-muted)] opacity-60 mt-0.5">
                              {renderVal(cell.count, cell.acv)}
                            </span>
                          </div>
                        )
                      }
                    }

                    return (
                      <td
                        key={c}
                        onClick={() => {
                          if ((heatMode === 'Yesterday' || heatMode === 'LastWeek') && onDeltaClick) {
                            const dk = heatMode === 'Yesterday' ? 'delta_yesterday' : 'delta_lastweek'
                            const pw = heatMode === 'Yesterday' ? 'yesterday' : 'last week'
                            onDeltaClick(r.id, c, dk, `Changed deals - ${rowLabel} · ${colLabel} vs ${pw}`)
                          } else {
                            onCellClick(r.id, c, `${rowLabel} · ${colLabel} Deals`)
                          }
                        }}
                        className={clsx(
                          'text-center cursor-pointer transition-all hover:ring-2 hover:ring-[var(--primary)] hover:z-10 relative text-[var(--text-primary)]',
                          comfortableRows ? 'px-2 py-4 min-h-[56px]' : fillHeight ? 'px-2 py-3' : 'px-1.5 py-1.5 h-[38px]'
                        )}
                        style={bgColor ? { backgroundColor: bgColor } : {}}
                      >
                        {cellContent}
                      </td>
                    )
                  })}
                  <td
                    onClick={() => onCellClick(r.id, null, `${rowLabel} Total`)}
                    className={clsx(
                      'text-center cursor-pointer bg-[var(--bg-secondary)] border-l border-[var(--border)] hover:bg-slate-100 dark:hover:bg-slate-800',
                      comfortableRows ? 'px-2 py-4 min-h-[56px]' : fillHeight ? 'px-2 py-3' : 'px-1.5 py-1.5 h-[38px]'
                    )}
                  >
                    <div>{renderVal(r.total?.count || 0, r.total?.acv || 0)}</div>
                    {renderDeltas({
                      yesterday: deltas?.yesterday?.quarters?.[r.id] || deltas?.yesterday?.rows?.[r.id],
                      lastweek: deltas?.lastweek?.quarters?.[r.id] || deltas?.lastweek?.rows?.[r.id],
                      custom: deltas?.custom?.quarters?.[r.id] || deltas?.custom?.rows?.[r.id]
                    }, r.id, null, rowLabel)}
                  </td>
                </tr>
              )
            })}
          </tbody>
          <tfoot>
            <tr className={clsx('border-t-2 border-[var(--border)] bg-[var(--bg-secondary)]', fillHeight && 'h-12')}>
              <td
                className={clsx(
                  'text-left font-bold border-r border-[var(--border)] cursor-pointer hover:text-[var(--primary)]',
                  fillHeight ? 'px-2.5 py-2.5 text-sm' : 'px-2 py-2 h-[38px]'
                )}
                onClick={() => onCellClick(null, null, `${title} Total`)}
              >
                TOTAL
              </td>
              {activeColumns.map(c => {
                const colLabel = columnLabels?.[c] ?? (rowLabelName === 'Status' ? getForecastCategoryLabel(c) : (c === 'Blank' ? 'Deleted / lost' : c))
                return (
                  <td
                    key={c}
                    onClick={() => onCellClick(null, c, `Total · ${colLabel} Deals`)}
                    className={clsx(
                      'text-center cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800',
                      fillHeight ? 'px-2 py-2.5' : 'px-1.5 py-1.5 h-[38px]'
                    )}
                  >
                    <div>{renderVal(totals.category[c]?.count || 0, totals.category[c]?.acv || 0)}</div>
                    {renderDeltas({
                      yesterday: deltas?.yesterday?.category?.[c],
                      lastweek: deltas?.lastweek?.category?.[c],
                      custom: deltas?.custom?.category?.[c]
                    }, null, c, `Total · ${colLabel}`)}
                  </td>
                )
              })}
              <td
                onClick={() => onCellClick(null, null, `${title} Grand Total`)}
                className={clsx(
                  'text-center cursor-pointer border-l border-[var(--border)] hover:bg-slate-100 dark:hover:bg-slate-800',
                  fillHeight ? 'px-2 py-2.5' : 'px-1.5 py-1.5 h-[38px]'
                )}
              >
                <div>{renderVal(totals.grand.count, totals.grand.acv)}</div>
                {renderDeltas({
                  yesterday: deltas?.yesterday?.grand,
                  lastweek: deltas?.lastweek?.grand,
                  custom: deltas?.custom?.grand
                }, null, null, title)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
  )

  if (hideCardWrapper) {
    return tableElement
  }

  return (
    <div
      className={clsx(
        'card overflow-hidden border border-[var(--border)] table-card',
        /* Use justify-start instead of justify-between so tables never leave blank vertical gaps below header bar:
        fillHeight && 'h-full w-full flex-1 flex flex-col justify-between' */
        fillHeight && 'h-full w-full flex-1 flex flex-col justify-start'
      )}
      style={fillHeight ? { width: '100%' } : undefined}
    >
      <div className="px-4 py-2 bg-[var(--bg-secondary)] border-b border-[var(--border)] shrink-0">
        <h3 className="font-semibold text-sm">{title}</h3>
      </div>
      {tableElement}
    </div>
  )
}
