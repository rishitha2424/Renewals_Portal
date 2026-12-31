import React, { useState, useEffect, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { acquireBodyScrollLock, releaseBodyScrollLock, registerOverlayCloser } from '@/utils/overlayManager'
import {
  Search,
  X,
  Filter,
  Download,
  Bookmark,
  Plus,
  Trash2,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  ChevronLeft,
  ChevronRight,
  Eye,
  Check,
  RotateCcw,
  ShieldCheck,
  Columns,
  Loader2,
  ChevronDown,
  ChevronUp,
  SlidersHorizontal,
  Sliders,
  FileSpreadsheet,
  FileText,
  History,
  AlertTriangle,
  MoreHorizontal,
} from 'lucide-react'
import {
  getExplorerColumns,
  getExplorerRows,
  exportExplorerData,
  getExplorerReconcile,
  getExplorerQuickFilters,
  getCustomColumns,
  downloadExplorerData,
  renameCustomColumn,
  moveCustomColumn,
  deleteCustomColumn,
  CustomColumnItem,
} from '@/api/client'
import { ManageColumnsModal } from '@/components/explorer/ManageColumnsModal'
import { AddColumnsModal } from '@/components/explorer/AddColumnsModal'
import { ChangeLogModal } from '@/components/explorer/ChangeLogModal'
import { ColumnHeaderMenu } from '@/components/explorer/ColumnHeaderMenu'
import { DealNotesDrawer } from '@/components/explorer/DealNotesDrawer'
import { EditableCell } from '@/components/explorer/EditableCell'
import { useAppStore } from '@/store/appStore'
import { useAuthStore } from '@/store/authStore'
import { formatACV, formatCount, formatMonthsDelayed } from '@/utils/format'
import { Card } from '@/components/ui/Card'
import { SectionHeader } from '@/components/ui/SectionHeader'
import SectionNav from '@/components/common/SectionNav'
import ControlChip from '@/components/ui/ControlChip'
import showToast from '@/components/ui/Toast'
import ExcludedTypesNote from '@/components/common/ExcludedTypesNote'
import { PageNoSnapshotState } from '@/components/ui/PageNoSnapshotState'
import { PageErrorState } from '@/components/ui/PageErrorState'

// Types
export interface ColumnMeta {
  name: string
  position: number
  type: 'text' | 'number' | 'currency' | 'date' | 'boolean'
  is_custom?: boolean
  key?: string
  custom_type?: string
  dropdown_options?: string[]
  source_header?: string | null
  hidden_by_default?: boolean
  is_contact_column?: boolean
}

export interface FilterRule {
  column: string
  operator: string
  value?: any
  value_to?: any
  group?: 'and' | 'or'
}

export interface SavedExplorerView {
  name: string
  filters: FilterRule[]
  columns: string[]
  sort?: { column: string; dir: 'asc' | 'desc' }
}

const TEXT_OPERATORS = [
  { value: 'contains', label: 'contains' },
  { value: 'equals', label: 'equals' },
  { value: 'not equals', label: 'not equals' },
  { value: 'starts with', label: 'starts with' },
  { value: 'is empty', label: 'is empty' },
  { value: 'is not empty', label: 'is not empty' },
  { value: 'in list', label: 'in list (comma separated)' },
]

const NUMBER_OPERATORS = [
  { value: '=', label: '=' },
  { value: '≠', label: '≠' },
  { value: '>', label: '>' },
  { value: '≥', label: '≥' },
  { value: '<', label: '<' },
  { value: '≤', label: '≤' },
  { value: 'between', label: 'between' },
]

const DATE_OPERATORS = [
  { value: 'on', label: 'on' },
  { value: 'before', label: 'before' },
  { value: 'after', label: 'after' },
  { value: 'date between', label: 'between' },
]

const BOOLEAN_OPERATORS = [
  { value: 'is true', label: 'is true' },
  { value: 'is false', label: 'is false' },
]

function _readArraySearchParam(sp: URLSearchParams, key: string): string[] {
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

function _writeArraySearchParam(sp: URLSearchParams, key: string, list: string[]) {
  if (list.length > 0) {
    sp.set(key, JSON.stringify(list))
  } else {
    sp.delete(key)
  }
}

export default function Opportunities() {
  const [searchParams, setSearchParams] = useSearchParams()
  const { activeSnapshotId, globalFilters } = useAppStore()
  const { currentUser } = useAuthStore()
  const isKam = currentUser?.role === 'kam'
  const [includeDeletedLost, setIncludeDeletedLost] = useState<boolean>(
    () => searchParams.get('idl') === '1'
  )

  // 1. Fetch Columns Metadata (all 172 columns in exact raw order)
  const { data: colsResp, isLoading: colsLoading } = useQuery({
    queryKey: ['explorer-columns', activeSnapshotId],
    queryFn: () => getExplorerColumns(activeSnapshotId),
  })
  const allColumns: ColumnMeta[] = useMemo(() => {
    const base: ColumnMeta[] = colsResp?.columns || []
    const optional: ColumnMeta[] = colsResp?.optional_columns || []
    const seen = new Set(base.map((c) => c.name))
    return [...base, ...optional.filter((c) => !seen.has(c.name))]
  }, [colsResp])

  // Custom columns query
  const { data: customColsList = [], refetch: refetchCustomCols } = useQuery<CustomColumnItem[]>({
    queryKey: ['custom-columns'],
    queryFn: () => getCustomColumns(false),
  })

  // 2. Fetch Quick Filter distinct options
  const { data: quickFiltersData } = useQuery({
    queryKey: ['explorer-quick-filters', activeSnapshotId, isKam ? includeDeletedLost : 'mgmt'],
    queryFn: () => getExplorerQuickFilters(activeSnapshotId, isKam ? includeDeletedLost : undefined),
  })

  // Visible columns selection (defaults to all non-hidden columns, including Customer Contact)
  const [visibleColNames, setVisibleColNames] = useState<string[]>([])
  useEffect(() => {
    if (allColumns.length === 0) return
    setVisibleColNames((prev) => {
      const defaultContactCols = allColumns
        .filter((c) => c.is_contact_column && !c.hidden_by_default)
        .map((c) => c.name)
      const customColNames = allColumns.filter((c) => c.is_custom).map((c) => c.name)

      if (prev.length === 0) {
        try {
          const saved = localStorage.getItem('mobileum_explorer_columns')
          if (saved) {
            const parsed = JSON.parse(saved)
            if (Array.isArray(parsed) && parsed.length > 0) {
              let nextSaved = parsed
              // Ensure Customer Contact becomes visible by default once even for returning browsers, while preserving subsequent manual hides
              if (defaultContactCols.length > 0 && !localStorage.getItem('mobileum_explorer_contact_col_default_v1')) {
                nextSaved = [...parsed, ...defaultContactCols.filter((n) => !parsed.includes(n))]
                localStorage.setItem('mobileum_explorer_contact_col_default_v1', '1')
                localStorage.setItem('mobileum_explorer_columns', JSON.stringify(nextSaved))
              }
              return [...nextSaved, ...customColNames.filter((n) => !nextSaved.includes(n))]
            }
          }
          if (defaultContactCols.length > 0) {
            localStorage.setItem('mobileum_explorer_contact_col_default_v1', '1')
          }
        } catch (_) { }
        return allColumns.filter((c) => !c.hidden_by_default).map((c) => c.name)
      } else {
        const missing = customColNames.filter((n) => !prev.includes(n))
        return missing.length > 0 ? [...prev, ...missing] : prev
      }
    })
  }, [allColumns])

  // Saved Views in localStorage
  const [savedViews, setSavedViews] = useState<SavedExplorerView[]>(() => {
    try {
      const saved = localStorage.getItem('mobileum_explorer_saved_views')
      return saved ? JSON.parse(saved) : []
    } catch (_) {
      return []
    }
  })
  const [newViewName, setNewViewName] = useState('')
  const [showSaveViewModal, setShowSaveViewModal] = useState(false)

  // Filter Builder state
  const [filters, setFilters] = useState<FilterRule[]>([])

  // Quick filters selection states (hydrated from URL query params so Back/refresh preserve filters)
  const [selectedSalesTypes, setSelectedSalesTypes] = useState<string[]>(() => _readArraySearchParam(searchParams, 'st'))
  const [selectedFiscalPeriods, setSelectedFiscalPeriods] = useState<string[]>(() => _readArraySearchParam(searchParams, 'fp'))
  const [selectedForecastCats, setSelectedForecastCats] = useState<string[]>(() => _readArraySearchParam(searchParams, 'fc'))
  const [selectedRegions, setSelectedRegions] = useState<string[]>(() => _readArraySearchParam(searchParams, 'reg'))
  const [selectedApprovals, setSelectedApprovals] = useState<string[]>(() => _readArraySearchParam(searchParams, 'appr'))
  const [selectedBUs, setSelectedBUs] = useState<string[]>(() => _readArraySearchParam(searchParams, 'bu'))

  // Pagination & Sorting (hydrated from URL query params)
  const [page, setPage] = useState<number>(() => {
    const p = Number(searchParams.get('p'))
    return Number.isFinite(p) && p >= 1 ? Math.floor(p) : 1
  })
  const [pageSize, setPageSize] = useState<number>(() => {
    const ps = Number(searchParams.get('ps'))
    return Number.isFinite(ps) && ps >= 10 ? Math.floor(ps) : 50
  })
  const [sortCol, setSortCol] = useState<string | null>(() => searchParams.get('sort') || null)
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>(() =>
    searchParams.get('dir') === 'desc' ? 'desc' : 'asc'
  )

  // UI state
  const isAdmin = useAppStore((s) => s.isAdmin)
  const setSelectedOppId = useAppStore((s) => s.setSelectedOppId)
  const [showFilterBuilder, setShowFilterBuilder] = useState<boolean>(false)
  const [showColPicker, setShowColPicker] = useState<boolean>(false)
  const [colSearchQuery, setColSearchQuery] = useState<string>('')
  const [selectedRowData, setSelectedRowData] = useState<Record<string, any> | null>(null)

  // Lock body scroll and ESC listener for selected row detail drawer
  useEffect(() => {
    if (!selectedRowData) {
      releaseBodyScrollLock('opp-row-drawer')
      return
    }
    acquireBodyScrollLock('opp-row-drawer')
    const unregister = registerOverlayCloser('opp-row-drawer', () => setSelectedRowData(null))
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedRowData(null)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => {
      unregister()
      releaseBodyScrollLock('opp-row-drawer')
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [selectedRowData])
  const [showReconcileModal, setShowReconcileModal] = useState<boolean>(false)
  const [drawerSearchQuery, setDrawerSearchQuery] = useState<string>('')
  const [isExporting, setIsExporting] = useState<boolean>(false)
  const [showManageCols, setShowManageCols] = useState<boolean>(false)
  const [showAddColsModal, setShowAddColsModal] = useState<boolean>(false)
  const [showChangeLogModal, setShowChangeLogModal] = useState<boolean>(false)
  const [downloadMenuOpen, setDownloadMenuOpen] = useState<boolean>(false)
  const [moreMenuOpen, setMoreMenuOpen] = useState<boolean>(false)
  const [isDownloading, setIsDownloading] = useState<boolean>(false)
  const downloadMenuRef = useRef<HTMLDivElement>(null)
  const moreMenuRef = useRef<HTMLDivElement>(null)
  const [showAllPeriods, setShowAllPeriods] = useState<boolean>(false)
  const [showAllRegions, setShowAllRegions] = useState<boolean>(false)
  const [showAllBUs, setShowAllBUs] = useState<boolean>(false)

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (downloadMenuRef.current && !downloadMenuRef.current.contains(e.target as Node)) {
        setDownloadMenuOpen(false)
      }
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  // Header column menu actions
  const [deletingHeaderCol, setDeletingHeaderCol] = useState<CustomColumnItem | null>(null)
  const [confirmDeleteInput, setConfirmDeleteInput] = useState<string>('')
  const [isDeletingCol, setIsDeletingCol] = useState<boolean>(false)
  const [renamingHeaderCol, setRenamingHeaderCol] = useState<CustomColumnItem | null>(null)
  const [renameColInput, setRenameColInput] = useState<string>('')

  const [notesDeal, setNotesDeal] = useState<any | null>(null)
  const [showNotesDrawer, setShowNotesDrawer] = useState<boolean>(false)
  const [dealSearchQuery, setDealSearchQuery] = useState<string>(() => searchParams.get('q') || searchParams.get('search') || '')

  // Persist explorer filter/sort/pagination/search state in URL query params (preserving deal/deal_id/tab)
  useEffect(() => {
    const next = new URLSearchParams(searchParams)
    if (dealSearchQuery.trim()) next.set('q', dealSearchQuery)
    else next.delete('q')
    if (includeDeletedLost) next.set('idl', '1')
    else next.delete('idl')
    _writeArraySearchParam(next, 'st', selectedSalesTypes)
    _writeArraySearchParam(next, 'fp', selectedFiscalPeriods)
    _writeArraySearchParam(next, 'fc', selectedForecastCats)
    _writeArraySearchParam(next, 'reg', selectedRegions)
    _writeArraySearchParam(next, 'appr', selectedApprovals)
    _writeArraySearchParam(next, 'bu', selectedBUs)
    if (sortCol) next.set('sort', sortCol)
    else next.delete('sort')
    if (sortDir !== 'asc') next.set('dir', sortDir)
    else next.delete('dir')
    if (page > 1) next.set('p', String(page))
    else next.delete('p')
    if (pageSize !== 50) next.set('ps', String(pageSize))
    else next.delete('ps')

    if (next.toString() !== searchParams.toString()) {
      setSearchParams(next, { replace: true })
    }
  }, [
    dealSearchQuery,
    includeDeletedLost,
    selectedSalesTypes,
    selectedFiscalPeriods,
    selectedForecastCats,
    selectedRegions,
    selectedApprovals,
    selectedBUs,
    sortCol,
    sortDir,
    page,
    pageSize,
    searchParams,
    setSearchParams,
  ])
  // Quick filters collapse toggle (starts collapsed once any filter is active)
  const [isFiltersCollapsed, setIsFiltersCollapsed] = useState<boolean>(false)
  const prevActiveRef = useRef<boolean>(false)

  // Search queries for quick-filter groups with > 12 items
  const [buFilterSearch, setBuFilterSearch] = useState<string>('')
  const [periodFilterSearch, setPeriodFilterSearch] = useState<string>('')
  const [regionFilterSearch, setRegionFilterSearch] = useState<string>('')
  const [approvalFilterSearch, setApprovalFilterSearch] = useState<string>('')

  // Combine quick filter selections + include_deleted_lost into FilterSpec or FilterRules
  const effectiveFilterSpec = useMemo(() => {
    return {
      as_of: activeSnapshotId || undefined,
      include_deleted_lost: includeDeletedLost,
      types: globalFilters?.types,
      sales_types: selectedSalesTypes.length > 0 ? selectedSalesTypes : [],
      forecast_categories: selectedForecastCats.length > 0 ? selectedForecastCats : [],
      approval_statuses: selectedApprovals.length > 0 ? selectedApprovals : [],
      business_units: selectedBUs.length > 0 ? selectedBUs : [],
      regions: selectedRegions.length > 0 ? selectedRegions : [],
      period: selectedFiscalPeriods.length === 1 ? selectedFiscalPeriods[0] : 'all_periods',
    }
  }, [
    activeSnapshotId,
    includeDeletedLost,
    globalFilters?.types,
    selectedSalesTypes,
    selectedForecastCats,
    selectedApprovals,
    selectedBUs,
    selectedRegions,
    selectedFiscalPeriods,
  ])

  // Combine user-added custom rules with multiple fiscal periods if > 1
  const effectiveCustomFilters = useMemo(() => {
    const list = [...filters]
    if (selectedFiscalPeriods.length > 1) {
      list.push({
        column: 'Fiscal Period',
        operator: 'in list',
        value: selectedFiscalPeriods,
      })
    }
    return list
  }, [filters, selectedFiscalPeriods])

  // 3. Fetch Reconciliation Summary (Whole snapshot + current filter, internal/management only)
  const { data: reconcileData } = useQuery({
    queryKey: ['explorer-reconcile', activeSnapshotId, effectiveFilterSpec, effectiveCustomFilters],
    queryFn: () =>
      getExplorerReconcile(activeSnapshotId, {
        filter_spec: effectiveFilterSpec,
        filters: effectiveCustomFilters,
      }),
    enabled: !!activeSnapshotId && !isKam,
  })

  // 4. Fetch Rows
  const requestPayload = useMemo(() => {
    return {
      filter_spec: effectiveFilterSpec,
      filters: effectiveCustomFilters,
      sort: sortCol,
      sort_dir: sortDir,
      page,
      page_size: pageSize,
    }
  }, [effectiveFilterSpec, effectiveCustomFilters, sortCol, sortDir, page, pageSize])

  const {
    data: rowsResp,
    isLoading: rowsLoading,
    isFetching: rowsFetching,
    refetch,
  } = useQuery({
    queryKey: ['explorer-rows', activeSnapshotId, requestPayload],
    queryFn: () => getExplorerRows(requestPayload, activeSnapshotId),
  })

  const rows = useMemo(() => rowsResp?.rows || [], [rowsResp])
  const totalCount = rowsResp?.total_count ?? 0
  const totalACV = rowsResp?.total_acv ?? 0.0

  // Filter rows by quick search (includes Opportunity Name, ID, Account, and all custom columns)
  const filteredRows = useMemo(() => {
    if (!dealSearchQuery.trim()) return rows
    const q = dealSearchQuery.toLowerCase()
    return rows.filter((row: any) => {
      if (String(row['Opportunity Name'] || '').toLowerCase().includes(q)) return true
      if (String(row['Opportunity ID 18 Digit'] || row._opp_id_18 || '').toLowerCase().includes(q)) return true
      if (String(row['Account Name'] || '').toLowerCase().includes(q)) return true
      for (const col of customColsList) {
        const val = row[col.label] ?? row[col.key] ?? row._annotations?.[col.key]?.value
        if (val != null && String(val).toLowerCase().includes(q)) return true
      }
      return false
    })
  }, [rows, dealSearchQuery, customColsList])

  // Total pages
  const totalPages = Math.max(1, Math.ceil((dealSearchQuery.trim() ? filteredRows.length : totalCount) / pageSize))

  // Handle Quick filter toggles
  const toggleQuickFilter = (
    list: string[],
    setList: React.Dispatch<React.SetStateAction<string[]>>,
    item: string
  ) => {
    setPage(1)
    if (list.includes(item)) {
      setList(list.filter((x) => x !== item))
    } else {
      setList([...list, item])
    }
  }

  // Clear all filters
  const handleClearAllFilters = () => {
    setSelectedSalesTypes([])
    setSelectedFiscalPeriods([])
    setSelectedForecastCats([])
    setSelectedRegions([])
    setSelectedApprovals([])
    setSelectedBUs([])
    setFilters([])
    setIncludeDeletedLost(false)
    setPage(1)
  }

  const activeChipsCount =
    selectedSalesTypes.length +
    selectedFiscalPeriods.length +
    selectedForecastCats.length +
    selectedRegions.length +
    selectedApprovals.length +
    selectedBUs.length +
    filters.length +
    (includeDeletedLost ? 1 : 0)

  // Starts collapsed once any filter is active
  useEffect(() => {
    if (activeChipsCount > 0 && !prevActiveRef.current) {
      setIsFiltersCollapsed(true)
    }
    prevActiveRef.current = activeChipsCount > 0
  }, [activeChipsCount])

  // Column picker helpers
  const handleToggleCol = (colName: string) => {
    if (visibleColNames.includes(colName)) {
      if (visibleColNames.length > 1) {
        const next = visibleColNames.filter((c) => c !== colName)
        setVisibleColNames(next)
        localStorage.setItem('mobileum_explorer_columns', JSON.stringify(next))
      }
    } else {
      const next = [...visibleColNames, colName]
      setVisibleColNames(next)
      localStorage.setItem('mobileum_explorer_columns', JSON.stringify(next))
    }
  }

  const handleShowAllCols = () => {
    const all = allColumns.map((c) => c.name)
    setVisibleColNames(all)
    localStorage.setItem('mobileum_explorer_columns', JSON.stringify(all))
  }

  const handleResetToExcelOrder = () => {
    const original = allColumns.filter((c) => !c.hidden_by_default).map((c) => c.name)
    setVisibleColNames(original)
    localStorage.setItem('mobileum_explorer_columns', JSON.stringify(original))
  }

  // Close download menu on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (downloadMenuRef.current && !downloadMenuRef.current.contains(e.target as Node)) {
        setDownloadMenuOpen(false)
      }
    }
    if (downloadMenuOpen) {
      document.addEventListener('mousedown', handleClickOutside)
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [downloadMenuOpen])

  // Unified Download handler (Excel or CSV, All or Filtered rows)
  const handleDownload = async (format: 'xlsx' | 'csv', rowsMode: 'all' | 'filtered') => {
    if (isDownloading) return
    setIsDownloading(true)
    try {
      const payload = {
        filter_spec: rowsMode === 'filtered' ? effectiveFilterSpec : { as_of: activeSnapshotId || undefined, include_deleted_lost: false },
        filters: rowsMode === 'filtered' ? effectiveCustomFilters : [],
        search: rowsMode === 'filtered' ? dealSearchQuery : undefined,
        sort: sortCol,
        sort_dir: sortDir,
      }
      const { data, filename } = await downloadExplorerData({
        as_of: activeSnapshotId,
        format,
        rows: rowsMode,
        payload,
      })
      const mime =
        format === 'xlsx'
          ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
          : 'text/csv;charset=utf-8;'
      const blob = new Blob([data], { type: mime })
      const url = window.URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.setAttribute('download', filename)
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      window.URL.revokeObjectURL(url)
      showToast.success(`Downloaded ${filename}`)
      setDownloadMenuOpen(false)
    } catch (err: any) {
      showToast.error(err?.response?.data?.detail || err?.message || 'Download failed')
    } finally {
      setIsDownloading(false)
    }
  }

  // Column header action handlers (Admin only)
  const handleStartRenameCol = (col: CustomColumnItem) => {
    setRenamingHeaderCol(col)
    setRenameColInput(col.label)
  }

  const handleSaveRenameCol = async () => {
    if (!renamingHeaderCol || !renameColInput.trim()) return
    try {
      await renameCustomColumn(renamingHeaderCol.id, renameColInput.trim())
      showToast.success('Column renamed')
      setRenamingHeaderCol(null)
      await refetchCustomCols()
      await refetch()
    } catch (err: any) {
      showToast.error(err?.response?.data?.detail || 'Failed to rename column')
    }
  }

  const handleMoveCol = async (col: CustomColumnItem, direction: 'left' | 'right') => {
    try {
      await moveCustomColumn(col.id, direction)
      await refetchCustomCols()
      await refetch()
      showToast.success(`Moved column ${direction}`)
    } catch (err: any) {
      showToast.error(err?.response?.data?.detail || 'Failed to move column')
    }
  }

  const handleStartDeleteCol = (col: CustomColumnItem) => {
    setDeletingHeaderCol(col)
    setConfirmDeleteInput('')
  }

  const handleConfirmDeleteCol = async () => {
    if (!deletingHeaderCol) return
    const valuesCount = deletingHeaderCol.values_count || 0
    if (valuesCount > 0 && confirmDeleteInput.trim() !== deletingHeaderCol.label.trim()) {
      showToast.error('Column name does not match')
      return
    }

    setIsDeletingCol(true)
    try {
      await deleteCustomColumn(deletingHeaderCol.id)
      showToast.success(`Column "${deletingHeaderCol.label}" deleted`)
      setDeletingHeaderCol(null)
      setConfirmDeleteInput('')
      await refetchCustomCols()
      await refetch()
    } catch (err: any) {
      showToast.error(err?.response?.data?.detail || 'Failed to delete column')
    } finally {
      setIsDeletingCol(false)
    }
  }

  // Saved Views handlers
  const handleSaveView = () => {
    if (!newViewName.trim()) return
    const newView: SavedExplorerView = {
      name: newViewName.trim(),
      filters: [...filters],
      columns: [...visibleColNames],
      sort: sortCol ? { column: sortCol, dir: sortDir } : undefined,
    }
    const updated = [...savedViews.filter((v) => v.name !== newView.name), newView]
    setSavedViews(updated)
    localStorage.setItem('mobileum_explorer_saved_views', JSON.stringify(updated))
    setNewViewName('')
    setShowSaveViewModal(false)
    showToast.success(`View "${newView.name}" saved!`)
  }

  const handleApplyView = (view: SavedExplorerView) => {
    setFilters(view.filters || [])
    if (view.columns && view.columns.length > 0) {
      setVisibleColNames(view.columns)
    }
    if (view.sort) {
      setSortCol(view.sort.column)
      setSortDir(view.sort.dir)
    }
    setPage(1)
    showToast.success(`Applied view "${view.name}"`)
  }

  const handleDeleteView = (viewName: string) => {
    const updated = savedViews.filter((v) => v.name !== viewName)
    setSavedViews(updated)
    localStorage.setItem('mobileum_explorer_saved_views', JSON.stringify(updated))
  }

  // Filter builder row addition
  const handleAddFilterRule = () => {
    const firstCol = allColumns[0]?.name || 'Opportunity Name'
    setFilters([...filters, { column: firstCol, operator: 'contains', value: '' }])
  }

  const handleUpdateFilterRule = (idx: number, patch: Partial<FilterRule>) => {
    const updated = [...filters]
    updated[idx] = { ...updated[idx], ...patch }
    // If column changed, reset operator to first matching operator
    if (patch.column && patch.column !== filters[idx].column) {
      const meta = allColumns.find((c) => c.name === patch.column)
      if (meta?.type === 'currency' || meta?.type === 'number') {
        updated[idx].operator = '='
      } else if (meta?.type === 'date') {
        updated[idx].operator = 'on'
      } else if (meta?.type === 'boolean') {
        updated[idx].operator = 'is true'
      } else {
        updated[idx].operator = 'contains'
      }
      updated[idx].value = ''
      updated[idx].value_to = undefined
    }
    setFilters(updated)
  }

  const handleRemoveFilterRule = (idx: number) => {
    setFilters(filters.filter((_, i) => i !== idx))
  }

  // Sorting click handler
  const handleSort = (colName: string) => {
    if (sortCol === colName) {
      if (sortDir === 'asc') setSortDir('desc')
      else {
        setSortCol(null)
        setSortDir('asc')
      }
    } else {
      setSortCol(colName)
      setSortDir('asc')
    }
    setPage(1)
  }

  // Render cell formatting
  const formatCellValue = (val: any, colName?: string) => {
    if (val === null || val === undefined || String(val).trim() === '') {
      return <span className="text-[var(--text-muted)] opacity-60">—</span>
    }
    if (colName && (/^months\s*delayed/i.test(colName.trim()) || colName.trim() === 'months_delayed')) {
      return formatMonthsDelayed(val, { zeroLabel: 'On schedule' })
    }
    if (colName && (/^probability/i.test(colName.trim()) || colName.trim() === 'probability_pct')) {
      const n = typeof val === 'number' ? val : Number(val)
      if (Number.isFinite(n)) return Number.isInteger(n) ? `${n}%` : `${n.toFixed(1)}%`
    }
    if (typeof val === 'number' && !Number.isInteger(val)) {
      return Number(val.toFixed(2)).toString()
    }
    return String(val)
  }

  // Filter visible columns based on picker search
  const filteredColsForPicker = useMemo(() => {
    if (!colSearchQuery.trim()) return allColumns
    const q = colSearchQuery.toLowerCase()
    return allColumns.filter((c) => c.name.toLowerCase().includes(q))
  }, [allColumns, colSearchQuery])

  // Resolve live row data from latest fetched rows so contact/annotation edits appear immediately without reload
  const liveSelectedRowData = useMemo(() => {
    if (!selectedRowData) return null
    const targetId = selectedRowData._opp_id_18 || selectedRowData['Opportunity ID 18 Digit'] || selectedRowData._id
    if (!targetId) return selectedRowData
    return rows.find((r: any) => (r._opp_id_18 || r['Opportunity ID 18 Digit'] || r._id) === targetId) || selectedRowData
  }, [selectedRowData, rows])

  // Filter drawer properties based on search query
  const drawerFields = useMemo(() => {
    if (!liveSelectedRowData) return []
    const originalOrder = allColumns.map((c) => c.name)
    const list = originalOrder.map((colName) => ({
      name: colName,
      value: liveSelectedRowData[colName],
    }))
    if (!drawerSearchQuery.trim()) return list
    const q = drawerSearchQuery.toLowerCase()
    return list.filter(
      (f) => f.name.toLowerCase().includes(q) || String(f.value || '').toLowerCase().includes(q)
    )
  }, [liveSelectedRowData, allColumns, drawerSearchQuery])

  const explorerSections = useMemo(() => {
    const list: { id: string; title: string }[] = []
    list.push({ id: 'explorer-header', title: 'Controls & Summary' })
    list.push({ id: 'explorer-quick-filters', title: 'Quick Filters' })
    if (showFilterBuilder) {
      list.push({ id: 'explorer-filter-builder', title: 'Filter Builder' })
    }
    if (showColPicker) {
      list.push({ id: 'explorer-col-picker', title: 'Column Chooser' })
    }
    list.push({ id: 'explorer-table', title: 'Data Explorer Table' })
    return list
  }, [showFilterBuilder, showColPicker])

  if (!activeSnapshotId) {
    return <PageNoSnapshotState />
  }

  if (rowsResp?.error) {
    return <PageErrorState message={rowsResp.error} onRetry={() => refetch()} />
  }

  return (
    <div className="space-y-4 max-w-full" id="data-explorer-page">
      <SectionNav sections={explorerSections} />

      {/* ── Top Header Strip ─────────────────────────────────────────────── */}
      <div id="explorer-header" className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pb-3 border-b border-[var(--border)] scroll-mt-24">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-black text-[var(--text-primary)] whitespace-nowrap">Data Explorer</h1>
            <span className="text-xs px-2.5 py-0.5 rounded-full bg-teal-500/10 text-teal-600 dark:text-teal-400 font-semibold border border-teal-500/20 whitespace-nowrap">
              {isKam ? 'My Portfolio Deals' : 'Full Excel View'}
            </span>
            {/* Reconciliation Badge (hidden for KAM) */}
            {!isKam && (
              <button
                type="button"
                onClick={() => setShowReconcileModal(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 hover:bg-emerald-500/20 transition-colors whitespace-nowrap"
                id="explorer-reconcile-badge"
                title="Click to view reconciliation with raw Excel Renewals scope"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Reconciliation</span>
              </button>
            )}
          </div>
          <p className="text-xs text-[var(--text-muted)] mt-1 font-medium">
            Showing <strong className="text-[var(--text-primary)]">{formatCount(totalCount)}</strong> of{' '}
            {formatCount(totalCount)} rows ·{' '}
            <strong className="text-[#00A3AD]">{formatACV(totalACV)}</strong> ACV
          </p>
        </div>

        {/* Single-row Desktop Action Controls */}
        <div className="flex flex-wrap xl:flex-nowrap items-center gap-2 shrink-0">
          {/* Quick Search across deals & custom columns */}
          <div className="h-9 flex items-center gap-1.5 bg-[var(--bg-card)] border border-[var(--border)] rounded-lg px-2.5 text-xs">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)] shrink-0" />
            <input
              type="text"
              placeholder="Search deals..."
              value={dealSearchQuery}
              onChange={(e) => {
                setDealSearchQuery(e.target.value)
                setPage(1)
              }}
              className="bg-transparent text-xs text-[var(--text-primary)] outline-none w-36 xl:w-44 placeholder:text-[var(--text-muted)]"
              id="explorer-deals-search-input"
            />
            {dealSearchQuery && (
              <button
                type="button"
                onClick={() => setDealSearchQuery('')}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* + Add custom column button (Admin/Management only) */}
          {!isKam && (
            <button
              type="button"
              disabled={!isAdmin}
              onClick={() => setShowAddColsModal(true)}
              className="h-9 inline-flex items-center gap-1.5 px-3 rounded-lg text-xs font-semibold border border-teal-500/30 bg-teal-500/10 text-teal-700 dark:text-teal-300 hover:bg-teal-500/20 transition-all disabled:opacity-40 disabled:hover:bg-teal-500/10 disabled:cursor-not-allowed whitespace-nowrap"
              title={isAdmin ? 'Add custom column' : 'Sign in as admin to add custom column'}
              id="explorer-add-columns-btn"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" />
              <span>Add column</span>
            </button>
          )}

          {/* Column Picker Button */}
          <button
            type="button"
            onClick={() => setShowColPicker(!showColPicker)}
            className={`h-9 inline-flex items-center gap-1.5 px-3 rounded-lg text-xs font-semibold border transition-all whitespace-nowrap ${showColPicker
                ? 'bg-teal-500/10 border-teal-500 text-teal-600 dark:text-teal-400'
                : 'bg-[var(--bg-card)] border-[var(--border)] text-[var(--text-secondary)] hover:border-teal-500/40'
              }`}
            title="Show / hide columns"
            id="explorer-columns-btn"
          >
            <Columns className="w-3.5 h-3.5 shrink-0" />
            <span>Columns ({visibleColNames.length}/{allColumns.length})</span>
          </button>

          {/* Filter Builder Toggle */}
          <button
            type="button"
            onClick={() => setShowFilterBuilder(!showFilterBuilder)}
            className={`h-9 inline-flex items-center gap-1.5 px-3 rounded-lg text-xs font-semibold border transition-all whitespace-nowrap ${showFilterBuilder || filters.length > 0
                ? 'bg-[#12284C] text-white border-[#12284C]'
                : 'bg-[var(--bg-card)] border-[var(--border)] text-[var(--text-secondary)] hover:border-slate-400'
              }`}
            title="Advanced Filter Builder"
            id="explorer-filter-builder-btn"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
            <span>Filter Builder{filters.length > 0 ? ` (${filters.length})` : ''}</span>
          </button>

          {/* ONE Unified Download Button with Dropdown Menu */}
          <div className="relative inline-block text-left" ref={downloadMenuRef}>
            <button
              type="button"
              onClick={() => setDownloadMenuOpen(!downloadMenuOpen)}
              disabled={isDownloading}
              className="h-9 inline-flex items-center gap-1.5 px-3 rounded-lg text-xs font-semibold border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20 transition-all disabled:opacity-50 whitespace-nowrap"
              id="explorer-download-menu-btn"
              title="Download table as Excel or CSV"
            >
              {isDownloading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Download className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              )}
              <span>Download table</span>
              <ChevronDown className="w-3.5 h-3.5 opacity-70 shrink-0" />
            </button>

            {downloadMenuOpen && (
              <div className="absolute right-0 top-full mt-1.5 w-64 rounded-xl bg-white dark:bg-slate-800 shadow-2xl border border-slate-200 dark:border-slate-700 py-1.5 z-50 text-xs font-normal animate-in fade-in-50">
                <div className="px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Excel (.xlsx)
                </div>
                <button
                  type="button"
                  onClick={() => handleDownload('xlsx', 'all')}
                  className="w-full text-left px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-700/60 flex items-center justify-between text-slate-800 dark:text-slate-200"
                >
                  <span className="font-medium">All Rows of Snapshot</span>
                  <span className="text-xs text-slate-400">({totalCount})</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownload('xlsx', 'filtered')}
                  className="w-full text-left px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-700/60 flex items-center justify-between text-slate-800 dark:text-slate-200"
                >
                  <span className="font-medium">Filtered Rows Only</span>
                  <span className="text-xs text-slate-400">({filteredRows.length})</span>
                </button>

                <div className="h-px bg-slate-100 dark:bg-slate-700 my-1" />

                <div className="px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  CSV (.csv)
                </div>
                <button
                  type="button"
                  onClick={() => handleDownload('csv', 'all')}
                  className="w-full text-left px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-700/60 flex items-center justify-between text-slate-800 dark:text-slate-200"
                >
                  <span className="font-medium">All Rows of Snapshot</span>
                  <span className="text-xs text-slate-400">({totalCount})</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownload('csv', 'filtered')}
                  className="w-full text-left px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-700/60 flex items-center justify-between text-slate-800 dark:text-slate-200"
                >
                  <span className="font-medium">Filtered Rows Only</span>
                  <span className="text-xs text-slate-400">({filteredRows.length})</span>
                </button>
              </div>
            )}
          </div>

          {/* More Menu (Audit Log & Manage custom columns) */}
          <div className="relative inline-block text-left" ref={moreMenuRef}>
            <button
              type="button"
              onClick={() => setMoreMenuOpen(!moreMenuOpen)}
              className="h-9 inline-flex items-center gap-1 px-2.5 rounded-lg text-xs font-semibold border border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-slate-400 transition-all whitespace-nowrap"
              id="explorer-more-menu-btn"
              title="More actions (Audit Log, Manage custom columns)"
            >
              <MoreHorizontal className="w-4 h-4 shrink-0" />
              <span>More</span>
            </button>

            {moreMenuOpen && (
              <div className="absolute right-0 top-full mt-1.5 w-56 rounded-xl bg-white dark:bg-slate-800 shadow-2xl border border-slate-200 dark:border-slate-700 py-1.5 z-50 text-xs font-medium">
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false)
                    setShowChangeLogModal(true)
                  }}
                  className="w-full text-left px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-700/60 flex items-center gap-2 text-indigo-700 dark:text-indigo-300"
                  id="explorer-change-log-btn"
                >
                  <History className="w-3.5 h-3.5 shrink-0" />
                  <span>Audit Log</span>
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false)
                      setShowManageCols(true)
                    }}
                    className="w-full text-left px-3 py-2 hover:bg-slate-50 dark:hover:bg-slate-700/60 flex items-center gap-2 text-purple-700 dark:text-purple-300"
                    id="explorer-manage-columns-btn"
                  >
                    <Sliders className="w-3.5 h-3.5 shrink-0" />
                    <span>Manage custom columns</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <ExcludedTypesNote excluded={rowsResp?.other_types_excluded} />

      {/* ── Quick Filter Row (Structured Grid Layout) ────────────────────── */}
      <Card id="explorer-quick-filters" padding="sm" className="space-y-2.5 scroll-mt-24">
        {/* Quick Filters Header & Active Summary + Clear all */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 min-w-0">
            <span className="font-bold text-xs uppercase tracking-wider text-[var(--text-muted)]">
              Quick Filters
            </span>
            {activeChipsCount > 0 && (
              <span className="text-xs px-2.5 py-0.5 rounded-full font-semibold bg-[#00A3AD]/10 text-[#00A3AD] border border-[#00A3AD]/20">
                {activeChipsCount} active
              </span>
            )}
            {activeChipsCount > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                {selectedSalesTypes.length > 0 && <span className="px-2 py-0.5 rounded bg-[var(--bg-secondary)] border border-[var(--border)]">Sales: {selectedSalesTypes.join(', ')}</span>}
                {selectedFiscalPeriods.length > 0 && <span className="px-2 py-0.5 rounded bg-[var(--bg-secondary)] border border-[var(--border)]">Period: {selectedFiscalPeriods.join(', ')}</span>}
                {selectedForecastCats.length > 0 && <span className="px-2 py-0.5 rounded bg-[var(--bg-secondary)] border border-[var(--border)]">Forecast: {selectedForecastCats.join(', ')}</span>}
                {selectedApprovals.length > 0 && <span className="px-2 py-0.5 rounded bg-[var(--bg-secondary)] border border-[var(--border)]">Approval: {selectedApprovals.join(', ')}</span>}
                {selectedRegions.length > 0 && <span className="px-2 py-0.5 rounded bg-[var(--bg-secondary)] border border-[var(--border)]">Region: {selectedRegions.join(', ')}</span>}
                {selectedBUs.length > 0 && <span className="px-2 py-0.5 rounded bg-[var(--bg-secondary)] border border-[var(--border)]">BU: {selectedBUs.join(', ')}</span>}
                {includeDeletedLost && <span className="px-2 py-0.5 rounded bg-[var(--bg-secondary)] border border-[var(--border)]">Deleted & Lost included</span>}
              </div>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {activeChipsCount > 0 && (
              <button
                type="button"
                onClick={handleClearAllFilters}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 rounded-md font-semibold border border-rose-500/20 transition-colors"
                id="explorer-clear-all-filters-btn"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Clear all</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsFiltersCollapsed((prev) => !prev)}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-md border border-[var(--border)] bg-[var(--bg-secondary)] hover:bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors"
              id="explorer-collapse-filters-toggle"
            >
              {isFiltersCollapsed ? (
                <>
                  <ChevronDown className="w-3.5 h-3.5" />
                  <span>Expand filters</span>
                </>
              ) : (
                <>
                  <ChevronUp className="w-3.5 h-3.5" />
                  <span>Collapse filters</span>
                </>
              )}
            </button>
          </div>
        </div>

        {/* Quick Filter Body (Structured Grid Rows) */}
        {!isFiltersCollapsed && (
          <div className="divide-y divide-[var(--border)] border-t border-[var(--border)] text-xs">
            {/* Row 1: Sales Type + Include Deleted & Lost */}
            <div className="py-2 flex flex-col sm:flex-row sm:items-center gap-2">
              <span className="font-bold text-xs uppercase tracking-wider text-[var(--text-muted)] w-28 shrink-0">
                Sales Type
              </span>
              <div className="flex-1 flex flex-wrap items-center justify-between gap-2 min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(quickFiltersData?.sales_types || []).map((st: any) => {
                    const active = selectedSalesTypes.includes(st.name)
                    return (
                      <button
                        key={st.name}
                        type="button"
                        onClick={() => toggleQuickFilter(selectedSalesTypes, setSelectedSalesTypes, st.name)}
                        className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-all whitespace-nowrap ${active
                            ? 'bg-[#12284C] text-white border-[#12284C] shadow-xs'
                            : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] border-[var(--border)] hover:bg-[var(--bg-card)]'
                          }`}
                        id={`quick-filter-st-${st.name.replace(/\s+/g, '-').toLowerCase()}`}
                      >
                        {st.name} <span className="opacity-70 ml-1">({st.count})</span>
                      </button>
                    )
                  })}
                </div>
                <label className="flex items-center gap-1.5 cursor-pointer text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--text-primary)] select-none shrink-0">
                  <input
                    type="checkbox"
                    checked={includeDeletedLost}
                    onChange={(e) => {
                      setIncludeDeletedLost(e.target.checked)
                      setPage(1)
                    }}
                    className="rounded border-[var(--border)] text-[#00A3AD] focus:ring-0 w-3.5 h-3.5 cursor-pointer"
                    id="explorer-toggle-deleted-lost"
                  />
                  <span>Include Deleted & Lost</span>
                </label>
              </div>
            </div>

            {/* Row 2: Period */}
            {quickFiltersData?.fiscal_periods && quickFiltersData.fiscal_periods.length > 0 && (() => {
              const filteredPeriods = quickFiltersData.fiscal_periods.filter((fp: any) =>
                !periodFilterSearch || fp.name.toLowerCase().includes(periodFilterSearch.toLowerCase())
              )
              const hasMorePeriods = filteredPeriods.length > 7
              const visiblePeriods = (hasMorePeriods && !showAllPeriods && !periodFilterSearch)
                ? filteredPeriods.slice(0, 7)
                : filteredPeriods

              return (
                <div className="py-2 flex flex-col sm:flex-row sm:items-center gap-2">
                  <span className="font-bold text-xs uppercase tracking-wider text-[var(--text-muted)] w-28 shrink-0">
                    Period
                  </span>
                  <div className="flex-1 flex flex-wrap items-center gap-1.5 min-w-0">
                    {quickFiltersData.fiscal_periods.length > 12 && (
                      <input
                        type="text"
                        placeholder="Search period..."
                        value={periodFilterSearch}
                        onChange={(e) => setPeriodFilterSearch(e.target.value)}
                        className="px-2 py-1 rounded-md border border-[var(--border)] bg-[var(--bg-secondary)] text-xs text-[var(--text-primary)] w-28 focus:outline-none"
                      />
                    )}
                    {visiblePeriods.map((fp: any) => {
                      const active = selectedFiscalPeriods.includes(fp.name)
                      return (
                        <button
                          key={fp.name}
                          type="button"
                          onClick={() => toggleQuickFilter(selectedFiscalPeriods, setSelectedFiscalPeriods, fp.name)}
                          className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-all whitespace-nowrap ${active
                              ? 'bg-[#00A3AD] text-white border-[#00A3AD] shadow-xs'
                              : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] border-[var(--border)] hover:bg-[var(--bg-card)]'
                            }`}
                          id={`quick-filter-period-${fp.name.toLowerCase()}`}
                        >
                          {fp.name} <span className="opacity-70 ml-0.5">({fp.count})</span>
                        </button>
                      )
                    })}
                    {hasMorePeriods && !periodFilterSearch && (
                      <button
                        type="button"
                        onClick={() => setShowAllPeriods(v => !v)}
                        className="px-2 py-1 rounded-md text-xs font-semibold text-[#00A3AD] hover:underline whitespace-nowrap"
                      >
                        {showAllPeriods ? 'Show less' : `Show all (${filteredPeriods.length})`}
                      </button>
                    )}
                  </div>
                </div>
              )
            })()}

            {/* Row 3: Forecast */}
            <div className="py-2 flex flex-col sm:flex-row sm:items-center gap-2">
              <span className="font-bold text-xs uppercase tracking-wider text-[var(--text-muted)] w-28 shrink-0">
                Forecast
              </span>
              <div className="flex-1 flex flex-wrap items-center gap-1.5 min-w-0">
                {(quickFiltersData?.forecast_categories || []).map((fc: any) => {
                  const active = selectedForecastCats.includes(fc.name)
                  return (
                    <button
                      key={fc.name}
                      type="button"
                      onClick={() => toggleQuickFilter(selectedForecastCats, setSelectedForecastCats, fc.name)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-all whitespace-nowrap ${active
                          ? 'bg-[#12284C] text-white border-[#12284C] shadow-xs'
                          : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] border-[var(--border)] hover:bg-[var(--bg-card)]'
                        }`}
                      id={`quick-filter-fc-${fc.name.toLowerCase()}`}
                    >
                      {fc.name} <span className="opacity-70 ml-0.5">({fc.count})</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Row 4: Approval */}
            <div className="py-2 flex flex-col sm:flex-row sm:items-center gap-2">
              <span className="font-bold text-xs uppercase tracking-wider text-[var(--text-muted)] w-28 shrink-0">
                Approval
              </span>
              <div className="flex-1 flex flex-wrap items-center gap-1.5 min-w-0">
                {(quickFiltersData?.approval_statuses || []).map((app: any) => {
                  const active = selectedApprovals.includes(app.name)
                  return (
                    <button
                      key={app.name}
                      type="button"
                      onClick={() => toggleQuickFilter(selectedApprovals, setSelectedApprovals, app.name)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-all whitespace-nowrap ${active
                          ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                          : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] border-[var(--border)] hover:bg-[var(--bg-card)]'
                        }`}
                      id={`quick-filter-app-${app.name.toLowerCase().replace(/\s+/g, '-')}`}
                    >
                      {app.name} <span className="opacity-70 ml-0.5">({app.count})</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Row 5: Region */}
            {(() => {
              const regs = quickFiltersData?.regions || []
              const hasMoreRegs = regs.length > 7
              const visibleRegs = hasMoreRegs && !showAllRegions ? regs.slice(0, 7) : regs
              return (
                <div className="py-2 flex flex-col sm:flex-row sm:items-center gap-2">
                  <span className="font-bold text-xs uppercase tracking-wider text-[var(--text-muted)] w-28 shrink-0">
                    Region
                  </span>
                  <div className="flex-1 flex flex-wrap items-center gap-1.5 min-w-0">
                    {visibleRegs.map((reg: any) => {
                      const active = selectedRegions.includes(reg.name)
                      return (
                        <button
                          key={reg.name}
                          type="button"
                          onClick={() => toggleQuickFilter(selectedRegions, setSelectedRegions, reg.name)}
                          className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-all whitespace-nowrap ${active
                              ? 'bg-[#12284C] text-white border-[#12284C] shadow-xs'
                              : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] border-[var(--border)] hover:bg-[var(--bg-card)]'
                            }`}
                          id={`quick-filter-reg-${reg.name.toLowerCase().replace(/\s+/g, '-')}`}
                        >
                          {reg.name} <span className="opacity-70 ml-0.5">({reg.count})</span>
                        </button>
                      )
                    })}
                    {hasMoreRegs && (
                      <button
                        type="button"
                        onClick={() => setShowAllRegions(v => !v)}
                        className="px-2 py-1 rounded-md text-xs font-semibold text-[#00A3AD] hover:underline whitespace-nowrap"
                      >
                        {showAllRegions ? 'Show less' : `Show all (${regs.length})`}
                      </button>
                    )}
                  </div>
                </div>
              )
            })()}

            {/* Row 6: BU */}
            {(() => {
              const filteredBUs = (quickFiltersData?.business_units || []).filter((bu: any) =>
                !buFilterSearch || bu.name.toLowerCase().includes(buFilterSearch.toLowerCase())
              )
              const hasMoreBUs = filteredBUs.length > 7
              const visibleBUs = (hasMoreBUs && !showAllBUs && !buFilterSearch)
                ? filteredBUs.slice(0, 7)
                : filteredBUs
              return (
                <div className="py-2 flex flex-col sm:flex-row sm:items-start gap-2">
                  <span className="font-bold text-xs uppercase tracking-wider text-[var(--text-muted)] w-28 shrink-0 pt-1">
                    BU
                  </span>
                  <div className="flex-1 space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(quickFiltersData?.business_units || []).length > 12 && (
                        <input
                          type="text"
                          placeholder="Search BU..."
                          value={buFilterSearch}
                          onChange={(e) => setBuFilterSearch(e.target.value)}
                          className="px-2 py-1 rounded-md border border-[var(--border)] bg-[var(--bg-secondary)] text-xs text-[var(--text-primary)] w-28 focus:outline-none"
                        />
                      )}
                      {visibleBUs.map((bu: any) => {
                        const active = selectedBUs.includes(bu.name)
                        return (
                          <button
                            key={bu.name}
                            type="button"
                            onClick={() => toggleQuickFilter(selectedBUs, setSelectedBUs, bu.name)}
                            className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-all whitespace-nowrap ${active
                                ? 'bg-purple-600 text-white border-purple-600 shadow-xs'
                                : 'bg-[var(--bg-secondary)] text-[var(--text-secondary)] border-[var(--border)] hover:bg-[var(--bg-card)]'
                              }`}
                            id={`quick-filter-bu-${bu.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                          >
                            {bu.name} <span className="opacity-70 ml-0.5">({bu.count})</span>
                          </button>
                        )
                      })}
                      {hasMoreBUs && !buFilterSearch && (
                        <button
                          type="button"
                          onClick={() => setShowAllBUs(v => !v)}
                          className="px-2 py-1 rounded-md text-xs font-semibold text-[#00A3AD] hover:underline whitespace-nowrap"
                        >
                          {showAllBUs ? 'Show less' : `Show all (${filteredBUs.length})`}
                        </button>
                      )}
                    </div>
                    <p className="text-xs text-[var(--text-muted)] italic">
                      {isKam ? 'Counts match active deals shown below' : 'As stored in the Excel'}
                    </p>
                  </div>
                </div>
              )
            })()}
          </div>
        )}
      </Card>


      {/* ── Filter Builder Popover / Panel ───────────────────────────────── */}
      {showFilterBuilder && (
        <Card id="explorer-filter-builder" padding="md" className="space-y-4 border-[#00A3AD]/30 bg-[var(--bg-card)] shadow-lg scroll-mt-24">
          <div className="flex items-center justify-between border-b border-[var(--border)] pb-2">
            <div className="flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-[#00A3AD]" />
              <h3 className="font-bold text-sm text-[var(--text-primary)]">Custom Filter Builder</h3>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowSaveViewModal(true)}
                className="flex items-center gap-1 text-xs px-2.5 py-1 rounded bg-[var(--bg-secondary)] hover:bg-[var(--bg-hover)] text-[var(--text-primary)] border border-[var(--border)] font-medium"
              >
                <Bookmark className="w-3.5 h-3.5 text-[#00A3AD]" />
                <span>Save View</span>
              </button>
              <button
                type="button"
                onClick={() => setShowFilterBuilder(false)}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Active Quick Filters shown as removable chips in the filter builder */}
          {activeChipsCount > 0 && (
            <div className="space-y-1.5 p-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border)]">
              <div className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                Active Quick Filters:
              </div>
              <div className="flex flex-wrap gap-1.5">
                {selectedSalesTypes.map((st) => (
                  <span
                    key={`st-${st}`}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs bg-[#12284C] text-white"
                  >
                    Sales Type = {st}
                    <button
                      type="button"
                      onClick={() => toggleQuickFilter(selectedSalesTypes, setSelectedSalesTypes, st)}
                      className="hover:opacity-75"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
                {selectedFiscalPeriods.map((fp) => (
                  <span
                    key={`fp-${fp}`}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs bg-[#00A3AD] text-white"
                  >
                    Period = {fp}
                    <button
                      type="button"
                      onClick={() =>
                        toggleQuickFilter(selectedFiscalPeriods, setSelectedFiscalPeriods, fp)
                      }
                      className="hover:opacity-75"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
                {selectedForecastCats.map((fc) => (
                  <span
                    key={`fc-${fc}`}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs bg-[#12284C] text-white"
                  >
                    Forecast = {fc}
                    <button
                      type="button"
                      onClick={() =>
                        toggleQuickFilter(selectedForecastCats, setSelectedForecastCats, fc)
                      }
                      className="hover:opacity-75"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
                {selectedApprovals.map((app) => (
                  <span
                    key={`app-${app}`}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs bg-amber-600 text-white"
                  >
                    Approval = {app}
                    <button
                      type="button"
                      onClick={() =>
                        toggleQuickFilter(selectedApprovals, setSelectedApprovals, app)
                      }
                      className="hover:opacity-75"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
                {selectedRegions.map((reg) => (
                  <span
                    key={`reg-${reg}`}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs bg-[#12284C] text-white"
                  >
                    Region = {reg}
                    <button
                      type="button"
                      onClick={() =>
                        toggleQuickFilter(selectedRegions, setSelectedRegions, reg)
                      }
                      className="hover:opacity-75"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
                {selectedBUs.map((bu) => (
                  <span
                    key={`bu-${bu}`}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs bg-purple-700 text-white"
                  >
                    BU = {bu}
                    <button
                      type="button"
                      onClick={() => toggleQuickFilter(selectedBUs, setSelectedBUs, bu)}
                      className="hover:opacity-75"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ))}
                {!includeDeletedLost && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs bg-slate-700 text-white">
                    Exclude Deleted & Lost
                    <button
                      type="button"
                      onClick={() => setIncludeDeletedLost(true)}
                      className="hover:opacity-75"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                )}
              </div>
            </div>
          )}

          {/* Rules List */}
          {filters.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)] italic py-2">
              No custom filters defined yet. Click "Add Filter Rule" to construct complex queries.
            </p>
          ) : (
            <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
              {filters.map((rule, idx) => {
                const meta = allColumns.find((c) => c.name === rule.column)
                const colType = meta?.type || 'text'
                const ops =
                  colType === 'currency' || colType === 'number'
                    ? NUMBER_OPERATORS
                    : colType === 'date'
                      ? DATE_OPERATORS
                      : colType === 'boolean'
                        ? BOOLEAN_OPERATORS
                        : TEXT_OPERATORS

                return (
                  <div
                    key={idx}
                    className="flex flex-wrap sm:flex-nowrap items-center gap-2 p-2 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border)] text-xs"
                  >
                    {/* Group prefix if not first */}
                    <span className="font-semibold text-[10px] text-[var(--text-muted)] uppercase w-8">
                      {idx === 0 ? 'Where' : 'And'}
                    </span>

                    {/* Column Select */}
                    <select
                      value={rule.column}
                      onChange={(e) => handleUpdateFilterRule(idx, { column: e.target.value })}
                      className="px-2 py-1 rounded border border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-primary)] font-medium max-w-[200px]"
                    >
                      {allColumns.map((c) => (
                        <option key={c.name} value={c.name}>
                          {c.name}
                        </option>
                      ))}
                    </select>

                    {/* Operator Select */}
                    <select
                      value={rule.operator}
                      onChange={(e) => handleUpdateFilterRule(idx, { operator: e.target.value })}
                      className="px-2 py-1 rounded border border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-primary)] font-medium"
                    >
                      {ops.map((o) => (
                        <option key={o.value} value={o.value}>
                          {o.label}
                        </option>
                      ))}
                    </select>

                    {/* Value Input */}
                    {!['is empty', 'is not empty', 'is true', 'is false'].includes(rule.operator) && (
                      <input
                        type={colType === 'number' || colType === 'currency' ? 'number' : 'text'}
                        placeholder="Value..."
                        value={rule.value || ''}
                        onChange={(e) => handleUpdateFilterRule(idx, { value: e.target.value })}
                        className="px-2 py-1 rounded border border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-primary)] flex-1 min-w-[120px]"
                      />
                    )}

                    {/* Value To for 'between' */}
                    {['between', 'date between'].includes(rule.operator) && (
                      <input
                        type={colType === 'number' || colType === 'currency' ? 'number' : 'text'}
                        placeholder="To..."
                        value={rule.value_to || ''}
                        onChange={(e) => handleUpdateFilterRule(idx, { value_to: e.target.value })}
                        className="px-2 py-1 rounded border border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-primary)] flex-1 min-w-[120px]"
                      />
                    )}

                    {/* Remove rule */}
                    <button
                      type="button"
                      onClick={() => handleRemoveFilterRule(idx)}
                      className="text-red-500 hover:text-red-700 p-1"
                      title="Remove condition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )
              })}
            </div>
          )}

          <div className="flex items-center justify-between pt-2">
            <button
              type="button"
              onClick={handleAddFilterRule}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#12284C] text-white text-xs font-semibold hover:bg-[#1B365D]"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Filter Rule</span>
            </button>

            {/* Saved Views dropdown list */}
            {savedViews.length > 0 && (
              <div className="flex items-center gap-1.5 text-xs">
                <span className="text-[var(--text-muted)] font-medium">Saved Views:</span>
                <div className="flex gap-1">
                  {savedViews.map((sv) => (
                    <span
                      key={sv.name}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[var(--bg-secondary)] border border-[var(--border)] text-[var(--text-secondary)]"
                    >
                      <button
                        type="button"
                        onClick={() => handleApplyView(sv)}
                        className="font-medium hover:text-[#00A3AD]"
                      >
                        {sv.name}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteView(sv.name)}
                        className="text-red-400 hover:text-red-600"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </Card>
      )}

      {/* ── Column Chooser Modal / Drawer ─────────────────────────────────── */}
      {showColPicker && (
        <Card id="explorer-col-picker" padding="md" className="space-y-3 bg-[var(--bg-card)] shadow-lg border-teal-500/30 scroll-mt-24">
          <div className="flex items-center justify-between border-b border-[var(--border)] pb-2">
            <div className="flex items-center gap-2">
              <Columns className="w-4 h-4 text-teal-600" />
              <h3 className="font-bold text-sm text-[var(--text-primary)]">
                Column Chooser ({visibleColNames.length} of {allColumns.length} selected)
              </h3>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleShowAllCols}
                className="text-xs px-2.5 py-1 rounded bg-[var(--bg-secondary)] text-[var(--text-primary)] border border-[var(--border)] hover:bg-[var(--bg-hover)] font-medium"
              >
                Show All {allColumns.length}
              </button>
              <button
                type="button"
                onClick={handleResetToExcelOrder}
                className="text-xs px-2.5 py-1 rounded bg-[var(--bg-secondary)] text-[var(--text-primary)] border border-[var(--border)] hover:bg-[var(--bg-hover)] font-medium"
              >
                Reset to Excel Order
              </button>
              <button
                type="button"
                onClick={() => setShowColPicker(false)}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)] ml-2"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 bg-[var(--bg-secondary)] px-2.5 py-1.5 rounded-lg border border-[var(--border)]">
            <Search className="w-3.5 h-3.5 text-[var(--text-muted)]" />
            <input
              type="text"
              placeholder="Search columns..."
              value={colSearchQuery}
              onChange={(e) => setColSearchQuery(e.target.value)}
              className="bg-transparent text-xs text-[var(--text-primary)] outline-none w-full"
            />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-1.5 max-h-64 overflow-y-auto p-1">
            {filteredColsForPicker.map((col) => {
              const isSelected = visibleColNames.includes(col.name)
              return (
                <label
                  key={col.name}
                  className={`flex items-center gap-1.5 p-1.5 rounded border text-xs cursor-pointer select-none transition-colors ${isSelected
                      ? 'bg-teal-500/10 border-teal-500/30 text-teal-700 dark:text-teal-300 font-medium'
                      : 'bg-[var(--bg-secondary)] border-[var(--border)] text-[var(--text-muted)]'
                    }`}
                >
                  <input
                    type="checkbox"
                    checked={isSelected}
                    onChange={() => handleToggleCol(col.name)}
                    className="rounded border-[var(--border)] text-teal-600 focus:ring-0 w-3 h-3"
                  />
                  <span className="truncate" title={col.name}>
                    {col.name}
                  </span>
                </label>
              )
            })}
          </div>
        </Card>
      )}

      {/* ── Virtualised / Sticky Header Table ────────────────────────────── */}
      <Card id="explorer-table" padding="none" className="overflow-hidden border-[var(--border)] shadow-sm scroll-mt-24">
        <div className="overflow-x-auto max-h-[600px] overflow-y-auto relative" id="explorer-table-container">
          <table className="data-table min-w-max w-full text-xs text-left border-collapse">
            {/* Sticky Header */}
            <thead className="sticky top-0 bg-[var(--bg-secondary)] z-20 shadow-sm border-b border-[var(--border)]">
              <tr>
                {/* Pinned First Column: # (Index) or ID */}
                <th className="sticky left-0 bg-[var(--bg-secondary)] z-30 px-3 py-2.5 font-bold text-[var(--text-primary)] border-r border-[var(--border)] w-12 text-center">
                  #
                </th>
                {visibleColNames.map((colName, cIdx) => {
                  const isSorted = sortCol === colName
                  const colMeta = allColumns.find((c) => c.name === colName || c.key === colName)
                  const customCol = customColsList.find((c) => c.label === colName || c.key === colName)
                  const isCustom = Boolean(colMeta?.is_custom || customCol)
                  const isExcelHeader = allColumns.some(
                    (c) => !c.is_custom && c.name.trim().toLowerCase() === colName.trim().toLowerCase()
                  )
                  const isClash = isCustom && isExcelHeader

                  return (
                    <th
                      key={colName}
                      className={`px-3 py-2.5 font-bold whitespace-nowrap select-none border-r border-[var(--border)] last:border-r-0 ${isClash
                          ? 'bg-purple-100/70 dark:bg-purple-950/40 text-purple-900 dark:text-purple-200 border-purple-200 dark:border-purple-800'
                          : isCustom
                            ? 'bg-teal-50/50 dark:bg-teal-950/20 text-[var(--text-primary)]'
                            : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)]'
                        }`}
                    >
                      <div className="flex items-center justify-between gap-1.5">
                        <div
                          className="flex items-center gap-1.5 cursor-pointer flex-1"
                          onClick={() => handleSort(colName)}
                        >
                          <span>{colName}</span>
                          {isClash && (
                            <span className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider bg-purple-200 text-purple-800 dark:bg-purple-800 dark:text-purple-200 border border-purple-300 dark:border-purple-700">
                              added
                            </span>
                          )}
                          {isSorted ? (
                            sortDir === 'asc' ? (
                              <ArrowUp className="w-3 h-3 text-[#00A3AD]" />
                            ) : (
                              <ArrowDown className="w-3 h-3 text-[#00A3AD]" />
                            )
                          ) : (
                            <ArrowUpDown className="w-2.5 h-2.5 text-[var(--text-muted)] opacity-40" />
                          )}
                        </div>

                        {/* Options menu for added columns only (Admin only) */}
                        {isCustom && customCol && isAdmin && (
                          <ColumnHeaderMenu
                            column={customCol}
                            canMoveLeft={cIdx > 0}
                            canMoveRight={cIdx < visibleColNames.length - 1}
                            isAdmin={isAdmin}
                            onRename={handleStartRenameCol}
                            onMove={handleMoveCol}
                            onDelete={handleStartDeleteCol}
                          />
                        )}
                      </div>
                    </th>
                  )
                })}

                {/* "+" at the end of the table header to quickly add columns */}
                {!isKam && (
                  <th className="px-2 py-2 text-center w-10 border-l border-[var(--border)] bg-[var(--bg-secondary)]">
                    <button
                      type="button"
                      disabled={!isAdmin}
                      onClick={() => setShowAddColsModal(true)}
                      className="p-1 rounded text-teal-600 dark:text-teal-400 hover:bg-teal-100 dark:hover:bg-teal-950/50 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                      title={isAdmin ? '+ Add columns' : 'Sign in as admin to add columns'}
                      aria-label="Add columns"
                    >
                      <Plus className="w-3.5 h-3.5" />
                    </button>
                  </th>
                )}
              </tr>
            </thead>

            {/* Table Body */}
            <tbody>
              {rowsLoading ? (
                <tr>
                  <td colSpan={visibleColNames.length + 2} className="py-20 text-center text-xs text-[var(--text-muted)]">
                    <div className="flex flex-col items-center gap-2">
                      <Loader2 className="w-6 h-6 animate-spin text-[#00A3AD]" />
                      <span>Loading snapshot data...</span>
                    </div>
                  </td>
                </tr>
              ) : filteredRows.length === 0 ? (
                <tr>
                  <td colSpan={visibleColNames.length + 2} className="py-16 text-center text-xs text-[var(--text-muted)]">
                    No deals match the selected criteria. Try adjusting the filters above.
                  </td>
                </tr>
              ) : (
                filteredRows.map((row: any, rIdx: number) => {
                  const rowNum = (page - 1) * pageSize + rIdx + 1
                  return (
                    <tr
                      key={row._id || rIdx}
                      onClick={() => {
                        const oppId = row._opp_id_18 || row['Opportunity ID 18 Digit']
                        if (oppId) setSelectedOppId(oppId)
                        else setSelectedRowData(row)
                      }}
                      className="border-b border-[var(--border)] hover:bg-[var(--bg-hover)] cursor-pointer transition-colors group"
                    >
                      {/* Pinned first column with Notes button */}
                      <td className="sticky left-0 bg-[var(--bg-card)] group-hover:bg-[var(--bg-hover)] z-10 px-2 py-2 text-center font-mono text-[var(--text-muted)] border-r border-[var(--border)]">
                        <div className="flex items-center justify-between gap-1">
                          <span>{rowNum}</span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              const oppId = row._opp_id_18 || row['Opportunity ID 18 Digit']
                              if (oppId) {
                                setSelectedOppId(oppId)
                              } else {
                                setNotesDeal(row)
                                setShowNotesDrawer(true)
                              }
                            }}
                            className="p-1 rounded hover:bg-[var(--bg-secondary)] text-[#00A3AD] hover:text-[#008f98] transition-colors"
                            title="Notes, Comments & Custom Fields"
                            id={`row-notes-btn-${row._opp_id_18 || rowNum}`}
                          >
                            <FileText className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>

                      {/* Dynamic columns */}
                      {visibleColNames.map((colName) => {
                        const colMeta = allColumns.find((c) => c.name === colName || c.key === colName)
                        const isCustom = colMeta?.is_custom || customColsList.some((c) => c.label === colName || c.key === colName)
                        const customCol = customColsList.find((c) => c.label === colName || c.key === colName)

                        if (isCustom && customCol) {
                          const oppId = row['Opportunity ID 18 Digit'] || row._opp_id_18 || row.opportunity_id_18 || ''
                          const currentAnnot = row._annotations?.[customCol.key] || {
                            opportunity_id_18: oppId,
                            column_key: customCol.key,
                            value: row[colName] ?? row[customCol.key] ?? null,
                            source: 'app',
                            version: 1,
                          }
                          return (
                            <td
                              key={colName}
                              onClick={(e) => e.stopPropagation()}
                              className="px-2 py-1.5 whitespace-nowrap border-r border-[var(--border)] last:border-r-0"
                            >
                              <EditableCell
                                opportunityId={oppId}
                                columnKey={customCol.key}
                                columnLabel={customCol.label}
                                columnType={customCol.type}
                                dropdownOptions={customCol.dropdown_options}
                                currentAnnotation={currentAnnot}
                                isAdmin={isAdmin}
                                onAnnotationUpdated={(updated) => {
                                  if (row._annotations && updated?.column_key) {
                                    row._annotations[updated.column_key] = updated
                                  }
                                  refetch()
                                }}
                              />
                            </td>
                          )
                        }

                        const val = row[colName]
                        const formatted = formatCellValue(val, colName)
                        return (
                          <td
                            key={colName}
                            title={colMeta?.is_contact_column && typeof val === 'string' && val ? val : undefined}
                            className={`px-3 py-2 whitespace-nowrap text-[var(--text-primary)] border-r border-[var(--border)] last:border-r-0 font-medium ${
                              colMeta?.is_contact_column ? 'max-w-[260px] truncate' : ''
                            }`}
                          >
                            {formatted}
                          </td>
                        )
                      })}

                      {/* Matching empty cell for the + header column */}
                      <td className="px-2 py-2 text-center border-l border-[var(--border)]" />
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>

        {/* ── Table Footer & Pagination ──────────────────────────────────── */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 bg-[var(--bg-secondary)] border-t border-[var(--border)] text-xs">
          <div className="flex items-center gap-2 text-[var(--text-muted)]">
            <span>
              Showing {(page - 1) * pageSize + 1} to {Math.min(page * pageSize, totalCount)} of{' '}
              {formatCount(totalCount)} rows
            </span>
            <div className="h-3 w-px bg-[var(--border)] mx-1" />
            <select
              value={pageSize}
              onChange={(e) => {
                setPageSize(Number(e.target.value))
                setPage(1)
              }}
              className="px-2 py-0.5 rounded border border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-primary)]"
            >
              <option value={25}>25 per page</option>
              <option value={50}>50 per page</option>
              <option value={100}>100 per page</option>
              <option value={200}>200 per page</option>
              <option value={500}>500 per page</option>
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
              className="p-1 rounded border border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-primary)] disabled:opacity-40"
              title="Previous Page"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="px-2 font-medium text-[var(--text-primary)]">
              Page {page} of {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage(page + 1)}
              className="p-1 rounded border border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-primary)] disabled:opacity-40"
              title="Next Page"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </Card>

      {/* ── Detail Drawer (Click any row) ─────────────────────────────────── */}
      {selectedRowData && typeof document !== 'undefined' && createPortal(
        <div
          className="fixed inset-0 z-[999] overflow-hidden bg-black/60 backdrop-blur-xs flex justify-end animate-in fade-in duration-200"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedRowData(null)
          }}
        >
          <div className="w-full max-w-full sm:max-w-xl bg-[var(--bg-card)] h-full shadow-2xl flex flex-col border-l border-[var(--border)] animate-in slide-in-from-right duration-200 overflow-hidden">
            {/* Drawer Header */}
            <div className="sticky top-0 z-20 p-4 border-b border-[var(--border)] bg-[var(--bg-secondary)] flex items-center justify-between shrink-0 shadow-xs">
              <div>
                <h2 className="font-black text-sm sm:text-base text-[var(--text-primary)]">
                  {selectedRowData['Opportunity Name'] || 'Deal Detail'}
                </h2>
                <p className="text-xs text-[var(--text-muted)] font-mono">
                  {selectedRowData['Opportunity ID 18 Digit'] || selectedRowData._opp_id_18}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRowData(null)}
                className="w-10 h-10 rounded-md flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-card)] cursor-pointer border border-[var(--border)] shadow-xs"
                aria-label="Close deal detail"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Drawer Field Search */}
            <div className="p-3 border-b border-[var(--border)] bg-[var(--bg-secondary)]/50 shrink-0">
              <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-md bg-[var(--bg-card)] border border-[var(--border)] text-xs">
                <Search className="w-3.5 h-3.5 text-[var(--text-muted)]" />
                <input
                  type="text"
                  placeholder="Filter 172 fields in Excel order..."
                  value={drawerSearchQuery}
                  onChange={(e) => setDrawerSearchQuery(e.target.value)}
                  className="bg-transparent text-xs text-[var(--text-primary)] outline-none w-full"
                />
              </div>
            </div>

            {/* Drawer Fields List (172 fields in original order) */}
            <div className="flex-1 overflow-y-auto p-4 space-y-2 divide-y divide-[var(--border)]">
              {drawerFields.map((field) => (
                <div key={field.name} className="pt-2 first:pt-0 flex flex-col sm:flex-row justify-between gap-1 text-xs">
                  <span className="font-semibold text-[var(--text-muted)] break-words max-w-[200px]">
                    {field.name}
                  </span>
                  <span className="text-[var(--text-primary)] font-medium break-all text-right">
                    {formatCellValue(field.value, field.name)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ── Reconciliation Modal ─────────────────────────────────────────── */}
      {showReconcileModal && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[999] flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-150">
          <Card padding="lg" className="w-full max-w-2xl space-y-4 bg-[var(--bg-card)] shadow-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-500" />
                <h3 className="font-black text-base text-[var(--text-primary)]">
                  Excel Data Reconciliation
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowReconcileModal(false)}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Whole Snapshot Section */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold text-[var(--text-primary)] uppercase tracking-wider">
                  1. Full Snapshot Reconciliation (Excel vs Database)
                </p>
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                  Exact Match
                </span>
              </div>
              <p className="text-xs text-[var(--text-secondary)]">
                Compares the entire uploaded Excel sheet today for {reconcileData?.snapshot_date || 'the active snapshot'} against the database:
              </p>

              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border)]">
                  <p className="text-[10px] font-bold text-[var(--text-muted)] uppercase">Total Deals</p>
                  <p className="text-xl font-black text-[var(--text-primary)] mt-1">
                    {reconcileData?.whole_snapshot?.total_rows != null
                      ? formatCount(reconcileData.whole_snapshot.total_rows)
                      : reconcileData?.total_rows != null
                        ? formatCount(reconcileData.total_rows)
                        : 'Not available'}
                  </p>
                  <p className="text-[10px] text-[var(--text-muted)] mt-0.5">
                    Excel: {reconcileData?.whole_snapshot?.total_rows != null ? `${formatCount(reconcileData.whole_snapshot.total_rows)} rows` : 'Not available'}
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border)]">
                  <p className="text-[10px] font-bold text-[var(--text-muted)] uppercase">Total ACV</p>
                  <p className="text-xl font-black text-[#00A3AD] mt-1">
                    {reconcileData?.whole_snapshot?.total_acv != null
                      ? formatACV(reconcileData.whole_snapshot.total_acv)
                      : reconcileData?.total_acv != null
                        ? formatACV(reconcileData.total_acv)
                        : 'Not available'}
                  </p>
                  <p className="text-[10px] text-[var(--text-muted)] mt-0.5">
                    Excel: {reconcileData?.whole_snapshot?.total_acv != null ? formatACV(reconcileData.whole_snapshot.total_acv) : 'Not available'}
                  </p>
                </div>
              </div>

              {/* Whole Snapshot Breakdown */}
              <div className="space-y-1.5 pt-1">
                <p className="text-xs font-semibold text-[var(--text-primary)]">Forecast Category Breakdown:</p>
                <div className="max-h-36 overflow-y-auto border border-[var(--border)] rounded-lg divide-y divide-[var(--border)] text-xs">
                  {Object.entries(
                    reconcileData?.whole_snapshot?.forecast_categories || reconcileData?.forecast_categories || {}
                  ).map(([cat, info]: any) => (
                    <div key={cat} className="flex justify-between p-2">
                      <span className="font-medium text-[var(--text-secondary)]">{cat}</span>
                      <span className="font-semibold text-[var(--text-primary)]">
                        {info.count} deals · {formatACV(info.acv)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Current Filter Section */}
            {reconcileData?.current_filter && (
              <div className="space-y-2 pt-3 border-t border-[var(--border)]">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold text-[var(--text-primary)] uppercase tracking-wider">
                    2. Current Active Filter Reconciliation
                  </p>
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
                    Filtered Set
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div className="p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border)]">
                    <p className="text-[10px] font-bold text-[var(--text-muted)] uppercase">Filtered Deals</p>
                    <p className="text-lg font-black text-[var(--text-primary)] mt-0.5">
                      {formatCount(reconcileData.current_filter.total_rows)}
                    </p>
                  </div>
                  <div className="p-2.5 rounded-lg bg-[var(--bg-secondary)] border border-[var(--border)]">
                    <p className="text-[10px] font-bold text-[var(--text-muted)] uppercase">Filtered ACV</p>
                    <p className="text-lg font-black text-[#00A3AD] mt-0.5">
                      {formatACV(reconcileData.current_filter.total_acv)}
                    </p>
                  </div>
                </div>

                {/* Filtered Forecast Breakdown */}
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-[var(--text-primary)]">Filtered Forecast Breakdown:</p>
                  <div className="max-h-28 overflow-y-auto border border-[var(--border)] rounded-lg divide-y divide-[var(--border)] text-xs">
                    {Object.entries(reconcileData.current_filter.forecast_categories || {}).map(([cat, info]: any) => (
                      <div key={cat} className="flex justify-between p-1.5 px-2">
                        <span className="font-medium text-[var(--text-secondary)]">{cat}</span>
                        <span className="font-semibold text-[var(--text-primary)]">
                          {info.count} deals · {formatACV(info.acv)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            <div className="flex justify-end pt-2 border-t border-[var(--border)]">
              <button
                type="button"
                onClick={() => setShowReconcileModal(false)}
                className="px-4 py-1.5 rounded-lg bg-[#12284C] text-white text-xs font-semibold hover:bg-[#1B365D]"
              >
                Close
              </button>
            </div>
          </Card>
        </div>,
        document.body
      )}

      {/* ── Save View Modal ──────────────────────────────────────────────── */}
      {showSaveViewModal && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[999] flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-150">
          <Card padding="md" className="w-full max-w-sm space-y-3 bg-[var(--bg-card)] shadow-2xl">
            <h4 className="font-bold text-sm text-[var(--text-primary)]">Save Current Explorer View</h4>
            <input
              type="text"
              placeholder="View name (e.g. Q4 Large Deals)..."
              value={newViewName}
              onChange={(e) => setNewViewName(e.target.value)}
              className="w-full px-3 py-1.5 rounded-md border border-[var(--border)] bg-[var(--bg-secondary)] text-xs text-[var(--text-primary)]"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowSaveViewModal(false)}
                className="px-3 py-1 rounded text-xs text-[var(--text-muted)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveView}
                disabled={!newViewName.trim()}
                className="px-3 py-1 rounded text-xs bg-[#12284C] text-white font-semibold disabled:opacity-50"
              >
                Save
              </button>
            </div>
          </Card>
        </div>,
        document.body
      )}

      {/* ── Add Columns Modal ────────────────────────────────────────────── */}
      <AddColumnsModal
        isOpen={showAddColsModal}
        onClose={() => setShowAddColsModal(false)}
        onColumnsAdded={() => {
          refetchCustomCols()
          refetch()
        }}
      />

      {/* ── Change Log Modal ─────────────────────────────────────────────── */}
      <ChangeLogModal
        isOpen={showChangeLogModal}
        onClose={() => setShowChangeLogModal(false)}
      />

      {/* ── Header Column Delete Confirmation Modal ───────────────────────── */}
      {deletingHeaderCol && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-150">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl p-5 w-full max-w-md space-y-4">
            <div className="flex items-center gap-3 text-rose-600">
              <div className="p-2 bg-rose-50 dark:bg-rose-950 rounded-lg">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                Delete Column?
              </h4>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              Delete column <strong>"{deletingHeaderCol.label}"</strong>? It has{' '}
              <strong className="text-rose-600 dark:text-rose-400">
                {deletingHeaderCol.values_count || 0} values
              </strong>{' '}
              entered in the app. The Excel data is not affected.
            </p>

            {(deletingHeaderCol.values_count || 0) > 0 && (
              <div className="space-y-1.5">
                <label className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                  Type <strong className="text-slate-900 dark:text-white">{deletingHeaderCol.label}</strong> to confirm:
                </label>
                <input
                  type="text"
                  placeholder={deletingHeaderCol.label}
                  value={confirmDeleteInput}
                  onChange={(e) => setConfirmDeleteInput(e.target.value)}
                  className="w-full text-xs px-3 py-2 border border-rose-300 dark:border-rose-800 rounded-lg dark:bg-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-rose-500"
                />
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setDeletingHeaderCol(null)
                  setConfirmDeleteInput('')
                }}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  isDeletingCol ||
                  ((deletingHeaderCol.values_count || 0) > 0 &&
                    confirmDeleteInput.trim() !== deletingHeaderCol.label.trim())
                }
                onClick={handleConfirmDeleteCol}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-md disabled:opacity-50 flex items-center gap-1.5"
              >
                {isDeletingCol ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : null}
                Delete Column
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ── Header Column Rename Modal ────────────────────────────────────── */}
      {renamingHeaderCol && typeof document !== 'undefined' && createPortal(
        <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 animate-in fade-in duration-150">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-2xl p-5 w-full max-w-sm space-y-4">
            <h4 className="text-sm font-bold text-slate-900 dark:text-white">
              Rename Column
            </h4>
            <input
              type="text"
              value={renameColInput}
              onChange={(e) => setRenameColInput(e.target.value)}
              className="w-full text-xs px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg dark:bg-slate-800 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500"
              autoFocus
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRenamingHeaderCol(null)}
                className="px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!renameColInput.trim() || renameColInput.trim() === renamingHeaderCol.label}
                onClick={handleSaveRenameCol}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-purple-600 hover:bg-purple-700 rounded-md disabled:opacity-50"
              >
                Save
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* ── Manage Columns Modal ─────────────────────────────────────────── */}
      <ManageColumnsModal
        isOpen={showManageCols}
        onClose={() => setShowManageCols(false)}
        snapshotId={activeSnapshotId}
        onColumnsChanged={() => {
          refetchCustomCols()
          refetch()
        }}
      />

      {/* ── Deal Notes Drawer ────────────────────────────────────────────── */}
      <DealNotesDrawer
        isOpen={showNotesDrawer}
        onClose={() => {
          setShowNotesDrawer(false)
          setNotesDeal(null)
        }}
        deal={notesDeal}
        columns={customColsList}
        onAnnotationsChanged={() => {
          refetch()
        }}
      />
    </div>
  )
}
