import React from 'react'
import { formatACV, formatCount } from '@/utils/format'
import { clsx } from 'clsx'

export interface DeltaChipProps {
  value: number | null | undefined
  previousValue?: number | null
  label?: string
  showIcon?: boolean
  isCurrency?: boolean
  isBadDirectionIncrease?: boolean // if true, increase is bad (e.g. delays/slippage)
  size?: 'sm' | 'md'
  className?: string
}

export default function DeltaChip({
  value,
  previousValue,
  label,
  showIcon = true,
  isCurrency = false,
  isBadDirectionIncrease = false,
  size = 'md',
  className,
}: DeltaChipProps) {
  if (value == null) return null
  const isZero = value === 0
  const isPositive = value > 0

  const formattedValue = isCurrency
    ? formatACV(Math.abs(value))
    : formatCount(Math.abs(value))

  const pct =
    previousValue != null && previousValue !== 0
      ? ((Math.abs(value) / Math.abs(previousValue)) * 100).toFixed(1)
      : null

  const sizeClasses = size === 'sm' ? 'text-xs px-2 py-0.5 rounded' : 'text-xs sm:text-sm px-2.5 py-1 rounded-md font-medium'

  /* Restored neutral HEAD chip style (plain label + colored signed value, no arrows or indigo pill bg) */
  let colorClasses = 'bg-[var(--bg-secondary)] border border-[var(--border)] text-slate-500 dark:text-slate-400'
  if (!isZero) {
    const isGood = isBadDirectionIncrease ? !isPositive : isPositive
    colorClasses = isGood
      ? 'bg-[var(--bg-secondary)] border border-[var(--border)] text-teal-700 dark:text-teal-300 font-semibold'
      : 'bg-[var(--bg-secondary)] border border-[var(--border)] text-rose-600 dark:text-rose-400 font-semibold'
  }

  return (
    <span
      className={clsx(
        'inline-flex items-center gap-1.5 select-none tabular-nums transition-colors',
        sizeClasses,
        colorClasses,
        className
      )}
    >
      {/* {showIcon && <span aria-hidden="true" className="font-bold">{arrow}</span>} */}
      <span>{isPositive ? '+' : isZero ? '' : '-'}{formattedValue}</span>
      {pct && <span className="opacity-80 font-medium">({pct}%)</span>}
      {label && (
        <span className="text-[var(--text-muted)] font-normal text-xs">
          {label}
        </span>
      )}
    </span>
  )
}
