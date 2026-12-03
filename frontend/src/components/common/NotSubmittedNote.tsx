import React, { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Pencil, X, Save, History, Info } from 'lucide-react'
import {
  getNotSubmittedNotice,
  updateNotSubmittedNotice,
  getNotSubmittedNoticeLogs,
  NotSubmittedNotice,
} from '@/api/client'
import { useAppStore } from '@/store/appStore'
import { useAuthStore } from '@/store/authStore'
import { formatACV, formatDate } from '@/utils/format'
import showToast from '@/components/ui/Toast'

export function useNotSubmittedNotice() {
  return useQuery<NotSubmittedNotice>({
    queryKey: ['not-submitted-notice'],
    queryFn: getNotSubmittedNotice,
    staleTime: 30_000,
  })
}

export function buildNoticePreview(
  count: number,
  acvAmount: number,
  customText: string,
  websiteCount = 0,
  websiteAcv = 0,
): string {
  const cleanCount = Math.max(0, Math.round(Number(count) || 0))
  const cleanAcv = Math.max(0, Number(acvAmount) || 0)
  const dealsPhrase = `${cleanCount.toLocaleString('en-US')} ${cleanCount === 1 ? 'deal' : 'deals'}`
  const amountPhrase = formatACV(cleanAcv)

  const cleanWebCount = Math.max(0, Math.round(Number(websiteCount) || 0))
  const cleanWebAcv = Math.max(0, Number(websiteAcv) || 0)
  const webDealsPhrase = `${cleanWebCount.toLocaleString('en-US')} ${cleanWebCount === 1 ? 'deal' : 'deals'}`
  const webAmountPhrase = formatACV(cleanWebAcv)

  const trimmed = (customText || '').trim()
  if (trimmed) {
    const rendered = trimmed
      .replace(/\{admin_deals\}/g, dealsPhrase)
      .replace(/\{admin_count\}/g, cleanCount.toLocaleString('en-US'))
      .replace(/\{admin_amount\}/g, amountPhrase)
      .replace(/\{website_deals\}/g, webDealsPhrase)
      .replace(/\{website_count\}/g, cleanWebCount.toLocaleString('en-US'))
      .replace(/\{website_amount\}/g, webAmountPhrase)
      .replace(/\{deals\}/g, dealsPhrase)
      .replace(/\{count\}/g, cleanCount.toLocaleString('en-US'))
      .replace(/\{amount\}/g, amountPhrase)
      .replace(/\{acv\}/g, amountPhrase)
      .trim()
    return rendered.startsWith('*') ? rendered : `* ${rendered}`
  }
  return `* Note: ${amountPhrase} (${dealsPhrase}) out of ${webAmountPhrase} (${webDealsPhrase}) have already been shared with customers and are pending SFDC upload.`
}

interface NotSubmittedNoticeModalProps {
  open: boolean
  onClose: () => void
  websiteCount?: number
  websiteAcv?: number
}

