import { describe, expect, it } from 'vitest'
import { isPromoActive } from '@/lib/promo-banner'
import siteContent from '@/content/site.json'

const promo = { startsAt: '2026-12-11T00:00:00-06:00', endsAt: '2027-01-02T00:00:00-06:00' }

describe('Christmas sale banner window', () => {
  it('is off before Friday Dec 11 (Central)', () => {
    expect(isPromoActive(promo, new Date('2026-12-10T23:59:00-06:00'))).toBe(false)
  })

  it('is on from Dec 11 through the end of Jan 1', () => {
    expect(isPromoActive(promo, new Date('2026-12-11T00:00:00-06:00'))).toBe(true)
    expect(isPromoActive(promo, new Date('2027-01-01T23:59:00-06:00'))).toBe(true)
  })

  it('is off from Jan 2', () => {
    expect(isPromoActive(promo, new Date('2027-01-02T00:00:00-06:00'))).toBe(false)
  })

  it('can be previewed early with ?promo=1', () => {
    expect(isPromoActive(promo, new Date('2026-12-01T12:00:00-06:00'), '?promo=1')).toBe(true)
  })

  it('matches the dates in site.json', () => {
    expect(siteContent.promoBanner?.startsAt).toBe(promo.startsAt)
    expect(siteContent.promoBanner?.endsAt).toBe(promo.endsAt)
  })
})
