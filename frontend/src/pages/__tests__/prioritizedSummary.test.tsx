import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import PrioritizedSummary from '@/pages/PrioritizedSummary'

const mockSummaryResponse = {
  has_file: true,
  upload_id: 'u1',
  snapshot_date: '2026-11-13',
  period_label: 'Q4 2026',
  file_name: 'Prioritized_Q4.xlsx',
  uploaded_by: 'Admin',
  uploaded_at: '2026-11-13T10:00:00Z',
  selected_region: 'All',
  regions: ['North America', 'LATAM', 'Middle East and North Africa', 'APAC', 'Europe', 'Africa'],
  note: 'Summary figures are shown as per the uploaded Prioritized file and may differ from the portal\'s Delayed/Slippage logic.',
  blocks: [
    {
      block_key: '0_booking',
      block_title: 'Booking',
      block_order: 0,
      side_group: null,
      rows: [
        { id: 'r1', row_label: 'Closed', row_order: 0, is_total: false, count: 206, value: 15901209.48, source_tab: 'FC Q4' },
        { id: 'r2', row_label: 'Pipeline', row_order: 1, is_total: false, count: 0, value: 0, source_tab: 'FC Q4' },
        { id: 'r3', row_label: 'Total', row_order: 2, is_total: true, count: 206, value: 15901209.48, source_tab: null },
      ],
    },
    {
      block_key: '1_forecast_including_won',
      block_title: 'Forecast (Including won)',
      block_order: 1,
      side_group: 'row_14',
      rows: [
        { id: 'r4', row_label: 'FC Q4 into Q4', row_order: 0, is_total: false, count: 89, value: 4499999.63, source_tab: 'FC Q4 into Q4' },
      ],
    },
    {
      block_key: '2_forecast_excluding_won',
      block_title: 'Forecast (Excluding won)',
      block_order: 2,
      side_group: 'row_14',
      rows: [
        { id: 'r5', row_label: 'Q4 into Q4', row_order: 0, is_total: false, count: 8, value: 407596.25, source_tab: 'FC Q4 into Q4' },
      ],
    },
    {
      block_key: '3_proposal_pending',
      block_title: 'Proposal Pending',
      block_order: 3,
      side_group: null,
      rows: [
        { id: 'r6', row_label: 'Jan 1st into 2027', row_order: 0, is_total: false, count: 18, value: 2670349.81, source_tab: 'PP Jan1st to 2027' },
      ],
    },
    {
      block_key: '4_slippage_2027',
      block_title: 'Slippage 2027',
      block_order: 4,
      side_group: null,
      rows: [
        { id: 'r7', row_label: 'Q4 2026', row_order: 0, is_total: false, count: 10, value: 385632.35, source_tab: 'Slippage Q4 2026 to 2027' },
      ],
    },
    {
      block_key: '5_delayed_renewals',
      block_title: 'Delayed renewals',
      block_order: 5,
      side_group: null,
      rows: [
        { id: 'r8', row_label: 'Q4 2026 Oct Nov Dec', row_order: 0, is_total: false, count: 16, value: 837803.23, source_tab: 'DR Oct Nov Dec' },
      ],
    },
  ],
}

