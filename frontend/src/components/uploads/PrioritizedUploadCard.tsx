import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { useDropzone } from 'react-dropzone'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  FileCheck2,
  FileSpreadsheet,
  RefreshCw,
  Star,
  Upload as UploadIcon,
  XCircle,
} from 'lucide-react'
import {
  commitPrioritizedUpload,
  getPrioritizedHistory,
  previewPrioritizedUpload,
  PrioritizedPreviewResult,
  PrioritizedUploadRecord,
} from '@/api/client'
import { formatCurrency, formatNumber } from '@/utils/format'
import { showToast } from '@/components/ui/Toast'

interface PrioritizedUploadCardProps {
  defaultSnapshotDate?: string
  isAdmin: boolean
}

export const PrioritizedUploadCard: React.FC<PrioritizedUploadCardProps> = ({
  defaultSnapshotDate,
  isAdmin,
}) => {
  const queryClient = useQueryClient()
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [snapshotDate, setSnapshotDate] = useState<string>(defaultSnapshotDate || '')
  const [preview, setPreview] = useState<PrioritizedPreviewResult | null>(null)
  const [isValidating, setIsValidating] = useState(false)
  const [isCommitting, setIsCommitting] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  useEffect(() => {
    if (defaultSnapshotDate && !snapshotDate) {
      setSnapshotDate(defaultSnapshotDate)
    }
  }, [defaultSnapshotDate, snapshotDate])

  const { data: history = [], isLoading: historyLoading } = useQuery<PrioritizedUploadRecord[]>({
    queryKey: ['prioritized-history'],
    queryFn: () => getPrioritizedHistory(25),
    staleTime: 60_000,
  })

  const latestActivePeriod = useMemo(() => {
    const active = history.find((h) => h.is_active && h.period_label) || history.find((h) => h.period_label)
    return active?.period_label || ''
  }, [history])

  const cardTitle = latestActivePeriod ? `Prioritized file (${latestActivePeriod})` : 'Prioritized file'

  const onDrop = useCallback((acceptedFiles: File[]) => {
    if (acceptedFiles.length === 0) return
    setSelectedFile(acceptedFiles[0])
    setPreview(null)
    setErrorMsg(null)
  }, [])

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    multiple: false,
    disabled: !isAdmin,
    accept: {
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
      'application/vnd.ms-excel.sheet.macroEnabled.12': ['.xlsm'],
    },
  })

  const handlePreview = async () => {
    if (!selectedFile) return
    setIsValidating(true)
    setErrorMsg(null)
    try {
      const res = await previewPrioritizedUpload(selectedFile, snapshotDate || undefined)
      setPreview(res)
      if (!snapshotDate && res.snapshot_date) {
        setSnapshotDate(res.snapshot_date)
      }
      if (res.reconcile_mismatch_count > 0) {
        showToast.warning(
          'Reconciliation noticed differences',
          `${res.reconcile_mismatch_count} row(s) differ from Excel cached Summary values. Review below before confirming.`
        )
      } else {
        showToast.success('Prioritized file validated', `${res.summary_row_count} summary rows and ${formatNumber(res.total_membership_rows)} deal rows parsed cleanly.`)
      }
    } catch (err: any) {
      const msg = err?.response?.data?.detail || err?.message || 'Failed to parse Prioritized Excel file'
      setErrorMsg(msg)
      showToast.error('Preview failed', msg)
    } finally {
      setIsValidating(false)
    }
  }

  const handleCommit = async () => {
    if (!selectedFile || !preview) return
    setIsCommitting(true)
    setErrorMsg(null)
    try {
      const saved = await commitPrioritizedUpload(selectedFile, snapshotDate || preview.snapshot_date)
      showToast.success(
        'Prioritized file saved',
        `${saved.file_name} (${saved.period_label || saved.snapshot_date}) is now active.`
      )
      setSelectedFile(null)
      setPreview(null)
      await queryClient.invalidateQueries({ queryKey: ['prioritized-history'] })
      await queryClient.invalidateQueries({ queryKey: ['prioritized-summary'] })
    } catch (err: any) {
      const msg = err?.response?.data?.detail || err?.message || 'Commit failed'
      setErrorMsg(msg)
      showToast.error('Upload failed', msg)
    } finally {
      setIsCommitting(false)
    }
  }

  return (
    <section id="uploads-prioritized" className="space-y-4 scroll-mt-24">
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-black uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-2">
          <Star className="w-4 h-4 text-amber-500" />
          {cardTitle}
        </h2>
        <span className="text-[11px] text-[var(--text-muted)]">
          Combined workbook with Summary formulas &amp; regional tab memberships
        </span>
      </div>

      <div className="card p-6 bg-[var(--bg-card)] border border-[var(--border)] rounded-md shadow-sm space-y-5">
        {isAdmin && (
          <>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
              <div className="md:col-span-2">
                <div
                  {...getRootProps()}
                  className={`border-2 border-dashed rounded-md p-5 text-center transition-colors cursor-pointer ${
                    isDragActive
                      ? 'border-teal-500 bg-teal-500/10'
                      : 'border-[var(--border)] hover:border-teal-500/50 bg-[var(--bg-secondary)]/40'
                  }`}
                >
                  <input {...getInputProps()} />
                  <div className="flex flex-col items-center gap-1.5">
                    <FileSpreadsheet className="w-7 h-7 text-teal-600 dark:text-teal-400" />
                    {selectedFile ? (
                      <>
                        <p className="text-xs font-bold text-[var(--text-primary)]">{selectedFile.name}</p>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          {(selectedFile.size / 1024).toFixed(1)} KB — Drop another .xlsx or click to replace
                        </p>
                      </>
                    ) : (
                      <>
                        <p className="text-xs font-semibold text-[var(--text-primary)]">
                          Drag and drop the combined Prioritized Excel file here, or click to browse
                        </p>
                        <p className="text-[11px] text-[var(--text-muted)]">
                          Supports .xlsx / .xlsm (Summary + referenced tabs)
                        </p>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="space-y-2.5">
                <label className="block text-xs font-bold text-[var(--text-secondary)]">
                  <span className="inline-flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-teal-500" />
                    Data Date
                  </span>
                  <input
                    type="date"
                    value={snapshotDate}
                    onChange={(e) => {
                      setSnapshotDate(e.target.value)
                      setPreview(null)
                    }}
                    className="mt-1.5 w-full px-3 py-2 rounded-sm border border-[var(--border)] bg-[var(--bg-primary)] text-xs font-medium text-[var(--text-primary)]"
                  />
                </label>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!selectedFile || isValidating || isCommitting}
                    onClick={handlePreview}
                    className="flex-1 h-9 px-3 rounded-sm bg-[#0F2C59] hover:bg-[#163a70] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    {isValidating ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        Validating...
                      </>
                    ) : (
                      <>
                        <FileCheck2 className="w-3.5 h-3.5" />
                        Preview &amp; Reconcile
                      </>
                    )}
                  </button>

                  {preview && (
                    <button
                      type="button"
                      disabled={isCommitting || isValidating}
                      onClick={handleCommit}
                      className="flex-1 h-9 px-3 rounded-sm bg-teal-600 hover:bg-teal-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                    >
                      {isCommitting ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          Saving...
                        </>
                      ) : (
                        <>
                          <UploadIcon className="w-3.5 h-3.5" />
                          Confirm Upload
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            </div>

            {errorMsg && (
              <div className="p-3 rounded-sm bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
                <XCircle className="w-4 h-4 flex-shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            {preview && (
              <div className="space-y-3 border border-[var(--border)] rounded-md p-4 bg-[var(--bg-secondary)]/30">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-bold text-[var(--text-primary)]">
                      Preview: {preview.file_name}
                    </span>
                    {preview.period_label && (
                      <span className="px-2 py-0.5 rounded bg-teal-500/15 text-teal-700 dark:text-teal-300 font-bold text-[11px]">
                        {preview.period_label}
                      </span>
                    )}
                    <span className="text-[var(--text-muted)]">
                      Data date: <strong>{preview.snapshot_date}</strong> · {preview.referenced_tabs.length} referenced tabs ·{' '}
                      {formatNumber(preview.total_membership_rows)} stored rows · Regions: {preview.regions.join(', ')}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 text-xs">
                    {!preview.has_cached_values ? (
                      <span className="px-2.5 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold">
                        Cached Summary values empty — comparison skipped
                      </span>
                    ) : (
                      <>
                        <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 font-bold">
                          {preview.reconcile_match_count} Matched
                        </span>
                        {preview.reconcile_mismatch_count > 0 && (
                          <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-bold">
                            {preview.reconcile_mismatch_count} Warning{preview.reconcile_mismatch_count > 1 ? 's' : ''}
                          </span>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {preview.will_replace_existing && (
                  <div className="p-2.5 rounded-sm bg-amber-500/10 border border-amber-500/25 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 flex-shrink-0 text-amber-500" />
                    <span>
                      Confirming will replace the current active Prioritized file for {preview.snapshot_date} (
                      <strong>{preview.existing_file_name}</strong>), keeping the previous upload in history.
                    </span>
                  </div>
                )}

                <div className="max-h-72 overflow-y-auto rounded-sm border border-[var(--border)] bg-[var(--bg-card)]">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-[var(--bg-secondary)] text-[var(--text-muted)] font-bold uppercase text-[10px] sticky top-0 border-b border-[var(--border)]">
                      <tr>
                        <th className="py-2 px-3">Status</th>
                        <th className="py-2 px-3">Block</th>
                        <th className="py-2 px-3">Row</th>
                        <th className="py-2 px-3 text-right">Cached Count / ACV</th>
                        <th className="py-2 px-3 text-right">Recomputed Count / ACV</th>
                        <th className="py-2 px-3 text-right">Diff</th>
                        <th className="py-2 px-3">Note</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)]">
                      {preview.reconcile_checks.map((chk, i) => {
                        const isTotalWarning = chk.status === 'mismatch' && chk.is_total
                        return (
                        <tr
                          key={`${chk.block_title}-${chk.row_label}-${i}`}
                          className={
                            isTotalWarning
                              ? 'bg-amber-500/10'
                              : chk.status === 'mismatch'
                              ? 'bg-rose-500/10 font-semibold'
                              : ''
                          }
                        >
                          <td className="py-1.5 px-3">
                            {chk.status === 'match' && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-600 dark:text-emerald-400">
                                <CheckCircle2 className="w-3 h-3" /> MATCH
                              </span>
                            )}
                            {chk.status === 'mismatch' && (
                              <span
                                className={`inline-flex items-center gap-1 text-[10px] font-bold ${
                                  isTotalWarning
                                    ? 'text-amber-700 dark:text-amber-300'
                                    : 'text-rose-600 dark:text-rose-400'
                                }`}
                              >
                                <AlertTriangle className="w-3 h-3" /> {isTotalWarning ? 'WARNING' : 'MISMATCH'}
                              </span>
                            )}
                            {chk.status === 'skipped' && (
                              <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400">SKIPPED</span>
                            )}
                          </td>
                          <td className="py-1.5 px-3 text-[var(--text-secondary)]">{chk.block_title}</td>
                          <td className="py-1.5 px-3 text-[var(--text-primary)]">{chk.row_label}</td>
                          <td className="py-1.5 px-3 text-right font-mono tabular-nums">
                            {chk.cached_count ?? '—'} / {chk.cached_value != null ? formatCurrency(chk.cached_value) : '—'}
                          </td>
                          <td className="py-1.5 px-3 text-right font-mono tabular-nums">
                            {chk.recomputed_count} / {formatCurrency(chk.recomputed_value)}
                          </td>
                          <td className="py-1.5 px-3 text-right font-mono tabular-nums">
                            {chk.diff_count !== 0 || Math.abs(chk.diff_value) > 0.005
                              ? `${chk.diff_count >= 0 ? '+' : ''}${chk.diff_count} / ${formatCurrency(chk.diff_value)}`
                              : '—'}
                          </td>
                          <td className="py-1.5 px-3 text-[11px] text-[var(--text-muted)]">{chk.note || '—'}</td>
                        </tr>
                      )})}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}

        {/* History table */}
        <div className="space-y-2">
          <h3 className="text-xs font-bold text-[var(--text-secondary)] flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-teal-500" />
            Prioritized Upload History
          </h3>
          {historyLoading ? (
            <div className="text-xs text-[var(--text-muted)] py-4">Loading upload history...</div>
          ) : history.length === 0 ? (
            <div className="text-xs text-[var(--text-muted)] py-3 border border-dashed border-[var(--border)] rounded-sm text-center">
              No Prioritized files uploaded yet.
            </div>
          ) : (
            <div className="overflow-x-auto rounded-sm border border-[var(--border)]">
              <table className="w-full text-xs text-left">
                <thead className="bg-[var(--bg-secondary)] text-[var(--text-muted)] font-bold uppercase text-[10px] border-b border-[var(--border)]">
                  <tr>
                    <th className="py-2 px-3">Data Date</th>
                    <th className="py-2 px-3">Period</th>
                    <th className="py-2 px-3">File Name</th>
                    <th className="py-2 px-3 text-right">Rows</th>
                    <th className="py-2 px-3">Reconciliation</th>
                    <th className="py-2 px-3">Uploaded By</th>
                    <th className="py-2 px-3">Uploaded At</th>
                    <th className="py-2 px-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {history.map((item) => (
                    <tr key={item.id} className={item.is_active ? 'bg-teal-500/5' : ''}>
                      <td className="py-2 px-3 font-mono font-semibold text-[var(--text-primary)]">{item.snapshot_date}</td>
                      <td className="py-2 px-3 text-[var(--text-secondary)]">{item.period_label || '—'}</td>
                      <td className="py-2 px-3 font-medium text-[var(--text-primary)]">{item.file_name}</td>
                      <td className="py-2 px-3 text-right font-mono tabular-nums">{formatNumber(item.row_count)}</td>
                      <td className="py-2 px-3">
                        {!item.has_cached_values ? (
                          <span className="text-[11px] text-amber-600 dark:text-amber-400">Cache skipped</span>
                        ) : item.reconcile_mismatch_count === 0 ? (
                          <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                            {item.reconcile_match_count} matched
                          </span>
                        ) : (
                          <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                            {item.reconcile_match_count} ok / {item.reconcile_mismatch_count} diff
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-[var(--text-secondary)]">{item.uploaded_by}</td>
                      <td className="py-2 px-3 text-[11px] text-[var(--text-muted)]">
                        {item.uploaded_at ? new Date(item.uploaded_at).toLocaleString() : '—'}
                      </td>
                      <td className="py-2 px-3">
                        {item.is_active ? (
                          <span className="px-2 py-0.5 rounded bg-teal-500/15 text-teal-700 dark:text-teal-300 text-[10px] font-bold">
                            Active
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded bg-[var(--bg-secondary)] text-[var(--text-muted)] text-[10px] font-semibold">
                            Superseded
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
export default PrioritizedUploadCard
