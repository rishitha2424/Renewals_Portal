import React, { useState, useEffect } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { ShieldCheck, AlertTriangle, CheckCircle2, Save, Lock, RefreshCw, KeyRound, Info, Monitor, Server, ExternalLink, History } from 'lucide-react'
import { useAppStore } from '@/store/appStore'
import {
  getAdminStatus,
  getSystemSettings,
  updateSystemSetting,
  getSSODiagnostics,
  testSSOConnection,
  SSOAdminDiagnostics,
  updateNotSubmittedNotice,
  getNotSubmittedNoticeLogs,
} from '@/api/client'
import { useNotSubmittedNotice, buildNoticePreview } from '@/components/common/NotSubmittedNote'
import CustomerContactsPanel from '@/components/settings/CustomerContactsPanel'
import { formatDate } from '@/utils/format'
import { showToast } from '@/components/ui/Toast'
import {
  DisplaySizeOption,
  DISPLAY_SIZE_OPTIONS,
  getSavedDisplaySize,
  saveDisplaySize,
  computeScale,
} from '@/config/layoutScale'

export default function Settings() {
  const queryClient = useQueryClient()
  const { isAdmin } = useAppStore()

  // 1. Fetch admin status and security checks
  const { data: adminStatus, isLoading: statusLoading, refetch: refetchStatus } = useQuery({
    queryKey: ['admin-status'],
    queryFn: () => getAdminStatus(),
  })

  // 2. Fetch system settings
  const { data: systemSettings, isLoading: settingsLoading, refetch: refetchSettings } = useQuery({
    queryKey: ['system-settings'],
    queryFn: () => getSystemSettings(),
  })

  // 3. Fetch SSO diagnostics (Admin only)
  const { data: ssoDiag, isLoading: ssoLoading, refetch: refetchSSO } = useQuery<SSOAdminDiagnostics>({
    queryKey: ['admin-sso-diagnostics'],
    queryFn: getSSODiagnostics,
    enabled: isAdmin,
  })

  const [testResult, setTestResult] = useState<{ status: string; detail: string; keys_found?: number } | null>(null)
  const [testingSSO, setTestingSSO] = useState(false)

  // 4. Not Submitted SFDC Pending Notice (Admin-only management card)
  const { data: notSubmittedNotice } = useNotSubmittedNotice()
  const { data: noticeLogsData } = useQuery({
    queryKey: ['not-submitted-notice-logs'],
    queryFn: () => getNotSubmittedNoticeLogs(25),
    enabled: isAdmin,
  })
  const [noticeEnabled, setNoticeEnabled] = useState(false)
  const [noticeCount, setNoticeCount] = useState('0')
  const [noticeAcv, setNoticeAcv] = useState('0')
  const [noticeCustom, setNoticeCustom] = useState('')
  const [showNoticeLogs, setShowNoticeLogs] = useState(false)

  useEffect(() => {
    if (notSubmittedNotice) {
      setNoticeEnabled(Boolean(notSubmittedNotice.enabled))
      setNoticeCount(String(notSubmittedNotice.count ?? 0))
      setNoticeAcv(String(notSubmittedNotice.acv_amount ?? 0))
      setNoticeCustom(notSubmittedNotice.custom_text || '')
    }
  }, [notSubmittedNotice])

  const noticeMutation = useMutation({
    mutationFn: updateNotSubmittedNotice,
    onSuccess: (updated) => {
      queryClient.setQueryData(['not-submitted-notice'], updated)
      queryClient.invalidateQueries({ queryKey: ['not-submitted-notice'] })
      queryClient.invalidateQueries({ queryKey: ['not-submitted-notice-logs'] })
      queryClient.invalidateQueries({ queryKey: ['system-settings'] })
      showToast.success(
        updated.enabled ? 'Not Submitted Notice Enabled' : 'Not Submitted Notice Disabled',
        updated.formatted_text,
      )
    },
    onError: (err: any) => {
      showToast.error('Save Failed', err.response?.data?.detail || 'Could not update notice.')
    },
  })

  const noticeCountNum = Math.max(0, parseInt(noticeCount || '0', 10) || 0)
  const noticeAcvNum = Math.max(0, parseFloat(noticeAcv || '0') || 0)
  const noticePreview = buildNoticePreview(
    noticeCountNum,
    noticeAcvNum,
    noticeCustom,
    notSubmittedNotice?.website_count ?? 0,
    notSubmittedNotice?.website_acv ?? 0,
  )

  const handleSaveNotice = (e: React.FormEvent) => {
    e.preventDefault()
    noticeMutation.mutate({
      enabled: noticeEnabled,
      count: noticeCountNum,
      acv_amount: noticeAcvNum,
      custom_text: noticeCustom.trim(),
    })
  }

  const handleTestSSO = async () => {
    setTestingSSO(true)
    setTestResult(null)
    try {
      const res = await testSSOConnection()
      setTestResult(res)
      if (res.status === 'ok') {
        showToast.success('SSO Connection Verified', res.detail)
      } else {
        showToast.error('SSO Connection Failed', res.detail)
      }
    } catch (err: any) {
      const msg = err.response?.data?.detail || 'Connection test failed'
      setTestResult({ status: 'error', detail: msg })
      showToast.error('SSO Connection Error', msg)
    } finally {
      setTestingSSO(false)
    }
  }

  const [editValues, setEditValues] = useState<Record<string, string>>({})
  const [displaySize, setDisplaySize] = useState<DisplaySizeOption>(getSavedDisplaySize)
  const currentComputedScale = computeScale(typeof window !== 'undefined' ? window.innerWidth : 1920, displaySize)

  const handleDisplaySizeChange = (val: DisplaySizeOption) => {
    setDisplaySize(val)
    saveDisplaySize(val)
    showToast.success('Display size updated', val === 'auto' ? 'Auto (fit to screen)' : val)
  }

  const updateMutation = useMutation({
    mutationFn: ({ key, value }: { key: string; value: string }) =>
      updateSystemSetting(key, value),
    onSuccess: (_, variables) => {
      showToast.success('Setting Saved', `Updated ${variables.key} successfully.`)
      queryClient.invalidateQueries({ queryKey: ['system-settings'] })
    },
    onError: (err: any) => {
      showToast.error('Save Failed', err.response?.data?.detail || 'Could not update setting.')
    },
  })

  const securityChecks = adminStatus?.security_checks || []
  const hasWarnings = securityChecks.some((c: any) => c.status === 'warning')

  const handleSettingChange = (key: string, val: string) => {
    setEditValues((prev) => ({ ...prev, [key]: val }))
  }

  const handleSaveSetting = (key: string) => {
    const val = editValues[key] !== undefined ? editValues[key] : systemSettings?.settings?.[key]?.value
    if (val !== undefined) {
      updateMutation.mutate({ key, value: typeof val === 'object' ? JSON.stringify(val) : String(val) })
    }
  }

  return (
    <div className="w-full max-w-[1400px] mx-auto px-4 py-8 space-y-8">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[var(--border)] pb-5">
        <div>
          <h1 className="text-2xl font-black text-[var(--text-primary)] tracking-tight">System Settings</h1>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            Configure global business rules, security posture, and application defaults.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {isAdmin ? (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 text-xs font-semibold">
              <ShieldCheck className="w-4 h-4" />
              Administrator Mode Active
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-500/10 text-slate-500 border border-slate-500/20 text-xs font-medium">
              <Lock className="w-4 h-4" />
              Read-Only (Sign in as admin to edit)
            </span>
          )}
        </div>
      </div>

      {/* ── SECURITY STATUS CARD (Admin-only) ────────────────────────────── */}
      {isAdmin && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] shadow-xs overflow-hidden">
          <div className="px-5 py-4 border-b border-[var(--border)] bg-[var(--bg-secondary)]/40 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <KeyRound className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <h2 className="text-sm font-bold text-[var(--text-primary)] tracking-tight">Security Status</h2>
              <span
                className={`text-[11px] font-semibold px-2 py-0.5 rounded-sm tabular-nums ${
                  hasWarnings
                    ? 'bg-amber-500/10 text-amber-700 dark:text-amber-400 border border-amber-500/20'
                    : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20'
                }`}
              >
                {hasWarnings
                  ? `${securityChecks.filter((c: any) => c.status === 'warning').length} checks require attention`
                  : 'All security checks passed'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => refetchStatus()}
              className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] inline-flex items-center gap-1"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Re-check
            </button>
          </div>

          <div className="p-5 divide-y divide-[var(--border)]">
            {statusLoading ? (
              <div className="py-6 text-center text-xs text-[var(--text-muted)]">Verifying security configuration...</div>
            ) : securityChecks.length === 0 ? (
              <div className="py-6 text-center text-xs text-[var(--text-muted)]">No security checks available.</div>
            ) : (
              securityChecks.map((check: any) => {
                const isOk = check.status === 'ok'
                return (
                  <div key={check.id} className="py-3.5 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      {isOk ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                      ) : (
                        <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-[var(--text-primary)]">{check.name}</span>
                          <span
                            className={`text-[10px] font-semibold px-1.5 py-0.2 rounded ${
                              isOk
                                ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                                : 'bg-amber-500/15 text-amber-700 dark:text-amber-400'
                            }`}
                          >
                            {isOk ? 'Passing' : 'Action Recommended'}
                          </span>
                        </div>
                        <p className="text-xs text-[var(--text-secondary)] mt-0.5">{check.message}</p>
                        {!isOk && check.fix && (
                          <div className="mt-1 text-[11px] font-medium text-amber-800 dark:text-amber-300 bg-amber-500/10 rounded px-2 py-1 border border-amber-500/20 inline-block">
                            Fix: {check.fix}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </div>
      )}

      {/* ── MICROSOFT SSO STATUS CARD (Admin-only) ────────────────────────── */}
      {isAdmin && ssoDiag && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] shadow-xs overflow-hidden" id="sso-settings">
          <div className="px-5 py-4 border-b border-[var(--border)] bg-[var(--bg-secondary)]/40 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <Server className="w-4 h-4 text-[#00A4EF]" />
              <div>
                <h2 className="text-sm font-bold text-[var(--text-primary)] tracking-tight">
                  Microsoft Entra ID (OIDC / SSO)
                </h2>
                <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                  Single sign-on status, token validation, and redirect configuration.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <span
                className={`text-[11px] font-semibold px-2 py-0.5 rounded-sm uppercase tracking-wider font-mono ${
                  ssoDiag.sso_enabled
                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                    : 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border border-slate-500/20'
                }`}
              >
                {ssoDiag.sso_enabled ? 'Active / Enabled' : 'Disabled (Local Login Only)'}
              </span>
              {ssoDiag.test_mode && (
                <span className="text-[11px] font-semibold px-2 py-0.5 rounded-sm uppercase tracking-wider font-mono bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20">
                  Test Mode (SSO + Password)
                </span>
              )}
              <button
                type="button"
                onClick={handleTestSSO}
                disabled={testingSSO || !ssoDiag.sso_enabled}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#12284C] hover:bg-[#1a386b] text-white disabled:opacity-50 transition cursor-pointer flex items-center gap-1.5 shadow-xs"
              >
                <RefreshCw className={`w-3 h-3 ${testingSSO ? 'animate-spin' : ''}`} />
                <span>{testingSSO ? 'Testing...' : 'Test Connection'}</span>
              </button>
            </div>
          </div>

          <div className="p-5 space-y-4 text-xs">
            {testResult && (
              <div
                className={`p-3 rounded-xl border flex items-start gap-2.5 text-xs ${
                  testResult.status === 'ok'
                    ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-700 dark:text-emerald-300'
                    : 'bg-rose-500/10 border-rose-500/20 text-rose-700 dark:text-rose-400'
                }`}
              >
                {testResult.status === 'ok' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-rose-500 shrink-0 mt-0.5" />
                )}
                <div>
                  <span className="font-bold block">
                    {testResult.status === 'ok' ? 'Discovery & Endpoint Verified' : 'Connection Verification Failed'}
                  </span>
                  <span className="text-[11px] block mt-0.5 leading-relaxed">{testResult.detail}</span>
                  {testResult.keys_found != null && (
                    <span className="text-[10px] font-mono text-[var(--text-muted)] block mt-1">
                      Signing keys discovered: {testResult.keys_found} RS256 keys
                    </span>
                  )}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div className="p-3 rounded-xl bg-[var(--bg-secondary)]/50 border border-[var(--border)]">
                <span className="text-[10px] uppercase font-bold text-[var(--text-muted)] block mb-1">Tenant ID</span>
                <span className="font-mono text-xs text-[var(--text-primary)] font-semibold truncate block">
                  {ssoDiag.tenant_id}
                </span>
              </div>

              <div className="p-3 rounded-xl bg-[var(--bg-secondary)]/50 border border-[var(--border)]">
                <span className="text-[10px] uppercase font-bold text-[var(--text-muted)] block mb-1">Client ID</span>
                <span className="font-mono text-xs text-[var(--text-primary)] font-semibold truncate block">
                  {ssoDiag.client_id}
                </span>
              </div>

              <div className="p-3 rounded-xl bg-[var(--bg-secondary)]/50 border border-[var(--border)]">
                <span className="text-[10px] uppercase font-bold text-[var(--text-muted)] block mb-1">Client Secret</span>
                <div className="flex items-center gap-1.5">
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                      ssoDiag.client_secret_configured
                        ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                        : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                    }`}
                  >
                    {ssoDiag.client_secret_configured ? 'Configured (Masked)' : 'Missing'}
                  </span>
                  {ssoDiag.client_secret_expires && (
                    <span className="text-[10px] text-[var(--text-muted)]">Expires: {ssoDiag.client_secret_expires}</span>
                  )}
                </div>
              </div>

              <div className="p-3 rounded-xl bg-[var(--bg-secondary)]/50 border border-[var(--border)] sm:col-span-2">
                <span className="text-[10px] uppercase font-bold text-[var(--text-muted)] block mb-1">Redirect URI</span>
                <span className="font-mono text-xs text-[var(--text-primary)] break-all block">
                  {ssoDiag.redirect_uri}
                </span>
              </div>

              <div className="p-3 rounded-xl bg-[var(--bg-secondary)]/50 border border-[var(--border)]">
                <span className="text-[10px] uppercase font-bold text-[var(--text-muted)] block mb-1">Allowed Domains</span>
                <span className="text-xs text-[var(--text-primary)] font-medium">
                  {ssoDiag.allowed_domains.length > 0 ? ssoDiag.allowed_domains.join(', ') : 'All corporate domains'}
                </span>
              </div>
            </div>

            <div className="pt-2 flex flex-wrap items-center justify-between gap-3 text-[11px] text-[var(--text-muted)] border-t border-[var(--border)]">
              <div>
                Email claim hierarchy: <strong className="text-[var(--text-primary)]">{ssoDiag.email_claim}</strong>
              </div>
              <div className="flex items-center gap-3">
                <span>
                  Owner break-glass login: <strong className="text-emerald-600">{ssoDiag.local_login_enabled ? 'Enabled' : 'Disabled'}</strong>
                </span>
                <span>•</span>
                <span>
                  User password login: <strong className="text-[var(--text-primary)]">{ssoDiag.password_login_for_users ? 'Enabled (Test Mode)' : 'Disabled (SSO Only)'}</strong>
                </span>
              </div>
            </div>

            {ssoDiag.urls && (
              <div className="p-3.5 rounded-xl bg-[var(--bg-secondary)]/40 border border-[var(--border)] space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10px] uppercase font-bold text-[var(--text-muted)] tracking-wider">
                    Entra ID App Registration URLs &amp; OIDC Spec (Computed from Config)
                  </span>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-[var(--bg-card)] border border-[var(--border)] text-[var(--text-secondary)]">
                    Redirect source: {ssoDiag.urls.redirect_uri_source}
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[11px]">
                  <div>
                    <span className="text-[10px] uppercase font-semibold text-[var(--text-muted)] block">Redirect / Callback URI</span>
                    <span className="font-mono text-[var(--text-primary)] break-all">{ssoDiag.urls.redirect_uri}</span>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase font-semibold text-[var(--text-muted)] block">SSO Login Start URL</span>
                    <span className="font-mono text-[var(--text-primary)] break-all">{ssoDiag.urls.login_start_url}</span>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase font-semibold text-[var(--text-muted)] block">App Logout Route</span>
                    <span className="font-mono text-[var(--text-primary)] break-all">
                      {ssoDiag.urls.app_logout_route} (redirect: {ssoDiag.urls.post_logout_redirect_uri})
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase font-semibold text-[var(--text-muted)] block">Microsoft Front-Channel Logout URI</span>
                    <span className="font-mono text-[var(--text-primary)]">{ssoDiag.urls.front_channel_logout_uri}</span>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase font-semibold text-[var(--text-muted)] block">Client Type &amp; Flow</span>
                    <span className="text-[var(--text-primary)]">{ssoDiag.urls.client_type}</span>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase font-semibold text-[var(--text-muted)] block">Permissions &amp; Claims Read</span>
                    <span className="text-[var(--text-primary)]">
                      Scopes: <span className="font-mono">{ssoDiag.urls.permissions_needed.join(', ')}</span>
                      {!ssoDiag.urls.graph_api_calls && ' (no Graph API calls)'} • Claims:{' '}
                      <span className="font-mono">{ssoDiag.urls.claims_read.join(', ')}</span> (fallback:{' '}
                      <span className="font-mono">{ssoDiag.urls.oid_fallback_claim}</span>)
                    </span>
                  </div>
                </div>
                {ssoDiag.test_mode && (
                  <p className="text-[11px] text-amber-700 dark:text-amber-300 pt-1 border-t border-[var(--border)]">
                    Test mode is active (<span className="font-mono">SSO_PASSWORD_LOGIN_FOR_USERS=true</span>). After validating Microsoft SSO logins, set{' '}
                    <span className="font-mono">SSO_PASSWORD_LOGIN_FOR_USERS=false</span> in <span className="font-mono">.env</span> and restart the backend to enforce SSO-only sign-in for standard users.
                  </p>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── NOT SUBMITTED SFDC PENDING NOTICE (Admin-only) ─────────────────────── */}
      {isAdmin && (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] shadow-xs overflow-hidden" id="not-submitted-notice-settings">
          <div className="px-5 py-4 border-b border-[var(--border)] bg-[var(--bg-secondary)]/40 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-500" />
              <div>
                <h2 className="text-sm font-bold text-[var(--text-primary)] tracking-tight">
                  Not Submitted SFDC Pending Notice
                </h2>
                <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                  Admin-managed daily notice displayed across Overview, Executive Summary, Regions, Approvals, PPTX, and Excel wherever Not Submitted status appears.
                </p>
              </div>
            </div>
            <span
              className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-sm uppercase tracking-wider font-mono ${
                notSubmittedNotice?.enabled
                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                  : 'bg-slate-500/10 text-slate-600 dark:text-slate-400 border border-slate-500/20'
              }`}
            >
              {notSubmittedNotice?.enabled ? 'Visible Across Portal & Exports' : 'Hidden (Disabled)'}
            </span>
          </div>

          <form onSubmit={handleSaveNotice} className="p-5 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3 p-3 rounded-xl bg-[var(--bg-secondary)]/50 border border-[var(--border)]">
              <div>
                <span className="font-bold text-[var(--text-primary)] block">Enable Not Submitted Notice</span>
                <span className="text-[11px] text-[var(--text-muted)]">
                  When disabled, Overview restores the default regional insight line and banners stay hidden.
                </span>
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={noticeEnabled}
                  onChange={(e) => setNoticeEnabled(e.target.checked)}
                  className="w-4 h-4 accent-amber-500 cursor-pointer"
                />
                <span className={`font-bold ${noticeEnabled ? 'text-emerald-600 dark:text-emerald-400' : 'text-[var(--text-muted)]'}`}>
                  {noticeEnabled ? 'Enabled' : 'Disabled'}
                </span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block font-bold text-[var(--text-primary)] mb-1">Actual Not Submitted Count</label>
                <input
                  type="number"
                  min={0}
                  step={1}
                  value={noticeCount}
                  onChange={(e) => setNoticeCount(e.target.value)}
                  className="w-full h-9 px-3 rounded-md border border-[var(--border)] bg-[var(--bg-secondary)] text-[var(--text-primary)] font-mono outline-none focus:border-amber-500"
                  required
                />
              </div>
              <div>
                <label className="block font-bold text-[var(--text-primary)] mb-1">Actual ACV Amount (USD)</label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={noticeAcv}
                  onChange={(e) => setNoticeAcv(e.target.value)}
                  className="w-full h-9 px-3 rounded-md border border-[var(--border)] bg-[var(--bg-secondary)] text-[var(--text-primary)] font-mono outline-none focus:border-amber-500"
                  required
                />
              </div>
              <div>
                <label className="block font-bold text-[var(--text-primary)] mb-1">
                  Optional Custom Text <span className="font-normal text-[var(--text-muted)]">({' {deals}, {amount}, {website_deals}, {website_amount} '})</span>
                </label>
                <input
                  type="text"
                  maxLength={400}
                  value={noticeCustom}
                  onChange={(e) => setNoticeCustom(e.target.value)}
                  placeholder="Leave blank for standard sentence"
                  className="w-full h-9 px-3 rounded-md border border-[var(--border)] bg-[var(--bg-secondary)] text-[var(--text-primary)] outline-none focus:border-amber-500"
                />
              </div>
            </div>

            <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 flex flex-wrap items-center justify-between gap-3">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400 block">
                  Preview Line Shown to Viewers
                </span>
                <span className="text-xs font-semibold text-amber-900 dark:text-amber-200">{noticePreview}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowNoticeLogs((v) => !v)}
                  className="h-9 px-3 rounded-md border border-[var(--border)] bg-[var(--bg-card)] text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <History className="w-3.5 h-3.5" />
                  <span>{showNoticeLogs ? 'Hide Logs' : `Change Logs (${noticeLogsData?.logs?.length ?? 0})`}</span>
                </button>
                <button
                  type="submit"
                  disabled={noticeMutation.isPending}
                  className="h-9 px-4 rounded-md bg-[#12284C] hover:bg-[#1a386b] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer shadow-xs"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{noticeMutation.isPending ? 'Saving...' : 'Save Notice'}</span>
                </button>
              </div>
            </div>

            {showNoticeLogs && (
              <div className="border-t border-[var(--border)] pt-3">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)] mb-2">
                  Audit Change History
                </h3>
                {(noticeLogsData?.logs || []).length === 0 ? (
                  <p className="text-xs text-[var(--text-muted)]">No notice updates logged yet.</p>
                ) : (
                  <div className="max-h-56 overflow-y-auto divide-y divide-[var(--border)] rounded-lg border border-[var(--border)]">
                    {noticeLogsData!.logs.map((entry) => (
                      <div key={entry.id} className="p-2.5 text-[11px] bg-[var(--bg-secondary)]/30 space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-[var(--text-primary)] uppercase text-[10px]">
                            {entry.action}
                          </span>
                          <span className="text-[10px] font-mono text-[var(--text-muted)]">
                            {entry.timestamp ? formatDate(entry.timestamp) : ''} · {entry.actor_email}
                          </span>
                        </div>
                        {entry.previous && entry.current && (
                          <div className="text-[var(--text-muted)] font-mono">
                            Before: {entry.previous.enabled ? 'ON' : 'OFF'}, {entry.previous.count} deals, ${Number(entry.previous.acv_amount || 0).toLocaleString()} → After: {entry.current.enabled ? 'ON' : 'OFF'}, {entry.current.count} deals, ${Number(entry.current.acv_amount || 0).toLocaleString()}
                          </div>
                        )}
                        {entry.formatted_text && (
                          <div className="text-[var(--text-secondary)] font-medium">{entry.formatted_text}</div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </form>
        </div>
      )}

      {/* ── CUSTOMER CONTACTS & EXCEL UPLOAD (Admin Only) ── */}
      {isAdmin && <CustomerContactsPanel />}

      {/* ── DISPLAY & SCALING SETTINGS (Available to all users) ── */}
      <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] shadow-xs overflow-hidden" id="display-settings">
        <div className="px-5 py-4 border-b border-[var(--border)] bg-[var(--bg-secondary)]/40 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <Monitor className="w-4 h-4 text-[var(--brand-teal)]" />
            <div>
              <h2 className="text-sm font-bold text-[var(--text-primary)] tracking-tight">Display & Scaling</h2>
              <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                Fit layout smoothly across screen sizes, laptop monitors, and browser zoom levels.
              </p>
            </div>
          </div>
          <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-[var(--bg-secondary)] border border-[var(--border)] text-[var(--text-secondary)]">
            Effective scale: {Math.round(currentComputedScale * 100)}%
          </span>
        </div>
        <div className="p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <label className="text-xs font-bold text-[var(--text-primary)] block">
                Display size
              </label>
              <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
                Choose between automatic fit-to-screen scaling or a fixed scale percentage.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {DISPLAY_SIZE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => handleDisplaySizeChange(opt.value)}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold border transition-all cursor-pointer ${
                    displaySize === opt.value
                      ? 'bg-[#12284C] text-white border-[#12284C] shadow-xs'
                      : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] border-[var(--border)] hover:bg-[var(--bg-card)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* ── SYSTEM SETTINGS CARD ─────────────────────────────────────────── */}
      <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] shadow-xs overflow-hidden">
        <div className="px-5 py-4 border-b border-[var(--border)] bg-[var(--bg-secondary)]/40 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Info className="w-4 h-4 text-[var(--text-secondary)]" />
            <h2 className="text-sm font-bold text-[var(--text-primary)] tracking-tight">Application Rules & Defaults</h2>
          </div>
          <button
            type="button"
            onClick={() => refetchSettings()}
            className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)] inline-flex items-center gap-1"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>

        <div className="p-5 space-y-5 divide-y divide-[var(--border)]">
          {settingsLoading ? (
            <div className="py-6 text-center text-xs text-[var(--text-muted)]">Loading system settings...</div>
          ) : !systemSettings?.settings ? (
            <div className="py-6 text-center text-xs text-[var(--text-muted)]">No settings found.</div>
          ) : (
            Object.entries(systemSettings.settings)
              .filter(([key]) => key !== 'not_submitted_notice')
              .map(([key, setting]: [string, any]) => {
              const currentVal = editValues[key] !== undefined ? editValues[key] : (typeof setting.value === 'object' ? JSON.stringify(setting.value) : String(setting.value ?? ''))
              const isDirty = editValues[key] !== undefined && editValues[key] !== (typeof setting.value === 'object' ? JSON.stringify(setting.value) : String(setting.value ?? ''))

              return (
                <div key={key} className="pt-4 first:pt-0 flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="md:w-1/2">
                    <label className="text-xs font-bold text-[var(--text-primary)] block">
                      {key.replace(/_/g, ' ').toUpperCase()}
                    </label>
                    <p className="text-[11px] text-[var(--text-muted)] mt-0.5 leading-relaxed">
                      {setting.description || 'Configurable system rule.'}
                    </p>
                  </div>

                  <div className="md:w-1/2 flex items-center gap-2">
                    <input
                      type="text"
                      disabled={!isAdmin}
                      value={currentVal}
                      onChange={(e) => handleSettingChange(key, e.target.value)}
                      className="flex-1 h-9 px-3 rounded-md border border-[var(--border)] bg-[var(--bg-secondary)] text-xs text-[var(--text-primary)] font-mono outline-none disabled:opacity-70 disabled:cursor-not-allowed"
                    />
                    {isAdmin && (
                      <button
                        type="button"
                        disabled={!isDirty || updateMutation.isPending}
                        onClick={() => handleSaveSetting(key)}
                        className={`h-9 px-3 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                          isDirty
                            ? 'bg-[var(--brand-teal)] text-white hover:opacity-90 cursor-pointer shadow-xs'
                            : 'bg-slate-200 dark:bg-slate-800 text-slate-400 cursor-not-allowed'
                        }`}
                      >
                        <Save className="w-3.5 h-3.5" />
                        Save
                      </button>
                    )}
                  </div>
                </div>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}

