import { useEffect } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getSnapshots } from '@/api/client'
import { useAppStore, SnapshotItem } from '@/store/appStore'

/**
 * Resolve and store snapshots + default active/compare IDs into Zustand appStore
 * even when ['snapshots'] was fulfilled from React Query cache by another view
 * (e.g. ExecutiveView -> Back navigation without a full page reload).
 */
export function syncSnapshotsToStore(list: SnapshotItem[]) {
  if (!Array.isArray(list)) return

  const state = useAppStore.getState()
  const sameList =
    list.length === state.snapshots.length &&
    list.every(
      (s, i) =>
        s.id === state.snapshots[i]?.id &&
        s.snapshot_date === state.snapshots[i]?.snapshot_date &&
        s.is_active_today === state.snapshots[i]?.is_active_today
    )

  if (!sameList) {
    state.setSnapshots(list)
  }

  if (list.length === 0) return

  const currentActive = state.activeSnapshotId
  const activeExists = !!currentActive && list.some((s) => s.id === currentActive)
  const defaultActive = list.find((s) => s.is_active_today) || list[0]
  const resolvedActiveId = activeExists ? currentActive! : defaultActive.id

  if (!activeExists) {
    state.setActiveSnapshotId(resolvedActiveId)
  }

  const activeObj = list.find((s) => s.id === resolvedActiveId) || defaultActive
  const currentCompare = state.compareSnapshotId
  const compareValid =
    !!currentCompare &&
    currentCompare !== resolvedActiveId &&
    list.some((s) => s.id === currentCompare)

  if (!compareValid) {
    const earlierSnaps = list.filter(
      (s) => s.id !== activeObj.id && s.snapshot_date < activeObj.snapshot_date
    )
    const defaultCompare = earlierSnaps[0] || list.find((s) => s.id !== activeObj.id) || null
    if (defaultCompare) {
      state.setCompareSnapshotId(defaultCompare.id)
    }
  }
}

export function useSnapshotsSync() {
  const query = useQuery<SnapshotItem[]>({
    queryKey: ['snapshots'],
    queryFn: getSnapshots,
  })

  useEffect(() => {
    if (query.isSuccess && Array.isArray(query.data)) {
      syncSnapshotsToStore(query.data)
    }
  }, [query.isSuccess, query.data])

  return query
}

