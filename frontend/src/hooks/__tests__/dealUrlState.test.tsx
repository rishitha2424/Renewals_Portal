import React, { useEffect } from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import Shell from '@/components/layout/Shell'
import { useAppStore } from '@/store/appStore'
import { useAuthStore } from '@/store/authStore'
import { useUrlDealState } from '@/hooks/useDealUrlState'

vi.mock('@/components/layout/Sidebar', () => ({ default: () => <nav data-testid="sidebar" /> }))
vi.mock('@/components/layout/Topbar', () => ({ default: () => <header data-testid="topbar" /> }))
vi.mock('@/components/layout/CommandPalette', () => ({ default: () => null }))
vi.mock('@/components/common/FloatingPageControls', () => ({ default: () => null }))
vi.mock('@/components/overview/OpportunityDrawer', () => ({
  default: ({ oppId, initialTab, onClose }: { oppId: string | null; initialTab?: string; onClose: () => void }) =>
    oppId ? (
      <div data-testid="shell-opp-drawer">
        <span>Deal:{oppId}</span>
        {initialTab && <span>Tab:{initialTab}</span>}
        <button type="button" onClick={onClose}>CloseDrawer</button>
      </div>
    ) : null,
}))
vi.mock('@/hooks/useSnapshotsSync', () => ({
  useSnapshotsSync: () => ({ data: [{ id: 's1', snapshot_date: '2026-11-13', is_active_today: true }] }),
}))

function MockPage({ name }: { name: string }) {
  const loc = useLocation()
  const nav = useNavigate()
  const setSelectedOppId = useAppStore((s) => s.setSelectedOppId)
  const { openDeal } = useUrlDealState()
  return (
    <div>
      <div data-testid="page-name">{name}</div>
      <div data-testid="page-url">{loc.pathname}{loc.search}</div>
      <button type="button" onClick={() => setSelectedOppId('006TESTSTORE001AAA')}>OpenViaStore</button>
      <button type="button" onClick={() => openDeal('006TESTURL00002AAA')}>OpenViaUrlHook</button>
      <button type="button" onClick={() => nav('/opportunities?deal_id=006NOTIF000003AAA&tab=comments')}>FromNotif</button>
    </div>
  )
}

function renderWithShell(initialEntries: string[]) {
  useAuthStore.setState({
    currentUser: { id: 'u1', email: 'a@b.com', name: 'Admin', role: 'admin', is_owner: true },
    isAuthenticated: true,
    isInitializing: false,
  })
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={initialEntries}>
        <Routes>
          <Route element={<Shell />}>
            <Route path="/" element={<MockPage name="Overview" />} />
            <Route path="/prioritized-summary" element={<MockPage name="PrioritizedSummary" />} />
            <Route path="/approvals" element={<MockPage name="Approvals" />} />
            <Route path="/delayed" element={<MockPage name="Delayed" />} />
            <Route path="/expiry" element={<MockPage name="Expiry" />} />
            <Route path="/opportunities" element={<MockPage name="Opportunities" />} />
            <Route path="/messages" element={<MockPage name="MessagesHub" />} />
            <Route path="/comments-log" element={<MockPage name="CommentsLog" />} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  )
}

describe('App-wide URL Deal State in Shell', () => {
  it('preserves route and filters when opening via store or hook, and supports deep links without landing on Overview', async () => {
    renderWithShell(['/prioritized-summary?row=r1&region=Europe'])

    // 1. Opening a deal via URL hook stays on /prioritized-summary with row & region preserved
    fireEvent.click(screen.getByText('OpenViaUrlHook'))
    expect(await screen.findByText('Deal:006TESTURL00002AAA')).toBeTruthy()
    expect(screen.getByTestId('page-name').textContent).toBe('PrioritizedSummary')
    expect(screen.getByTestId('page-url').textContent).toContain('row=r1&region=Europe')
    expect(screen.getByTestId('page-url').textContent).toContain('deal=006TESTURL00002AAA')

    fireEvent.click(screen.getByText('CloseDrawer'))
    await waitFor(() => expect(screen.queryByTestId('shell-opp-drawer')).toBeNull())
    expect(screen.getByTestId('page-name').textContent).toBe('PrioritizedSummary')
    expect(screen.getByTestId('page-url').textContent).toBe('/prioritized-summary?row=r1&region=Europe')

    // 2. Notification deep link to /opportunities?deal_id=...&tab=comments opens drawer directly on comments without jumping to Overview
    fireEvent.click(screen.getByText('FromNotif'))
    expect(await screen.findByText('Deal:006NOTIF000003AAA')).toBeTruthy()
    expect(screen.getByText('Tab:comments')).toBeTruthy()
    expect(screen.getByTestId('page-name').textContent).toBe('Opportunities')

    fireEvent.click(screen.getByText('CloseDrawer'))
    await waitFor(() => expect(screen.queryByTestId('shell-opp-drawer')).toBeNull())
    expect(screen.getByTestId('page-name').textContent).toBe('Opportunities')

    // 3. Opening via store (Approvals/CommentsLog/Notifications) bridges to ?deal= on current page
    fireEvent.click(screen.getByText('OpenViaStore'))
    expect(await screen.findByText('Deal:006TESTSTORE001AAA')).toBeTruthy()
    expect(screen.getByTestId('page-name').textContent).toBe('Opportunities')
    expect(screen.getByTestId('page-url').textContent).toContain('deal=006TESTSTORE001AAA')
  })

  it('keeps /messages?deal_id= for thread selection separate from ?deal= drawer popup', async () => {
    renderWithShell(['/messages?deal_id=006THREAD001'])
    expect(screen.getByTestId('page-name').textContent).toBe('MessagesHub')
    expect(screen.queryByTestId('shell-opp-drawer')).toBeNull()

    fireEvent.click(screen.getByText('OpenViaUrlHook'))
    expect(await screen.findByText('Deal:006TESTURL00002AAA')).toBeTruthy()
    expect(screen.getByTestId('page-url').textContent).toContain('deal_id=006THREAD001')
    expect(screen.getByTestId('page-url').textContent).toContain('deal=006TESTURL00002AAA')
  })
})

