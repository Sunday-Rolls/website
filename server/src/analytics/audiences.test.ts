import { describe, expect, it } from 'vitest'
import { audienceKey, buildAudiencesView, classifySource, incomeFromRows, incomeQuery, type RunReport } from './audiences.js'
import { locate } from './geo.js'

const range = { start: '2026-11-03', end: '2026-12-02', prevStart: '2026-10-04', prevEnd: '2026-11-02' }

/** Fake GA4: answers by the report's dimension list. */
function fakeGa4(failOn?: string): RunReport {
  return async (body) => {
    const dims = (body.dimensions as Array<{ name: string }>).map((d) => d.name).join(',')
    const prev = (body.dateRanges as Array<{ startDate: string }>)[0].startDate === range.prevStart
    if (failOn && dims.includes(failOn)) throw new Error('Incompatible dimensions')
    const rows = (list: Array<[string[], Array<number | string>]>) => ({ rows: list.map(([d, m]) => ({ dims: d, metrics: m.map(String) })) })
    switch (dims) {
      case 'audienceName':
        return prev
          ? rows([[['All Users'], [80, 100, 50, 8, 2, 160]]])
          : rows([
              [['All Users'], [100, 120, 60, 10, 3, 250.5]],
              [['Purchasers'], [10, 15, 12, 4, 2, 170]],
              [['Empty audience'], [0, 0, 0, 0, 0, 0]],
            ])
      case 'audienceName,date':
        return rows([
          [['All Users', '20261202'], [70, 2]],
          [['All Users', '20261201'], [50, 1]],
        ])
      case 'audienceName,sessionSource,sessionMedium':
        return rows([
          [['All Users', 'google', 'cpc'], [40, 1]],
          [['All Users', 'google', 'organic'], [30, 1]],
          [['All Users', 'instagram', 'paid'], [20, 0]],
          [['All Users', '(direct)', '(none)'], [30, 1]],
        ])
      case 'audienceName,city,region,country,countryId':
        return rows([
          [['All Users', 'Minneapolis', 'Minnesota', 'United States', 'US'], [60, 2]],
          [['All Users', '(not set)', '(not set)', 'Canada', 'CA'], [10, 0]],
          [['All Users', 'Nowhereville', '', 'Atlantis', ''], [5, 0]],
        ])
      case 'audienceName,itemName':
        return rows([
          [['All Users', 'Gameboy DF3 Headcover'], [2, 160]],
          [['All Users', '(not set)'], [1, 30]],
        ])
      case 'audienceName,userAgeBracket':
        return rows([
          [['All Users', '25-34'], [30, 1]],
          [['All Users', '35-44'], [20, 1]],
          [['All Users', 'unknown'], [70, 1]],
        ])
      case 'audienceName,userGender':
        return rows([
          [['All Users', 'male'], [60]],
          [['All Users', 'female'], [20]],
          [['All Users', 'unknown'], [20]],
        ])
      case 'audienceName,deviceCategory':
        return rows([
          [['All Users', 'mobile'], [75]],
          [['All Users', 'desktop'], [25]],
        ])
      case 'audienceName,newVsReturning':
        return rows([
          [['All Users', 'new'], [80]],
          [['All Users', 'returning'], [20]],
        ])
      default:
        return { rows: [] }
    }
  }
}

