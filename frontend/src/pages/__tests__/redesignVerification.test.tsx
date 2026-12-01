import React from 'react'
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { useAppStore } from '@/store/appStore'
import { NAV_ITEMS } from '@/config/nav'
import Dashboard from '@/pages/Dashboard'
import { MovementsSummary } from '@/components/common/MovementsSummary'
import Regions from '@/pages/Regions'
import Delayed from '@/pages/Delayed'
import Opportunities from '@/pages/Opportunities'
import Topbar from '@/components/layout/Topbar'
import CommandPalette from '@/components/layout/CommandPalette'

vi.mock('recharts', async () => {
  const actual: any = await vi.importActual('recharts')
  return {
    ...actual,
    ResponsiveContainer: ({ children }: any) => (
      <div style={{ width: 800, height: 400 }}>{children}</div>
    ),
  }
})

class MockObserver {
  observe = vi.fn()
  unobserve = vi.fn()
  disconnect = vi.fn()
}
Object.defineProperty(window, 'IntersectionObserver', { writable: true, configurable: true, value: MockObserver })
Object.defineProperty(window, 'ResizeObserver', { writable: true, configurable: true, value: MockObserver })
Object.defineProperty(window, 'scrollTo', { writable: true, configurable: true, value: vi.fn() })
window.matchMedia = window.matchMedia || (() => ({
  matches: false,
  media: '',
  onchange: null,
  addListener: vi.fn(),
  removeListener: vi.fn(),
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
  dispatchEvent: vi.fn(),
})) as any

const SNAPSHOTS = [
  {
    id: 'snap-1',
    label: 'Oct 23, 2026',
    snapshot_date: '2026-10-23',
    yesterday_date: '2026-10-22',
    period: 'Q4-2026',
    row_count: 100,
    active_row_count: 100,
    is_active_today: true,
  },
  {
    id: 'snap-2',
    label: 'Oct 22, 2026',
    snapshot_date: '2026-10-22',
    yesterday_date: '2026-10-21',
    period: 'Q4-2026',
    row_count: 98,
    active_row_count: 98,
    is_active_today: false,
  },
]

const OVERVIEW_SUMMARY = {
  data_slice: 'Q4 2026',
  snapshot_date: '2026-10-23',
  yesterday_date: '2026-10-22',
  lastweek_date: '2026-10-16',
  total: {
    count: 20,
    acv: 18000000,
    delta_yesterday: { count: 1, acv: 500000 },
    delta_lastweek: { count: 2, acv: 1000000 },
  },
  categories: {
    Closed: { count: 2, acv: 2000000 },
    Commit: { count: 10, acv: 10000000 },
    'Best Case': { count: 5, acv: 4000000 },
    Pipeline: { count: 3, acv: 2000000 },
    Blank: { count: 0, acv: 0 },
  },
  proposal_pending: { count: 4, acv: 1200000, delta_yesterday: { count: 0, acv: 0 }, delta_lastweek: { count: 0, acv: 0 } },
  delayed_renewals: { count: 5, acv: 1500000, delta_yesterday: { count: 0, acv: 0 }, delta_lastweek: { count: 0, acv: 0 } },
  jan1_renewals: { count: 2, acv: 800000, delta_yesterday: { count: 0, acv: 0 }, delta_lastweek: { count: 0, acv: 0 } },
  slippage_to_2027: { count: 3, acv: 900000, categories: { Commit: { count: 2, acv: 600000 }, 'Best Case': { count: 1, acv: 300000 }, Pipeline: { count: 0, acv: 0 }, Blank: { count: 0, acv: 0 } }, slipped_from: [] },
  lost_card: { count: 2, acv: 350000, delayed_vs_yesterday: { count: 1, acv: 150000 }, delayed_vs_lastweek: { count: 2, acv: 350000 } },
  needs_attention: {
    items: [
      {
        category_key: 'overdue',
        category_label: 'Past close date',
        category_count: 2,
        category_acv: 500000,
        opportunity_id_18: '006TEST001',
        opportunity_name: 'Legacy Deal',
        account_name: 'Telco',
        acv: 250000,
        kind: 'delayed_total',
      },
    ],
  },
}