const mockDealsResponse = {
  row_id: 'r1',
  block_title: 'Booking',
  row_label: 'Closed',
  is_total: false,
  snapshot_date: '2026-11-13',
  period_label: 'Q4 2026',
  selected_region: 'All',
  count: 2,
  acv: 150000,
  total_acv: 150000,
  vs_yesterday: {
    has_file: true,
    baseline_date: '2026-11-12',
    baseline_count: 2,
    baseline_acv: 120000,
    count_delta: 0,
    acv_delta: 30000,
    new_count: 1,
    left_count: 1,
    new_ids: ['006000000000002AAA'],
    left_deals: [
      {
        opportunity_id: '006000000000099AAA',
        opportunity_id_18: '006000000000099AAA',
        opportunity_name: 'Departed Deal',
        account_name: 'Old Corp',
        forecast_acv: 20000,
        forecast_acv_amount: 20000,
        stage: '9. Won & Closed',
        stage_number: '9. Won & Closed',
        opportunity_owner: 'Owner Two',
        close_date: '2026-11-01',
        forecast_category: 'Closed',
        approval_status: 'Approved',
        business_unit: 'Roaming',
        region: 'Europe',
        revised_sub_region: 'Europe',
        service_start_date: null,
        service_end_date: null,
        tab_name: 'FC Q4',
        in_active_snapshot: false,
      },
    ],
  },
  vs_last_week: {
    has_file: false,
    baseline_date: '2026-11-06',
    message: 'No file uploaded for 2026-11-06',
    baseline_count: null,
    baseline_acv: null,
    count_delta: null,
    acv_delta: null,
    new_count: 0,
    left_count: 0,
    new_ids: [],
    left_deals: [],
  },
  deals: [
    {
      opportunity_id: '006000000000001AAA',
      opportunity_id_18: '006000000000001AAA',
      opportunity_name: 'Legacy File Only Deal',
      account_name: 'Acme Telecom',
      forecast_acv: 100000,
      forecast_acv_amount: 100000,
      stage: '9. Won & Closed',
      stage_number: '9. Won & Closed',
      opportunity_owner: 'Owner One',
      close_date: '2026-11-01',
      forecast_category: 'Closed',
      approval_status: 'Approved',
      business_unit: 'Roaming',
      region: 'Europe',
      revised_sub_region: 'Europe',
      service_start_date: '2026-01-01',
      service_end_date: '2026-12-31',
      tab_name: 'FC Q4',
      in_active_snapshot: false,
      change_yesterday: 'Same',
      change_last_week: null,
    },
    {
      opportunity_id: '006000000000002AAA',
      opportunity_id_18: '006000000000002AAA',
      opportunity_name: 'Active Snapshot Deal',
      account_name: 'Beta Corp',
      forecast_acv: 50000,
      forecast_acv_amount: 50000,
      stage: '9. Won & Closed',
      stage_number: '9. Won & Closed',
      opportunity_owner: 'Owner One',
      close_date: '2026-12-05',
      forecast_category: 'Closed',
      approval_status: 'Not submitted',
      business_unit: 'Security',
      region: 'APAC',
      revised_sub_region: 'APAC',
      service_start_date: null,
      service_end_date: null,
      tab_name: 'FC Q4',
      in_active_snapshot: true,
      change_yesterday: 'New',
      change_last_week: null,
    },
  ],
}

const getSummaryMock = vi.fn(async () => mockSummaryResponse)
const getDealsMock = vi.fn(async () => mockDealsResponse)
const exportDealsMock = vi.fn(async () => ({ data: new Blob(['xlsx']), filename: 'deals.xlsx' }))

vi.mock('@/api/client', async () => {
  const actual: any = await vi.importActual('@/api/client')
  return {
    ...actual,
    getPrioritizedSummary: (...args: any[]) => getSummaryMock(...args),
    getPrioritizedDeals: (...args: any[]) => getDealsMock(...args),
    exportPrioritizedDealsXlsx: (...args: any[]) => exportDealsMock(...args),
  }
})

vi.mock('@/components/overview/OpportunityDrawer', () => ({
  default: ({ oppId, onClose }: { oppId: string | null; onClose: () => void }) =>
    oppId ? (
      <div data-testid="opp-drawer">
        Opp Drawer: {oppId}
        <button type="button" onClick={onClose}>Close Opp</button>
      </div>
    ) : null,
}))

function LocationObserver() {
  const loc = useLocation()
  return <div data-testid="loc-display">{loc.pathname}{loc.search}</div>
}

function renderPage(initialPath = '/prioritized-summary') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialPath]}>
        <LocationObserver />
        <Routes>
          <Route path="/" element={<div>Overview Home</div>} />
          <Route path="/prioritized-summary" element={<PrioritizedSummary />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
}