describe('buildAudiencesView', () => {
  it('shapes GA4 rows into audiences with All users first', async () => {
    const view = await buildAudiencesView({ range, runReport: fakeGa4() })
    expect(view.warnings).toEqual([])
    expect(view.audiences.map((a) => a.key)).toEqual(['all', 'purchasers']) // empty audience dropped
    const all = view.audiences[0]
    expect(all.totals).toEqual({ users: 100, clicks: 120, engaged: 60, addToCart: 10, purchases: 3, revenue: 250.5 })
    expect(all.previous.clicks).toBe(100)
    expect(all.daily.map((d) => d.date)).toEqual(['2026-12-01', '2026-12-02'])
    expect(Object.fromEntries(all.sources.map((s) => [s.name, s.clicks]))).toEqual({ 'Google Ads': 40, 'Organic search': 30, 'Meta Ads': 20, Direct: 30 })
    expect(all.places[0]).toMatchObject({ city: 'Minneapolis', country: 'United States', precision: 'city', clicks: 60 })
    expect(all.places[0].lat).toBeCloseTo(44.98, 0)
    expect(all.places[1]).toMatchObject({ city: 'Canada (city unknown)', precision: 'country' })
    expect(all.places).toHaveLength(2) // unknown country dropped
    expect(all.products).toEqual([{ name: 'Gameboy DF3 Headcover', units: 2, revenue: 160 }])
    expect(all.demographics.ages.map((a) => a.clicks)).toEqual([0, 30, 20, 0, 0, 0])
    expect(all.demographics.coverage).toBeCloseTo(41.67, 1)
    expect(all.demographics.gender).toEqual([
      { name: 'Male', share: 75 },
      { name: 'Female', share: 25 },
    ])
    expect(all.devices[0]).toEqual({ name: 'Mobile', share: 75 })
    expect(all.newUserShare).toBeCloseTo(0.8)
    expect(view.income).toEqual({ connected: false, rows: [] })
  })

  it('keeps going when GA4 refuses one report', async () => {
    const view = await buildAudiencesView({ range, runReport: fakeGa4('itemName') })
    expect(view.warnings).toHaveLength(1)
    expect(view.warnings[0]).toMatch(/^Products:/)
    expect(view.audiences[0].products).toEqual([])
    expect(view.audiences[0].totals.clicks).toBe(120)
  })

  it('adds Google Ads income rows to every audience', async () => {
    const view = await buildAudiencesView({
      range,
      runReport: fakeGa4(),
      income: async () => ({ connected: true, rows: [{ name: 'Top 10%', clicks: 5, purchases: 1 }] }),
    })
    expect(view.audiences[1].demographics.incomes).toEqual([{ name: 'Top 10%', clicks: 5, purchases: 1 }])
  })
})

describe('helpers', () => {
  it('names audiences', () => {
    expect(audienceKey('All Users')).toBe('all')
    expect(audienceKey('Cart abandoners (7 days)')).toBe('cart-abandoners-7-days')
  })

  it('classifies sources', () => {
    expect(classifySource('google', 'cpc')).toBe('Google Ads')
    expect(classifySource('bing', 'organic')).toBe('Organic search')
    expect(classifySource('l.instagram.com', 'referral')).toBe('Instagram')
    expect(classifySource('facebook', 'paid_social')).toBe('Meta Ads')
    expect(classifySource('reddit', 'cpc')).toBe('Reddit')
    expect(classifySource('klaviyo', 'email')).toBe('Email')
    expect(classifySource('(direct)', '(none)')).toBe('Direct')
  })

  it('reads Google Ads income ranges', () => {
    expect(incomeQuery('2026-11-01', '2026-11-30')).toContain('income_range_view')
    const rows = incomeFromRows([
      { adGroupCriterion: { incomeRange: { type: 'INCOME_RANGE_90_UP' } }, metrics: { clicks: '12', conversions: 1.5 } },
      { adGroupCriterion: { incomeRange: { type: 'INCOME_RANGE_90_UP' } }, metrics: { clicks: '3', conversions: 0 } },
      { adGroupCriterion: { incomeRange: { type: 'INCOME_RANGE_0_50' } }, metrics: { clicks: '7', conversions: 0 } },
    ])
    expect(rows[0]).toEqual({ name: 'Top 10%', clicks: 15, purchases: 1.5 })
    expect(rows.find((r) => r.name === 'Lower 50%')?.clicks).toBe(7)
    expect(rows).toHaveLength(7)
  })

  it('locates cities, preferring the matching US state', () => {
    expect(locate({ city: 'Portland', region: 'Maine', countryCode: 'US' })?.lon).toBeCloseTo(-70.3, 0)
    expect(locate({ city: 'Portland', region: 'Oregon', countryCode: 'US' })?.lon).toBeCloseTo(-122.7, 0)
    expect(locate({ city: 'London', country: 'United Kingdom' })).toMatchObject({ precision: 'city' })
    expect(locate({ city: '(not set)', country: 'Japan' })).toMatchObject({ precision: 'country' })
  })
})