const REGIONAL_BREAKDOWN = {
  proposal_confirmation: [
    {
      region: 'Europe',
      total_acv: 10000000,
      approved_count: 5,
      pending_count: 2,
      blank_count: 3,
      approved_acv: 6000000,
      pending_acv: 2000000,
      blank_acv: 2000000,
    },
    {
      region: 'APAC',
      total_acv: 8000000,
      approved_count: 4,
      pending_count: 1,
      blank_count: 5,
      approved_acv: 4000000,
      pending_acv: 1000000,
      blank_acv: 3000000,
    },
  ],
  proposal_confirmation_totals: {
    region: 'Total',
    total_acv: 18000000,
    approved_count: 9,
    pending_count: 3,
    blank_count: 8,
    approved_acv: 10000000,
    pending_acv: 3000000,
    blank_acv: 5000000,
  },
  regional_trend: [
    {
      region: 'Europe',
      total_count: 10,
      total_acv: 10000000,
      closed_acv: 1000000,
      commit_acv: 5000000,
      best_case_acv: 3000000,
      pipeline_acv: 1000000,
    },
    {
      region: 'APAC',
      total_count: 10,
      total_acv: 8000000,
      closed_acv: 1000000,
      commit_acv: 5000000,
      best_case_acv: 1000000,
      pipeline_acv: 1000000,
    },
  ],
  regional_trend_totals: {
    region: 'Total',
    total_count: 20,
    total_acv: 18000000,
    closed_acv: 2000000,
    commit_acv: 10000000,
    best_case_acv: 4000000,
    pipeline_acv: 2000000,
  },
}

const REGIONS_SUMMARY = {
  data_slice: 'Q4 2026',
  yesterday_date: '2026-10-22',
  lastweek_date: '2026-10-16',
  categories: ['Closed', 'Commit', 'Best Case', 'Pipeline'],
  total: {
    count: 20,
    acv: 18000000,
    commit_pct: 66.7,
    approved_pct: 55.6,
    delayed_count: 5,
    delayed_acv: 1500000,
    slippage_count: 3,
    slippage_acv: 900000,
    delta_yesterday: { count: 1, acv: 500000 },
  },
  totals: {
    categories: {
      Closed: { count: 2, acv: 2000000 },
      Commit: { count: 10, acv: 10000000 },
      'Best Case': { count: 5, acv: 4000000 },
      Pipeline: { count: 3, acv: 2000000 },
    },
    approval: {
      Approved: { count: 9, acv: 10000000 },
      'Pending Approval': { count: 3, acv: 3000000 },
      'Not submitted': { count: 8, acv: 5000000 },
    },
  },
  regions: [
    {
      region: 'Europe',
      count: 12,
      acv: 11240000,
      pct_acv: 62.4,
      commit_pct: 64.0,
      approved_pct: 53.4,
      delayed_count: 3,
      delayed_acv: 900000,
      slippage_count: 2,
      slippage_acv: 600000,
      cells: {
        Closed: { count: 1, acv: 1240000 },
        Commit: { count: 6, acv: 6000000 },
        'Best Case': { count: 3, acv: 2500000 },
        Pipeline: { count: 2, acv: 1500000 },
        Blank: { count: 0, acv: 0 },
      },
      approval: {
        Approved: { count: 5, acv: 6000000 },
        'Pending Approval': { count: 2, acv: 2000000 },
        'Not submitted': { count: 5, acv: 3240000 },
      },
      delta_yesterday: { count: 1, acv: 500000 },
      delta_lastweek: { count: 2, acv: 900000 },
    },
    {
      region: 'APAC',
      count: 8,
      acv: 6760000,
      pct_acv: 37.6,
      commit_pct: 70.4,
      approved_pct: 59.2,
      delayed_count: 2,
      delayed_acv: 600000,
      slippage_count: 1,
      slippage_acv: 300000,
      cells: {
        Closed: { count: 1, acv: 760000 },
        Commit: { count: 4, acv: 4000000 },
        'Best Case': { count: 2, acv: 1500000 },
        Pipeline: { count: 1, acv: 500000 },
        Blank: { count: 0, acv: 0 },
      },
      approval: {
        Approved: { count: 4, acv: 4000000 },
        'Pending Approval': { count: 1, acv: 1000000 },
        'Not submitted': { count: 3, acv: 1760000 },
      },
      delta_yesterday: { count: 0, acv: 0 },
      delta_lastweek: { count: 0, acv: 0 },
    },
  ],
}

