import { describe, expect, it } from 'vitest'
import { isHolidayActive } from '@/lib/holiday-theme'
import siteContent from '@/content/site.json'

const theme = { startsAt: '2026-12-10T00:00:00-06:00', endsAt: '2027-01-02T00:00:00-06:00' }

describe('holiday theme window', () => {
  it('is off before Dec 10 (Central)', () => {
    expect(isHolidayActive(theme, new Date('2026-12-09T23:59:00-06:00'))).toBe(false)
  })

  it('is on from Dec 10 through New Year’s Day', () => {
    expect(isHolidayActive(theme, new Date('2026-12-10T00:00:00-06:00'))).toBe(true)
    expect(isHolidayActive(theme, new Date('2026-12-25T12:00:00-06:00'))).toBe(true)
    expect(isHolidayActive(theme, new Date('2027-01-01T23:59:00-06:00'))).toBe(true)
  })

  it('is off from Jan 2', () => {
    expect(isHolidayActive(theme, new Date('2027-01-02T00:00:00-06:00'))).toBe(false)
  })

  it('can be forced on with ?holiday=1 and off with ?holiday=0', () => {
    expect(isHolidayActive(theme, new Date('2026-11-01T12:00:00-06:00'), '?holiday=1')).toBe(true)
    expect(isHolidayActive(undefined, new Date(), '?holiday=1')).toBe(true)
    expect(isHolidayActive(theme, new Date('2026-12-25T12:00:00-06:00'), '?holiday=0')).toBe(false)
  })

  it('is off without dates', () => {
    expect(isHolidayActive(undefined)).toBe(false)
  })

  it('matches the dates in site.json', () => {
    expect(siteContent.holidayTheme?.startsAt).toBe(theme.startsAt)
    expect(siteContent.holidayTheme?.endsAt).toBe(theme.endsAt)
  })
})
