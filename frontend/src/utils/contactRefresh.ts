import { QueryClient } from '@tanstack/react-query'

/**
 * Shared React Query keys affected whenever customer contacts are created,
 * updated, deleted, or imported via Excel upload.
 */
export const CONTACT_RELATED_QUERY_KEYS: readonly (readonly string[])[] = [
  ['customer-contacts'],
  ['customer-contact-uploads'],
  ['opportunity-contacts'],
  ['explorer-rows'],
  ['explorer-columns'],
  ['explorer-quick-filters'],
  ['explorer'],
]

/**
 * Invalidate every cached view that displays or derives customer contacts
 * so Data Explorer, Opportunity Detail modals, and Settings stay live-synced
 * without requiring a full page reload.
 */
export function invalidateContactQueries(queryClient: QueryClient): Promise<void[]> {
  return Promise.all(
    CONTACT_RELATED_QUERY_KEYS.map((queryKey) =>
      queryClient.invalidateQueries({ queryKey: [...queryKey] })
    )
  )
}

