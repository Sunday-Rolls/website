import { useEffect, type ReactNode } from 'react'

/**
 * A bar pinned to the bottom of the screen on phones and small tablets only
 * (hidden from `lg` up, where the main button is always near the top).
 */
export function StickyMobileBar({ show, children }: { show: boolean; children: ReactNode }) {
  // Leave room at the bottom of the page so the bar never covers the footer.
  useEffect(() => {
    if (!show) return
    document.body.classList.add('pb-24', 'lg:pb-0')
    return () => document.body.classList.remove('pb-24', 'lg:pb-0')
  }, [show])

  if (!show) return null
  return (
    <div
      data-testid="sticky-mobile-bar"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-sand bg-white/95 px-4 pt-3 shadow-[0_-4px_16px_rgba(0,0,0,0.08)] backdrop-blur pb-[calc(0.75rem+env(safe-area-inset-bottom))] lg:hidden"
    >
      <div className="mx-auto flex max-w-xl items-center justify-between gap-4">{children}</div>
    </div>
  )
}
