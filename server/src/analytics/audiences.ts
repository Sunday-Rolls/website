/**
 * Audiences view: clicks (GA4 sessions) and purchases by GA4 audience, with where the visits come
 * from (sources, cities), what each audience buys, and who they are (age, gender, device, new vs
 * returning). Household income comes from Google Ads (ad clicks only; not split by GA4 audience).
 *
 * Read live from the GA4 Data API (and Google Ads API) per date range and cached in memory, because
 * audience × city / item / age combinations don't fit the daily tables the other pages use.
 */
import { createGa4AccessToken, runGa4Report, type Ga4Credentials } from './ga4.js'
import { accessToken as googleAdsAccessToken, googleAdsQuery, type GoogleAdsCredentials } from './google-ads.js'
import { locate } from './geo.js'

type Report = { rows: Array<{ dims: string[]; metrics: string[] }> }
export type RunReport = (body: Record<string, unknown>) => Promise<Report>

export type AudienceTotals = { users: number; clicks: number; engaged: number; addToCart: number; purchases: number; revenue: number }
type ClickRow = { name: string; clicks: number; purchases: number }

export type AudienceData = {
  key: string
  name: string
  description: string
  totals: AudienceTotals
  previous: AudienceTotals
  newUserShare: number | null
  devices: Array<{ name: string; share: number }>
  daily: Array<{ date: string; clicks: number; purchases: number }>
  sources: ClickRow[]
  places: Array<{ city: string; country: string; lat: number; lon: number; clicks: number; purchases: number; precision: 'city' | 'country' }>
  products: Array<{ name: string; units: number; revenue: number }>
  demographics: {
    coverage: number | null
    ages: ClickRow[]
    incomes: ClickRow[]
    gender: Array<{ name: string; share: number }>
  }
}

export type IncomeResult = { connected: boolean; rows: ClickRow[]; error?: string }

export type AudiencesView = {
  live: true
  range: { start: string; end: string }
  audiences: AudienceData[]
  income: IncomeResult
  /** Reports that failed (GA4 refuses some dimension/metric mixes or thresholds data); the page says so. */
  warnings: string[]
  generatedAt: string
}

const n = (v: string | undefined) => {
  const x = Number(v ?? 0)
  return Number.isFinite(x) ? x : 0
}
const round2 = (x: number) => Math.round(x * 100) / 100
const gaDate = (v: string) => (/^\d{8}$/.test(v) ? `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}` : v)

export function audienceKey(name: string): string {
  if (/^all users$/i.test(name.trim())) return 'all'
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'audience'
  )
}

/** GA4 session source / medium → the channel names the page shows. */
export function classifySource(source: string, medium: string): string {
  const s = source.trim().toLowerCase()
  const m = medium.trim().toLowerCase()
  const paid = /(cpc|ppc|paid|cpm|display|ads?$)/.test(m)
  if (s === '(direct)' || (s === '' && (m === '(none)' || m === ''))) return 'Direct'
  if (s.includes('reddit')) return 'Reddit'
  if (s.includes('tiktok')) return 'TikTok'
  if (/(^|\.)(facebook|fb|instagram|ig|meta|an)(\.|$)|facebook|instagram/.test(s)) {
    if (paid) return 'Meta Ads'
    return s.includes('insta') || s === 'ig' ? 'Instagram' : 'Facebook'
  }
  if (s.includes('google') && (paid || m === 'cpc')) return 'Google Ads'
  if (s.includes('youtube')) return 'YouTube'
  if (m === 'organic') return 'Organic search'
  if (m === 'email' || s.includes('klaviyo') || s.includes('email') || s.includes('mail')) return 'Email'
  if (s.includes('shop_app') || s.includes('shopify')) return 'Shop app'
  if (m === 'referral') return 'Referral'
  if (paid) return 'Other paid'
  return 'Other'
}

const INCOME_LABELS: Record<string, string> = {
  INCOME_RANGE_90_UP: 'Top 10%',
  INCOME_RANGE_80_90: '11–20%',
  INCOME_RANGE_70_80: '21–30%',
  INCOME_RANGE_60_70: '31–40%',
  INCOME_RANGE_50_60: '41–50%',
  INCOME_RANGE_0_50: 'Lower 50%',
  INCOME_RANGE_UNDETERMINED: 'Unknown',
}

export function incomeQuery(start: string, end: string): string {
  return `SELECT ad_group_criterion.income_range.type, metrics.clicks, metrics.conversions
FROM income_range_view
WHERE segments.date BETWEEN '${start}' AND '${end}'`
}

