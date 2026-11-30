import React from 'react'
import { acvM, formatDate } from '@/utils/format'
import Tile from '@/components/common/Tile'

export interface SlippageBreakdownProps {
  slippageSec: any
  slipTot?: any
  onDealsClick: (title: string, params: Record<string, any>) => void
  onClose?: () => void
  hideTopCards?: boolean
}

export default function SlippageBreakdown({
  slippageSec,
  slipTot,
  onDealsClick,
  onClose,
  hideTopCards = false,
}: SlippageBreakdownProps) {
  if (!slippageSec) return null

  const baseDate = slippageSec?.period_start_baseline_date || slipTot?.period_start_baseline_date
  const baseDateStr = baseDate ? ` (baseline ${formatDate(baseDate)})` : ''
  const deltaPeriodStart = slipTot?.delta_period_start || slippageSec?.total?.delta_period_start
  const yearsList: any[] = Array.isArray(slippageSec?.slipped_from) ? slippageSec.slipped_from : []
  const distinctCloseYears = Array.from(
    new Set(
      yearsList
        .map((sf: any) => String(sf.close_year || sf.expected_close_year || slippageSec.next_year || ''))
        .filter(Boolean)
    )
  )
  const sharedCloseYear = distinctCloseYears.length === 1 ? distinctCloseYears[0] : (slippageSec.next_year ? String(slippageSec.next_year) : '')

  return (
    <div className="space-y-5">
      {!hideTopCards && (
        <div className="p-4 rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/50 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                Slippage Breakdown
              </span>
              <span className="text-xs text-[var(--text-muted)]">
                Since start of year{baseDateStr}: {deltaPeriodStart && baseDate ? (
                  <strong className="text-[var(--text-primary)] font-mono">
                    {acvM(deltaPeriodStart.acv)} ({deltaPeriodStart.count} deals)
                  </strong>
                ) : (
                  <span className="text-slate-400 font-normal">n/a</span>
                )}
              </span>
            </div>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                Close breakdown ✕
              </button>
            )}
          </div>

          {/* Forecast Category Split */}
          {slippageSec?.categories && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {['Commit', 'Best Case', 'Pipeline', 'Blank'].map((cat) => {
                const cData = slippageSec.categories[cat] || { count: 0, acv: 0 }
                const label = cat === 'Blank' ? 'Not yet proposed' : cat
                const cnt = cData.count || 0
                const acv = cData.acv || 0
                const hasC = cnt > 0 || acv > 0
                const drawerTitle = `Slippage to ${sharedCloseYear || 'next year'} · ${label} (${cnt} ${cnt === 1 ? 'deal' : 'deals'} · ${acvM(acv)})`

                return (
                  <Tile
                    key={cat}
                    title={label}
                    amount={acvM(acv)}
                    count={cnt}
                    polarity="bad_when_higher"
                    onClick={hasC ? () => onDealsClick(drawerTitle, { kind: 'slippage', category: cat }) : undefined}
                  />
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* Slipped From Year × Quarter Heat-Map Grid */}
      {yearsList.length > 0 && (() => {
        const activeYears = yearsList.filter((sf: any) => (sf.count || 0) > 0 || (sf.acv || 0) !== 0)
        if (activeYears.length === 0) return null

        // Derive quarter columns dynamically across all years that have slippage value
        const slotMap = new Map<string, { key: string; label: string; sortNum: number }>()
        const yearRows = activeYears.map((sf: any) => {
          const y = sf.start_year || sf.expiry_year
          const cellsBySlot: Record<string, any> = {}
          const rawQuarters: any[] = Array.isArray(sf.quarters) ? sf.quarters : []
          rawQuarters.forEach((q: any) => {
            const qCount = q.count || 0
            const qAcv = q.acv || 0
            if (qCount === 0 && qAcv === 0) return
            const rawSlot = String(q.short_label || (q.quarter ? String(q.quarter).split('-')[0] : q.label || '')).trim()
            if (!rawSlot) return
            const matchNum = rawSlot.match(/(\d+)/)
            const sortNum = matchNum ? Number(matchNum[1]) : 99
            if (!slotMap.has(rawSlot)) {
              slotMap.set(rawSlot, { key: rawSlot, label: rawSlot, sortNum })
            }
            cellsBySlot[rawSlot] = q
          })
          return { sf, y, cellsBySlot }
        })

        const quarterCols = Array.from(slotMap.values()).sort(
          (a, b) => a.sortNum - b.sortNum || a.key.localeCompare(b.key)
        )

        const allNonEmptyCells = yearRows.flatMap((row) =>
          quarterCols.map((col) => row.cellsBySlot[col.key]).filter(Boolean)
        )
        const maxCellAcv = Math.max(...allNonEmptyCells.map((c: any) => Math.abs(c.acv || 0)), 1)

        const quarterTotals = Object.fromEntries(
          quarterCols.map((col) => {
            const acvSum = yearRows.reduce((s, r) => s + (r.cellsBySlot[col.key]?.acv || 0), 0)
            const cntSum = yearRows.reduce((s, r) => s + (r.cellsBySlot[col.key]?.count || 0), 0)
            return [col.key, { acv: acvSum, count: cntSum }]
          })
        )

        const grandTotalAcv = slipTot?.acv ?? slippageSec?.total?.acv ?? yearRows.reduce((s, r) => s + (r.sf.acv || 0), 0)
        const grandTotalCount = slipTot?.count ?? slippageSec?.total?.count ?? yearRows.reduce((s, r) => s + (r.sf.count || 0), 0)

        const firstColPct = 24
        const remainingColCount = quarterCols.length + 1
        const dataColPct = (100 - firstColPct) / Math.max(1, remainingColCount)

        return (
          <div
            id="slipped-from-chart"
            className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] p-5 shadow-xs flex flex-col justify-between gap-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[var(--border-subtle)]">
              <div>
                <h3 className="text-sm font-bold text-[var(--text-primary)] uppercase tracking-wider">
                  Slipped From
                </h3>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  Service start year × quarter slippage distribution
                  {distinctCloseYears.length <= 1 && sharedCloseYear ? ` · Expected close in ${sharedCloseYear}` : ''}
                </p>
              </div>

              {/* Colour-scale legend (low to high amber) */}
              <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
                <span className="font-medium">Low</span>
                <div
                  className="w-24 h-3 rounded-full border border-amber-500/30"
                  style={{
                    background: 'linear-gradient(90deg, rgba(245, 158, 11, 0.12) 0%, rgba(245, 158, 11, 0.56) 100%)',
                  }}
                  title="Heat-map colour scale from lower to higher ACV"
                />
                <span className="font-medium">High</span>
              </div>
            </div>

            <div className="w-full overflow-hidden rounded-lg border border-[var(--border)] flex-1">
              <table
                id="slipped-from-grid"
                className="data-table w-full table-fixed text-sm border-collapse h-full"
                style={{ width: '100%' }}
              >
                <colgroup>
                  <col style={{ width: `${firstColPct}%` }} />
                  {quarterCols.map((col) => (
                    <col key={col.key} style={{ width: `${dataColPct.toFixed(2)}%` }} />
                  ))}
                  <col style={{ width: `${dataColPct.toFixed(2)}%` }} />
                </colgroup>
                <thead className="bg-[var(--bg-secondary)]">
                  <tr>
                    <th className="px-3.5 py-2.5 text-left font-bold text-xs uppercase tracking-wider text-[var(--text-muted)] border-r border-[var(--border)]">
                      Service Start Year
                    </th>
                    {quarterCols.map((col) => (
                      <th
                        key={col.key}
                        className="px-2.5 py-2.5 !text-center font-bold text-xs uppercase tracking-wider text-[var(--text-muted)]"
                      >
                        {col.label}
                      </th>
                    ))}
                    <th className="px-2.5 py-2.5 !text-center font-bold text-xs uppercase tracking-wider text-[var(--text-primary)] border-l border-[var(--border)]">
                      Total
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {yearRows.map(({ sf, y, cellsBySlot }) => {
                    const rowTitle = `Slipped from ${y} (${sf.count} deals · ${acvM(sf.acv)})`
                    const diffCloseYr = distinctCloseYears.length > 1 ? (sf.close_year || sf.expected_close_year || slippageSec.next_year) : null

                    return (
                      <tr key={y} data-slipped-year={y} className="group">
                        <td
                          onClick={() =>
                            onDealsClick(rowTitle, {
                              kind: 'slipped_from_year',
                              start_year: y,
                              expiry_year: sf.expiry_year,
                            })
                          }
                          className="px-3.5 py-3.5 text-left border-r border-[var(--border)] bg-[var(--bg-secondary)]/30 hover:bg-[var(--bg-secondary)]/70 cursor-pointer transition-colors"
                          title={rowTitle}
                        >
                          <div className="flex items-baseline gap-2">
                            <span className="text-sm sm:text-base font-extrabold text-[var(--text-primary)] group-hover:underline">
                              {y}
                            </span>
                            {diffCloseYr && (
                              <span className="text-xs text-[var(--text-muted)]">→ {diffCloseYr}</span>
                            )}
                          </div>
                          <div className="text-xs font-medium text-[var(--text-muted)] tabular-nums mt-0.5">
                            {acvM(sf.acv)} · {sf.count} {sf.count === 1 ? 'deal' : 'deals'}
                          </div>
                        </td>

                        {quarterCols.map((col) => {
                          const cell = cellsBySlot[col.key]
                          if (!cell) {
                            return (
                              <td
                                key={col.key}
                                className="px-2.5 py-3.5 text-center text-[var(--text-muted)] opacity-50"
                              >
                                —
                              </td>
                            )
                          }
                          const ratio = maxCellAcv > 0 ? Math.min(1, Math.abs(cell.acv || 0) / maxCellAcv) : 0
                          const alpha = 0.12 + ratio * 0.44
                          const qTitle = `Slipped from ${cell.label || cell.quarter} (${cell.count} ${cell.count === 1 ? 'deal' : 'deals'} · ${acvM(cell.acv)})`

                          return (
                            <td
                              key={col.key}
                              data-quarter-slot={col.key}
                              data-quarter={cell.quarter}
                              data-acv={cell.acv || 0}
                              data-count={cell.count || 0}
                              onClick={() =>
                                onDealsClick(qTitle, {
                                  kind: 'slipped_from_year',
                                  start_year: y,
                                  expiry_year: sf.expiry_year,
                                  start_quarter: cell.quarter,
                                })
                              }
                              style={{ backgroundColor: `rgba(245, 158, 11, ${alpha.toFixed(3)})` }}
                              className="px-2.5 py-3.5 text-center cursor-pointer transition-all hover:ring-2 hover:ring-amber-500 hover:z-10 relative tabular-nums"
                              title={qTitle}
                            >
                              <div className="text-sm font-extrabold text-[var(--text-primary)]">
                                {acvM(cell.acv)}
                              </div>
                              <div className="text-xs font-semibold text-amber-800 dark:text-amber-300 mt-0.5">
                                {cell.count} {cell.count === 1 ? 'deal' : 'deals'}
                              </div>
                            </td>
                          )
                        })}

                        <td
                          data-year-total-acv={sf.acv || 0}
                          data-year-total-count={sf.count || 0}
                          onClick={() =>
                            onDealsClick(rowTitle, {
                              kind: 'slipped_from_year',
                              start_year: y,
                              expiry_year: sf.expiry_year,
                            })
                          }
                          className="px-2.5 py-3.5 text-center border-l border-[var(--border)] bg-[var(--bg-secondary)]/40 hover:bg-[var(--bg-secondary)] cursor-pointer transition-colors tabular-nums"
                          title={rowTitle}
                        >
                          <div className="text-sm font-extrabold text-[var(--text-primary)]">
                            {acvM(sf.acv)}
                          </div>
                          <div className="text-xs font-semibold text-[var(--text-muted)] mt-0.5">
                            {sf.count} {sf.count === 1 ? 'deal' : 'deals'}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
                <tfoot className="bg-[var(--bg-secondary)] border-t-2 border-[var(--border)] font-bold">
                  <tr>
                    <td className="px-3.5 py-3 text-left text-[var(--text-primary)] border-r border-[var(--border)]">
                      Total
                    </td>
                    {quarterCols.map((col) => {
                      const colTot = quarterTotals[col.key] || { acv: 0, count: 0 }
                      return (
                        <td
                          key={col.key}
                          data-quarter-total-acv={colTot.acv}
                          data-quarter-total-count={colTot.count}
                          className="px-2.5 py-3 text-center tabular-nums"
                        >
                          <div className="text-sm font-extrabold text-[var(--text-primary)]">
                            {acvM(colTot.acv)}
                          </div>
                          <div className="text-xs font-semibold text-[var(--text-muted)] mt-0.5">
                            {colTot.count} {colTot.count === 1 ? 'deal' : 'deals'}
                          </div>
                        </td>
                      )
                    })}
                    <td
                      data-grand-total-acv={grandTotalAcv}
                      data-grand-total-count={grandTotalCount}
                      onClick={() =>
                        onDealsClick(
                          `Slippage Total (${grandTotalCount} ${grandTotalCount === 1 ? 'deal' : 'deals'} · ${acvM(grandTotalAcv)})`,
                          { kind: 'slippage' }
                        )
                      }
                      className="px-2.5 py-3 text-center border-l border-[var(--border)] cursor-pointer hover:bg-amber-500/10 transition-colors tabular-nums"
                      title={`Total Slippage: ${acvM(grandTotalAcv)} · ${grandTotalCount} deals`}
                    >
                      <div className="text-sm font-extrabold text-amber-700 dark:text-amber-300">
                        {acvM(grandTotalAcv)}
                      </div>
                      <div className="text-xs font-semibold text-[var(--text-muted)] mt-0.5">
                        {grandTotalCount} {grandTotalCount === 1 ? 'deal' : 'deals'}
                      </div>
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </div>
        )
      })()}
    </div>
  )
}