const DELAYED_SUMMARY = {
  page_title: 'Delayed Renewals and Slippage',
  data_slice: 'Q4 2026',
  period_label: 'Q4 2026',
  snapshot_date: '2026-10-23',
  yesterday_date: '2026-10-22',
  lastweek_date: '2026-10-16',
  quarter_total_acv: 18000000,
  delayed_pct_of_quarter: 8.3,
  slippage_pct_of_quarter: 5.0,
  total: {
    count: 5,
    acv: 1500000,
    delayed_vs_yesterday: { count: 1, acv: 200000 },
    delayed_vs_lastweek: { count: 2, acv: 500000 },
  },
  delayed_renewals: {
    total: { count: 5, acv: 1500000 },
    overdue: { count: 3, acv: 900000 },
    ahead: { count: 2, acv: 600000, split: [] },
  },
  by_period: [
    { period: 'Q1-2026', label: 'Q1 2026', count: 2, acv: 500000 },
    { period: 'Q2-2026', label: 'Q2 2026', count: 3, acv: 1000000 },
  ],
  by_region: [
    { label: 'Europe', count: 3, acv: 900000, delayed_vs_yesterday: { count: 1, acv: 200000 } },
    { label: 'APAC', count: 2, acv: 600000, delayed_vs_yesterday: { count: 0, acv: 0 } },
  ],
  by_bu: [
    { label: 'Core', count: 5, acv: 1500000, categories: { Commit: { count: 5, acv: 1500000 } } },
  ],
  slippage: {
    next_year: 2027,
    rule_caption: 'Service started in 2024 to 2026 and closing in 2027.',
    total: { count: 3, acv: 900000 },
    categories: {
      Commit: { count: 2, acv: 600000 },
      'Best Case': { count: 1, acv: 300000 },
      Pipeline: { count: 0, acv: 0 },
      Blank: { count: 0, acv: 0 },
    },
    by_region: [
      { region: 'Europe', label: 'Europe', count: 2, acv: 600000 },
      { region: 'APAC', label: 'APAC', count: 1, acv: 300000 },
    ],
    slipped_from: [
      {
        start_year: 2025,
        expiry_year: 2025,
        count: 1,
        acv: 300000,
        quarters: [
          { quarter: 'Q4-2025', label: 'Q4 2025', short_label: 'Q4', count: 1, acv: 300000 },
        ],
      },
      {
        start_year: 2026,
        expiry_year: 2026,
        count: 2,
        acv: 600000,
        quarters: [
          { quarter: 'Q1-2026', label: 'Q1 2026', short_label: 'Q1', count: 1, acv: 200000 },
          { quarter: 'Q3-2026', label: 'Q3 2026', short_label: 'Q3', count: 1, acv: 400000 },
        ],
      },
    ],
  },
  needs_review: {
    total_count: 1,
    total_acv: 120000,
    items: [
      {
        type: 'far_ahead',
        title: 'Close date more than a year ahead',
        description: 'Open renewals whose service expired earlier.',
        count: 1,
        acv: 120000,
      },
    ],
  },
  top_deals: [
    { opportunity_id_18: '006D01', opportunity_name: 'Deal Alpha', account_name: 'Acc 1', region: 'Europe', owner: 'Alice Owner', reason: 'Overdue', days_overdue: 12, days_to_close: 0, forecast_acv_amount: 500000 },
    { opportunity_id_18: '006D02', opportunity_name: 'Deal Beta', account_name: 'Acc 2', region: 'Europe', owner: 'Bob Owner', reason: 'Overdue', days_overdue: 8, days_to_close: 0, forecast_acv_amount: 400000 },
    { opportunity_id_18: '006D03', opportunity_name: 'Deal Gamma', account_name: 'Acc 3', region: 'APAC', owner: 'Carol Owner', reason: 'Close date ahead', days_overdue: 0, days_to_close: 10, forecast_acv_amount: 350000 },
    { opportunity_id_18: '006D04', opportunity_name: 'Deal Delta', account_name: 'Acc 4', region: 'APAC', owner: 'Dave Owner', reason: 'Close date ahead', days_overdue: 0, days_to_close: 20, forecast_acv_amount: 250000 },
  ],
  ageing_breakdown: [],
}

const EXPIRY_SUMMARY = {
  snapshot_date: '2026-10-23',
  compare_date: '2026-10-22',
  data_slice: 'Renewals',
  fiscal_years: [{ label: 'FY2026' }],
  categories: ['Commit'],
  grids: {
    FY2026: {
      rows: [
        {
          quarter: 'Q4-2026',
          label: 'Q4 2026',
          cells: { Commit: { count: 10, acv: 10000000 } },
          total: { count: 10, acv: 10000000 },
        },
      ],
      totals: {
        category: { Commit: { count: 10, acv: 10000000 } },
        grand: { count: 10, acv: 10000000 },
      },
    },
  },
  acv_by_year: { FY2026: 10000000 },
  grand_total: { count: 10, acv: 10000000 },
  slippage: { count: 0, acv: 0, by_quarter: [] },
  deltas: {},
}

let mockSalesTypesFilterOpt: any[] = [{ key: 'Renewals', value: 'Renewals', label: 'Renewals', count: 20 }]