export function incomeFromRows(rows: Array<Record<string, Record<string, unknown> | undefined>>): ClickRow[] {
  const sums = new Map<string, ClickRow>(Object.values(INCOME_LABELS).map((name) => [name, { name, clicks: 0, purchases: 0 }]))
  for (const r of rows) {
    const type = String((r.adGroupCriterion?.incomeRange as { type?: string } | undefined)?.type ?? '')
    const label = INCOME_LABELS[type]
    if (!label) continue
    const row = sums.get(label)!
    row.clicks += Number(r.metrics?.clicks ?? 0) || 0
    row.purchases += Number(r.metrics?.conversions ?? 0) || 0
  }
  return [...sums.values()].map((r) => ({ ...r, purchases: round2(r.purchases) }))
}

const AGE_ORDER = ['18-24', '25-34', '35-44', '45-54', '55-64', '65+']
const DEVICE_LABEL: Record<string, string> = { mobile: 'Mobile', desktop: 'Desktop', tablet: 'Tablet', smarttv: 'Smart TV' }
const GENDER_LABEL: Record<string, string> = { male: 'Male', female: 'Female' }

function emptyTotals(): AudienceTotals {
  return { users: 0, clicks: 0, engaged: 0, addToCart: 0, purchases: 0, revenue: 0 }
}

const TOTAL_METRICS = ['totalUsers', 'sessions', 'engagedSessions', 'addToCarts', 'ecommercePurchases', 'purchaseRevenue']

function totalsFrom(metrics: string[]): AudienceTotals {
  return {
    users: n(metrics[0]),
    clicks: n(metrics[1]),
    engaged: n(metrics[2]),
    addToCart: n(metrics[3]),
    purchases: n(metrics[4]),
    revenue: round2(n(metrics[5])),
  }
}

function shares(entries: Array<[string, number]>): Array<{ name: string; share: number }> {
  const total = entries.reduce((a, [, v]) => a + v, 0)
  if (!total) return []
  return entries.filter(([, v]) => v > 0).map(([name, v]) => ({ name, share: round2((v / total) * 100) }))
}

