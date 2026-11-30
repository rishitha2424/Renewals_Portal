import React, { useState, useRef, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { 
  Users, 
  UserPlus, 
  Upload, 
  ShieldCheck, 
  ShieldAlert, 
  Copy, 
  Check, 
  Trash2, 
  KeyRound, 
  AlertCircle, 
  Edit3, 
  Search,
  CheckCircle2,
  X,
  FileSpreadsheet,
  Unlink,
  Send
} from 'lucide-react'
import { 
  getAdminUsers, 
  createAdminUser, 
  updateAdminUser, 
  toggleAdminUserStatus, 
  deleteAdminUser, 
  resetUserSSOLink,
  getUserInviteLink, 
  getUserResetLink, 
  addUserAlias, 
  deleteUserAlias, 
  uploadKamRoster, 
  getKamSyncAlerts, 
  resolveKamSyncAlert,
  AdminUserItem,
  getSSOAccessRequests,
  approveSSOAccessRequest,
  dismissSSOAccessRequest,
  getSSOConfig,
  SSOAccessRequestItem,
  SSOPublicConfig
} from '@/api/client'
import { formatDate } from '@/utils/format'
import { copyToClipboard } from '@/utils/clipboard'
import showToast from '@/components/ui/Toast'
import { useAuthStore } from '@/store/authStore'

export default function UserManagement() {
  const queryClient = useQueryClient()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const { currentUser } = useAuthStore()
  const isCurrentUserOwner = !!currentUser?.is_owner

  const [search, setSearch] = useState('')
  const [roleFilter, setRoleFilter] = useState('All')

  // Modals
  const [showInviteModal, setShowInviteModal] = useState(false)
  const [showLinkModal, setShowLinkModal] = useState<{ title: string; link: string; expiresIn?: number } | null>(null)
  const [copied, setCopied] = useState(false)
  const [copyFailed, setCopyFailed] = useState(false)
  const linkInputRef = useRef<HTMLInputElement>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)
  const [successMsg, setSuccessMsg] = useState<string | null>(null)

  // Invite Form State
  const [inviteName, setInviteName] = useState('')
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteRole, setInviteRole] = useState<'admin' | 'management' | 'kam'>('kam')
  const [inviteOwnerName, setInviteOwnerName] = useState('')
  const [inviteAliases, setInviteAliases] = useState('')

  // Edit User Form State
  const [editingUser, setEditingUser] = useState<AdminUserItem | null>(null)
  const [editName, setEditName] = useState('')
  const [editEmail, setEditEmail] = useState('')
  const [editRole, setEditRole] = useState<'admin' | 'management' | 'kam'>('kam')
  const [editStatus, setEditStatus] = useState<'active' | 'disabled' | 'invited'>('active')
  const [editOwnerName, setEditOwnerName] = useState('')
  const [editAliases, setEditAliases] = useState<string[]>([])
  const [editNewAlias, setEditNewAlias] = useState('')
  const [editAdminPassword, setEditAdminPassword] = useState('')
  const [editError, setEditError] = useState<string | null>(null)
  const [editSuccess, setEditSuccess] = useState<string | null>(null)
  const [editSaving, setEditSaving] = useState(false)

  const openEditModal = (u: AdminUserItem) => {
    setEditingUser(u)
    setEditName(u.name || '')
    setEditEmail(u.email || '')
    setEditRole(u.role)
    setEditStatus((u.status as any) || 'active')
    setEditOwnerName(u.owner_name || '')
    setEditAliases(u.aliases ? [...u.aliases] : [])
    setEditNewAlias('')
    setEditAdminPassword('')
    setEditError(null)
    setEditSuccess(null)
  }

  const handleSaveEditUser = async (e?: React.FormEvent) => {
    if (e) e.preventDefault()
    setEditError(null)
    setEditSuccess(null)

    if (!editName.trim()) {
      setEditError('Name is required.')
      return
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    if (!editEmail.trim() || !emailRegex.test(editEmail.trim())) {
      setEditError('Please enter a valid email address.')
      return
    }

    if (!editingUser) return
    if (editingUser.is_owner && !editAdminPassword.trim()) {
      setEditError('Administrator password is required to change system owner details.')
      return
    }
    setEditSaving(true)

    try {
      await updateAdminUser(editingUser.id, {
        name: editName.trim(),
        email: editEmail.trim(),
        role: editRole,
        status: editStatus,
        owner_name: editRole === 'kam' ? editOwnerName.trim() : undefined,
        aliases: editRole === 'kam' ? editAliases : undefined,
        admin_password: editingUser.is_owner ? editAdminPassword.trim() : undefined,
      })
      queryClient.invalidateQueries({ queryKey: ['admin-users'] })
      setEditSuccess('User saved successfully.')
      setTimeout(() => {
        setEditingUser(null)
      }, 1200)
    } catch (err: any) {
      setEditError(err.response?.data?.detail || err.message || 'Failed to update user.')
    } finally {
      setEditSaving(false)
    }
  }

  const { data: usersData, isLoading } = useQuery({
    queryKey: ['admin-users'],
    queryFn: getAdminUsers,
  })

  const { data: alertsData } = useQuery({
    queryKey: ['kam-sync-alerts'],
    queryFn: getKamSyncAlerts,
  })

  // SSO Access Requests Query & Config
  const { data: ssoConfig } = useQuery<SSOPublicConfig>({
    queryKey: ['sso-public-config'],
    queryFn: getSSOConfig,
  })

  const { data: accessRequests = [], refetch: refetchAccessRequests } = useQuery<SSOAccessRequestItem[]>({
    queryKey: ['admin-sso-access-requests'],
    queryFn: () => getSSOAccessRequests('pending'),
  })

  const [approvingRequest, setApprovingRequest] = useState<SSOAccessRequestItem | null>(null)
  const [approveRole, setApproveRole] = useState<'admin' | 'management' | 'kam'>('kam')
  const [approveOwnerName, setApproveOwnerName] = useState('')
  const [approveName, setApproveName] = useState('')
  const [approveLoading, setApproveLoading] = useState(false)

  const openApproveModal = (req: SSOAccessRequestItem) => {
    setApprovingRequest(req)
    setApproveName(req.name || req.email.split('@')[0])
    setApproveRole('kam')
    setApproveOwnerName('')
  }

  const handleConfirmApprove = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!approvingRequest) return
    setApproveLoading(true)
    try {
      await approveSSOAccessRequest(approvingRequest.id, {
        role: approveRole,
        name: approveName.trim() || undefined,
        owner_name: approveRole === 'kam' ? approveOwnerName.trim() : undefined,
      })
      showToast.success(`Approved access for ${approvingRequest.email} as ${approveRole.toUpperCase()}`)
      setApprovingRequest(null)
      refetchAccessRequests()
      queryClient.invalidateQueries({ queryKey: ['admin-users'] })
    } catch (err: any) {
      showToast.error(err.response?.data?.detail || 'Failed to approve access request')
    } finally {
      setApproveLoading(false)
    }
  }

  const handleDismissRequest = async (id: string, email: string) => {
    if (!window.confirm(`Dismiss access request for ${email}?`)) return
    try {
      await dismissSSOAccessRequest(id)
      showToast.success(`Dismissed request for ${email}`)
      refetchAccessRequests()
    } catch (err: any) {
      showToast.error(err.response?.data?.detail || 'Failed to dismiss request')
    }
  }

  const users = usersData?.users || []
  const alerts = alertsData?.alerts || []

  // Create/Invite Mutation
  const inviteMutation = useMutation({
    mutationFn: async () => {
      const aliasArr = inviteAliases
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
      return await createAdminUser({
        name: inviteName.trim(),
        email: inviteEmail.trim(),
        role: inviteRole,
        owner_name: inviteRole === 'kam' ? inviteOwnerName.trim() : undefined,
        aliases: aliasArr,
      })
    },
    onSuccess: (res) => {
      queryClient.invalidateQueries({ queryKey: ['admin-users'] })
      setShowInviteModal(false)
      setInviteName('')
      setInviteEmail('')
      setInviteRole('kam')
      setInviteOwnerName('')
      setInviteAliases('')
      if (res?.invite_link || res?.invite_url) {
        setShowLinkModal({
          title: 'User Invitation Link Generated',
          link: res.invite_link || res.invite_url,
        })
      } else {
        setSuccessMsg('User created and Microsoft SSO invitation email queued.')
      }
    },
    onError: (err: any) => {
      setErrorMsg(err.response?.data?.detail || 'Failed to create user.')
    },
  })

  // Status toggle mutation
  const toggleMutation = useMutation({
    mutationFn: async ({ userId, status }: { userId: string; status: 'active' | 'disabled' }) => {
      return await toggleAdminUserStatus(userId, status)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-users'] })
    },
    onError: (err: any) => {
      setErrorMsg(err.response?.data?.detail || 'Cannot modify this user.')
    },
  })

  // Delete mutation
  const deleteMutation = useMutation({
    mutationFn: async (userId: string) => {
      return await deleteAdminUser(userId)
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin-users'] })
      setSuccessMsg('User successfully removed.')
    },
    onError: (err: any) => {
      setErrorMsg(err.response?.data?.detail || 'Cannot delete this user.')
    },
  })

  // Handle roster upload
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (!file) return
    try {
      const res = await uploadKamRoster(file)
      queryClient.invalidateQueries({ queryKey: ['admin-users'] })
      queryClient.invalidateQueries({ queryKey: ['kam-sync-alerts'] })
      setSuccessMsg(`Roster processed: ${res.synced_count || 0} users synced, ${res.alert_count || 0} alerts.`)
    } catch (err: any) {
      setErrorMsg(err.response?.data?.detail || 'Failed to parse KAM roster.')
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  useEffect(() => {
    if (showLinkModal && linkInputRef.current) {
      linkInputRef.current.focus()
      linkInputRef.current.select()
    }
  }, [showLinkModal])

  const handleCopyLink = async (text: string) => {
    const ok = await copyToClipboard(text)
    if (ok) {
      setCopied(true)
      setCopyFailed(false)
      showToast.success('Link copied to clipboard')
      setTimeout(() => setCopied(false), 2500)
    } else {
      setCopyFailed(true)
      showToast.error('Could not auto-copy. Press Ctrl+C to copy.')
      if (linkInputRef.current) {
        linkInputRef.current.focus()
        linkInputRef.current.select()
      }
    }
  }

  const filteredUsers = users.filter((u) => {
    if (roleFilter !== 'All' && u.role !== roleFilter) return false
    if (search) {
      const q = search.toLowerCase()
      return (
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.owner_name && u.owner_name.toLowerCase().includes(q))
      )
    }
    return true
  })

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[var(--border)] pb-5">
        <div>
          <h1 className="text-2xl font-bold text-[var(--text-primary)] tracking-tight flex items-center gap-2.5">
            <Users className="w-6 h-6 text-teal-600 dark:text-teal-400" />
            <span>User &amp; Access Governance</span>
          </h1>
          <p className="text-xs text-[var(--text-muted)] mt-1">
            Manage administrative privileges, management review accounts, and Opportunity Owner (KAM) mapping
          </p>
        </div>
        <div className="flex items-center gap-3">
          <input
            type="file"
            ref={fileInputRef}
            onChange={handleFileUpload}
            accept=".xlsx,.xls,.csv"
            className="hidden"
          />
          <button
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-[var(--bg-secondary)] border border-[var(--border)] text-[var(--text-primary)] hover:bg-[var(--bg-card)] transition-all shadow-sm"
          >
            <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
            <span>Upload KAM Roster</span>
          </button>
          <button
            onClick={() => setShowInviteModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold bg-[#12284C] text-white hover:bg-[#1a386b] transition-all shadow-sm"
          >
            <UserPlus className="w-4 h-4" />
            <span>Add / Invite User</span>
          </button>
        </div>
      </div>

      {/* Notifications */}
      {errorMsg && (
        <div className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/20 text-xs text-red-600 dark:text-red-400 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button onClick={() => setErrorMsg(null)} className="hover:text-red-800"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}
      {successMsg && (
        <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-xs text-emerald-700 dark:text-emerald-300 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{successMsg}</span>
          </div>
          <button onClick={() => setSuccessMsg(null)} className="hover:text-emerald-800"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}

      {/* KAM Sync Alerts Banner */}
      {alerts.length > 0 && (
        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-800 dark:text-amber-300">
          <div className="flex items-center gap-2 font-bold mb-1">
            <ShieldAlert className="w-4 h-4 text-amber-600" />
            <span>KAM Roster Discrepancies ({alerts.length})</span>
          </div>
          <p className="mb-2">The following opportunity owners in the deals file do not have an active user account or alias:</p>
          <div className="flex flex-wrap gap-2">
            {alerts.slice(0, 8).map((al: any) => (
              <span key={al.id} className="px-2 py-0.5 rounded-md bg-[var(--bg-card)] border border-[var(--border)] font-semibold text-[11px]">
                {al.owner_name} ({al.deal_count} deals)
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Microsoft SSO Access Requests Panel */}
      {accessRequests.length > 0 && (
        <div className="p-4 rounded-2xl bg-indigo-500/10 border border-indigo-500/25 text-xs text-[var(--text-primary)] space-y-3 shadow-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-2.5 h-2.5 rounded-full bg-indigo-500 animate-pulse" />
              <h3 className="font-bold text-sm text-[var(--text-primary)]">
                Pending Microsoft SSO Access Requests ({accessRequests.length})
              </h3>
            </div>
            <span className="text-[11px] text-[var(--text-muted)] font-medium">
              Enterprise Access Governance · Admin Role Assignment Required
            </span>
          </div>

          <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
            These corporate users authenticated through Microsoft Entra ID but were not pre-provisioned in Horizon. Review and approve to grant access:
          </p>

          <div className="divide-y divide-[var(--border)] border border-[var(--border)] rounded-xl bg-[var(--bg-card)] overflow-hidden">
            {accessRequests.map((req) => (
              <div key={req.id} className="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-[var(--bg-secondary)]/50 transition-colors">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-[var(--text-primary)] truncate">
                      {req.name || req.email}
                    </span>
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 font-bold uppercase">
                      Microsoft OIDC
                    </span>
                    {req.attempt_count > 1 && (
                      <span className="text-[10px] text-[var(--text-muted)] font-mono">
                        ({req.attempt_count} attempts)
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-[var(--text-muted)] flex items-center gap-3 mt-0.5">
                    <span className="font-mono text-[var(--text-secondary)]">{req.email}</span>
                    <span>•</span>
                    <span>Requested: {formatDate(req.last_attempt_at)}</span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => handleDismissRequest(req.id, req.email)}
                    className="px-3 py-1.5 rounded-xl border border-[var(--border)] text-xs font-semibold text-[var(--text-muted)] hover:text-rose-600 hover:border-rose-300 dark:hover:border-rose-800 transition cursor-pointer"
                  >
                    Dismiss
                  </button>
                  <button
                    type="button"
                    onClick={() => openApproveModal(req)}
                    className="px-3.5 py-1.5 rounded-xl text-xs font-semibold bg-[#12284C] hover:bg-[#1a386b] text-white shadow-xs transition cursor-pointer flex items-center gap-1.5"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Approve &amp; Assign Role</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Filters Bar */}
      <div className="p-3.5 rounded-2xl bg-[var(--bg-card)] border border-[var(--border)] flex flex-wrap items-center justify-between gap-3 shadow-sm">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[var(--text-muted)]" />
          <input
            type="text"
            placeholder="Search users, emails, or owner names..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-9 pr-3 py-1.5 text-xs bg-[var(--bg-secondary)] border border-[var(--border)] rounded-xl text-[var(--text-primary)] focus:outline-none focus:border-[#00A3AD] transition-all"
          />
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-[var(--text-muted)] font-medium">Role:</span>
          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            className="text-xs py-1.5 px-3 rounded-xl bg-[var(--bg-secondary)] border border-[var(--border)] text-[var(--text-primary)] focus:outline-none cursor-pointer"
          >
            <option value="All">All Roles</option>
            <option value="admin">Admin</option>
            <option value="management">Management</option>
            <option value="kam">KAM (Opportunity Owner)</option>
          </select>
        </div>
      </div>

      {/* Users Table */}
      <div className="rounded-2xl bg-[var(--bg-card)] border border-[var(--border)] overflow-hidden shadow-sm">
        {isLoading ? (
          <div className="p-8 space-y-3">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-12 bg-[var(--bg-secondary)] rounded-xl animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left whitespace-nowrap">
              <thead className="bg-[var(--bg-secondary)] border-b border-[var(--border)] text-[var(--text-muted)] font-medium">
                <tr>
                  <th className="px-4 py-3">User &amp; Email</th>
                  <th className="px-4 py-3">Role</th>
                  <th className="px-4 py-3">Opportunity Owner Name</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Last Login</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {filteredUsers.map((u) => (
                  <tr key={u.id} className="hover:bg-[var(--bg-secondary)] transition-colors">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-[var(--text-primary)]">{u.name}</span>
                        {u.is_owner && (
                          <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/25">
                            Owner
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">{u.email}</div>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                        u.role === 'admin'
                          ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                          : u.role === 'management'
                          ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                          : 'bg-teal-500/15 text-teal-700 dark:text-teal-300'
                      }`}>
                        {u.role}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      {u.owner_name ? (
                        <div>
                          <span className="font-medium text-[var(--text-primary)]">{u.owner_name}</span>
                          {u.aliases && u.aliases.length > 0 && (
                            <div className="text-[10px] text-[var(--text-muted)] mt-0.5">
                              Aliases: {u.aliases.join(', ')}
                            </div>
                          )}
                        </div>
                      ) : (
                        <span className="text-[var(--text-muted)]">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-semibold ${
                          u.status === 'active'
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : u.status === 'invited'
                            ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                            : 'bg-slate-500/15 text-slate-700 dark:text-slate-300'
                        }`}>
                          {u.status}
                        </span>
                        {(u.sso_linked || u.sso_provider === 'entra_id' || u.sso_provider === 'microsoft') && (
                          <span
                            className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-[#00A4EF]/10 text-[#00A4EF] border border-[#00A4EF]/25"
                            title={[
                              'Linked to Microsoft',
                              u.sso_subject_masked ? `OID: ${u.sso_subject_masked}` : null,
                              u.sso_tenant_masked ? `Tenant: ${u.sso_tenant_masked}` : null,
                            ]
                              .filter(Boolean)
                              .join(' • ')}
                          >
                            Linked to Microsoft
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 tabular-nums text-[var(--text-secondary)]">
                      {u.last_login ? formatDate(u.last_login) : 'Never'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        {u.sso_linked && (
                          <button
                            onClick={async () => {
                              if (!window.confirm(`Reset Microsoft Entra link for ${u.name} (${u.email})? They will bind again on their next SSO login.`)) {
                                return
                              }
                              try {
                                await resetUserSSOLink(u.id)
                                showToast.success(`Reset Microsoft link for ${u.email}`)
                                queryClient.invalidateQueries({ queryKey: ['admin-users'] })
                              } catch (e: any) {
                                showToast.error(e.response?.data?.detail || e.message || 'Failed to reset Microsoft link.')
                              }
                            }}
                            className="p-1.5 rounded-lg hover:bg-[var(--bg-card)] text-[#00A4EF] hover:text-[#0078D4]"
                            title="Reset Microsoft Link"
                          >
                            <Unlink className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {!u.is_owner && (u.status === 'invited' || !u.sso_linked) && (
                          <button
                            onClick={async () => {
                              try {
                                const res = await getUserInviteLink(u.id)
                                const link = res.invite_link || res.invite_url
                                if (link && !res.sso_only) {
                                  setShowLinkModal({
                                    title: `Invitation Link for ${u.name}`,
                                    link,
                                    expiresIn: res.expires_in_hours || 72,
                                  })
                                } else {
                                  showToast.success(`Invitation email queued for ${u.email} (Microsoft SSO)`)
                                }
                              } catch (e: any) {
                                setErrorMsg(e.response?.data?.detail || e.message || 'Failed to resend invitation.')
                              }
                            }}
                            className="p-1.5 rounded-lg hover:bg-[var(--bg-card)] text-[var(--text-muted)] hover:text-[#00A3AD]"
                            title="Resend Invitation"
                          >
                            <Send className="w-3.5 h-3.5" />
                          </button>
                        )}
                        {(!ssoConfig?.sso_enabled || Boolean(ssoConfig.sso_password_login_for_users) || u.is_owner) && (
                          <button
                            onClick={async () => {
                              try {
                                const res = await getUserResetLink(u.id)
                                setShowLinkModal({
                                  title: `Password Reset / Setup Link for ${u.name}`,
                                  link: res.reset_url || res.invite_url || '',
                                  expiresIn: res.expires_in_hours || 24,
                                })
                              } catch (e: any) {
                                setErrorMsg(e.response?.data?.detail || e.message || 'Failed to get reset link.')
                              }
                            }}
                            className="p-1.5 rounded-lg hover:bg-[var(--bg-card)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                            title="Generate Password Reset Link"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          onClick={() => openEditModal(u)}
                          className="p-1.5 rounded-lg hover:bg-[var(--bg-card)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                          title="Edit User"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        {!u.is_owner && (
                          <>
                            <button
                              onClick={() => toggleMutation.mutate({ userId: u.id, status: u.status === 'disabled' ? 'active' : 'disabled' })}
                              className={`p-1.5 rounded-lg hover:bg-[var(--bg-card)] text-xs font-semibold ${
                                u.status === 'disabled' ? 'text-emerald-600' : 'text-slate-500'
                              }`}
                              title={u.status === 'disabled' ? 'Enable User' : 'Disable User'}
                            >
                              {u.status === 'disabled' ? 'Enable' : 'Disable'}
                            </button>
                            <button
                              onClick={() => {
                                if (window.confirm(`Are you sure you want to delete user ${u.name}?`)) {
                                  deleteMutation.mutate(u.id)
                                }
                              }}
                              className="p-1.5 rounded-lg hover:bg-[var(--bg-card)] text-rose-500 hover:text-rose-700"
                              title="Delete User"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Invite Modal */}
      {showInviteModal && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[999] flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-[var(--bg-card)] rounded-2xl border border-[var(--border)] max-w-md w-full p-6 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border)] mb-4">
              <h3 className="font-bold text-sm text-[var(--text-primary)]">Invite New User</h3>
              <button onClick={() => setShowInviteModal(false)}><X className="w-4 h-4 text-[var(--text-muted)]" /></button>
            </div>
            <form
              onSubmit={(e) => {
                e.preventDefault()
                inviteMutation.mutate()
              }}
              className="space-y-4"
            >
              <div>
                <label className="block text-xs font-semibold text-[var(--text-primary)] mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={inviteName}
                  onChange={(e) => setInviteName(e.target.value)}
                  placeholder="e.g. John Doe"
                  className="w-full px-3 py-2 text-xs bg-[var(--bg-secondary)] border border-[var(--border)] rounded-xl text-[var(--text-primary)] focus:outline-none focus:border-[#00A3AD]"
                />
                {inviteRole === 'management' && (
                  <p className="text-[10px] text-[#00A3AD] mt-1">
                    Please give each management account a clear, unique display name (e.g. "Management - MEA", "Management (1)").
                  </p>
                )}
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-primary)] mb-1">Email Address</label>
                <input
                  type="email"
                  required
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="e.g. john.doe@mobileum.com"
                  className="w-full px-3 py-2 text-xs bg-[var(--bg-secondary)] border border-[var(--border)] rounded-xl text-[var(--text-primary)] focus:outline-none focus:border-[#00A3AD]"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[var(--text-primary)] mb-1">Role</label>
                <select
                  value={inviteRole}
                  onChange={(e: any) => setInviteRole(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[var(--bg-secondary)] border border-[var(--border)] rounded-xl text-[var(--text-primary)] focus:outline-none cursor-pointer"
                >
                  <option value="kam">Opportunity Owner (KAM) - Own Deals Only</option>
                  <option value="management">Management - Full Read-Only Analytics &amp; Messaging</option>
                  <option value="admin">Administrator - Full Platform Control</option>
                </select>
              </div>
              {inviteRole === 'kam' && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-[var(--text-primary)] mb-1">
                      Excel Opportunity Owner Name
                    </label>
                    <input
                      type="text"
                      value={inviteOwnerName}
                      onChange={(e) => setInviteOwnerName(e.target.value)}
                      placeholder="Exact name from SFDC / Excel report"
                      className="w-full px-3 py-2 text-xs bg-[var(--bg-secondary)] border border-[var(--border)] rounded-xl text-[var(--text-primary)] focus:outline-none focus:border-[#00A3AD]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[var(--text-primary)] mb-1">
                      Aliases (Comma-separated)
                    </label>
                    <input
                      type="text"
                      value={inviteAliases}
                      onChange={(e) => setInviteAliases(e.target.value)}
                      placeholder="e.g. J. Doe, Johnny Doe"
                      className="w-full px-3 py-2 text-xs bg-[var(--bg-secondary)] border border-[var(--border)] rounded-xl text-[var(--text-primary)] focus:outline-none focus:border-[#00A3AD]"
                    />
                  </div>
                </>
              )}
              <div className="pt-2 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowInviteModal(false)}
                  className="px-3 py-2 text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={inviteMutation.isPending}
                  className="px-4 py-2 text-xs font-semibold bg-[#12284C] text-white rounded-xl hover:bg-[#1a386b] disabled:opacity-50 transition-all"
                >
                  {inviteMutation.isPending ? 'Inviting...' : 'Create & Generate Link'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Link Display Modal (Invite/Reset) */}
      {showLinkModal && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[999] flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-[var(--bg-card)] rounded-2xl border border-[var(--border)] max-w-lg w-full p-6 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border)] mb-4">
              <h3 className="font-bold text-sm text-[var(--text-primary)]">{showLinkModal.title}</h3>
              <button
                onClick={() => {
                  setShowLinkModal(null)
                  setCopyFailed(false)
                }}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[var(--text-muted)] mb-3">
              Copy this link and send it directly to the user so they can set their password:
              {showLinkModal.expiresIn && (
                <span className="block mt-1 font-semibold text-[var(--text-primary)]">
                  Expires in {showLinkModal.expiresIn} hours (single-use).
                </span>
              )}
            </p>
            <div className="p-3 bg-[var(--bg-secondary)] rounded-xl border border-[var(--border)] flex items-center gap-2 mb-3">
              <input
                ref={linkInputRef}
                type="text"
                readOnly
                value={showLinkModal.link}
                onClick={(e) => (e.target as HTMLInputElement).select()}
                className="w-full bg-transparent text-xs font-mono text-[var(--text-primary)] focus:outline-none select-all"
              />
              <button
                onClick={() => handleCopyLink(showLinkModal.link)}
                className="p-2 rounded-lg bg-[var(--bg-card)] border border-[var(--border)] text-teal-600 hover:text-teal-700 shrink-0 cursor-pointer shadow-xs"
                title="Copy link to clipboard"
              >
                {copied ? <Check className="w-4 h-4 text-emerald-500" /> : <Copy className="w-4 h-4" />}
              </button>
            </div>
            {copyFailed && (
              <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/20 text-[11px] text-amber-700 dark:text-amber-300 mb-3 font-medium">
                Automated clipboard copy is restricted over plain HTTP. The link has been highlighted above — press <kbd className="px-1.5 py-0.5 rounded bg-[var(--bg-card)] border border-[var(--border)] font-mono text-[10px]">Ctrl+C</kbd> to copy.
              </div>
            )}
            <div className="flex justify-end">
              <button
                onClick={() => {
                  setShowLinkModal(null)
                  setCopyFailed(false)
                }}
                className="px-4 py-2 text-xs font-semibold bg-[#12284C] text-white rounded-xl hover:bg-[#1a386b] cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Edit User Modal (Redesigned by Role) */}
      {editingUser && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[999] flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-[var(--bg-card)] rounded-2xl border border-[var(--border)] max-w-lg w-full p-6 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border)] mb-4">
              <div className="flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                <h3 className="font-bold text-sm text-[var(--text-primary)]">
                  Edit User: {editingUser.name}
                </h3>
              </div>
              <button onClick={() => setEditingUser(null)}>
                <X className="w-4 h-4 text-[var(--text-muted)]" />
              </button>
            </div>

            {/* In-Dialog Alerts */}
            {editError && (
              <div className="mb-4 p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-xs text-red-600 dark:text-red-400 flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{editError}</span>
              </div>
            )}
            {editSuccess && (
              <div className="mb-4 p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>{editSuccess}</span>
              </div>
            )}

            <form onSubmit={handleSaveEditUser} className="space-y-4">
              {/* Full Name */}
              <div>
                <label className="block text-xs font-semibold text-[var(--text-primary)] mb-1">
                  Full Name
                </label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  placeholder="e.g. Jane Doe"
                  className="w-full px-3 py-2 text-xs bg-[var(--bg-secondary)] border border-[var(--border)] rounded-xl text-[var(--text-primary)] focus:outline-none focus:border-[#00A3AD]"
                />
              </div>

              {/* Email Address */}
              <div>
                <label className="block text-xs font-semibold text-[var(--text-primary)] mb-1">
                  Email Address
                </label>
                <input
                  type="email"
                  required
                  disabled={editingUser.is_owner && (usersData as any)?.owner_email_env_set}
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  placeholder="e.g. jane.doe@mobileum.com"
                  className="w-full px-3 py-2 text-xs bg-[var(--bg-secondary)] border border-[var(--border)] rounded-xl text-[var(--text-primary)] focus:outline-none focus:border-[#00A3AD] disabled:opacity-60 disabled:cursor-not-allowed"
                />
                {editingUser.is_owner && (usersData as any)?.owner_email_env_set && (
                  <p className="text-[11px] text-amber-600 dark:text-amber-400 mt-1 font-medium">
                    Owner email is set in .env (OWNER_EMAIL). To change it permanently, update .env.
                  </p>
                )}
              </div>

              {/* Owner password confirmation */}
              {editingUser.is_owner && (
                <div className="p-3 bg-amber-500/10 border border-amber-500/20 rounded-xl space-y-1.5">
                  <label className="block text-xs font-semibold text-[var(--text-primary)]">
                    Administrator Password Required
                  </label>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Re-enter the administrator password to confirm changes to the system owner account.
                  </p>
                  <input
                    type="password"
                    required
                    value={editAdminPassword}
                    onChange={(e) => setEditAdminPassword(e.target.value)}
                    placeholder="Enter administrator password..."
                    className="w-full px-3 py-2 text-xs bg-[var(--bg-card)] border border-[var(--border)] rounded-lg text-[var(--text-primary)] focus:outline-none focus:border-[#00A3AD]"
                  />
                </div>
              )}

              {/* Role */}
              <div>
                <label className="block text-xs font-semibold text-[var(--text-primary)] mb-1">
                  Role
                </label>
                {editingUser.is_owner ? (
                  <div className="px-3 py-2 text-xs bg-[var(--bg-secondary)] border border-[var(--border)] rounded-xl text-[var(--text-muted)] flex items-center justify-between">
                    <span>Admin (Owner Account)</span>
                    <span className="text-[10px] text-amber-600 dark:text-amber-400 font-semibold">Protected</span>
                  </div>
                ) : editingUser.role === 'admin' && !isCurrentUserOwner ? (
                  <div className="px-3 py-2 text-xs bg-[var(--bg-secondary)] border border-[var(--border)] rounded-xl text-[var(--text-muted)] flex items-center justify-between">
                    <span>Administrator</span>
                    <span className="text-[10px] text-[var(--text-muted)]">Only owner can change</span>
                  </div>
                ) : (
                  <select
                    value={editRole}
                    onChange={(e: any) => setEditRole(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-[var(--bg-secondary)] border border-[var(--border)] rounded-xl text-[var(--text-primary)] focus:outline-none cursor-pointer"
                  >
                    {isCurrentUserOwner && <option value="admin">Administrator - Full Platform Control</option>}
                    <option value="management">Management - Full Analytics &amp; Messaging</option>
                    <option value="kam">KAM (Opportunity Owner) - Own Deals Only</option>
                  </select>
                )}
              </div>

              {/* Status */}
              <div>
                <label className="block text-xs font-semibold text-[var(--text-primary)] mb-1">
                  Status
                </label>
                {editingUser.is_owner ? (
                  <div className="px-3 py-2 text-xs bg-[var(--bg-secondary)] border border-[var(--border)] rounded-xl text-[var(--text-muted)] flex items-center justify-between">
                    <span>Active</span>
                    <span className="text-[10px] text-emerald-600 dark:text-emerald-400 font-semibold">Permanent</span>
                  </div>
                ) : (
                  <select
                    value={editStatus}
                    onChange={(e: any) => setEditStatus(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-[var(--bg-secondary)] border border-[var(--border)] rounded-xl text-[var(--text-primary)] focus:outline-none cursor-pointer"
                  >
                    <option value="active">Active</option>
                    <option value="disabled">Disabled</option>
                    <option value="invited">Invited (Pending Activation)</option>
                  </select>
                )}
              </div>

              {/* KAM ONLY: Opportunity Owner Name & Aliases */}
              {editRole === 'kam' && (
                <div className="pt-2 border-t border-[var(--border)] space-y-4">
                  <div>
                    <label className="block text-xs font-semibold text-[var(--text-primary)] mb-0.5">
                      Opportunity Owner Name
                    </label>
                    <p className="text-[11px] text-[var(--text-muted)] mb-1.5">
                      Owner name: the exact name as written in the Excel report. Used to link this user to their deals.
                    </p>
                    <input
                      type="text"
                      value={editOwnerName}
                      onChange={(e) => setEditOwnerName(e.target.value)}
                      placeholder="e.g. John Doe"
                      className="w-full px-3 py-2 text-xs bg-[var(--bg-secondary)] border border-[var(--border)] rounded-xl text-[var(--text-primary)] focus:outline-none focus:border-[#00A3AD]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-[var(--text-primary)] mb-0.5">
                      Aliases
                    </label>
                    <p className="text-[11px] text-[var(--text-muted)] mb-1.5">
                      Aliases: other spellings of the same name in the Excel, so the deals still match.
                    </p>

                    {editAliases.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 mb-2">
                        {editAliases.map((al) => (
                          <span
                            key={al}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[var(--bg-secondary)] border border-[var(--border)] text-[11px] font-medium"
                          >
                            <span>{al}</span>
                            <button
                              type="button"
                              onClick={() => setEditAliases(editAliases.filter((a) => a !== al))}
                              className="text-red-500 hover:text-red-700 font-bold ml-0.5"
                              title={`Remove alias ${al}`}
                            >
                              ×
                            </button>
                          </span>
                        ))}
                      </div>
                    )}

                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={editNewAlias}
                        onChange={(e) => setEditNewAlias(e.target.value)}
                        placeholder="Add alternative spelling..."
                        className="flex-1 px-3 py-1.5 text-xs bg-[var(--bg-secondary)] border border-[var(--border)] rounded-xl text-[var(--text-primary)] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          if (!editNewAlias.trim()) return
                          if (!editAliases.includes(editNewAlias.trim())) {
                            setEditAliases([...editAliases, editNewAlias.trim()])
                          }
                          setEditNewAlias('')
                        }}
                        className="px-3 py-1.5 text-xs font-semibold bg-[var(--bg-secondary)] border border-[var(--border)] rounded-xl hover:bg-[var(--bg-card)] transition-colors"
                      >
                        Add Alias
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Modal Actions */}
              <div className="pt-3 border-t border-[var(--border)] flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingUser(null)}
                  className="px-3.5 py-2 text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={editSaving}
                  className="px-4 py-2 text-xs font-semibold bg-[#12284C] text-white rounded-xl hover:bg-[#1a386b] disabled:opacity-50 transition-all shadow-sm"
                >
                  {editSaving ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Approve SSO Access Request Modal */}
      {approvingRequest && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[999] flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150">
          <div className="bg-[var(--bg-card)] rounded-2xl border border-[var(--border)] max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-[var(--border)]">
              <div>
                <h3 className="font-bold text-sm text-[var(--text-primary)]">Approve Access Request</h3>
                <p className="text-[11px] text-[var(--text-muted)] font-mono mt-0.5">{approvingRequest.email}</p>
              </div>
              <button onClick={() => setApprovingRequest(null)}>
                <X className="w-4 h-4 text-[var(--text-muted)]" />
              </button>
            </div>

            <form onSubmit={handleConfirmApprove} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[var(--text-primary)] mb-1">Display Name</label>
                <input
                  type="text"
                  required
                  value={approveName}
                  onChange={(e) => setApproveName(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[var(--bg-secondary)] border border-[var(--border)] rounded-xl text-[var(--text-primary)] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[var(--text-primary)] mb-1">Assigned Role</label>
                <select
                  value={approveRole}
                  onChange={(e: any) => setApproveRole(e.target.value)}
                  className="w-full px-3 py-2 text-xs bg-[var(--bg-secondary)] border border-[var(--border)] rounded-xl text-[var(--text-primary)] focus:outline-none cursor-pointer"
                >
                  <option value="kam">Opportunity Owner (KAM) - Own Deals Only</option>
                  <option value="management">Management - Full Read-Only Analytics &amp; Messaging</option>
                  <option value="admin">Administrator - Full Platform Control</option>
                </select>
              </div>

              {approveRole === 'kam' && (
                <div>
                  <label className="block text-xs font-semibold text-[var(--text-primary)] mb-1">
                    Excel Opportunity Owner Name
                  </label>
                  <input
                    type="text"
                    value={approveOwnerName}
                    onChange={(e) => setApproveOwnerName(e.target.value)}
                    placeholder="Exact name from SFDC / Excel report"
                    className="w-full px-3 py-2 text-xs bg-[var(--bg-secondary)] border border-[var(--border)] rounded-xl text-[var(--text-primary)] focus:outline-none"
                  />
                  <p className="text-[10px] text-[var(--text-muted)] mt-1">
                    Matches opportunity owner in uploaded renewal spreadsheets to isolate their deals.
                  </p>
                </div>
              )}

              <div className="pt-2 flex justify-end gap-2 border-t border-[var(--border)]">
                <button
                  type="button"
                  onClick={() => setApprovingRequest(null)}
                  className="px-3.5 py-2 text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={approveLoading}
                  className="px-4 py-2 text-xs font-semibold bg-[#12284C] hover:bg-[#1a386b] text-white rounded-xl disabled:opacity-50 flex items-center gap-1.5 shadow-sm"
                >
                  {approveLoading ? 'Approving...' : 'Confirm & Grant Access'}
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}
    </div>
  )
}