describe('PrioritizedSummary page', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('renders 2-col layout without upload line, handles baseline cards, 8 dropdown filters, URL deal state, and Back navigation', async () => {
    renderPage()

    expect(await screen.findByText('Prioritized Summary')).toBeTruthy()
    expect((await screen.findAllByText('Q4 2026')).length).toBeGreaterThanOrEqual(1)
    // Header omits "Uploaded by" & filename
    expect(screen.queryByText(/Uploaded by/i)).toBeNull()
    expect(screen.queryByText(/Prioritized_Q4\.xlsx/i)).toBeNull()

    // 2-column order: Booking next to Proposal Pending, FC incl next to FC excl, Slippage next to Delayed
    const h2Texts = screen.getAllByRole('heading', { level: 2 }).map((el) => el.textContent)
    expect(h2Texts).toEqual([
      'Booking',
      'Proposal Pending',
      'Forecast (Including won)',
      'Forecast (Excluding won)',
      'Slippage 2027',
      'Delayed renewals',
    ])

    // Zero row should NOT trigger deal list query
    fireEvent.click(screen.getByText('Pipeline').closest('tr')!)
    expect(getDealsMock).not.toHaveBeenCalled()

    // Region filter change triggers refetch with chosen region
    const regionSelect = screen.getByLabelText('Region filter') as HTMLSelectElement
    fireEvent.change(regionSelect, { target: { value: 'Europe' } })
    await waitFor(() => {
      expect(getSummaryMock).toHaveBeenLastCalledWith(
        expect.objectContaining({ region: 'Europe' })
      )
    })

    // Non-zero row opens deal list view
    const closedRow = (await screen.findByText('Closed')).closest('tr')!
    fireEvent.click(closedRow)

    expect(await screen.findByText('Legacy File Only Deal')).toBeTruthy()
    expect(screen.getByText('Active Snapshot Deal')).toBeTruthy()
    expect(screen.queryByPlaceholderText(/Filter deals/i)).toBeNull()
    expect(screen.queryByText(/Uploaded by/i)).toBeNull()

    // Baseline cards render: vs yesterday new/left + vs last week missing baseline notice
    expect(screen.getByText('1 new in this row')).toBeTruthy()
    expect(screen.getByText('1 left this row')).toBeTruthy()
    expect(screen.getByText(/No file uploaded for/i)).toBeTruthy()

    // Clicking "1 left this row" opens read-only departed deals modal
    fireEvent.click(screen.getByText('1 left this row'))
    expect(await screen.findByText('Departed Deal')).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })

    // Clicking "1 new in this row" filters to New deals only and updates header count & ACV
    fireEvent.click(screen.getByText('1 new in this row'))
    await waitFor(() => {
      expect(screen.queryByText('Legacy File Only Deal')).toBeNull()
    })
    expect(screen.getByText('Active Snapshot Deal')).toBeTruthy()
    expect(screen.getAllByText(/\$50,000/).length).toBe(2)

    // Clicking an active snapshot deal adds ?deal= on the SAME route without jumping to Overview (/)
    fireEvent.click(screen.getByText('Active Snapshot Deal').closest('tr')!)
    expect(await screen.findByTestId('opp-drawer')).toBeTruthy()
    expect(screen.getByTestId('loc-display').textContent).toContain('/prioritized-summary?')
    expect(screen.getByTestId('loc-display').textContent).toContain('deal=006000000000002AAA')

    // Closing the deal keeps user on Prioritized Deal List with filters intact
    fireEvent.click(screen.getByRole('button', { name: 'Close Opp' }))
    await waitFor(() => {
      expect(screen.queryByTestId('opp-drawer')).toBeNull()
    })
    expect(screen.getByTestId('loc-display').textContent).toContain('/prioritized-summary?')
    expect(screen.getByTestId('loc-display').textContent).not.toContain('deal=')
    expect(screen.getByText('Active Snapshot Deal')).toBeTruthy()

    // Clear all filters restores both deals, then test Account dropdown multi-select filter & filtered export
    fireEvent.click(screen.getByRole('button', { name: /Clear all/i }))
    expect(await screen.findByText('Legacy File Only Deal')).toBeTruthy()

    fireEvent.click(screen.getByLabelText('Account filter'))
    const betaButtons = await screen.findAllByRole('button', { name: 'Beta Corp' })
    fireEvent.click(betaButtons[0])
    await waitFor(() => {
      expect(screen.queryByText('Legacy File Only Deal')).toBeNull()
    })
    fireEvent.click(screen.getByRole('button', { name: /Download Excel/i }))
    await waitFor(() => {
      expect(exportDealsMock).toHaveBeenCalledWith(
        expect.objectContaining({ accounts: ['Beta Corp'] })
      )
    })

    // Clicking file-only deal opens offline modal with "not in current snapshot" note
    fireEvent.click(screen.getByRole('button', { name: /Clear all/i }))
    fireEvent.click((await screen.findByText('Legacy File Only Deal')).closest('tr')!)
    expect(await screen.findByText(/not in current snapshot/i)).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })

    // Back to Summary preserves region=Europe
    fireEvent.click(screen.getByRole('button', { name: /Back to Summary/i }))
    expect(await screen.findByText('Booking')).toBeTruthy()
    expect(screen.getByTestId('loc-display').textContent).toContain('region=Europe')

    // Back to Overview navigates cleanly to /
    fireEvent.click(screen.getByRole('button', { name: /Back to Overview/i }))
    expect(await screen.findByText('Overview Home')).toBeTruthy()
  })
})
