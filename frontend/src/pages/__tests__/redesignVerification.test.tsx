import React from 'react'
import { render, cleanup, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import Shell from '@/components/layout/Shell'
import ExecutiveView from '@/pages/ExecutiveView'
import { useAppStore } from '@/store/appStore'
import { useAuthStore } from '@/store/authStore'
import { NAV_ITEMS, KAM_NAV_ITEMS } from '@/config/nav'
import Dashboard from '@/pages/Dashboard'
import NotSubmittedNote, { NotSubmittedNoteEditIcon } from '@/components/common/NotSubmittedNote'
import { MovementsSummary } from '@/components/common/MovementsSummary'
import Regions from '@/pages/Regions'
import Delayed from '@/pages/Delayed'
import Opportunities from '@/pages/Opportunities'
import Topbar from '@/components/layout/Topbar'
import CommandPalette from '@/components/layout/CommandPalette'
import DealListModal from '@/components/common/DealListModal'
import ChartCard from '@/components/common/ChartCard'
import Drawer from '@/components/ui/Drawer'
import Expiry from '@/pages/Expiry'
import DeltaChip from '@/components/ui/DeltaChip'
import DelayedBreakdown from '@/components/delayed/DelayedBreakdown'
import OpportunityDrawer from '@/components/overview/OpportunityDrawer'
import Tile from '@/components/common/Tile'
import { formatMonthsDelayed } from '@/utils/format'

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
  kam_region_footprint: {
    portfolio_region_count: 1,
    portfolio_regions: ['Middle East and North Africa'],
    period_region_count: 1,
    regions: [{ region: 'Middle East and North Africa', count: 2, acv: 291277.52 }],
    countries: [
      { region: 'Middle East and North Africa', country: 'Saudi Arabia', count: 1, acv: 45000 },
      { region: 'Middle East and North Africa', country: 'Qatar', count: 1, acv: 246277.52 },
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
let mockContactEmail = 'alice@carrier.com'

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
  buildFilterParams: vi.fn((p: any) => p || {}),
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
    business_units: [
      { key: 'Core', value: 'Core', label: 'Core', count: 10 },
      { key: 'Roaming', value: 'Roaming', label: 'Roaming', count: 5 },
      { key: 'Roaming; Security', value: 'Roaming; Security', label: 'Roaming; Security', count: 3 },
      { key: 'Risk; Roaming', value: 'Risk; Roaming', label: 'Risk; Roaming', count: 2 },
    ],
    types: [{ code: 'MR', label: 'MR', deal_count: 10 }, { code: 'R', label: 'R', deal_count: 10 }],
    default_types: ['MR', 'R'],
  })),
  getFilterOptions: vi.fn(() => Promise.resolve({
    quarters: [{ key: 'all_open', value: 'all_open', label: 'All periods', count: 20 }],
    sales_types: mockSalesTypesFilterOpt,
    regions: ['Europe', 'APAC'],
    business_units: [
      { key: 'Core', value: 'Core', label: 'Core', count: 10 },
      { key: 'Roaming', value: 'Roaming', label: 'Roaming', count: 5 },
      { key: 'Roaming; Security', value: 'Roaming; Security', label: 'Roaming; Security', count: 3 },
      { key: 'Risk; Roaming', value: 'Risk; Roaming', label: 'Risk; Roaming', count: 2 },
    ],
    types: [{ code: 'MR', label: 'MR', deal_count: 10 }, { code: 'R', label: 'R', deal_count: 10 }],
    default_types: ['MR', 'R'],
  })),
  getV2ExpirySummary: vi.fn(() => Promise.resolve(EXPIRY_SUMMARY)),
  getV2ExpiryMovements: vi.fn(() => Promise.resolve({ movements: [{ from_category: 'Best Case', to_category: 'Commit', count: 1, acv: 250000, deals: [] }], category_movements: [], approval_movements: [] })),
  getExplorerColumns: vi.fn(() => Promise.resolve({
    columns: [
      { name: 'Opportunity Name', position: 1, type: 'text' },
      { name: 'Forecast ACV', position: 2, type: 'currency' },
    ],
    optional_columns: [
      { name: 'Customer Contact', key: 'customer_contact', position: 3, type: 'text', hidden_by_default: false, is_contact_column: true },
    ],
  })),
  getExplorerRows: vi.fn(() => Promise.resolve({
    rows: [{
      'Opportunity Name': 'Deal 1',
      'Forecast ACV': 150000,
      'Customer Contact': `Alice Client, ${mockContactEmail}, +1-555-0101`,
    }],
    total_count: 1,
    total_acv: 150000,
    page: 1,
    page_size: 50,
    total_pages: 1,
  })),
  getOpportunity: vi.fn(() => Promise.resolve({
    opportunity_id_18: '006Qp00000as0WCIAY',
    opportunity_name: 'Deal 1',
    account_name: 'Carrier Alpha',
    forecast_category: 'Commit',
    forecast_acv_amount: 150000,
    opportunity_owner: 'Alice KAM',
    business_unit_primary: 'Core',
    sub_region: 'Europe',
    country_territory: 'Germany',
    stage: 'Stage 4',
    approval_status: 'Approved',
  })),
  getOpportunityHistory: vi.fn(() => Promise.resolve([])),
  getOpportunityChangelog: vi.fn(() => Promise.resolve([])),
  getDealAnnotations: vi.fn(() => Promise.resolve({})),
  getDealComments: vi.fn(() => Promise.resolve({ comments: [] })),
  getDealMessages: vi.fn(() => Promise.resolve({ messages: [] })),
  getOpportunityContacts: vi.fn(() => Promise.resolve({
    opportunity_id: '006Qp00000as0WCIAY',
    account_name: 'Carrier Alpha',
    winning_scope: 'opportunity',
    effective_contacts: [
      {
        id: 'c1',
        opportunity_id: '006Qp00000as0WCIAY',
        account_name: 'Carrier Alpha',
        contact_name: 'Alice Client',
        email: mockContactEmail,
        phone: '+1-555-0101',
        scope: 'opportunity',
        is_effective: true,
        created_by: 'Admin',
        updated_by: 'Admin',
        created_at: null,
        updated_at: null,
      },
    ],
    opportunity_contacts: [],
    account_contacts: [],
    formatted_summary: `Alice Client, ${mockContactEmail}, +1-555-0101`,
  })),
  updateContact: vi.fn((_id: string, payload: any) => {
    if (payload?.email) mockContactEmail = payload.email
    return Promise.resolve({ item: { id: 'c1', email: mockContactEmail } })
  }),
  createOrUpsertContact: vi.fn((payload: any) => {
    if (payload?.email) mockContactEmail = payload.email
    return Promise.resolve({ item: { id: 'c2', email: mockContactEmail }, created: true })
  }),
  deleteContact: vi.fn(() => Promise.resolve({ ok: true })),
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
  getApprovalsDistribution: vi.fn(() => Promise.resolve({ snapshot_date: '2026-10-23', statuses: [{ status: 'Approved', count: 10, acv: 10000000 }], total: { count: 20, acv: 18000000 } })),
  getV2RegionsSummary: vi.fn(() => Promise.resolve(REGIONS_SUMMARY)),
  getV2BusinessUnitsSummary: vi.fn(() => Promise.resolve({ snapshot_date: '2026-10-23', rows: [], total: { count: 20, acv: 18000000 } })),
  getV2DelayedSummary: vi.fn(() => Promise.resolve(DELAYED_SUMMARY)),
  getNotifications: vi.fn(() => Promise.resolve({ unread_by_category: { messages: 0, comments: 0, alerts: 0, total: 0 }, items: [] })),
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
    localStorage.clear()
    mockContactEmail = 'alice@carrier.com'
    mockSalesTypesFilterOpt = [{ key: 'Renewals', value: 'Renewals', label: 'Renewals', count: 20 }]
    useAuthStore.setState({
      currentUser: { username: 'admin', role: 'admin', email: 'admin@example.com' } as any,
      isAuthenticated: true,
      isInitializing: false,
    })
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

  it('G. KAM standardized layout shares identical NAV_ITEMS order, Download report menu (incl. PDF), and hides NotSubmittedNote', async () => {
    expect(KAM_NAV_ITEMS.map((item) => item.to)).toEqual(NAV_ITEMS.map((item) => item.to))
    expect(KAM_NAV_ITEMS.map((item) => item.label)).toEqual(NAV_ITEMS.map((item) => item.label))
    expect(KAM_NAV_ITEMS.map((item) => item.label)).toEqual([
      'Overview',
      'Executive Summary',
      'Regions',
      'Business Units',
      'Approvals',
      'Delayed Renewals and Slippage',
      'Expiry',
      'Data Explorer',
      'Messages Hub',
      'Comments log',
    ])

    useAuthStore.setState({
      currentUser: {
        id: 'kam-1',
        email: 'kam@example.com',
        name: 'Test KAM',
        role: 'kam',
        is_owner: false,
        owner_name: 'Test KAM',
      },
      isAuthenticated: true,
      isInitializing: false,
    })

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { container } = render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/']}>
          <NotSubmittedNote />
          <Topbar />
        </MemoryRouter>
      </QueryClientProvider>
    )

    expect(container.textContent).not.toContain('pending SFDC upload')
    await waitFor(() => expect(document.getElementById('topbar-download-btn')).toBeTruthy())
    expect(document.getElementById('topbar-download-btn')!.textContent).toContain('Download report')
    fireEvent.click(document.getElementById('topbar-download-btn')!)
    await waitFor(() => expect(document.getElementById('topbar-download-pptx-btn')).toBeTruthy())
    expect(document.getElementById('topbar-download-excel-btn')).toBeTruthy()
    expect(document.getElementById('topbar-download-pdf-btn')).toBeTruthy()
    useAuthStore.setState({ currentUser: null, isAuthenticated: false })
  })

  it('H. KAM refinements: single-region hides Regions/regional snapshot, shows compact strip, period notice & BU delayed card', async () => {
    useAuthStore.setState({
      currentUser: {
        id: 'kam-1',
        email: 'kam@example.com',
        name: 'Single Region KAM',
        role: 'kam',
        is_owner: false,
        owner_name: 'Single Region KAM',
        kam_region_count: 1,
      },
      isAuthenticated: true,
      isInitializing: false,
    })

    // 1. Dashboard single-region KAM shows compact strip + explanations, hides regional snapshot & trend
    const qc1 = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc1}>
        <MemoryRouter initialEntries={['/']}>
          <Dashboard />
        </MemoryRouter>
      </QueryClientProvider>
    )
    await waitFor(() => expect(document.getElementById('overview-regional-footprint')?.textContent).toContain('2 deals · $291.3K'))
    expect(document.getElementById('overview-regional-snapshot')).toBeNull()
    expect(document.getElementById('overview-regional-trend')).toBeNull()
    expect(document.getElementById('overview-regional-footprint')).toBeTruthy()
    const footprintText = document.getElementById('overview-regional-footprint')?.textContent || ''
    expect(footprintText).toContain('Regional footprint')
    expect(footprintText).toContain('Middle East and North Africa')
    expect(footprintText).toContain('Deals and ACV by country for Q4 2026')
    expect(footprintText).toContain('2 deals · $291.3K')
    expect(footprintText).toContain('84.6%')
    expect(footprintText).toContain('15.4%')
    expect(footprintText.indexOf('Qatar')).toBeLessThan(footprintText.indexOf('Saudi Arabia'))
    expect(document.querySelector('[aria-label="ACV share donut chart"]')).toBeTruthy()
    expect(document.body.textContent).toContain('Service starts on the upcoming January 1st.')
    const j1Tip = document.querySelector('[aria-label="Jan 1st renewals period explanation"]')
    const delTip = document.querySelector('[aria-label="Delayed renewals rule explanation"]')
    expect(j1Tip?.getAttribute('title')).toContain('renewals starting 1 Jan')
    expect(delTip?.getAttribute('title')).toContain('service started before this month and the deal is not yet closed')
    cleanup()

    // 1b. Grouping when > 6 countries ("Other (N countries)") + single-country 100% check
    const { getV2OverviewSummary } = await import('@/api/client')
    ;(getV2OverviewSummary as any).mockResolvedValueOnce({
      ...OVERVIEW_SUMMARY,
      kam_region_footprint: {
        portfolio_region_count: 1,
        portfolio_regions: ['Europe'],
        period_region_count: 1,
        regions: [{ region: 'Europe', count: 8, acv: 800000 }],
        countries: Array.from({ length: 8 }, (_, idx) => ({
          region: 'Europe',
          country: `Country ${idx + 1}`,
          count: 1,
          acv: (8 - idx) * 10000,
        })),
      },
    })
    const qcMany = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qcMany}>
        <MemoryRouter initialEntries={['/']}>
          <Dashboard />
        </MemoryRouter>
      </QueryClientProvider>
    )
    await waitFor(() => expect(document.getElementById('overview-regional-footprint')?.textContent).toContain('Other (3 countries)'))
    cleanup()

    ;(getV2OverviewSummary as any).mockResolvedValueOnce({
      ...OVERVIEW_SUMMARY,
      kam_region_footprint: {
        portfolio_region_count: 1,
        portfolio_regions: ['APAC'],
        period_region_count: 1,
        regions: [{ region: 'APAC', count: 1, acv: 150000 }],
        countries: [{ region: 'APAC', country: 'Singapore', count: 1, acv: 150000 }],
      },
    })
    const qcSingle = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qcSingle}>
        <MemoryRouter initialEntries={['/']}>
          <Dashboard />
        </MemoryRouter>
      </QueryClientProvider>
    )
    await waitFor(() => expect(document.getElementById('overview-regional-footprint')?.textContent).toContain('Singapore'))
    expect(document.getElementById('overview-regional-footprint')?.textContent).toContain('100.0%')
    cleanup()

    // 2. Delayed page hides owner concentration & Owner header for KAM, shows BU card
    const qc2 = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc2}>
        <MemoryRouter initialEntries={['/delayed']}>
          <Delayed />
        </MemoryRouter>
      </QueryClientProvider>
    )
    await waitFor(() => expect(document.getElementById('delayed-top-kpis')).toBeTruthy())
    expect(document.getElementById('delayed-owner-concentration')).toBeNull()
    expect(document.getElementById('delayed-bu-concentration')).toBeTruthy()
    cleanup()

    // 3. Topbar uses KAM summary deck label instead of 24 slides
    const qc3 = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc3}>
        <MemoryRouter initialEntries={['/']}>
          <Topbar />
        </MemoryRouter>
      </QueryClientProvider>
    )
    await waitFor(() => expect(document.getElementById('topbar-download-btn')).toBeTruthy())
    fireEvent.click(document.getElementById('topbar-download-btn')!)
    await waitFor(() => expect(document.getElementById('topbar-download-pptx-btn')).toBeTruthy())
    expect(document.body.textContent).toContain('KAM summary deck')
    expect(document.body.textContent).not.toContain('24 slides')
    useAuthStore.setState({ currentUser: null, isAuthenticated: false })
  })

  it('I. Click-through accuracy UI: exact BU filtering, stacked percentage ChartCard, DealListModal delta columns & No baseline available', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const onSegmentClick = vi.fn()
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/']}>
          <ChartCard
            type="vertical-bars"
            title="Commit coverage by BU"
            scaleByPercentage={true}
            legend={[
              { label: 'Closed', color: '#059669' },
              { label: 'Commit', color: '#2563EB' },
            ]}
            data={[
              {
                label: 'Risk',
                value: 600,
                formattedValue: '60.0%',
                percentage: 60,
                sublabel: 'All 10 deals',
                series: [
                  { name: 'Closed', value: 100, count: 2, color: '#059669', onClick: onSegmentClick },
                  { name: 'Commit', value: 500, count: 5, color: '#2563EB' },
                ],
              },
            ]}
          />
          <DealListModal
            title="Delta Drill Test"
            initialFilters={{ business_unit_raw: 'Roaming' }}
            deals={[
              {
                opportunity_id_18: 'OPP1',
                opportunity_name: 'Roaming Deal',
                account_name: 'Acct A',
                forecast_category: 'Commit',
                forecast_acv_amount: 120000,
                approval_status: 'Approved',
                business_unit_primary: 'Roaming',
                business_unit_raw: 'Roaming',
                change_type: 'ACV changed',
                old_value: '$100,000.00',
                new_value: '$120,000.00',
                delta_acv_change: 20000,
              },
              {
                opportunity_id_18: 'OPP2',
                opportunity_name: 'Combined Group Deal',
                account_name: 'Acct B',
                forecast_category: 'Commit',
                forecast_acv_amount: 300000,
                approval_status: 'Approved',
                business_unit_primary: 'Roaming',
                business_unit_raw: 'Roaming; Security',
                change_type: 'Added',
                old_value: 'Not in prior snapshot',
                new_value: 'Commit ($300,000.00)',
                delta_acv_change: 300000,
              },
            ]}
            onSelectOpp={vi.fn()}
            onClose={vi.fn()}
          />
        </MemoryRouter>
      </QueryClientProvider>
    )

    // Stacked ChartCard bar equals printed percentage & legend shows Closed + Commit
    expect(document.body.textContent).toContain('All 10 deals')
    expect(document.body.textContent).toContain('60.0%')
    const stackedBar = document.querySelector('[style*="height: 60%"]')
    expect(stackedBar).toBeTruthy()
    const closedSeg = document.querySelector('[title*="Risk · Closed"]')!
    fireEvent.click(closedSeg)
    expect(onSegmentClick).toHaveBeenCalledTimes(1)

    // DealListModal filters strictly on business_unit_raw ('Roaming' excludes 'Roaming; Security')
    await waitFor(() => expect(document.body.textContent).toContain('Roaming Deal'))
    expect(document.body.textContent).not.toContain('Combined Group Deal')
    expect(document.body.textContent).toContain('Change type')
    expect(document.body.textContent).toContain('Old → New')
    expect(document.body.textContent).toContain('ACV difference')
    expect(document.body.textContent).toContain('+$20,000.00')
    expect(document.body.textContent).toContain('Roaming; Security')
    await waitFor(() => expect(document.body.textContent).toContain('Risk; Roaming'))
  })

  it('J. Drawer UI: DealListModal hint, table-fixed columns without non-delta extras, and centered Drawer modal with Esc + focus restore', async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <DealListModal
            title="Commit Deals"
            deals={[
              {
                opportunity_id_18: 'OPP_STD_1',
                opportunity_name: 'Standard Commit Deal With Very Long Enterprise Name',
                account_name: 'Global Carrier Ltd',
                forecast_category: 'Commit',
                forecast_acv_amount: 125000,
                approval_status: 'Approved',
                stage: 'Stage 4',
                owner: 'Alice KAM',
                close_date: '2026-06-30',
                service_expiry_date: '2026-06-29',
                why_here: 'Should be hidden from list table',
              },
            ]}
            onSelectOpp={vi.fn()}
            onClose={vi.fn()}
          />
        </MemoryRouter>
      </QueryClientProvider>
    )

    expect(document.body.textContent).toContain('Click an opportunity to view its details.')
    const table = document.querySelector('table.table-fixed')
    expect(table).toBeTruthy()
    expect(table?.querySelector('colgroup')).toBeTruthy()
    expect(document.body.textContent).not.toContain('Service Expiry')
    expect(document.body.textContent).not.toContain('Why it is here')
    expect(document.body.textContent).not.toContain('Change type')
    expect(document.body.textContent).not.toContain('ACV difference')

    // Test centered modal Drawer (used by OpportunityDrawer): max-w 960px, max-h 85vh, Esc close, focus restore
    function ModalHarness() {
      const [open, setOpen] = React.useState(false)
      return (
        <div>
          <button type="button" data-testid="opp-trigger" onClick={() => setOpen(true)}>
            Open Opp
          </button>
          <Drawer isOpen={open} onClose={() => setOpen(false)} variant="modal" title="Sample Opp" subtitle="ID: OPP_1">
            <div>Modal body</div>
          </Drawer>
        </div>
      )
    }
    const { getByTestId } = render(<ModalHarness />)
    const trigger = getByTestId('opp-trigger')
    trigger.focus()
    expect(document.activeElement).toBe(trigger)
    fireEvent.click(trigger)

    await waitFor(() => expect(screen.getByRole('dialog')).toBeTruthy())
    const dialog = screen.getByRole('dialog')
    expect(dialog.className).toContain('max-h-[85vh]')
    expect(dialog.getAttribute('style')).toContain('min(960px, 94vw)')

    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(trigger))
  })

  it('K. Layout fixes: Delayed By-region pills restored, Slippage split cards, independent signed deltas, aligned Expiry rows, and neutral DeltaChip', async () => {
    renderPage(<Delayed />, '/delayed')
    await waitFor(() => expect(document.getElementById('delayed-top-kpis')).toBeTruthy())
    expect(document.getElementById('delayed-by-region-card')).toBeNull()
    expect(document.getElementById('slippage-by-region-card')).toBeTruthy()
    expect(document.getElementById('delayed-top-kpis')?.textContent).toContain('By region')
    expect(document.getElementById('delayed-top-kpis')?.textContent).toContain('Europe')
    cleanup()

    // Independent +/- signs on count & ACV without arrows
    render(
      <DelayedBreakdown
        delRenewals={{
          overdue: {
            count: 3,
            acv: 500000,
            delayed_vs_yesterday: { count: 1, acv: -200000 },
            delayed_vs_lastweek: { count: -2, acv: -300000 },
          },
          ahead: { count: 1, acv: 100000 },
        }}
        summary={{}}
        yDateStr="Nov 12"
        lwDateStr="Nov 6"
        isFuture={false}
        onDealsClick={vi.fn()}
      />
    )
    expect(document.body.textContent).toContain('-$200K')
    expect(document.body.textContent).toContain('+1 deal')
    expect(document.body.textContent).not.toContain('↑')
    expect(document.body.textContent).not.toContain('↓')
    cleanup()

    // Expiry aligned 2-row grid: FY1 + Expiry Profile, FY2 + Closure Progress
    renderPage(<Expiry />, '/expiry')
    await waitFor(() => expect(document.getElementById('expiry-grids-section')).toBeTruthy())
    expect(document.getElementById('expiry-grid-FY2026')).toBeTruthy()
    expect(document.getElementById('expiry-profile')).toBeTruthy()
    expect(document.body.textContent).toContain('Closure Progress')
    cleanup()

    // Restored neutral DeltaChip style: plain signed values, no arrows or indigo pill bg
    const { container } = render(
      <div>
        <DeltaChip value={150000} isCurrency label="vs yday" />
        <DeltaChip value={-50000} isCurrency label="vs 7d" />
        <DeltaChip value={0} isCurrency label="vs yday" />
      </div>
    )
    expect(container.textContent).toContain('+$150.00K')
    expect(container.textContent).toContain('-$50.00K')
    expect(container.textContent).toContain('$0')
    expect(container.textContent).not.toContain('↑')
    expect(container.textContent).not.toContain('↓')
    expect(container.innerHTML).toContain('bg-[var(--bg-secondary)]')
  })

  it('L. Customer Contacts: visible by default in Data Explorer (comma-separated, toggleable to hide), shown in OpportunityDrawer, Admin-only edits', async () => {
    // 1. Data Explorer: Customer Contact is visible by default in comma-separated format and can be unchecked to hide
    renderPage(<Opportunities />, '/opportunities')
    await waitFor(() => expect(document.body.textContent).toContain('Deal 1'))
    await waitFor(() => expect(document.body.textContent).toContain('Alice Client, alice@carrier.com, +1-555-0101'))

    const colBtn = screen.getByRole('button', { name: /^Columns/i })
    fireEvent.click(colBtn)
    await waitFor(() => expect(document.getElementById('explorer-col-picker')).toBeTruthy())
    const picker = document.getElementById('explorer-col-picker')!
    expect(picker.textContent).toContain('Customer Contact')
    const checkbox = Array.from(picker.querySelectorAll('label')).find((l) =>
      l.textContent?.includes('Customer Contact')
    )?.querySelector('input[type="checkbox"]') as HTMLInputElement
    expect(checkbox).toBeTruthy()
    expect(checkbox.checked).toBe(true)
    fireEvent.click(checkbox)

    await waitFor(() => expect(document.body.textContent).not.toContain('alice@carrier.com'))
    cleanup()

    // 2. OpportunityDrawer shows "Customer contact" for Admin with Add contact button
    useAuthStore.setState({ currentUser: { username: 'admin', role: 'admin', email: 'admin@mobileum.com' } as any })
    renderPage(<OpportunityDrawer oppId="006Qp00000as0WCIAY" onClose={vi.fn()} />)
    await waitFor(() => expect(document.body.textContent).toContain('Customer contact'))
    expect(document.body.textContent).toContain('Alice Client')
    expect(document.body.textContent).toContain('alice@carrier.com')
    expect(document.body.textContent).toContain('+1-555-0101')
    expect(document.body.textContent).toContain('Add contact')
    cleanup()

    // 3. OpportunityDrawer shows "Customer contact" for KAM (read-only: no Add/Edit/Delete controls)
    useAuthStore.setState({
      currentUser: { username: 'alice', role: 'kam', owner_name: 'Alice KAM', email: 'alice.kam@mobileum.com' } as any,
    })
    renderPage(<OpportunityDrawer oppId="006Qp00000as0WCIAY" onClose={vi.fn()} />)
    await waitFor(() => expect(document.body.textContent).toContain('Alice Client'))
    expect(document.body.textContent).not.toContain('Add contact')
  })

  it('M. Fixes Round: independent delta signs, No baseline available stopPropagation, Tile alignment, DealListModal 13px, BU Donut viewBox', async () => {
    const onCardClick = vi.fn()
    const onDeltaY = vi.fn()

    // 1. Tile: independent signs (-1 · +$126.38K), No baseline available stops click bubbling, deltas precede footer
    const { container: tileContainer } = render(
      <Tile
        title="Test Metric"
        amount="$10.00M"
        count={10}
        onClick={onCardClick}
        deltaYesterday={{ count: -1, acv: 126380 }}
        deltaLastWeek={null}
        onDeltaYesterdayClick={onDeltaY}
        footer={<div data-testid="tile-footer">Footer Note</div>}
      />
    )
    expect(tileContainer.textContent).toContain('-1')
    expect(tileContainer.textContent).toContain('+$126.38K')
    expect(tileContainer.textContent).toContain('No baseline available')
    expect(tileContainer.textContent).not.toContain('+-')
    expect(tileContainer.textContent).not.toContain('↑')

    // Click "No baseline available" must NOT bubble up to onCardClick
    const noBase = screen.getByText('No baseline available')
    fireEvent.click(noBase)
    expect(onCardClick).not.toHaveBeenCalled()

    // Click valid delta triggers onDeltaY and NOT onCardClick
    const deltaVal = screen.getByText('+$126.38K')
    fireEvent.click(deltaVal)
    expect(onDeltaY).toHaveBeenCalledTimes(1)
    expect(onCardClick).not.toHaveBeenCalled()

    // Footer appears in the middle slot before bottom-pinned delta comparison rows
    const html = tileContainer.innerHTML
    expect(html.indexOf('data-testid="tile-footer"')).toBeGreaterThan(-1)
    expect(html.indexOf('vs yesterday')).toBeGreaterThan(-1)
    expect(html.indexOf('data-testid="tile-footer"')).toBeLessThan(html.indexOf('vs yesterday'))
    cleanup()

    // 2. DealListModal: ~13px compact table font without horizontal overflow
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <DealListModal
            title="Changed deals - Commit vs yesterday"
            deals={[
              {
                opportunity_id_18: 'OPP_D1',
                opportunity_name: 'Delta Deal 1',
                account_name: 'Acme Telco',
                forecast_category: 'Commit',
                forecast_acv_amount: 200000,
                approval_status: 'Approved',
                change_type: 'Added',
                old_value: 'Not in bucket',
                new_value: 'Commit',
                delta_acv_change: 200000,
              },
            ]}
            onSelectOpp={vi.fn()}
            onClose={vi.fn()}
          />
        </MemoryRouter>
      </QueryClientProvider>
    )
    const table = document.querySelector('table.data-table.table-fixed')
    expect(table?.className).toContain('text-[13px]')
    cleanup()

    // 3. ChartCard donut has padded viewBox (-8 -8 116 116) & overflow-visible so ring never clips
    const { container: donutContainer } = render(
      <ChartCard
        title="BU Share of Total ACV"
        type="donut"
        data={[
          { label: 'Risk', value: 600000, percentage: 60 },
          { label: 'Roaming', value: 400000, percentage: 40 },
        ]}
        total={1000000}
      />
    )
    const svg = donutContainer.querySelector('svg[aria-label="ACV share donut chart"]')
    expect(svg?.getAttribute('viewBox')).toBe('-8 -8 116 116')
    expect(svg?.getAttribute('class')).toContain('overflow-visible')
  })

  it('N. Small Fixes: formatMonthsDelayed humanizes days/months, DealListModal Pending Approval badge unclipped, NotSubmittedNote no scrollbar', async () => {
    // 1. formatMonthsDelayed humanization rules
    expect(formatMonthsDelayed(0.8547945205479452)).toBe('26 days')
    expect(formatMonthsDelayed(0.85)).toBe('26 days')
    expect(formatMonthsDelayed(2.9917808219178084)).toBe('3.0 months')
    expect(formatMonthsDelayed(1.0)).toBe('1 month')
    expect(formatMonthsDelayed(0)).toBe('On schedule')

    // 2. DealListModal uses tableLayout: fixed and Status col width >= 14% with unclipped badge
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <DealListModal
            title="Pending Approval Deals"
            deals={[
              {
                id: 'OPP_PA1',
                opportunity_id_18: 'OPP_PA1',
                opportunity_name: 'Sample Pending Approval Deal',
                account_name: 'Telecom Corp',
                forecast_category: 'Commit',
                forecast_acv_amount: 150000,
                approval_status: 'Pending Approval',
                stage: '4. Develop Solution',
                owner: 'Alice KAM',
                close_date: '2026-12-31',
              },
            ]}
            onSelectOpp={vi.fn()}
            onClose={vi.fn()}
          />
        </MemoryRouter>
      </QueryClientProvider>
    )
    const table = document.querySelector('table.data-table.table-fixed') as HTMLTableElement
    expect(table?.style.tableLayout).toBe('fixed')
    const badge = document.querySelector('[data-status-badge="true"]')
    expect(badge?.textContent).toBe('Pending Approval')
    expect(badge?.className).not.toContain('truncate')
    expect(badge?.className).toContain('whitespace-nowrap')
    cleanup()

    // 3. Regions tiles do not render thin stacked category bars
    renderPage(<Regions />, '/regions')
    await waitFor(() => expect(document.getElementById('regions-tiles')).toBeTruthy())
    const tilesEl = document.getElementById('regions-tiles')!
    expect(tilesEl.querySelector('div.h-1\\.5')).toBeNull()
  })

  it('O. Small Fixes Round 2: SFDC empty note reserves zero Tile space + pencil icon on title line, and saving a contact live-refreshes Data Explorer without reload', async () => {
    // 1. Tile with disabled NotSubmittedNote reserves zero footer space & omits "Add Not Submitted Note", showing pencil icon on title line for admin
    const qc1 = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const { container } = render(
      <QueryClientProvider client={qc1}>
        <MemoryRouter>
          <Tile
            tone="not_submitted"
            title="Not submitted"
            titleAction={<NotSubmittedNoteEditIcon websiteCount={1} websiteAcv={1200000} />}
            amount="$1.20M"
            count={1}
            subtitle="10.0% of period ACV"
            deltaYesterday={{ count: 0, acv: 0 }}
            deltaLastWeek={{ count: 0, acv: 0 }}
            footer={undefined}
          />
          <NotSubmittedNote variant="tile" showAdminWhenDisabled={true} />
        </MemoryRouter>
      </QueryClientProvider>
    )
    await waitFor(() => expect(container.querySelector('[aria-label="Edit Not Submitted SFDC notice"]')).toBeTruthy())
    expect(container.textContent).not.toContain('Add Not Submitted Note')
    expect(container.querySelector('.pt-1\\.5.w-full')).toBeNull()
    cleanup()

    // 2. Editing a customer contact inside OpportunityDrawer live-refreshes Data Explorer table without full page reload
    useAuthStore.setState({ currentUser: { username: 'admin', role: 'admin', email: 'admin@mobileum.com' } as any })
    const qc2 = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
    render(
      <QueryClientProvider client={qc2}>
        <MemoryRouter initialEntries={['/opportunities']}>
          <Opportunities />
          <OpportunityDrawer oppId="006Qp00000as0WCIAY" onClose={vi.fn()} />
        </MemoryRouter>
      </QueryClientProvider>
    )
    await waitFor(() => expect(document.body.textContent).toContain('Alice Client, alice@carrier.com, +1-555-0101'))

    // Click Edit contact in OpportunityDrawer, change email, and save
    const editBtn = screen.getByTitle('Edit contact')
    fireEvent.click(editBtn)
    const emailInput = screen.getByPlaceholderText('contact@customer.com') as HTMLInputElement
    fireEvent.change(emailInput, { target: { value: 'updated@carrier.com' } })
    const saveContactBtn = screen.getByRole('button', { name: /Save contact/i })
    fireEvent.click(saveContactBtn)

    await waitFor(() => expect(document.body.textContent).toContain('Alice Client, updated@carrier.com, +1-555-0101'))
  })

  it('P. Returning from Executive Summary via Back button keeps snapshots synced in Topbar and portal pages without reload (Admin/Management & KAM)', async () => {
    for (const role of ['admin', 'kam'] as const) {
      sessionStorage.clear()
      useAppStore.setState({
        activeSnapshotId: null,
        compareSnapshotId: null,
        snapshots: [],
      })
      useAuthStore.setState({
        currentUser: role === 'kam'
          ? ({ id: 'kam-1', username: 'alice', role: 'kam', owner_name: 'Alice KAM', kam_region_count: 1, email: 'alice@example.com' } as any)
          : ({ id: 'admin-1', username: 'admin', role: 'admin', email: 'admin@example.com' } as any),
        isAuthenticated: true,
        isInitializing: false,
      })

      // Match production main.tsx 2-minute staleTime so Topbar hits cached ['snapshots'] from ExecutiveView
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 1000 * 60 * 2 } } })
      render(
        <QueryClientProvider client={qc}>
          <MemoryRouter initialEntries={['/executive']}>
            <Routes>
              <Route path="/executive" element={<ExecutiveView />} />
              <Route element={<Shell />}>
                <Route path="/" element={<Dashboard />} />
              </Route>
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>
      )

      await waitFor(() => expect(document.getElementById('exec-back-btn')).toBeTruthy())
      await waitFor(() => expect(document.body.textContent).toContain('20 deals'))
      fireEvent.click(document.getElementById('exec-back-btn')!)

      await waitFor(() => expect(document.body.textContent).toContain('Renewals Overview'))
      expect(document.body.textContent).not.toContain('No snapshot available')
      expect(document.body.textContent).not.toContain('Select date')
      await waitFor(() => expect(document.body.textContent).toContain('$18.00M'))
      expect(document.body.textContent).not.toContain('No snapshot available')
      cleanup()
    }
  })
})
