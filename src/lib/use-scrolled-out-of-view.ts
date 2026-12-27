import { useEffect, useState } from 'react'

/**
 * True while the element is out of view (scrolled above or below the screen).
 * Pass the element from a callback ref (a useState setter) so this also works
 * for elements that render after the first pass. Always false where
 * IntersectionObserver is missing (tests, very old browsers).
 */
export function useScrolledOutOfView(element: HTMLElement | null): boolean {
  const [outOfView, setOutOfView] = useState(false)

  useEffect(() => {
    if (!element || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver(([entry]) => {
      setOutOfView(!entry.isIntersecting)
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])

  return element ? outOfView : false
}