export function NotSubmittedNoticeModal({ open, onClose, websiteCount, websiteAcv }: NotSubmittedNoticeModalProps) {
  const queryClient = useQueryClient()
  const { data: notice } = useNotSubmittedNotice()
  const { data: logsData } = useQuery({
    queryKey: ['not-submitted-notice-logs'],
    queryFn: () => getNotSubmittedNoticeLogs(20),
    enabled: open,
  })

  const [enabled, setEnabled] = useState(false)
  const [count, setCount] = useState('0')
  const [acvAmount, setAcvAmount] = useState('0')
  const [customText, setCustomText] = useState('')
  const [showLogs, setShowLogs] = useState(false)

  useEffect(() => {
    if (open && notice) {
      setEnabled(Boolean(notice.enabled))
      setCount(String(notice.count ?? 0))
      setAcvAmount(String(notice.acv_amount ?? 0))
      setCustomText(notice.custom_text || '')
    }
  }, [open, notice])

  const saveMutation = useMutation({
    mutationFn: updateNotSubmittedNotice,
    onSuccess: (updated) => {
      queryClient.setQueryData(['not-submitted-notice'], updated)
      queryClient.invalidateQueries({ queryKey: ['not-submitted-notice'] })
      queryClient.invalidateQueries({ queryKey: ['not-submitted-notice-logs'] })
      queryClient.invalidateQueries({ queryKey: ['system-settings'] })
      showToast.success(
        updated.enabled ? 'Not Submitted notice updated & enabled' : 'Not Submitted notice disabled',
      )
      onClose()
    },
    onError: (err: any) => {
      showToast.error('Save Failed', err?.response?.data?.detail || 'Could not save notice.')
    },
  })

  if (!open || typeof document === 'undefined') return null

  const numericCount = Math.max(0, parseInt(count || '0', 10) || 0)
  const numericAcv = Math.max(0, parseFloat(acvAmount || '0') || 0)
  const preview = buildNoticePreview(
    numericCount,
    numericAcv,
    customText,
    websiteCount ?? notice?.website_count ?? 0,
    websiteAcv ?? notice?.website_acv ?? 0,
  )

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    saveMutation.mutate({
      enabled,
      count: numericCount,
      acv_amount: numericAcv,
      custom_text: customText.trim(),
    })
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[1000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs"
      onClick={(e) => {
        e.stopPropagation()
        onClose()
      }}
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3.5 border-b border-[var(--border)] bg-[var(--bg-secondary)]/50 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-500" />
            <h3 className="text-sm font-bold text-[var(--text-primary)]">
              Not Submitted SFDC Pending Notice (Admin)
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 text-xs">
          <div className="flex items-center justify-between p-3 rounded-xl bg-[var(--bg-secondary)]/60 border border-[var(--border)]">
            <div>
              <span className="font-bold text-[var(--text-primary)] block">Display Notice Across Portal &amp; Exports</span>
              <span className="text-[11px] text-[var(--text-muted)]">
                Visible to all viewers wherever Not Submitted approval status appears.
              </span>
            </div>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="w-4 h-4 accent-amber-500 cursor-pointer"
              />
              <span className={`font-bold ${enabled ? 'text-emerald-600 dark:text-emerald-400' : 'text-[var(--text-muted)]'}`}>
                {enabled ? 'Enabled' : 'Disabled'}
              </span>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block font-semibold text-[var(--text-primary)] mb-1">
                Actual Not Submitted Count
              </label>
              <input
                type="number"
                min={0}
                step={1}
                value={count}
                onChange={(e) => setCount(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] text-[var(--text-primary)] font-mono outline-none focus:border-amber-500"
                required
              />
            </div>
            <div>
              <label className="block font-semibold text-[var(--text-primary)] mb-1">
                Actual ACV Amount (USD)
              </label>
              <input
                type="number"
                min={0}
                step="any"
                value={acvAmount}
                onChange={(e) => setAcvAmount(e.target.value)}
                className="w-full h-9 px-3 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] text-[var(--text-primary)] font-mono outline-none focus:border-amber-500"
                required
              />
            </div>
          </div>

          <div>
            <label className="block font-semibold text-[var(--text-primary)] mb-1">
              Optional Custom Line <span className="font-normal text-[var(--text-muted)]">(leave blank for standard wording; supports {'{deals}'}, {'{amount}'}, {'{website_deals}'}, {'{website_amount}'})</span>
            </label>
            <input
              type="text"
              maxLength={400}
              value={customText}
              onChange={(e) => setCustomText(e.target.value)}
              placeholder="* Note: {amount} ({deals}) out of {website_amount} ({website_deals}) have already been shared with customers and are pending SFDC upload."
              className="w-full h-9 px-3 rounded-lg border border-[var(--border)] bg-[var(--bg-secondary)] text-[var(--text-primary)] outline-none focus:border-amber-500"
            />
          </div>

          <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-amber-900 dark:text-amber-200">
            <span className="text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400 block mb-0.5">
              Live Preview
            </span>
            <p className="text-xs font-semibold">{preview}</p>
          </div>

          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              onClick={() => setShowLogs((v) => !v)}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
            >
              <History className="w-3.5 h-3.5" />
              <span>{showLogs ? 'Hide Change Log' : `Change Log (${logsData?.logs?.length ?? 0})`}</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-secondary)] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saveMutation.isPending}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#12284C] text-white font-semibold hover:bg-[#1a386b] disabled:opacity-50 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{saveMutation.isPending ? 'Saving...' : 'Save Notice'}</span>
              </button>
            </div>
          </div>

          {showLogs && (
            <div className="max-h-40 overflow-y-auto border-t border-[var(--border)] pt-2.5 space-y-1.5">
              {(logsData?.logs || []).length === 0 ? (
                <p className="text-[11px] text-[var(--text-muted)]">No changes recorded yet.</p>
              ) : (
                logsData!.logs.map((entry) => (
                  <div key={entry.id} className="text-[11px] p-2 rounded bg-[var(--bg-secondary)]/60 border border-[var(--border)]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--text-primary)] capitalize">{entry.action}</span>
                      <span className="text-[10px] text-[var(--text-muted)] font-mono">
                        {entry.timestamp ? formatDate(entry.timestamp) : ''} · {entry.actor_email}
                      </span>
                    </div>
                    {entry.formatted_text && (
                      <div className="text-[var(--text-secondary)] truncate mt-0.5">{entry.formatted_text}</div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </form>
      </div>
    </div>,
    document.body,
  )
}

interface NotSubmittedNoteProps {
  variant?: 'banner' | 'inline' | 'tile'
  printStyle?: boolean
  showAdminWhenDisabled?: boolean
  websiteCount?: number
  websiteAcv?: number
  className?: string
}

export default function NotSubmittedNote({
  variant = 'banner',
  printStyle = false,
  showAdminWhenDisabled = false,
  websiteCount,
  websiteAcv,
  className = '',
}: NotSubmittedNoteProps) {
  const { isAdmin } = useAppStore()
  const { currentUser } = useAuthStore()
  const { data: notice } = useNotSubmittedNotice()
  const [modalOpen, setModalOpen] = useState(false)

  // Portfolio-wide Not Submitted notice must never be shown to KAM users
  if (currentUser?.role === 'kam') return null

  const isEnabled = Boolean(notice?.enabled && notice?.active_text)

  if (!isEnabled) {
    /* Commented out "Add Not Submitted Note" link row so disabled/empty note reserves zero space;
       admins can add or edit the notice from Settings or the title-line pencil icon (NotSubmittedNoteEditIcon).
    if (!isAdmin || !showAdminWhenDisabled) return null
    return (
      <>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            setModalOpen(true)
          }}
          className={`inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400 hover:underline cursor-pointer no-print ${className}`}
          title="Configure daily Not Submitted SFDC pending notice (Admin only)"
        >
          <Pencil className="w-3 h-3" />
          <span>Add Not Submitted Note</span>
        </button>
        <NotSubmittedNoticeModal open={modalOpen} onClose={() => setModalOpen(false)} websiteCount={websiteCount} websiteAcv={websiteAcv} />
      </>
    )
    */
    void showAdminWhenDisabled
    return null
  }

  const resolvedWebsiteCount = websiteCount ?? notice?.website_count
  const resolvedWebsiteAcv = websiteAcv ?? notice?.website_acv
  const text = (resolvedWebsiteCount !== undefined || resolvedWebsiteAcv !== undefined)
    ? buildNoticePreview(
        notice!.count,
        notice!.acv_amount,
        notice!.custom_text || '',
        resolvedWebsiteCount ?? 0,
        resolvedWebsiteAcv ?? 0,
      )
    : notice!.active_text!
  const editButton = isAdmin ? (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        setModalOpen(true)
      }}
      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold text-amber-800 dark:text-amber-300 hover:bg-amber-500/20 shrink-0 cursor-pointer no-print"
      title="Edit daily Not Submitted notice (Admin only)"
    >
      <Pencil className="w-3 h-3" />
      <span>Edit</span>
    </button>
  ) : null

  if (variant === 'inline') {
    return (
      <>
        <div
          className={`flex items-center justify-between gap-2 px-2.5 py-1 rounded-md bg-amber-500/12 border border-amber-500/35 text-amber-900 dark:text-amber-200 text-xs font-semibold ${className}`}
          title={text}
        >
          <span className="truncate">{text}</span>
          {editButton}
        </div>
        <NotSubmittedNoticeModal open={modalOpen} onClose={() => setModalOpen(false)} websiteCount={websiteCount} websiteAcv={websiteAcv} />
      </>
    )
  }

  if (variant === 'tile') {
    return (
      <>
        {/* Previous SFDC Pending Note heading + icon layout commented out:
        <div
          className={`w-full px-2.5 py-2 rounded-md bg-amber-500/12 border border-amber-500/35 text-amber-900 dark:text-amber-200 text-xs font-medium flex flex-col gap-1 ${className}`}
        >
          <div className="flex items-center justify-between gap-2 w-full">
            <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
              <Info className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>SFDC Pending Note</span>
            </span>
            {editButton}
          </div>
          <div className="w-full max-h-[3.75rem] overflow-y-auto pr-1 text-xs leading-snug whitespace-normal break-words">
            {text}
          </div>
        </div> */}
        <div
          className={`w-full px-2 py-1 rounded-md bg-amber-500/12 border border-amber-500/35 text-amber-900 dark:text-amber-200 text-xs font-medium flex items-start justify-between gap-2 leading-snug ${className}`}
        >
          {/* Clamped max-h-[3.75rem] overflow-y-auto removed so full SFDC note text renders without scrollbar:
          <div className="min-w-0 flex-1 max-h-[3.75rem] overflow-y-auto whitespace-normal break-words"> */}
          <div className="min-w-0 flex-1 whitespace-normal break-words">
            {text}
          </div>
          {editButton}
        </div>
        <NotSubmittedNoticeModal open={modalOpen} onClose={() => setModalOpen(false)} websiteCount={websiteCount} websiteAcv={websiteAcv} />
      </>
    )
  }

  const bannerColors = printStyle
    ? 'bg-amber-50 border-amber-300 text-amber-950'
    : 'bg-amber-500/10 border-amber-500/35 text-amber-900 dark:text-amber-200'

  return (
    <>
      {/* Previous SFDC Pending Note heading + icon layout commented out:
      <div
        className={`w-full px-3 py-2 rounded-md border text-xs font-medium flex flex-col gap-1 ${bannerColors} ${className}`}
      >
        <div className="flex items-center justify-between gap-2 w-full">
          <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
            <Info className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
            <span>SFDC Pending Note</span>
          </span>
          {editButton}
        </div>
        <div className="w-full max-h-[3.75rem] overflow-y-auto pr-1 text-xs leading-snug whitespace-normal break-words">
          {text}
        </div>
      </div> */}
      <div
        className={`w-full px-2.5 py-1.5 rounded-md border text-xs font-medium flex items-start justify-between gap-2 leading-snug ${bannerColors} ${className}`}
      >
        {/* Clamped max-h-[3.75rem] overflow-y-auto removed so full SFDC note text renders without scrollbar:
        <div className="min-w-0 flex-1 max-h-[3.75rem] overflow-y-auto whitespace-normal break-words"> */}
        <div className="min-w-0 flex-1 whitespace-normal break-words">
          {text}
        </div>
        {editButton}
      </div>
      <NotSubmittedNoticeModal open={modalOpen} onClose={() => setModalOpen(false)} websiteCount={websiteCount} websiteAcv={websiteAcv} />
    </>
  )
}

interface NotSubmittedNoteEditIconProps {
  websiteCount?: number
  websiteAcv?: number
  className?: string
}

export function NotSubmittedNoteEditIcon({
  websiteCount,
  websiteAcv,
  className = '',
}: NotSubmittedNoteEditIconProps) {
  const { isAdmin } = useAppStore()
  const { currentUser } = useAuthStore()
  const [modalOpen, setModalOpen] = useState(false)

  // Admin-only control; hidden for KAM and read-only users
  if (!isAdmin || currentUser?.role === 'kam') return null

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          setModalOpen(true)
        }}
        onKeyDown={(e) => e.stopPropagation()}
        className={`inline-flex items-center justify-center p-0.5 rounded text-amber-700 dark:text-amber-400 hover:bg-amber-500/15 transition-colors cursor-pointer no-print shrink-0 ${className}`}
        title="Add or edit daily Not Submitted SFDC pending notice (Admin only)"
        aria-label="Edit Not Submitted SFDC notice"
      >
        <Pencil className="w-3.5 h-3.5" />
      </button>
      <NotSubmittedNoticeModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        websiteCount={websiteCount}
        websiteAcv={websiteAcv}
      />
    </>
  )
}

