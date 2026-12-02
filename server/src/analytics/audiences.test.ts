import { describe, expect, it } from 'vitest'
import { audienceKey, buildAudiencesView, classifyLanding, classifySource, parseGrouping, type RunReport } from './audiences.js'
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
    const view = await buildAudiencesView({ range, runReport: fakeGa4(), group: 'audience' })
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
  })

  it('keeps going when GA4 refuses one report', async () => {
    const view = await buildAudiencesView({ range, runReport: fakeGa4('itemName'), group: 'audience' })
    expect(view.warnings).toHaveLength(1)
    expect(view.warnings[0]).toMatch(/^Products:/)
    expect(view.audiences[0].products).toEqual([])
    expect(view.audiences[0].totals.clicks).toBe(120)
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

  it('classifies landing pages and groupings', () => {
    expect(classifyLanding('/')).toBe('Home page')
    expect(classifyLanding('/products/the-corduroy-mallet-headcover?variant=1')).toBe('Mallet cover pages')
    expect(classifyLanding('/products/gameboy-df3-headcover')).toBe('DF3 & blade cover pages')
    expect(classifyLanding('/products/golf-towel-red-stripe')).toBe('Towel pages')
    expect(classifyLanding('/putter-covers/lab-df3')).toBe('Shop & collection pages')
    expect(parseGrouping('device')).toBe('device')
    expect(parseGrouping('nope')).toBe('channel')
  })

  it('locates cities, preferring the matching US state', () => {
    expect(locate({ city: 'Portland', region: 'Maine', countryCode: 'US' })?.lon).toBeCloseTo(-70.3, 0)
    expect(locate({ city: 'Portland', region: 'Oregon', countryCode: 'US' })?.lon).toBeCloseTo(-122.7, 0)
    expect(locate({ city: 'London', country: 'United Kingdom' })).toMatchObject({ precision: 'city' })
    expect(locate({ city: '(not set)', country: 'Japan' })).toMatchObject({ precision: 'country' })
  })
})

describe('derived groupings', () => {
  // First-channel grouping: two raw source/medium pairs fold into one group; All users is their sum.
  const run: RunReport = async (body) => {
    const dims = ((body.dimensions as Array<{ name: string }> | undefined) ?? []).map((d) => d.name).join(',')
    const rows = (list: Array<[string[], number[]]>) => ({ rows: list.map(([d, m]) => ({ dims: d, metrics: m.map(String) })) })
    if (dims === '') return rows([[[], [170]]]) // GA4's own user total
    if (dims === 'firstUserSource,firstUserMedium')
      return rows([
        [['google', 'cpc'], [100, 120, 60, 10, 2, 160]],
        [['google', 'organic'], [50, 60, 30, 5, 1, 80]],
        [['bing', 'organic'], [30, 40, 20, 2, 1, 90]],
      ])
    if (dims === 'firstUserSource,firstUserMedium,date')
      return rows([
        [['google', 'cpc', '20261201'], [120, 2]],
        [['bing', 'organic', '20261201'], [40, 1]],
      ])
    return { rows: [] }
  }

  it('sums groups into All users and keeps GA4’s user total', async () => {
    const view = await buildAudiencesView({ range, runReport: run, group: 'channel' })
    expect(view.audiences.map((a) => a.name)).toEqual(['All users', 'Google Ads', 'Organic search'])
    const [all, ads, organic] = view.audiences
    expect(organic.totals).toMatchObject({ users: 80, clicks: 100, purchases: 2, revenue: 170 })
    expect(all.totals).toMatchObject({ users: 170, clicks: 220, purchases: 4, revenue: 330 })
    expect(ads.description).toMatch(/first found the site through Google Ads/)
    expect(all.daily).toEqual([{ date: '2026-12-01', clicks: 160, purchases: 3 }])
  })
})

describe('GA4 limits', () => {
  it('never sends a dimension twice, and reads values by name', async () => {
    const seen: string[][] = []
    const run: RunReport = async (body) => {
      const dims = ((body.dimensions as Array<{ name: string }> | undefined) ?? []).map((d) => d.name)
      seen.push(dims)
      const rows = (list: Array<[string[], number[]]>) => ({ rows: list.map(([d, m]) => ({ dims: d, metrics: m.map(String) })) })
      if (dims.join(',') === 'deviceCategory') return rows([[['mobile'], [10, 20, 10, 2, 1, 80]], [['desktop'], [5, 8, 4, 1, 1, 90]]])
      if (dims.join(',') === 'deviceCategory,city,region,country,countryId') return rows([[['mobile', 'Minneapolis', 'Minnesota', 'United States', 'US'], [20, 1]]])
      return { rows: [] }
    }
    const view = await buildAudiencesView({ range, runReport: run, group: 'device' })
    expect(seen.every((d) => new Set(d).size === d.length)).toBe(true)
    expect(seen.some((d) => d.join(',') === 'deviceCategory')).toBe(true) // device breakdown collapsed into the group dim
    expect(view.audiences.find((a) => a.name === 'Mobile')?.places[0]).toMatchObject({ city: 'Minneapolis', clicks: 20 })
    expect(view.audiences.find((a) => a.name === 'Mobile')?.devices).toEqual([{ name: 'Mobile', share: 100 }])
  })

  it('falls back to All users for age and gender when GA4 refuses them with the group', async () => {
    const run: RunReport = async (body) => {
      const dims = ((body.dimensions as Array<{ name: string }> | undefined) ?? []).map((d) => d.name).join(',')
      const rows = (list: Array<[string[], number[]]>) => ({ rows: list.map(([d, m]) => ({ dims: d, metrics: m.map(String) })) })
      if (dims.startsWith('firstUserSource') && /userAgeBracket|userGender/.test(dims)) throw new Error("The request's dimensions & metrics are incompatible.")
      if (dims === 'firstUserSource,firstUserMedium') return rows([[['google', 'cpc'], [10, 20, 10, 2, 1, 80]]])
      if (dims === 'userAgeBracket') return rows([[['35-44'], [8, 1]], [['unknown'], [12, 0]]])
      if (dims === 'userGender') return rows([[['male'], [9]], [['female'], [1]]])
      return { rows: [] }
    }
    const view = await buildAudiencesView({ range, runReport: run, group: 'channel' })
    expect(view.warnings).toEqual([])
    expect(view.demographicsByGroup).toBe(false)
    const [all, ads] = view.audiences
    expect(all.demographics.ages.find((a) => a.name === '35–44')?.clicks).toBe(8)
    expect(all.demographics.gender[0]).toEqual({ name: 'Male', share: 90 })
    expect(ads.demographics.ages).toEqual([])
  })
})