vi.mock('@/api/client', () => ({
  default: {
    get: vi.fn((url: string) => {
      if (url.includes('/v2/regions/summary')) return Promise.resolve({ data: REGIONS_SUMMARY })
      if (url.includes('/v2/delayed/summary')) return Promise.resolve({ data: DELAYED_SUMMARY })
      if (url.includes('/v2/delayed/deals')) return Promise.resolve({ data: { count: 0, acv: 0, deals: [] } })
      if (url.includes('/v2/expiry/movements')) return Promise.resolve({ data: { movements: [] } })
      if (url.includes('/v2/expiry/summary')) return Promise.resolve({ data: EXPIRY_SUMMARY })
      return Promise.resolve({ data: {} })
    }),
    post: vi.fn(() => Promise.resolve({ data: {} })),
    interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } },
  },
  getSnapshots: vi.fn(() => Promise.resolve(SNAPSHOTS)),
  getV2OverviewSummary: vi.fn(() => Promise.resolve(OVERVIEW_SUMMARY)),
  getV2OverviewMovements: vi.fn(() => Promise.resolve({ movements: [{ from_category: 'Best Case', to_category: 'Commit', count: 1, acv: 250000 }] })),
  getV2RegionalBreakdown: vi.fn(() => Promise.resolve(REGIONAL_BREAKDOWN)),
  getV2OverviewDeals: vi.fn(() => Promise.resolve({ count: 0, acv: 0, deals: [] })),
  getV2DelayedDeals: vi.fn(() => Promise.resolve({ count: 0, acv: 0, deals: [] })),
  getV2FilterOptions: vi.fn(() => Promise.resolve({
    quarters: [{ key: 'all_open', value: 'all_open', label: 'All periods', count: 20 }],
    sales_types: mockSalesTypesFilterOpt,
    regions: ['Europe', 'APAC'],
    business_units: ['Core'],
    types: [{ code: 'MR', label: 'MR', deal_count: 10 }, { code: 'R', label: 'R', deal_count: 10 }],
    default_types: ['MR', 'R'],
  })),
  getFilterOptions: vi.fn(() => Promise.resolve({
    quarters: [{ key: 'all_open', value: 'all_open', label: 'All periods', count: 20 }],
    sales_types: mockSalesTypesFilterOpt,
    regions: ['Europe', 'APAC'],
    business_units: ['Core'],
    types: [{ code: 'MR', label: 'MR', deal_count: 10 }, { code: 'R', label: 'R', deal_count: 10 }],
    default_types: ['MR', 'R'],
  })),
  getV2ExpirySummary: vi.fn(() => Promise.resolve(EXPIRY_SUMMARY)),
  getV2ExpiryMovements: vi.fn(() => Promise.resolve({ movements: [{ from_category: 'Best Case', to_category: 'Commit', count: 1, acv: 250000, deals: [] }], category_movements: [], approval_movements: [] })),
  getExplorerColumns: vi.fn(() => Promise.resolve([
    { name: 'Opportunity Name', position: 0, type: 'text' },
    { name: 'Forecast ACV', position: 1, type: 'currency' },
  ])),
  getExplorerRows: vi.fn(() => Promise.resolve({
    rows: [{ 'Opportunity Name': 'Deal 1', 'Forecast ACV': 150000 }],
    total_count: 1,
    total_acv: 150000,
    page: 1,
    page_size: 50,
    total_pages: 1,
  })),
  getExplorerReconcile: vi.fn(() => Promise.resolve({ reconciles: true, differences: [] })),
  getExplorerQuickFilters: vi.fn(() => Promise.resolve({
    sales_types: [{ name: 'Renewals', count: 20 }],
    fiscal_periods: [{ name: 'Q4-2026', count: 12 }, { name: 'Q1-2027', count: 8 }],
    forecast_categories: [{ name: 'Commit', count: 10 }, { name: 'Best Case', count: 5 }],
    approval_statuses: [{ name: 'Approved', count: 9 }, { name: 'Pending Approval', count: 3 }],
    regions: [{ name: 'Europe', count: 12 }, { name: 'APAC', count: 8 }],
    business_units: [{ name: 'Core', count: 20 }],
  })),
  getCustomColumns: vi.fn(() => Promise.resolve([])),
  getSavedViews: vi.fn(() => Promise.resolve([])),
  exportExplorerData: vi.fn(() => Promise.resolve()),
  downloadExplorerData: vi.fn(() => Promise.resolve()),
  downloadReport: vi.fn(() => Promise.resolve({ filename: 'report.pptx' })),
  downloadKamReport: vi.fn(() => Promise.resolve({ filename: 'kam.pptx' })),
  getAdminStatus: vi.fn(() => Promise.resolve({ is_admin: true })),
  getCurrentUser: vi.fn(() => Promise.resolve({ username: 'admin', role: 'admin' })),
  getNotSubmittedNotice: vi.fn(() => Promise.resolve({
    enabled: false,
    count: 0,
    acv_amount: 0,
    website_count: 1,
    website_acv: 1200000,
    custom_text: '',
    formatted_text: '* Note: $0 (0 deals) out of $1.20M (1 deal) have already been shared with customers and are pending SFDC upload.',
    active_text: null,
  })),
  updateNotSubmittedNotice: vi.fn(() => Promise.resolve({
    enabled: true,
    count: 10,
    acv_amount: 1500000,
    website_count: 19,
    website_acv: 8620000,
    custom_text: '',
    formatted_text: '* Note: $1.50M (10 deals) out of $8.62M (19 deals) have already been shared with customers and are pending SFDC upload.',
    active_text: '* Note: $1.50M (10 deals) out of $8.62M (19 deals) have already been shared with customers and are pending SFDC upload.',
  })),
  getNotSubmittedNoticeLogs: vi.fn(() => Promise.resolve({ logs: [] })),
}))

