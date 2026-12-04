import React, { useState, useEffect } from 'react'
import { createPortal } from 'react-dom'
import { ArrowUp, ChevronUp, ChevronDown } from 'lucide-react'

interface FloatingPageControlsProps {
  scrollContainerRef?: React.RefObject<HTMLElement>
}

export const FloatingPageControls: React.FC<FloatingPageControlsProps> = ({ scrollContainerRef }) => {
  /* Previously hidden until top > 250; keep visible immediately on page landing per user request:
  const [isVisible, setIsVisible] = useState(false)
  useEffect(() => { ... setIsVisible(top > 250) ... }, [scrollContainerRef])
  if (!isVisible) return null
  */
  const [, setMounted] = useState(false)
  useEffect(() => {
    setMounted(true)
  }, [])

  const prefersReduced =
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const behavior: ScrollBehavior = prefersReduced ? 'auto' : 'smooth'

  const getActiveScroller = (): HTMLElement | null => {
    if (scrollContainerRef?.current) {
      return scrollContainerRef.current
    }
    if (typeof document === 'undefined') return null
    if (document.body.scrollHeight > document.body.clientHeight && (document.body.scrollTop > 0 || document.documentElement.scrollTop === 0)) {
      return document.body
    }
    return (document.scrollingElement as HTMLElement) || document.documentElement
  }

  const scrollToTop = () => {
    if (scrollContainerRef?.current) {
      scrollContainerRef.current.scrollTo({ top: 0, behavior })
    }
    window.scrollTo({ top: 0, behavior })
    if (typeof document !== 'undefined') {
      document.documentElement?.scrollTo?.({ top: 0, behavior })
      document.body?.scrollTo?.({ top: 0, behavior })
    }
  }

  const scrollBySection = (direction: 'up' | 'down') => {
    const rawSections = Array.from(
      document.querySelectorAll<HTMLElement>(
        '[id^="overview-"], [id^="regions-"], [id^="approvals-"], [id^="bu-"], [id^="delayed-"], [id^="expiry-"], [id^="exec-"], [id^="explorer-"], [id^="uploads-"]'
      )
    ).filter((el) => el.offsetParent !== null)

    const container = getActiveScroller()
    const containerTop = scrollContainerRef?.current
      ? scrollContainerRef.current.getBoundingClientRect().top
      : 0

    // Deduplicate nested section anchors at nearly identical vertical positions (e.g. #overview-portfolio & #overview-hero)
    const sectionsWithTop = rawSections
      .map((el) => ({ el, relTop: el.getBoundingClientRect().top - containerTop }))
      .sort((a, b) => a.relTop - b.relTop)

    const sections: { el: HTMLElement; relTop: number }[] = []
    for (const item of sectionsWithTop) {
      const last = sections[sections.length - 1]
      if (!last || Math.abs(item.relTop - last.relTop) > 40) {
        sections.push(item)
      }
    }

    const stickyClearance = 60

    if (sections.length === 0) {
      if (direction === 'up') {
        scrollToTop()
      } else if (container) {
        container.scrollBy({ top: Math.round((container.clientHeight || window.innerHeight) * 0.75), behavior })
      } else {
        window.scrollBy({ top: Math.round(window.innerHeight * 0.75), behavior })
      }
      return
    }

    if (direction === 'down') {
      const nextSection = sections.find((s) => s.relTop > stickyClearance + 45)
      if (nextSection) {
        nextSection.el.scrollIntoView({ behavior, block: 'start' })
      } else if (container) {
        container.scrollBy({ top: Math.round((container.clientHeight || window.innerHeight) * 0.7), behavior })
      }
    } else {
      const prevSections = sections.filter((s) => s.relTop < -20)
      if (prevSections.length > 0) {
        const prevSection = prevSections[prevSections.length - 1]
        prevSection.el.scrollIntoView({ behavior, block: 'start' })
      } else {
        scrollToTop()
      }
    }
  }

  const controlsNode = (
    <div
      className="fixed bottom-6 right-6 z-40 hidden sm:flex items-center gap-1 p-1 bg-[var(--bg-card)] border border-[var(--border)] rounded-full shadow-lg backdrop-blur-md text-[var(--text-secondary)] no-print"
      data-floating-page-controls="true"
    >
      <button
        type="button"
        onClick={() => scrollBySection('up')}
        className="p-1.5 rounded-full hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
        title="Previous section"
        aria-label="Previous section"
      >
        <ChevronUp className="w-4 h-4" />
      </button>

      <button
        type="button"
        onClick={() => scrollBySection('down')}
        className="p-1.5 rounded-full hover:bg-[var(--bg-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer"
        title="Next section"
        aria-label="Next section"
      >
        <ChevronDown className="w-4 h-4" />
      </button>

      <div className="w-px h-3.5 bg-[var(--border)] my-auto mx-0.5" />

      <button
        type="button"
        onClick={scrollToTop}
        className="flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-full hover:bg-[var(--bg-secondary)] hover:text-[var(--brand-teal)] transition-colors cursor-pointer"
        title="Back to top"
        aria-label="Back to top"
      >
        <ArrowUp className="w-3.5 h-3.5 text-[var(--brand-teal)]" />
        <span>Top</span>
      </button>
    </div>
  )

  if (typeof document !== 'undefined') {
    return createPortal(controlsNode, document.body)
  }

  return controlsNode
}

export default FloatingPageControls
