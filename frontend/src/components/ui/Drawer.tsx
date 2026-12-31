import React, { useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import { motion, AnimatePresence } from 'framer-motion'
import { X } from 'lucide-react'
import clsx from 'clsx'
import { acquireBodyScrollLock, releaseBodyScrollLock, registerOverlayCloser } from '@/utils/overlayManager'

interface DrawerProps {
  open?: boolean
  isOpen?: boolean
  onClose: () => void
  title?: string
  subtitle?: string
  children: React.ReactNode
  footer?: React.ReactNode
  width?: string
  size?: 'sm' | 'md' | 'lg' | 'xl'
  position?: 'right' | 'left'
  variant?: 'side' | 'modal'
  scrollResetKey?: string | null
}

export function Drawer({
  open,
  isOpen,
  onClose,
  title,
  subtitle,
  children,
  footer,
  width,
  size = 'md',
  position = 'right',
  variant = 'side',
  scrollResetKey,
}: DrawerProps) {
  const isDrawerOpen = open ?? isOpen ?? false
  const isModal = variant === 'modal'
  const panelRef = useRef<HTMLDivElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const wasOpenRef = useRef(false)
  const bodyRef = useRef<HTMLDivElement>(null)
  const lockId = useId()

  useEffect(() => {
    if (isDrawerOpen && !wasOpenRef.current) {
      previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
      wasOpenRef.current = true
      if (isModal) {
        requestAnimationFrame(() => panelRef.current?.focus({ preventScroll: true }))
      }
    } else if (!isDrawerOpen && wasOpenRef.current) {
      wasOpenRef.current = false
      const prev = previousFocusRef.current
      previousFocusRef.current = null
      if (prev && prev.isConnected) {
        /* preventScroll avoids scrolling the underlying page back to top when closing the deal modal */
        /* requestAnimationFrame(() => prev.focus()) */
        requestAnimationFrame(() => prev.focus({ preventScroll: true }))
      }
    }
  }, [isDrawerOpen, isModal])

  useEffect(() => {
    if (isDrawerOpen && bodyRef.current) {
      bodyRef.current.scrollTop = 0
    }
  }, [isDrawerOpen, scrollResetKey])

  const sizeWidthMap = {
    sm: 'max-w-sm',
    md: 'max-w-md',
    lg: 'max-w-xl',
    xl: 'max-w-3xl',
  }

  const effectiveWidth = width || sizeWidthMap[size] || 'max-w-md'

  // Lock body scroll & register closer when open (ref-counted, never leaks overflow/pointer lock)
  useEffect(() => {
    if (!isDrawerOpen) {
      releaseBodyScrollLock(lockId)
      return
    }
    acquireBodyScrollLock(lockId)
    const unregister = registerOverlayCloser(lockId, onClose)
    return () => {
      unregister()
      releaseBodyScrollLock(lockId)
    }
  }, [isDrawerOpen, lockId, onClose])

  // ESC key to close
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isDrawerOpen) onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isDrawerOpen, onClose])

  const slideX = position === 'right' ? '100%' : '-100%'

  const content = isDrawerOpen ? (
    <div
      className={clsx(
        /* z-[1050] ensures OpportunityDrawer renders cleanly above DealListModal (z-[999]) */
        /* 'fixed inset-0 z-[999] overflow-hidden flex', */
        'fixed inset-0 z-[1050] overflow-hidden flex',
        isModal && 'items-center justify-center p-4 sm:p-6'
      )}
    >
      {/* Backdrop */}
      <div
        onClick={onClose}
        className="fixed inset-0 bg-black/60 backdrop-blur-xs"
      />

      {/* Drawer / Modal Panel */}
      <motion.div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title || 'Details dialog'}
        tabIndex={-1}
        initial={isModal ? { opacity: 0, scale: 0.98 } : { x: slideX }}
        animate={isModal ? { opacity: 1, scale: 1 } : { x: 0 }}
        transition={{ duration: 0.14, ease: 'easeOut' }}
        onClick={(e) => e.stopPropagation()}
        style={{ width: 'min(960px, 94vw)', maxWidth: 'min(960px, 94vw)' }}
        className={clsx(
          'relative z-10 w-full bg-[var(--bg-card)] shadow-2xl flex flex-col overflow-hidden focus:outline-none',
          isModal
            ? 'max-h-[85vh] rounded-2xl border border-[var(--border)]'
            : [
                /* Side-drawer layout kept for callers using default variant='side' */
                'h-full border-l border-[var(--border)] max-sm:max-w-full max-sm:rounded-none',
                position === 'right' ? 'sm:rounded-l-2xl' : 'sm:rounded-r-2xl',
                position === 'right' ? 'ml-auto' : 'mr-auto',
              ]
        )}
      >
            {/* Fixed Header with prominent title, subtitle, and close button */}
            <div
              className={clsx(
                'relative z-30 flex items-center justify-between px-6 sm:px-8 py-4 border-b border-[var(--border)] bg-[var(--bg-secondary)] shadow-sm shrink-0',
                isModal
                  ? 'rounded-t-2xl'
                  : position === 'right'
                    ? 'sm:rounded-tl-2xl'
                    : 'sm:rounded-tr-2xl'
              )}
            >
              <div className="min-w-0 pr-4">
                {title && (
                  <h3 className="font-extrabold text-base sm:text-lg text-[var(--text-primary)] truncate leading-tight" title={title}>
                    {title}
                  </h3>
                )}
                {subtitle && (
                  <p className="text-xs sm:text-sm font-semibold text-teal-600 dark:text-teal-400 mt-1 truncate font-mono">
                    {subtitle}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                className="w-10 h-10 rounded-xl flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-card)] transition-colors focus:outline-none flex-shrink-0 cursor-pointer border border-[var(--border)] shadow-xs"
                aria-label="Close drawer"
              >
                <X className="w-5 h-5" strokeWidth={2} />
              </button>
            </div>

            {/* Content Body */}
            <div ref={bodyRef} className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 pt-5 pb-5">
              {children}
            </div>

            {/* Footer */}
            {footer && (
              <div className="px-4 sm:px-6 py-3 sm:py-4 border-t border-[var(--border)] bg-[var(--bg-secondary)]/30 shrink-0">
                {footer}
              </div>
            )}
          </motion.div>
        </div>
  ) : null

  if (typeof document === 'undefined') return null
  return createPortal(content, document.body)
}

export default Drawer