/** Build the view from GA4 reports. `runReport` is injected so tests can feed canned rows. */
export async function buildAudiencesView(opts: {
  range: { start: string; end: string; prevStart: string; prevEnd: string }
  runReport: RunReport
  income?: () => Promise<IncomeResult>
}): Promise<AudiencesView> {
  const { range, runReport } = opts
  const cur = [{ startDate: range.start, endDate: range.end }]
  const prev = [{ startDate: range.prevStart, endDate: range.prevEnd }]
  const aud = { name: 'audienceName' }
  const m = (names: string[]) => names.map((name) => ({ name }))
  const warnings: string[] = []

  const safe = async (label: string, body: Record<string, unknown>): Promise<Report> => {
    try {
      return await runReport({ limit: 100_000, ...body })
    } catch (error) {
      warnings.push(`${label}: ${error instanceof Error ? error.message : 'GA4 report failed'}`)
      return { rows: [] }
    }
  }

  const [totals, previous, daily, sources, places, products, ages, genders, devices, newRet, income] = await Promise.all([
    safe('Audience totals', { dateRanges: cur, dimensions: [aud], metrics: m(TOTAL_METRICS) }),
    safe('Previous period', { dateRanges: prev, dimensions: [aud], metrics: m(TOTAL_METRICS) }),
    safe('Daily trend', { dateRanges: cur, dimensions: [aud, { name: 'date' }], metrics: m(['sessions', 'ecommercePurchases']) }),
    safe('Sources', { dateRanges: cur, dimensions: [aud, { name: 'sessionSource' }, { name: 'sessionMedium' }], metrics: m(['sessions', 'ecommercePurchases']) }),
    safe('Locations', {
      dateRanges: cur,
      dimensions: [aud, { name: 'city' }, { name: 'region' }, { name: 'country' }, { name: 'countryId' }],
      metrics: m(['sessions', 'ecommercePurchases']),
    }),
    safe('Products', { dateRanges: cur, dimensions: [aud, { name: 'itemName' }], metrics: m(['itemsPurchased', 'itemRevenue']) }),
    safe('Age', { dateRanges: cur, dimensions: [aud, { name: 'userAgeBracket' }], metrics: m(['sessions', 'ecommercePurchases']) }),
    safe('Gender', { dateRanges: cur, dimensions: [aud, { name: 'userGender' }], metrics: m(['totalUsers']) }),
    safe('Device', { dateRanges: cur, dimensions: [aud, { name: 'deviceCategory' }], metrics: m(['totalUsers']) }),
    safe('New vs returning', { dateRanges: cur, dimensions: [aud, { name: 'newVsReturning' }], metrics: m(['totalUsers']) }),
    opts.income ? opts.income().catch((e: unknown) => ({ connected: true, rows: [], error: e instanceof Error ? e.message : String(e) })) : Promise.resolve({ connected: false, rows: [] }),
  ])

  const byName = new Map<string, AudienceData>()
  const get = (name: string) => {
    let a = byName.get(name)
    if (!a) {
      const key = audienceKey(name)
      a = {
        key,
        name,
        description: key === 'all' ? 'Everyone who visited the site in the range. The baseline the other audiences are compared with.' : 'GA4 audience. Counts visits made while the visitor was a member of it.',
        totals: emptyTotals(),
        previous: emptyTotals(),
        newUserShare: null,
        devices: [],
        daily: [],
        sources: [],
        places: [],
        products: [],
        demographics: { coverage: null, ages: [], incomes: income.rows, gender: [] },
      }
      byName.set(name, a)
    }
    return a
  }

  for (const r of totals.rows) get(r.dims[0]).totals = totalsFrom(r.metrics)
  for (const r of previous.rows) if (byName.has(r.dims[0])) get(r.dims[0]).previous = totalsFrom(r.metrics)

  const keep = (name: string) => byName.has(name) // only audiences with traffic in the range

  for (const r of daily.rows) {
    if (!keep(r.dims[0])) continue
    get(r.dims[0]).daily.push({ date: gaDate(r.dims[1]), clicks: n(r.metrics[0]), purchases: n(r.metrics[1]) })
  }

  const srcMaps = new Map<string, Map<string, ClickRow>>()
  for (const r of sources.rows) {
    if (!keep(r.dims[0])) continue
    const name = classifySource(r.dims[1] ?? '', r.dims[2] ?? '')
    const map = srcMaps.get(r.dims[0]) ?? new Map<string, ClickRow>()
    const row = map.get(name) ?? { name, clicks: 0, purchases: 0 }
    row.clicks += n(r.metrics[0])
    row.purchases += n(r.metrics[1])
    map.set(name, row)
    srcMaps.set(r.dims[0], map)
  }

  const placeMaps = new Map<string, Map<string, AudienceData['places'][number]>>()
  for (const r of places.rows) {
    if (!keep(r.dims[0])) continue
    const [audName, city, region, country, countryId] = r.dims
    const hit = locate({ city, region, country, countryCode: countryId })
    if (!hit) continue
    const label = hit.precision === 'city' ? city : `${country} (city unknown)`
    const k = `${label}|${country}`
    const map = placeMaps.get(audName) ?? new Map()
    const row = map.get(k) ?? { city: label, country, lat: hit.lat, lon: hit.lon, clicks: 0, purchases: 0, precision: hit.precision }
    row.clicks += n(r.metrics[0])
    row.purchases += n(r.metrics[1])
    map.set(k, row)
    placeMaps.set(audName, map)
  }

  const productMaps = new Map<string, Map<string, { name: string; units: number; revenue: number }>>()
  for (const r of products.rows) {
    if (!keep(r.dims[0])) continue
    const name = (r.dims[1] ?? '').trim()
    if (!name || name === '(not set)') continue
    const map = productMaps.get(r.dims[0]) ?? new Map()
    const row = map.get(name) ?? { name, units: 0, revenue: 0 }
    row.units += n(r.metrics[0])
    row.revenue += n(r.metrics[1])
    map.set(name, row)
    productMaps.set(r.dims[0], map)
  }

  const ageMaps = new Map<string, Map<string, ClickRow>>()
  const ageKnown = new Map<string, number>()
  for (const r of ages.rows) {
    if (!keep(r.dims[0])) continue
    const bracket = r.dims[1]
    if (!AGE_ORDER.includes(bracket)) continue // 'unknown'
    const map = ageMaps.get(r.dims[0]) ?? new Map()
    map.set(bracket, { name: bracket.replace('-', '–'), clicks: n(r.metrics[0]), purchases: n(r.metrics[1]) })
    ageMaps.set(r.dims[0], map)
    ageKnown.set(r.dims[0], (ageKnown.get(r.dims[0]) ?? 0) + n(r.metrics[0]))
  }

  const groupShares = (report: Report, labels: Record<string, string>, set: (a: AudienceData, rows: Array<{ name: string; share: number }>) => void) => {
    const groups = new Map<string, Array<[string, number]>>()
    for (const r of report.rows) {
      if (!keep(r.dims[0])) continue
      const label = labels[r.dims[1]?.toLowerCase()]
      if (!label) continue
      const list = groups.get(r.dims[0]) ?? []
      list.push([label, n(r.metrics[0])])
      groups.set(r.dims[0], list)
    }
    for (const [name, list] of groups) set(get(name), shares(list))
  }
  groupShares(genders, GENDER_LABEL, (a, rows) => (a.demographics.gender = rows))
  groupShares(devices, DEVICE_LABEL, (a, rows) => (a.devices = rows.sort((x, y) => y.share - x.share)))
  const newRetCounts = new Map<string, { fresh: number; total: number }>()
  for (const r of newRet.rows) {
    if (!keep(r.dims[0])) continue
    const c = newRetCounts.get(r.dims[0]) ?? { fresh: 0, total: 0 }
    const v = n(r.metrics[0])
    if (r.dims[1] === 'new') c.fresh += v
    if (r.dims[1] === 'new' || r.dims[1] === 'returning') c.total += v
    newRetCounts.set(r.dims[0], c)
  }

  for (const a of byName.values()) {
    a.daily.sort((x, y) => x.date.localeCompare(y.date))
    a.sources = [...(srcMaps.get(a.name)?.values() ?? [])].filter((r) => r.clicks > 0)
    a.places = [...(placeMaps.get(a.name)?.values() ?? [])].sort((x, y) => y.clicks - x.clicks).slice(0, 200)
    a.products = [...(productMaps.get(a.name)?.values() ?? [])]
      .filter((p) => p.units > 0)
      .map((p) => ({ ...p, revenue: round2(p.revenue) }))
    const ageMap = ageMaps.get(a.name)
    a.demographics.ages = ageMap ? AGE_ORDER.map((b) => ageMap.get(b) ?? { name: b.replace('-', '–'), clicks: 0, purchases: 0 }) : []
    a.demographics.coverage = a.totals.clicks > 0 && ageMap ? round2(((ageKnown.get(a.name) ?? 0) / a.totals.clicks) * 100) : null
    const nr = newRetCounts.get(a.name)
    a.newUserShare = nr && nr.total > 0 ? nr.fresh / nr.total : null
  }

  // All users first, then the biggest audiences.
  const audiences = [...byName.values()]
    .filter((a) => a.totals.clicks > 0 || a.key === 'all')
    .sort((x, y) => (x.key === 'all' ? -1 : y.key === 'all' ? 1 : y.totals.clicks - x.totals.clicks))

  return {
    live: true,
    range: { start: range.start, end: range.end },
    audiences,
    income,
    warnings,
    generatedAt: new Date().toISOString(),
  }
}