function renderPage(ui: React.ReactElement, route = '/') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[route]}>{ui}</MemoryRouter>
    </QueryClientProvider>
  )
}

describe('Portal Redesign Verification', () => {
  beforeEach(() => {
    mockSalesTypesFilterOpt = [{ key: 'Renewals', value: 'Renewals', label: 'Renewals', count: 20 }]
    useAppStore.setState({
      activeSnapshotId: 'snap-1',
      compareSnapshotId: 'snap-2',
      snapshots: SNAPSHOTS as any,
      isAdmin: true,
      currentUser: { username: 'admin', role: 'admin', email: 'admin@example.com' } as any,
      metricMode: 'Amount',
      globalFilters: {
        as_of: 'snap-1',
        compare: 'yesterday',
        period: 'current_quarter',
        sales_types: ['Renewals'],
        regions: [],
        business_units: [],
        forecast_categories: [],
        approval_statuses: [],
        types: ['MR', 'R'],
        include_deleted_lost: false,
      } as any,
    })
  })

  afterEach(() => {
    cleanup()
  })

  it('A. Overview places Regional ACV by Forecast Category above Focus areas, shows 9 separate columns in Approval Status by Region, and puts Lost/Removed at the end', async () => {
    renderPage(<Dashboard />, '/')
    await waitFor(() => expect(screen.getByText('Approval Status by Region')).toBeTruthy())

    expect(screen.queryByText('Actionable Exceptions')).toBeNull()
    expect(screen.queryByText('Forecast Category & Approval Movement')).toBeNull()
    expect(screen.queryByText('Regional & Portfolio Insights')).toBeNull()
    expect(screen.getAllByText('Lost / Removed').length).toBeGreaterThan(0)

    const fcCard = document.getElementById('overview-forecast-category')!
    const trendCard = document.getElementById('overview-regional-trend')!
    const focusEl = document.getElementById('overview-focus-areas')!
    const propCard = document.getElementById('overview-proposal-confirmation')!
    const regSnap = document.getElementById('overview-regional-snapshot')!
    const lostSection = document.getElementById('overview-movements')!

    // Regional ACV by Forecast Category is inside Forecast Category and before Focus areas
    expect(fcCard.contains(trendCard)).toBe(true)
    expect(Boolean(trendCard.compareDocumentPosition(focusEl) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true)

    // Lost / Removed appears at the very end after Regional snapshot
    expect(Boolean(regSnap.compareDocumentPosition(lostSection) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true)

    await waitFor(() => {
      expect(propCard.textContent).toContain('$10.00M')
      expect(propCard.textContent).toContain('$18.00M')
    })

    const propHeaders = Array.from(propCard.querySelectorAll('thead th')).map((th) => th.textContent?.trim())
    expect(propHeaders).toEqual([
      'Region',
      'Total deals',
      'Approved (deals)',
      'Approved ACV',
      'Pending (deals)',
      'Pending ACV',
      'Not submitted (deals)',
      'Not submitted ACV',
      'Total ACV',
    ])
    // Numeric headers and cells in Approval Status by Region are center-aligned
    Array.from(propCard.querySelectorAll('thead th:not(:first-child)')).forEach((th) =>
      expect(th.className).toContain('text-center')
    )
    Array.from(propCard.querySelectorAll('tbody tr:first-child td:not(:first-child)')).forEach((td) =>
      expect(td.className).toContain('text-center')
    )
    // Ensure no brackets around ACV inside Approval Status by Region cells
    const bodyCells = Array.from(propCard.querySelectorAll('tbody td')).map((td) => td.textContent?.trim() || '')
    expect(bodyCells.some((c) => c.includes('($'))).toBe(false)

    // Verify Regional ACV by Forecast Category table & stacked bars match values and exact region order
    const tableRegionOrder = Array.from(trendCard.querySelectorAll('tbody tr:not(.total-row) td:first-child')).map((td) =>
      td.textContent?.trim()
    )
    const stackedBarsEl = document.getElementById('overview-regional-stacked-bars')!
    expect(stackedBarsEl).toBeTruthy()
    const stackedRegions = Array.from(stackedBarsEl.querySelectorAll('[data-region]'))
    expect(stackedRegions.map((el) => el.getAttribute('data-region'))).toEqual(tableRegionOrder)
    const europeEl = stackedBarsEl.querySelector('[data-region="Europe"]')!
    const apacEl = stackedBarsEl.querySelector('[data-region="APAC"]')!
    expect(Number(europeEl.getAttribute('data-total-acv'))).toBe(10000000)
    expect(Number(apacEl.getAttribute('data-total-acv'))).toBe(8000000)
    const europeCommitSeg = europeEl.querySelector('[data-fc="Commit"]')!
    expect(Number(europeCommitSeg.getAttribute('data-acv'))).toBe(5000000)
    const trendNumericHeaders = Array.from(trendCard.querySelectorAll('thead th:not(:first-child)'))
    trendNumericHeaders.forEach((th) => expect(th.className).toContain('text-center'))
  })

  it('A. MovementsSummary component remains intact for non-Overview pages', async () => {
    renderPage(<MovementsSummary movements={{ positive: [], negative: [], approval: [] }} compareMode="yesterday" onCompareChange={() => {}} />, '/')
    expect(screen.getByText('Forecast Category & Approval Movement')).toBeTruthy()
  })

  it('B. Regions tiles, centered grid/matrix headers, horizontal Regional ACV share matching tiles, and Region Matrix before Comparison Matrix', async () => {
    renderPage(<Regions />, '/regions')
    await waitFor(() => expect(screen.getByText('Regional Comparison Matrix')).toBeTruthy())

    const tilesEl = document.getElementById('regions-tiles')!
    expect(tilesEl.textContent).toContain('62.4% share')
    expect(tilesEl.textContent).toContain('$1.24M')
    expect(tilesEl.textContent).toContain('$6.00M')
    expect(tilesEl.textContent).toContain('$2.50M')
    expect(tilesEl.textContent).toContain('$1.50M')

    const matrixSection = document.getElementById('regions-matrix-section')!
    const compMatrix = document.getElementById('regions-matrix')!
    expect(Boolean(matrixSection.compareDocumentPosition(compMatrix) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true)

    // Centered column headers & fit-without-scrollbar structure in CompactGrid heat maps inside Region Matrix
    const gridNumericThs = Array.from(matrixSection.querySelectorAll('table.data-table thead th:not(:first-child)'))
    expect(gridNumericThs.length).toBeGreaterThan(0)
    gridNumericThs.forEach((th) => expect(th.className).toContain('!text-center'))
    expect(matrixSection.querySelectorAll('.overflow-x-auto').length).toBe(0)
    const heatTables = Array.from(matrixSection.querySelectorAll('table.data-table'))
    expect(heatTables.length).toBe(2)
    heatTables.forEach((t) => {
      expect(t.className).toContain('table-fixed')
      expect(t.querySelector('colgroup')).toBeTruthy()
    })

    // Vertical column Regional ACV share chart: one column per region sorted by ACV, full names without truncation, values match tiles
    const shareChart = document.getElementById('regions-acv-share-chart')!
    const regionCols = Array.from(shareChart.querySelectorAll('[data-region-col]'))
    expect(regionCols.map((el) => el.getAttribute('data-region-col'))).toEqual(['Europe', 'APAC'])
    expect(Number(regionCols[0].getAttribute('data-acv'))).toBe(11240000)
    expect(Number(regionCols[0].getAttribute('data-pct'))).toBe(62.4)
    expect(Number(regionCols[0].getAttribute('data-count'))).toBe(12)
    expect(Number(regionCols[1].getAttribute('data-acv'))).toBe(6760000)
    expect(Number(regionCols[1].getAttribute('data-pct'))).toBe(37.6)
    expect(Number(regionCols[1].getAttribute('data-count'))).toBe(8)
    expect(shareChart.textContent).toContain('Europe')
    expect(shareChart.textContent).toContain('$11.24M')
    expect(shareChart.textContent).toContain('62.4%')
    expect(shareChart.textContent).toContain('12 deals')
    expect(shareChart.textContent).toContain('APAC')
    expect(shareChart.textContent).toContain('$6.76M')
    expect(shareChart.textContent).toContain('37.6%')
    expect(shareChart.textContent).toContain('8 deals')

    // Comparison matrix headers and cells are centered (after Region)
    const compHeaders = Array.from(compMatrix.querySelectorAll('thead th'))
    expect(compHeaders.map((th) => th.textContent?.trim())).toEqual([
      'Region',
      'ACV',
      'Deals',
      'Approved',
      'Pending Approval',
      'Pending Proposal ($)',
      'Pending Proposal (count)',
      'Delayed',
      'Slippage to 2027',
    ])
    compHeaders.slice(1).forEach((th) => expect(th.className).toContain('text-center'))
    const firstRowCells = Array.from(compMatrix.querySelectorAll('tbody tr:first-child td'))
    firstRowCells.slice(1).forEach((td) => expect(td.className).toContain('text-center'))

    const footerCells = Array.from(compMatrix.querySelectorAll('tfoot td')).map((td) => td.textContent?.trim())
    expect(footerCells[1]).toContain('$18.00M')
    expect(footerCells[1]).toContain('100.0%')
    expect(footerCells[2]).toBe('20')
    expect(footerCells[3]).toBe('9')
    expect(footerCells[4]).toBe('3')
    expect(footerCells[5]).toBe('$5.00M')
    expect(footerCells[6]).toBe('8')
  })

  it('C & D. Delayed block order, merged Delayed/Slippage full-width tiles with horizontal bars, and compact Slipped From cards without Expected Close column', async () => {
    expect(NAV_ITEMS.find((i) => i.to === '/delayed')?.label).toBe('Delayed Renewals and Slippage')

    renderPage(<CommandPalette />, '/delayed')
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    await waitFor(() => expect(screen.getByText('Delayed Renewals and Slippage')).toBeTruthy())
    cleanup()

    renderPage(<Delayed />, '/delayed')
    await waitFor(() => expect(screen.getByText('Delayed Renewals and Slippage')).toBeTruthy())

    const topKpis = document.getElementById('delayed-top-kpis')!
    const topDealsEl = document.getElementById('delayed-top-deals')!
    const slippageGroup = document.getElementById('delayed-slippage-group')!
    const needsReviewEl = document.getElementById('delayed-needs-review')!

    // Order: Delayed -> Top 10 Delayed Deals -> Slippage -> Needs review
    expect(Boolean(topKpis.compareDocumentPosition(topDealsEl) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true)
    expect(Boolean(topDealsEl.compareDocumentPosition(slippageGroup) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true)
    expect(Boolean(slippageGroup.compareDocumentPosition(needsReviewEl) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true)

    expect(topKpis.textContent).toContain('Delayed Total')
    expect(topKpis.textContent).toContain('Delayed renewals by period')
    expect(topKpis.textContent).toContain('Q1 2026')
    expect(topKpis.textContent).toContain('Q2 2026')
    expect(topKpis.textContent).not.toContain('By delay period')
    expect(topKpis.textContent).not.toContain('Slippage to 2027 Total')

    expect(slippageGroup.textContent).toContain('Slippage to 2027 Total')
    expect(slippageGroup.textContent).toContain('Slippage by region')
    expect(slippageGroup.textContent).toContain('Expected close in 2027')
    expect(slippageGroup.textContent).not.toContain('└')

    expect(screen.queryByText('Delayed ACV by business unit')).toBeNull()
    expect(screen.queryByText('Why Deals Need Review')).toBeNull()

    const breakdowns = document.getElementById('delayed-breakdowns')!
    expect(breakdowns.textContent).not.toContain('Best Case')

    // Delayed ACV by region table Share column has plain text only (no mini bars) and centered numeric headers
    const delayedRegionTable = document.getElementById('delayed-by-region-table')!
    Array.from(delayedRegionTable.querySelectorAll('thead th:not(:first-child)')).forEach((th) =>
      expect(th.className).toContain('text-center')
    )
    expect(delayedRegionTable.querySelectorAll('tbody td .bg-rose-500').length).toBe(0)

    // Owner concentration card renders all 4 owners directly inside its container without absolute clipping
    const ownerCard = document.getElementById('delayed-owner-concentration')!
    expect(ownerCard.textContent).toContain('Alice Owner')
    expect(ownerCard.textContent).toContain('Bob Owner')
    expect(ownerCard.textContent).toContain('Carol Owner')
    expect(ownerCard.textContent).toContain('Dave Owner')

    // Slipped From year × quarter heatmap grid: only years/quarters with slippage value, amber shading, dashes for empty, totals matching Slippage tile
    const slippedChart = document.getElementById('slipped-from-chart')!
    const slippedGrid = document.getElementById('slipped-from-grid')!
    expect(slippedChart.textContent).toContain('Low')
    expect(slippedChart.textContent).toContain('High')
    const slippedHeaders = Array.from(slippedGrid.querySelectorAll('thead th')).map((th) => th.textContent?.trim())
    expect(slippedHeaders).toEqual(['Service Start Year', 'Q1', 'Q3', 'Q4', 'Total'])
    const yearRows = Array.from(slippedGrid.querySelectorAll('tbody tr[data-slipped-year]'))
    expect(yearRows.map((tr) => tr.getAttribute('data-slipped-year'))).toEqual(['2025', '2026'])
    const grandCell = slippedGrid.querySelector('[data-grand-total-acv]')!
    expect(Number(grandCell.getAttribute('data-grand-total-acv'))).toBe(DELAYED_SUMMARY.slippage.total.acv)
    expect(Number(grandCell.getAttribute('data-grand-total-count'))).toBe(DELAYED_SUMMARY.slippage.total.count)
    const rowSumAcv = Array.from(slippedGrid.querySelectorAll('[data-year-total-acv]')).reduce(
      (sum, el) => sum + Number(el.getAttribute('data-year-total-acv') || 0),
      0
    )
    expect(rowSumAcv).toBe(DELAYED_SUMMARY.slippage.total.acv)
    const colSumAcv = Array.from(slippedGrid.querySelectorAll('[data-quarter-total-acv]')).reduce(
      (sum, el) => sum + Number(el.getAttribute('data-quarter-total-acv') || 0),
      0
    )
    expect(colSumAcv).toBe(DELAYED_SUMMARY.slippage.total.acv)
    expect(slippedGrid.textContent).toContain('—')
  })

  it('E. Data Explorer toolbar More menu and structured Quick Filters preserve counts and Clear all', async () => {
    renderPage(<Opportunities />, '/opportunities')
    await waitFor(() => expect(screen.getByText('Data Explorer')).toBeTruthy())

    const moreBtn = document.getElementById('explorer-more-menu-btn')!
    fireEvent.click(moreBtn)
    expect(screen.getByText('Audit Log')).toBeTruthy()
    expect(screen.getByText('Manage custom columns')).toBeTruthy()

    const periodChip = document.getElementById('quick-filter-period-q4-2026')!
    expect(periodChip.textContent).toContain('Q4-2026')
    expect(periodChip.textContent).toContain('(12)')
    fireEvent.click(periodChip)
    expect(document.getElementById('explorer-clear-all-filters-btn')).toBeTruthy()
  })

  it('F. Topbar Download report menu adapts labels cleanly when 1 vs >1 sales types exist', async () => {
    mockSalesTypesFilterOpt = [{ key: 'Renewals', value: 'Renewals', label: 'Renewals', count: 20 }]
    const qc1 = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc1}>
        <MemoryRouter initialEntries={['/']}>
          <Topbar />
        </MemoryRouter>
      </QueryClientProvider>
    )
    await waitFor(() => expect(document.getElementById('topbar-download-btn')).toBeTruthy())
    fireEvent.click(document.getElementById('topbar-download-btn')!)
    await waitFor(() => expect(screen.getByText('Summary reports')).toBeTruthy())
    expect(screen.queryByText(/Full sheet export/i)).toBeNull()
    cleanup()

    mockSalesTypesFilterOpt = [
      { key: 'Renewals', value: 'Renewals', label: 'Renewals', count: 20 },
      { key: 'New Logo', value: 'New Logo', label: 'New Logo', count: 5 },
    ]
    const qc2 = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc2}>
        <MemoryRouter initialEntries={['/']}>
          <Topbar />
        </MemoryRouter>
      </QueryClientProvider>
    )
    await waitFor(() => expect(document.getElementById('topbar-download-btn')).toBeTruthy())
    fireEvent.click(document.getElementById('topbar-download-btn')!)
    await waitFor(() => expect(screen.getByText('Full sheet export (all sales types)')).toBeTruthy())
    expect(screen.getByText('Summary reports')).toBeTruthy()
    expect(document.getElementById('topbar-download-pptx-btn')).toBeTruthy()
    expect(document.getElementById('topbar-download-excel-btn')).toBeTruthy()
    expect(document.getElementById('topbar-download-pptx-full-btn')).toBeTruthy()
    expect(document.getElementById('topbar-download-excel-full-btn')).toBeTruthy()
  })
})
