import { useState } from 'react'
import { useSiteContent } from '@/lib/content'
import type { HolidayThemeContent } from '@/types/content'

export const HOLIDAY_PREVIEW_PARAM = 'holiday'
const PREVIEW_KEY = 'sr-holiday-preview'

/**
 * True inside site.json `holidayTheme`'s dates. `?holiday=1` forces it on to preview before
 * launch, `?holiday=0` forces it off.
 */
export function isHolidayActive(
  theme: Pick<HolidayThemeContent, 'startsAt' | 'endsAt'> | undefined,
  now: Date = new Date(),
  search = '',
): boolean {
  const forced = new URLSearchParams(search).get(HOLIDAY_PREVIEW_PARAM)
  if (forced === '1') return true
  if (forced === '0') return false
  if (!theme) return false
  const start = Date.parse(theme.startsAt)
  const end = Date.parse(theme.endsAt)
  if (!Number.isFinite(start) || !Number.isFinite(end)) return false
  const t = now.getTime()
  return t >= start && t < end
}

/** The preview flag from the URL, remembered for the visit so it survives clicking around. */
function previewSearch(): string {
  if (typeof window === 'undefined') return ''
  const forced = new URLSearchParams(window.location.search).get(HOLIDAY_PREVIEW_PARAM)
  try {
    if (forced === '1' || forced === '0') window.sessionStorage.setItem(PREVIEW_KEY, forced)
    const remembered = window.sessionStorage.getItem(PREVIEW_KEY)
    return remembered ? `?${HOLIDAY_PREVIEW_PARAM}=${remembered}` : ''
  } catch {
    // Storage blocked: the flag only applies to the page it's on.
    return forced ? `?${HOLIDAY_PREVIEW_PARAM}=${forced}` : ''
  }
}

/** Whether the holiday look is on. Decided once per mount, so nothing flips mid-animation. */
export function useHolidayTheme(): boolean {
  const { holidayTheme } = useSiteContent()
  const [active] = useState(() => isHolidayActive(holidayTheme, new Date(), previewSearch()))
  return active
}