// ---------- Live fetch with an in-memory cache ----------

const CACHE_MS = 30 * 60_000
const cache = new Map<string, { at: number; value: Promise<AudiencesView> }>()

export async function loadAudiencesView(opts: {
  range: { start: string; end: string; prevStart: string; prevEnd: string }
  ga4: Ga4Credentials
  googleAds: GoogleAdsCredentials | null
  fresh?: boolean
}): Promise<AudiencesView & { cachedAt: string }> {
  const key = `${opts.range.start}|${opts.range.end}|${opts.range.prevStart}|${opts.range.prevEnd}`
  const hit = cache.get(key)
  if (!opts.fresh && hit && Date.now() - hit.at < CACHE_MS) {
    return { ...(await hit.value), cachedAt: new Date(hit.at).toISOString() }
  }
  const at = Date.now()
  const value = (async () => {
    const token = await createGa4AccessToken(opts.ga4.serviceAccountJson)
    const ads = opts.googleAds
    return buildAudiencesView({
      range: opts.range,
      runReport: (body) => runGa4Report(token, opts.ga4.property, body),
      income: ads
        ? async () => ({
            connected: true,
            rows: incomeFromRows(await googleAdsQuery(ads, incomeQuery(opts.range.start, opts.range.end), fetch, await googleAdsAccessToken(ads))),
          })
        : undefined,
    })
  })()
  cache.set(key, { at, value })
  // Don't keep failures around.
  value.catch(() => cache.delete(key))
  if (cache.size > 40) cache.delete(cache.keys().next().value!)
  return { ...(await value), cachedAt: new Date(at).toISOString() }
}
