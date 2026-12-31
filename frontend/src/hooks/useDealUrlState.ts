import React, { createContext, useCallback, useContext } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'

export type OpportunityDrawerTab = 'details' | 'lifecycle' | 'comments' | 'messages' | 'risk'

const VALID_TABS = new Set<OpportunityDrawerTab>(['details', 'lifecycle', 'comments', 'messages', 'risk'])

/** True when rendered inside <Shell />, which hosts the single shared <OpportunityDrawer>. */
export const ShellOutletContext = createContext<boolean>(false)

export function useIsInsideShell(): boolean {
  return useContext(ShellOutletContext)
}

export function stripDealParamsFromSearch(search: string): string {
  const params = new URLSearchParams(search || '')
  params.delete('deal')
  params.delete('deal_tab')
  const qs = params.toString()
  return qs ? `?${qs}` : ''
}

/**
 * Syncs open deal drawer state (`?deal=<id>`) with the current route URL query params
 * so opening, closing, refreshing, deep-linking, and browser Back keep the exact page,
 * filters, table state, and scroll position intact underneath.
 */
export function useUrlDealState(options?: { supportDealIdParam?: boolean }) {
  const [searchParams, setSearchParams] = useSearchParams()
  const location = useLocation()
  const supportDealId = options?.supportDealIdParam ?? !location.pathname.startsWith('/messages')

  const dealId =
    searchParams.get('deal') ||
    (supportDealId ? searchParams.get('deal_id') : null) ||
    null

  const rawTab =
    searchParams.get('deal_tab') ||
    (supportDealId ? searchParams.get('tab') : null) ||
    ''
  const dealTab: OpportunityDrawerTab | undefined = VALID_TABS.has(rawTab as OpportunityDrawerTab)
    ? (rawTab as OpportunityDrawerTab)
    : undefined

  const openDeal = useCallback(
    (id: string | null, tab?: OpportunityDrawerTab) => {
      if (!id) return
      const next = new URLSearchParams(location.search)
      const currentDeal = next.get('deal') || (supportDealId ? next.get('deal_id') : null)
      if (currentDeal === id && (!tab || next.get('deal_tab') === tab)) {
        return
      }
      next.set('deal', id)
      if (tab) {
        next.set('deal_tab', tab)
      } else {
        next.delete('deal_tab')
      }
      // Push history entry so Browser Back cleanly closes only the deal popup
      setSearchParams(next, { replace: false })
    },
    [location.search, setSearchParams, supportDealId]
  )

  const closeDeal = useCallback(() => {
    const next = new URLSearchParams(location.search)
    let changed = false
    for (const key of ['deal', 'deal_tab']) {
      if (next.has(key)) {
        next.delete(key)
        changed = true
      }
    }
    if (supportDealId) {
      for (const key of ['deal_id', 'tab']) {
        if (next.has(key)) {
          next.delete(key)
          changed = true
        }
      }
    }
    if (changed) {
      setSearchParams(next, { replace: true })
    }
  }, [location.search, setSearchParams, supportDealId])

  return { dealId, dealTab, openDeal, closeDeal }
}
