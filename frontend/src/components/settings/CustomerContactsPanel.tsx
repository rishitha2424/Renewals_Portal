import React, { useState, useRef } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  Users,
  Plus,
  Edit2,
  Trash2,
  Download,
  Upload,
  FileSpreadsheet,
  Search,
  AlertTriangle,
  CheckCircle2,
  History,
  Save,
  X,
} from 'lucide-react'
import {
  listContacts,
  createOrUpsertContact,
  updateContact,
  deleteContact,
  downloadContactsTemplate,
  previewContactsUpload,
  commitContactsUpload,
  getContactUploadHistory,
  CustomerContact,
  ContactUploadPreview,
} from '@/api/client'
import { formatDate } from '@/utils/format'
import { invalidateContactQueries as invalidateSharedContactQueries } from '@/utils/contactRefresh'
import showToast from '@/components/ui/Toast'

export default function CustomerContactsPanel() {
  const queryClient = useQueryClient()
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  // Manual directory state
  const [search, setSearch] = useState('')
  const [scopeFilter, setScopeFilter] = useState<'' | 'opportunity' | 'account'>('')
  const [page, setPage] = useState(1)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<CustomerContact | null>(null)
  const [scopeInput, setScopeInput] = useState<'opportunity' | 'account'>('opportunity')
  const [oppIdInput, setOppIdInput] = useState('')
  const [accountNameInput, setAccountNameInput] = useState('')
  const [contactNameInput, setContactNameInput] = useState('')
  const [emailInput, setEmailInput] = useState('')
  const [phoneInput, setPhoneInput] = useState('')
  const [positionInput, setPositionInput] = useState('')
  const [decisionAuthorityInput, setDecisionAuthorityInput] = useState('')
  const [savingManual, setSavingManual] = useState(false)
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null)

  // Excel upload state
  const [selectedFile, setSelectedFile] = useState<File | null>(null)
  const [replaceAll, setReplaceAll] = useState(false)
  const [previewData, setPreviewData] = useState<ContactUploadPreview | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [commitLoading, setCommitLoading] = useState(false)
  const [downloadingTemplate, setDownloadingTemplate] = useState(false)

  const { data: contactsResp, isLoading: contactsLoading, refetch: refetchContacts } = useQuery({
    queryKey: ['customer-contacts', search, scopeFilter, page],
    queryFn: () => listContacts({ search: search || undefined, scope: scopeFilter || undefined, page, page_size: 25 }),
  })

  const { data: uploadHistory = [], refetch: refetchHistory } = useQuery({
    queryKey: ['customer-contact-uploads'],
    queryFn: () => getContactUploadHistory(25),
  })

  const invalidateContactQueries = () => {
    /* Previously only invalidated ['explorer'] which did not prefix-match ['explorer-rows'];
       use shared helper so Data Explorer, OpportunityDrawer, and Settings refresh live.
    queryClient.invalidateQueries({ queryKey: ['customer-contacts'] })
    queryClient.invalidateQueries({ queryKey: ['opportunity-contacts'] })
    queryClient.invalidateQueries({ queryKey: ['explorer'] })
    */
    void invalidateSharedContactQueries(queryClient)
  }

  const openAddForm = () => {
    setEditing(null)
    setScopeInput('opportunity')
    setOppIdInput('')
    setAccountNameInput('')
    setContactNameInput('')
    setEmailInput('')
    setPhoneInput('')
    setPositionInput('')
    setDecisionAuthorityInput('')
    setFormOpen(true)
  }

  const openEditForm = (c: CustomerContact) => {
    setEditing(c)
    setScopeInput(c.opportunity_id ? 'opportunity' : 'account')
    setOppIdInput(c.opportunity_id || '')
    setAccountNameInput(c.account_name || '')
    setContactNameInput(c.contact_name || '')
    setEmailInput(c.email || '')
    setPhoneInput(c.phone || '')
    setPositionInput(c.position || '')
    setDecisionAuthorityInput(c.decision_authority || '')
    setFormOpen(true)
  }

  const handleSaveManual = async (e: React.FormEvent) => {
    e.preventDefault()
    if (savingManual) return
    setSavingManual(true)
    try {
      const payload =
        scopeInput === 'opportunity'
          ? {
              opportunity_id: oppIdInput.trim(),
              account_name: accountNameInput.trim() || null,
              contact_name: contactNameInput.trim(),
              email: emailInput.trim(),
              phone: phoneInput.trim() || null,
              position: positionInput.trim() || null,
              decision_authority: decisionAuthorityInput || null,
            }
          : {
              opportunity_id: null,
              account_name: accountNameInput.trim(),
              contact_name: contactNameInput.trim(),
              email: emailInput.trim(),
              phone: phoneInput.trim() || null,
              position: positionInput.trim() || null,
              decision_authority: decisionAuthorityInput || null,
            }
      if (editing) {
        await updateContact(editing.id, payload)
        showToast.success('Customer contact updated')
      } else {
        await createOrUpsertContact(payload)
        showToast.success('Customer contact saved')
      }
      setFormOpen(false)
      setEditing(null)
      await refetchContacts()
      invalidateContactQueries()
    } catch (err: any) {
      showToast.error(err?.response?.data?.detail || 'Failed to save customer contact')
    } finally {
      setSavingManual(false)
    }
  }

  const handleDeleteManual = async (id: string) => {
    try {
      await deleteContact(id)
      setConfirmDeleteId(null)
      showToast.success('Customer contact deleted')
      await refetchContacts()
      invalidateContactQueries()
    } catch (err: any) {
      showToast.error(err?.response?.data?.detail || 'Failed to delete customer contact')
    }
  }

  const handleDownloadTemplate = async () => {
    if (downloadingTemplate) return
    setDownloadingTemplate(true)
    try {
      const { data, filename } = await downloadContactsTemplate()
      const url = window.URL.createObjectURL(new Blob([data]))
      const link = document.createElement('a')
      link.href = url
      link.setAttribute('download', filename)
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      window.URL.revokeObjectURL(url)
      showToast.success('Template downloaded')
    } catch (err: any) {
      showToast.error(err?.response?.data?.detail || 'Failed to download template')
    } finally {
      setDownloadingTemplate(false)
    }
  }

  const handlePreviewFile = async (file: File, nextReplaceAll: boolean) => {
    setPreviewLoading(true)
    try {
      const preview = await previewContactsUpload(file, nextReplaceAll)
      setPreviewData(preview)
    } catch (err: any) {
      setPreviewData(null)
      showToast.error(err?.response?.data?.detail || 'Failed to validate Excel file')
    } finally {
      setPreviewLoading(false)
    }
  }

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] || null
    setSelectedFile(file)
    setPreviewData(null)
    if (file) {
      handlePreviewFile(file, replaceAll)
    }
  }

  const handleToggleReplaceAll = (checked: boolean) => {
    setReplaceAll(checked)
    if (selectedFile) {
      handlePreviewFile(selectedFile, checked)
    }
  }

  const handleCommitUpload = async () => {
    if (!selectedFile || commitLoading) return
    setCommitLoading(true)
    try {
      const res = await commitContactsUpload(selectedFile, replaceAll)
      showToast.success(
        'Customer contacts imported',
        `New: ${res.upload.new_count}, Updated: ${res.upload.updated_count}, Skipped: ${res.upload.skipped_count}`
      )
      setSelectedFile(null)
      setPreviewData(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
      await Promise.all([refetchContacts(), refetchHistory()])
      invalidateContactQueries()
    } catch (err: any) {
      showToast.error(err?.response?.data?.detail || 'Failed to commit customer contacts import')
    } finally {
      setCommitLoading(false)
    }
  }

  const items = contactsResp?.items || []
  const totalCount = contactsResp?.total || 0
  const totalPages = Math.max(1, Math.ceil(totalCount / 25))

  return (
    <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-card)] shadow-xs overflow-hidden" id="customer-contacts-settings">
      <div className="px-5 py-4 border-b border-[var(--border)] bg-[var(--bg-secondary)]/40 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <Users className="w-4 h-4 text-[var(--brand-teal)]" />
          <div>
            <h2 className="text-sm font-bold text-[var(--text-primary)] tracking-tight">Customer Contacts &amp; Excel Upload</h2>
            <p className="text-[11px] text-[var(--text-muted)] mt-0.5">
              Link customer contacts to an 18-digit Opportunity ID or an Account Name (opportunity contacts override account contacts).
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleDownloadTemplate}
            disabled={downloadingTemplate}
            className="h-8 px-3 rounded-md border border-[var(--border)] bg-[var(--bg-card)] hover:bg-[var(--bg-secondary)] text-xs font-semibold text-[var(--text-primary)] inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[var(--brand-teal)]" />
            <span>{downloadingTemplate ? 'Downloading...' : 'Download .xlsx Template'}</span>
          </button>
          <button
            type="button"
            onClick={openAddForm}
            className="h-8 px-3 rounded-md bg-[#12284C] hover:bg-[#1a386b] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Contact</span>
          </button>
        </div>
      </div>

      <div className="p-5 space-y-5">
        {/* ── Excel Upload & Validation Preview ── */}
        <div className="rounded-xl border border-[var(--border)] bg-[var(--bg-secondary)]/30 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-[var(--brand-teal)]" />
              <span className="text-xs font-bold text-[var(--text-primary)]">Bulk Upload (.xlsx)</span>
              <span className="text-[11px] text-[var(--text-muted)]">
                {/* Columns: Opportunity ID, Account Name, Contact Name, Email, Phone */}
                Columns: Opportunity ID, Account Name, Contact Name, Email, Phone, Position, Decision Authority
              </span>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-[var(--text-secondary)] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={replaceAll}
                onChange={(e) => handleToggleReplaceAll(e.target.checked)}
                className="rounded border-[var(--border)]"
              />
              <span>Replace all existing contacts</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx"
              onChange={handleFileChange}
              aria-label="Upload customer contacts xlsx"
              className="text-xs text-[var(--text-secondary)] file:mr-3 file:py-1.5 file:px-3 file:rounded-md file:border file:border-[var(--border)] file:text-xs file:font-semibold file:bg-[var(--bg-card)] file:text-[var(--text-primary)] hover:file:bg-[var(--bg-secondary)] cursor-pointer"
            />
            {previewLoading && <span className="text-xs text-[var(--text-muted)]">Validating workbook...</span>}
          </div>

          {previewData && (
            <div className="rounded-lg border border-[var(--border)] bg-[var(--bg-card)] p-3.5 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 font-semibold">
                    New: {previewData.new_count}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-sky-500/10 text-sky-700 dark:text-sky-400 font-semibold">
                    Updated: {previewData.updated_count}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-slate-500/10 text-[var(--text-secondary)] font-semibold">
                    Skipped: {previewData.skipped_count}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded font-semibold ${
                      previewData.error_count > 0
                        ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                        : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    Errors: {previewData.error_count}
                  </span>
                  {previewData.replace_all && (
                    <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 font-semibold inline-flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3" />
                      Replace-all mode enabled
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedFile(null)
                      setPreviewData(null)
                      if (fileInputRef.current) fileInputRef.current.value = ''
                    }}
                    className="h-8 px-3 rounded-md border border-[var(--border)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleCommitUpload}
                    disabled={commitLoading || (previewData.new_count === 0 && previewData.updated_count === 0 && !previewData.replace_all)}
                    className="h-8 px-3.5 rounded-md bg-[#00A3AD] hover:bg-[#008f98] text-white font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>{commitLoading ? 'Importing...' : 'Confirm Import'}</span>
                  </button>
                </div>
              </div>

              {previewData.error_rows.length > 0 && (
                <div className="border-t border-[var(--border)] pt-2">
                  <div className="text-[11px] font-bold text-rose-600 dark:text-rose-400 mb-1.5 flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Validation Errors ({previewData.error_rows.length})
                  </div>
                  <div className="max-h-36 overflow-y-auto rounded border border-[var(--border)]">
                    <table className="w-full text-[11px]">
                      <thead className="bg-[var(--bg-secondary)] text-[var(--text-muted)]">
                        <tr>
                          <th className="px-2 py-1 text-left">Row</th>
                          <th className="px-2 py-1 text-left">Opp ID / Account</th>
                          <th className="px-2 py-1 text-left">Email</th>
                          <th className="px-2 py-1 text-left">Error</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border)]">
                        {previewData.error_rows.map((er) => (
                          <tr key={`${er.row}-${er.error}`}>
                            <td className="px-2 py-1 font-mono">{er.row}</td>
                            <td className="px-2 py-1 truncate max-w-[180px]">{er.opportunity_id || er.account_name || '—'}</td>
                            <td className="px-2 py-1 truncate max-w-[160px]">{er.email || '—'}</td>
                            <td className="px-2 py-1 text-rose-600 dark:text-rose-400">{er.error}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* ── Manual Add / Edit Form ── */}
        {formOpen && (
          <form
            onSubmit={handleSaveManual}
            className="rounded-xl border border-teal-500/30 bg-[var(--bg-secondary)]/40 p-4 space-y-3 text-xs"
          >
            <div className="flex items-center justify-between">
              <span className="font-bold text-[var(--text-primary)]">
                {editing ? 'Edit Customer Contact' : 'Add Customer Contact'}
              </span>
              <button
                type="button"
                onClick={() => {
                  setFormOpen(false)
                  setEditing(null)
                }}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex items-center gap-4">
              <label className="inline-flex items-center gap-1.5 cursor-pointer font-medium">
                <input
                  type="radio"
                  name="settings_contact_scope"
                  checked={scopeInput === 'opportunity'}
                  onChange={() => setScopeInput('opportunity')}
                />
                Opportunity (18-digit ID)
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer font-medium">
                <input
                  type="radio"
                  name="settings_contact_scope"
                  checked={scopeInput === 'account'}
                  onChange={() => setScopeInput('account')}
                />
                Account Name
              </label>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
              {scopeInput === 'opportunity' ? (
                <div>
                  <label className="text-[10px] font-semibold uppercase text-[var(--text-muted)] block mb-1">
                    Opportunity ID (18 digit) *
                  </label>
                  <input
                    type="text"
                    required
                    value={oppIdInput}
                    onChange={(e) => setOppIdInput(e.target.value)}
                    placeholder="006..."
                    className="w-full h-9 px-2.5 rounded-md border border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-primary)] font-mono"
                  />
                </div>
              ) : (
                <div>
                  <label className="text-[10px] font-semibold uppercase text-[var(--text-muted)] block mb-1">
                    Account Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={accountNameInput}
                    onChange={(e) => setAccountNameInput(e.target.value)}
                    placeholder="Customer Account"
                    className="w-full h-9 px-2.5 rounded-md border border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-primary)]"
                  />
                </div>
              )}
              <div>
                <label className="text-[10px] font-semibold uppercase text-[var(--text-muted)] block mb-1">
                  Contact Name
                </label>
                <input
                  type="text"
                  value={contactNameInput}
                  onChange={(e) => setContactNameInput(e.target.value)}
                  placeholder="Jane Doe"
                  className="w-full h-9 px-2.5 rounded-md border border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-primary)]"
                />
              </div>
              <div>
                <label className="text-[10px] font-semibold uppercase text-[var(--text-muted)] block mb-1">
                  Email *
                </label>
                <input
                  type="email"
                  required
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  placeholder="contact@customer.com"
                  className="w-full h-9 px-2.5 rounded-md border border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-primary)]"
                />
              </div>
              <div>
                <label className="text-[10px] font-semibold uppercase text-[var(--text-muted)] block mb-1">
                  Phone
                </label>
                <input
                  type="text"
                  value={phoneInput}
                  onChange={(e) => setPhoneInput(e.target.value)}
                  placeholder="+1-555-0100"
                  className="w-full h-9 px-2.5 rounded-md border border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-primary)]"
                />
              </div>
              <div>
                <label className="text-[10px] font-semibold uppercase text-[var(--text-muted)] block mb-1">
                  Position
                </label>
                <input
                  type="text"
                  maxLength={255}
                  value={positionInput}
                  onChange={(e) => setPositionInput(e.target.value)}
                  placeholder="VP Procurement"
                  className="w-full h-9 px-2.5 rounded-md border border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-primary)]"
                />
              </div>
              <div>
                <label className="text-[10px] font-semibold uppercase text-[var(--text-muted)] block mb-1">
                  Decision Authority
                </label>
                <select
                  value={decisionAuthorityInput}
                  onChange={(e) => setDecisionAuthorityInput(e.target.value)}
                  className="w-full h-9 px-2.5 rounded-md border border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-primary)]"
                >
                  <option value="">Blank / Unspecified</option>
                  <option value="Yes">Yes</option>
                  <option value="No">No</option>
                </select>
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingManual}
                className="h-8 px-4 rounded-md bg-teal-600 hover:bg-teal-500 text-white font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{savingManual ? 'Saving...' : 'Save Contact'}</span>
              </button>
            </div>
          </form>
        )}

        {/* ── Contacts Directory ── */}
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-1 min-w-[220px] max-w-md bg-[var(--bg-secondary)] px-2.5 py-1.5 rounded-md border border-[var(--border)]">
              <Search className="w-3.5 h-3.5 text-[var(--text-muted)]" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value)
                  setPage(1)
                }}
                placeholder="Search contacts by name, email, account, or Opp ID..."
                className="bg-transparent text-xs text-[var(--text-primary)] outline-none w-full"
              />
            </div>
            <div className="flex items-center gap-2 text-xs">
              <select
                value={scopeFilter}
                onChange={(e) => {
                  setScopeFilter(e.target.value as '' | 'opportunity' | 'account')
                  setPage(1)
                }}
                className="h-8 px-2.5 rounded-md border border-[var(--border)] bg-[var(--bg-secondary)] text-[var(--text-primary)]"
              >
                <option value="">All Scopes ({totalCount})</option>
                <option value="opportunity">Opportunity-linked</option>
                <option value="account">Account-linked</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto rounded-lg border border-[var(--border)]">
            <table className="w-full text-xs text-left">
              <thead className="bg-[var(--bg-secondary)] text-[11px] font-bold uppercase text-[var(--text-muted)] border-b border-[var(--border)]">
                <tr>
                  <th className="px-3 py-2">Scope</th>
                  <th className="px-3 py-2">Opportunity / Account</th>
                  <th className="px-3 py-2">Contact Name</th>
                  <th className="px-3 py-2">Position</th>
                  <th className="px-3 py-2">Decision Authority</th>
                  <th className="px-3 py-2">Email</th>
                  <th className="px-3 py-2">Phone</th>
                  <th className="px-3 py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {contactsLoading ? (
                  <tr>
                    {/* <td colSpan={6} ... */}
                    <td colSpan={8} className="px-3 py-6 text-center text-[var(--text-muted)]">
                      Loading customer contacts...
                    </td>
                  </tr>
                ) : items.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-3 py-6 text-center text-[var(--text-muted)]">
                      No customer contacts found.
                    </td>
                  </tr>
                ) : (
                  items.map((c) => (
                    <tr key={c.id} className="hover:bg-[var(--bg-secondary)]/40">
                      <td className="px-3 py-2">
                        <span className="px-1.5 py-0.5 rounded bg-[var(--bg-secondary)] border border-[var(--border)] text-[10px] font-semibold uppercase">
                          {c.scope}
                        </span>
                      </td>
                      <td className="px-3 py-2 font-medium text-[var(--text-primary)]">
                        {c.opportunity_id ? (
                          <span className="font-mono text-[11px]" title={c.account_name || c.opportunity_id}>
                            {c.opportunity_id}
                          </span>
                        ) : (
                          c.account_name || '—'
                        )}
                      </td>
                      <td className="px-3 py-2 text-[var(--text-primary)]">{c.contact_name || '—'}</td>
                      <td className="px-3 py-2 text-[var(--text-secondary)]">{c.position || '—'}</td>
                      <td className="px-3 py-2 text-[var(--text-secondary)]">{c.decision_authority || '—'}</td>
                      <td className="px-3 py-2 text-teal-600 dark:text-teal-400">{c.email}</td>
                      <td className="px-3 py-2 text-[var(--text-secondary)]">{c.phone || '—'}</td>
                      <td className="px-3 py-2 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEditForm(c)}
                            title="Edit contact"
                            className="p-1 rounded hover:bg-[var(--bg-secondary)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          {confirmDeleteId === c.id ? (
                            <span className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleDeleteManual(c.id)}
                                className="px-1.5 py-0.5 rounded bg-rose-600 text-white text-[10px] font-semibold"
                              >
                                Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-1.5 py-0.5 rounded bg-[var(--bg-secondary)] text-[10px] text-[var(--text-muted)]"
                              >
                                Cancel
                              </button>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(c.id)}
                              title="Delete contact"
                              className="p-1 rounded hover:bg-rose-500/10 text-[var(--text-muted)] hover:text-rose-500"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
              <span>
                Page {page} of {totalPages} ({totalCount} contacts)
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-2.5 py-1 rounded border border-[var(--border)] disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="px-2.5 py-1 rounded border border-[var(--border)] disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>

        {/* ── Upload History ── */}
        {uploadHistory.length > 0 && (
          <div className="space-y-2 border-t border-[var(--border)] pt-3">
            <h3 className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)] flex items-center gap-1.5">
              <History className="w-3.5 h-3.5" />
              Upload History
            </h3>
            <div className="max-h-48 overflow-y-auto rounded-lg border border-[var(--border)]">
              <table className="w-full text-[11px] text-left">
                <thead className="bg-[var(--bg-secondary)] text-[var(--text-muted)]">
                  <tr>
                    <th className="px-3 py-1.5">File</th>
                    <th className="px-3 py-1.5">Counts</th>
                    <th className="px-3 py-1.5">Actor</th>
                    <th className="px-3 py-1.5">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border)]">
                  {uploadHistory.map((u) => (
                    <tr key={u.id}>
                      <td className="px-3 py-1.5 font-medium text-[var(--text-primary)]">
                        {u.filename}
                        {u.replace_all && (
                          <span className="ml-1.5 px-1 py-0.5 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[9px] font-semibold">
                            Replace All
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-1.5 text-[var(--text-secondary)]">
                        <span className="inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                          +{u.new_count} new, {u.updated_count} upd, {u.skipped_count} skip, {u.error_count} err
                        </span>
                      </td>
                      <td className="px-3 py-1.5 text-[var(--text-secondary)]">{u.actor_name || 'Admin'}</td>
                      <td className="px-3 py-1.5 text-[var(--text-muted)] font-mono">
                        {u.created_at ? formatDate(u.created_at) : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
