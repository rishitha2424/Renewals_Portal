import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronDown, Search } from 'lucide-react'

export interface MultiSelectOption {
  value: string
  label: string
}

interface MultiSelectDropdownProps {
  label: string
  options: MultiSelectOption[]
  selected: string[]
  onChange: (next: string[]) => void
  id?: string
}

export const MultiSelectDropdown: React.FC<MultiSelectDropdownProps> = ({
  label,
  options,
  selected,
  onChange,
  id,
}) => {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const handleOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', handleOutside)
    window.addEventListener('keydown', handleEsc)
    return () => {
      document.removeEventListener('mousedown', handleOutside)
      window.removeEventListener('keydown', handleEsc)
    }
  }, [open])

  const filteredOptions = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return options
    return options.filter((o) => o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q))
  }, [options, query])

  const toggleVal = (val: string) => {
    if (selected.includes(val)) {
      onChange(selected.filter((s) => s !== val))
    } else {
      onChange([...selected, val])
    }
  }

  const summaryText =
    selected.length === 0
      ? 'All'
      : selected.length === 1
      ? options.find((o) => o.value === selected[0])?.label || selected[0]
      : `${selected.length} selected`

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        id={id}
        aria-label={`${label} filter`}
        onClick={() => {
          setOpen((v) => !v)
          setQuery('')
        }}
        className={`h-8 px-2.5 rounded-md border text-xs inline-flex items-center gap-1.5 transition-colors cursor-pointer max-w-[210px] ${
          selected.length > 0
            ? 'border-teal-500/45 bg-teal-500/10 text-teal-700 dark:text-teal-300 font-semibold'
            : 'border-[var(--border)] bg-[var(--bg-card)] text-[var(--text-primary)] hover:bg-[var(--bg-secondary)]'
        }`}
      >
        <span className="text-[var(--text-muted)] font-medium shrink-0">{label}:</span>
        <span className="truncate font-semibold">{summaryText}</span>
        <ChevronDown className={`w-3.5 h-3.5 shrink-0 opacity-70 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="absolute left-0 mt-1.5 w-64 rounded-lg border border-[var(--border)] bg-[var(--bg-card)] shadow-xl z-40 overflow-hidden">
          <div className="p-2 border-b border-[var(--border-subtle)] bg-[var(--bg-secondary)]/50">
            <div className="flex items-center gap-1.5 px-2 h-7 rounded border border-[var(--border)] bg-[var(--bg-primary)] text-xs">
              <Search className="w-3 h-3 text-[var(--text-muted)] shrink-0" />
              <input
                type="text"
                autoFocus
                placeholder={`Search ${label.toLowerCase()}...`}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="w-full bg-transparent border-none outline-none text-xs text-[var(--text-primary)]"
              />
            </div>
          </div>

          <div className="px-2.5 py-1.5 border-b border-[var(--border-subtle)] flex items-center justify-between text-[11px]">
            <button
              type="button"
              onClick={() => onChange([])}
              className="font-semibold text-teal-600 dark:text-teal-400 hover:underline cursor-pointer"
            >
              All (Clear selection)
            </button>
            <span className="text-[var(--text-muted)]">{options.length} options</span>
          </div>

          <div className="max-h-56 overflow-y-auto py-1">
            {filteredOptions.length === 0 ? (
              <div className="px-3 py-3 text-center text-[11px] text-[var(--text-muted)]">No matches</div>
            ) : (
              filteredOptions.map((opt) => {
                const checked = selected.includes(opt.value)
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => toggleVal(opt.value)}
                    className="w-full px-2.5 py-1.5 text-left text-xs hover:bg-[var(--bg-secondary)] flex items-center gap-2 cursor-pointer"
                  >
                    <span
                      className={`w-3.5 h-3.5 rounded border flex items-center justify-center shrink-0 ${
                        checked
                          ? 'bg-teal-600 border-teal-600 text-white'
                          : 'border-[var(--border)] bg-[var(--bg-primary)]'
                      }`}
                    >
                      {checked && <Check className="w-2.5 h-2.5" />}
                    </span>
                    <span className="truncate text-[var(--text-primary)]" title={opt.label}>
                      {opt.label}
                    </span>
                  </button>
                )
              })
            )}
          </div>
        </div>
      )}
    </div>
  )
}

export default MultiSelectDropdown

