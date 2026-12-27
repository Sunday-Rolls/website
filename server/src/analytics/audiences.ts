/**
 * Audiences view: clicks (GA4 sessions) and purchases by group of visitors, with where the visits
 * come from (sources, cities), what each group buys, and who they are (age, gender, device, new vs
 * returning).
 *
 * Groupings:
 * - `channel`  how the visitor first found the site (GA4 first-user source / medium)
 * - `landing`  the page the visit started on (product line)
 * - `visitor`  new vs returning
 * - `device`   mobile / desktop / tablet
 * - `country`  US, Canada, UK, Australia, other
 * - `audience` GA4 audiences (these only hold data from the day each audience was created)
 *
 * The first five come from ordinary GA4 dimensions, so they work for any past date range. Their
 * "All users" baseline is the sum of the groups (they split visits without overlap); its user count
 * comes from its own report because one person can appear in two groups.
 *
 * Read live from the GA4 Data API per date range and grouping, cached in memory.
 */
import { createGa4AccessToken, runGa4Report, type Ga4Credentials } from './ga4.js'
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
    gender: Array<{ name: string; share: number }>
  }
}

export const GROUPINGS = ['channel', 'landing', 'visitor', 'device', 'country', 'audience'] as const
export type Grouping = (typeof GROUPINGS)[number]

export type AudiencesView = {
  live: true
  group: Grouping
  range: { start: string; end: string }
  audiences: AudienceData[]
  /** False when GA4 can't split age/gender by this grouping; they're then on All users only. */
  demographicsByGroup: boolean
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

/** GA4 source / medium → the channel names the page shows. */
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

/** Landing page path → product line. */
export function classifyLanding(path: string): string {
  const p = (path || '').split('?')[0].toLowerCase().replace(/\/+$/, '') || '/'
  if (p === '/' || p === '(not set)') return p === '/' ? 'Home page' : 'Other pages'
  if (/towel/.test(p)) return 'Towel pages'
  if (/(shirt|tee|hat|apparel)/.test(p)) return 'Apparel pages'
  if (/(mallet|spider)/.test(p)) return 'Mallet cover pages'
  if (p.startsWith('/products/')) return 'DF3 & blade cover pages'
  if (p === '/shop' || p.startsWith('/golf-gifts') || p.startsWith('/putter-covers')) return 'Shop & collection pages'
  if (p.startsWith('/order/thank-you') || p === '/cart') return 'Cart & checkout'
  return 'Other pages'
}

const BIG_COUNTRIES: Record<string, string> = { US: 'United States', CA: 'Canada', GB: 'United Kingdom', AU: 'Australia' }
const DEVICE_LABEL: Record<string, string> = { mobile: 'Mobile', desktop: 'Desktop', tablet: 'Tablet', smarttv: 'Smart TV' }
const GENDER_LABEL: Record<string, string> = { male: 'Male', female: 'Female' }
const AGE_ORDER = ['18-24', '25-34', '35-44', '45-54', '55-64', '65+']

type GroupDef = {
  dims: string[]
  /** Segment name for the leading dimension values; null drops the row. */
  name: (values: string[]) => string | null
  /** Segments are a partition of visits, so All users = their sum. */
  partition: boolean
  describe: (name: string) => string
  order?: string[]
}

const GROUPS: Record<Grouping, GroupDef> = {
  channel: {
    dims: ['firstUserSource', 'firstUserMedium'],
    name: ([s, m]) => classifySource(s ?? '', m ?? ''),
    partition: true,
    describe: (name) => `Visitors who first found the site through ${name}. Later visits stay in this group, whatever channel they came back through.`,
  },
  landing: {
    dims: ['landingPage'],
    name: ([p]) => classifyLanding(p ?? ''),
    partition: true,
    describe: (name) => `Visits that started on ${name.toLowerCase().replace(/ pages$/, ' pages')}.`,
    order: ['DF3 & blade cover pages', 'Mallet cover pages', 'Towel pages', 'Apparel pages', 'Home page', 'Shop & collection pages', 'Cart & checkout', 'Other pages'],
  },
  visitor: {
    dims: ['newVsReturning'],
    name: ([v]) => (v === 'new' ? 'New visitors' : v === 'returning' ? 'Returning visitors' : null),
    partition: true,
    describe: (name) => (name === 'New visitors' ? 'First visit to the site in GA4’s memory.' : 'People who had visited before.'),
  },
  device: {
    dims: ['deviceCategory'],
    name: ([d]) => DEVICE_LABEL[(d ?? '').toLowerCase()] ?? 'Other devices',
    partition: true,
    describe: (name) => `Visits from ${name.toLowerCase()} devices.`,
    order: ['Mobile', 'Desktop', 'Tablet'],
  },
  country: {
    dims: ['countryId'],
    name: ([c]) => BIG_COUNTRIES[c ?? ''] ?? 'Other countries',
    partition: true,
    describe: (name) => `Visits from ${name === 'Other countries' ? 'outside the US, Canada, UK and Australia' : name}.`,
    order: ['United States', 'Canada', 'United Kingdom', 'Australia', 'Other countries'],
  },
  audience: {
    dims: ['audienceName'],
    name: ([a]) => a || null,
    partition: false,
    describe: (name) =>
      /^all users$/i.test(name)
        ? 'Everyone who visited the site in the range. The baseline the other groups are compared with.'
        : 'GA4 audience. Only counts visits made while the visitor was a member, from the day the audience was created.',
  },
}

const ALL = 'All users'
const ALL_DESCRIPTION = 'Everyone who visited the site in the range. The baseline the groups are compared with.'

const TOTAL_METRICS = ['totalUsers', 'sessions', 'engagedSessions', 'addToCarts', 'ecommercePurchases', 'purchaseRevenue']
const emptyTotals = (): AudienceTotals => ({ users: 0, clicks: 0, engaged: 0, addToCart: 0, purchases: 0, revenue: 0 })

function addTotals(t: AudienceTotals, metrics: string[]) {
  t.users += n(metrics[0])
  t.clicks += n(metrics[1])
  t.engaged += n(metrics[2])
  t.addToCart += n(metrics[3])
  t.purchases += n(metrics[4])
  t.revenue = round2(t.revenue + n(metrics[5]))
}

function shares(entries: Map<string, number>): Array<{ name: string; share: number }> {
  const total = [...entries.values()].reduce((a, v) => a + v, 0)
  if (!total) return []
  return [...entries]
    .filter(([, v]) => v > 0)
    .map(([name, v]) => ({ name, share: round2((v / total) * 100) }))
    .sort((a, b) => b.share - a.share)
}

type Acc = {
  name: string
  totals: AudienceTotals
  previous: AudienceTotals
  daily: Map<string, { clicks: number; purchases: number }>
  sources: Map<string, ClickRow>
  places: Map<string, AudienceData['places'][number]>
  products: Map<string, { name: string; units: number; revenue: number }>
  ages: Map<string, ClickRow>
  ageKnown: number
  gender: Map<string, number>
  devices: Map<string, number>
  newRet: { fresh: number; total: number }
}

const newAcc = (name: string): Acc => ({
  name,
  totals: emptyTotals(),
  previous: emptyTotals(),
  daily: new Map(),
  sources: new Map(),
  places: new Map(),
  products: new Map(),
  ages: new Map(),
  ageKnown: 0,
  gender: new Map(),
  devices: new Map(),
  newRet: { fresh: 0, total: 0 },
})

/** Build the view from GA4 reports. `runReport` is injected so tests can feed canned rows. */
export async function buildAudiencesView(opts: {
  range: { start: string; end: string; prevStart: string; prevEnd: string }
  runReport: RunReport
  group?: Grouping
}): Promise<AudiencesView> {
  const { range, runReport } = opts
  const group: Grouping = opts.group ?? 'channel'
  const def = GROUPS[group]
  const k = def.dims.length
  const cur = [{ startDate: range.start, endDate: range.end }]
  const prev = [{ startDate: range.prevStart, endDate: range.prevEnd }]
  /** Group dims + extra dims, without duplicates (GA4 rejects a dimension listed twice). */
  const dimNames = (extra: string[]) => [...new Set([...def.dims, ...extra])]
  const dims = (...extra: string[]) => dimNames(extra).map((name) => ({ name }))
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

  const [totals, previous, allUsers, allUsersPrev, daily, sources, places, products, ages, genders, devices, newRet] = await Promise.all([
    safe('Totals', { dateRanges: cur, dimensions: dims(), metrics: m(TOTAL_METRICS) }),
    safe('Previous period', { dateRanges: prev, dimensions: dims(), metrics: m(TOTAL_METRICS) }),
    def.partition ? safe('All users', { dateRanges: cur, metrics: m(['totalUsers']) }) : Promise.resolve({ rows: [] }),
    def.partition ? safe('All users (previous)', { dateRanges: prev, metrics: m(['totalUsers']) }) : Promise.resolve({ rows: [] }),
    safe('Daily trend', { dateRanges: cur, dimensions: dims('date'), metrics: m(['sessions', 'ecommercePurchases']) }),
    safe('Sources', { dateRanges: cur, dimensions: dims('sessionSource', 'sessionMedium'), metrics: m(['sessions', 'ecommercePurchases']) }),
    safe('Locations', { dateRanges: cur, dimensions: dims('city', 'region', 'country', 'countryId'), metrics: m(['sessions', 'ecommercePurchases']) }),
    safe('Products', { dateRanges: cur, dimensions: dims('itemName'), metrics: m(['itemsPurchased', 'itemRevenue']) }),
    safe('Age', { dateRanges: cur, dimensions: dims('userAgeBracket'), metrics: m(['sessions', 'ecommercePurchases']) }),
    safe('Gender', { dateRanges: cur, dimensions: dims('userGender'), metrics: m(['totalUsers']) }),
    safe('Device', { dateRanges: cur, dimensions: dims('deviceCategory'), metrics: m(['totalUsers']) }),
    safe('New vs returning', { dateRanges: cur, dimensions: dims('newVsReturning'), metrics: m(['totalUsers']) }),
  ])

  // GA4 won't mix demographics with some dimensions (first-user source, for one). Then show them
  // for All users only, from reports without the group.
  let demographicsByGroup = true
  const incompatible = (label: string) => warnings.some((w) => w.startsWith(`${label}:`) && /incompatible/i.test(w))
  let agesAll: Report | null = null
  let gendersAll: Report | null = null
  if (def.partition && (incompatible('Age') || incompatible('Gender'))) {
    demographicsByGroup = false
    for (let i = warnings.length - 1; i >= 0; i--) if (/^(Age|Gender):/.test(warnings[i]) && /incompatible/i.test(warnings[i])) warnings.splice(i, 1)
    ;[agesAll, gendersAll] = await Promise.all([
      safe('Age', { dateRanges: cur, dimensions: [{ name: 'userAgeBracket' }], metrics: m(['sessions', 'ecommercePurchases']) }),
      safe('Gender', { dateRanges: cur, dimensions: [{ name: 'userGender' }], metrics: m(['totalUsers']) }),
    ])
  }

  const accs = new Map<string, Acc>()
  const acc = (name: string) => {
    let a = accs.get(name)
    if (!a) accs.set(name, (a = newAcc(name)))
    return a
  }
  /** The segment(s) a row adds to: its own, plus All users for partitions. */
  const targets = (values: string[], create: boolean): Acc[] => {
    const name = def.name(values)
    if (!name) return []
    if (!create && !accs.has(name)) return []
    const list = [acc(name)]
    if (def.partition) list.push(acc(ALL))
    return list
  }
  /** Calls fn for each row with the extra dimensions' values (by name, so duplicates are fine). */
  const each = (report: Report, extra: string[], create: boolean, fn: (a: Acc, rest: string[], metrics: string[]) => void) => {
    const names = dimNames(extra)
    const at = (name: string) => names.indexOf(name)
    for (const r of report.rows) {
      const groupValues = def.dims.map((d) => r.dims[at(d)] ?? '')
      const rest = extra.map((d) => r.dims[at(d)] ?? '')
      for (const a of targets(groupValues, create)) fn(a, rest, r.metrics)
    }
  }

  each(totals, [], true, (a, _rest, metrics) => addTotals(a.totals, metrics))
  each(previous, [], false, (a, _rest, metrics) => addTotals(a.previous, metrics))
  if (def.partition) {
    // Summed users double-count people seen in two groups; use GA4's own total.
    if (accs.has(ALL)) {
      acc(ALL).totals.users = n(allUsers.rows[0]?.metrics[0]) || acc(ALL).totals.users
      acc(ALL).previous.users = n(allUsersPrev.rows[0]?.metrics[0]) || acc(ALL).previous.users
    }
  }

  each(daily, ['date'], false, (a, [date], mt) => {
    const d = a.daily.get(gaDate(date)) ?? { clicks: 0, purchases: 0 }
    d.clicks += n(mt[0])
    d.purchases += n(mt[1])
    a.daily.set(gaDate(date), d)
  })
  each(sources, ['sessionSource', 'sessionMedium'], false, (a, [s, md], mt) => {
    const name = classifySource(s ?? '', md ?? '')
    const row = a.sources.get(name) ?? { name, clicks: 0, purchases: 0 }
    row.clicks += n(mt[0])
    row.purchases += n(mt[1])
    a.sources.set(name, row)
  })
  each(places, ['city', 'region', 'country', 'countryId'], false, (a, [city, region, country, countryId], mt) => {
    const hit = locate({ city, region, country, countryCode: countryId })
    if (!hit) return
    const label = hit.precision === 'city' ? city : `${country} (city unknown)`
    const key = `${label}|${country}`
    const row = a.places.get(key) ?? { city: label, country, lat: hit.lat, lon: hit.lon, clicks: 0, purchases: 0, precision: hit.precision }
    row.clicks += n(mt[0])
    row.purchases += n(mt[1])
    a.places.set(key, row)
  })
  each(products, ['itemName'], false, (a, [item], mt) => {
    const name = (item ?? '').trim()
    if (!name || name === '(not set)') return
    const row = a.products.get(name) ?? { name, units: 0, revenue: 0 }
    row.units += n(mt[0])
    row.revenue += n(mt[1])
    a.products.set(name, row)
  })
  each(ages, ['userAgeBracket'], false, (a, [bracket], mt) => {
    if (!AGE_ORDER.includes(bracket)) return // 'unknown'
    const row = a.ages.get(bracket) ?? { name: bracket.replace('-', '–'), clicks: 0, purchases: 0 }
    row.clicks += n(mt[0])
    row.purchases += n(mt[1])
    a.ages.set(bracket, row)
    a.ageKnown += n(mt[0])
  })
  each(genders, ['userGender'], false, (a, [g], mt) => {
    const label = GENDER_LABEL[(g ?? '').toLowerCase()]
    if (label) a.gender.set(label, (a.gender.get(label) ?? 0) + n(mt[0]))
  })
  if (agesAll && gendersAll && accs.has(ALL)) {
    const all = acc(ALL)
    for (const r of agesAll.rows) {
      const bracket = r.dims[0]
      if (!AGE_ORDER.includes(bracket)) continue
      all.ages.set(bracket, { name: bracket.replace('-', '–'), clicks: n(r.metrics[0]), purchases: n(r.metrics[1]) })
      all.ageKnown += n(r.metrics[0])
    }
    for (const r of gendersAll.rows) {
      const label = GENDER_LABEL[(r.dims[0] ?? '').toLowerCase()]
      if (label) all.gender.set(label, (all.gender.get(label) ?? 0) + n(r.metrics[0]))
    }
  }
  each(devices, ['deviceCategory'], false, (a, [d], mt) => {
    const label = DEVICE_LABEL[(d ?? '').toLowerCase()]
    if (label) a.devices.set(label, (a.devices.get(label) ?? 0) + n(mt[0]))
  })
  each(newRet, ['newVsReturning'], false, (a, [v], mt) => {
    if (v === 'new') a.newRet.fresh += n(mt[0])
    if (v === 'new' || v === 'returning') a.newRet.total += n(mt[0])
  })

  const audiences: AudienceData[] = [...accs.values()]
    .filter((a) => a.totals.clicks > 0 || a.name === ALL || /^all users$/i.test(a.name))
    .map((a) => {
      const isAll = a.name === ALL || /^all users$/i.test(a.name)
      return {
        key: isAll ? 'all' : audienceKey(a.name),
        name: isAll ? ALL : a.name,
        description: isAll ? ALL_DESCRIPTION : def.describe(a.name),
        totals: a.totals,
        previous: a.previous,
        newUserShare: a.newRet.total > 0 ? a.newRet.fresh / a.newRet.total : null,
        devices: shares(a.devices),
        daily: [...a.daily].map(([date, d]) => ({ date, ...d })).sort((x, y) => x.date.localeCompare(y.date)),
        sources: [...a.sources.values()].filter((r) => r.clicks > 0),
        places: [...a.places.values()].sort((x, y) => y.clicks - x.clicks).slice(0, 200),
        products: [...a.products.values()].filter((p) => p.units > 0).map((p) => ({ ...p, revenue: round2(p.revenue) })),
        demographics: {
          coverage: a.totals.clicks > 0 && a.ages.size ? round2((a.ageKnown / a.totals.clicks) * 100) : null,
          ages: a.ages.size ? AGE_ORDER.map((b) => a.ages.get(b) ?? { name: b.replace('-', '–'), clicks: 0, purchases: 0 }) : [],
          gender: shares(a.gender),
        },
      }
    })

  const rank = (a: AudienceData) => {
    if (a.key === 'all') return -1
    const i = def.order?.indexOf(a.name) ?? -1
    return i === -1 ? 1000 : i
  }
  audiences.sort((x, y) => rank(x) - rank(y) || y.totals.clicks - x.totals.clicks)

  return { live: true, group, range: { start: range.start, end: range.end }, audiences, demographicsByGroup, warnings, generatedAt: new Date().toISOString() }
}

// ---------- Live fetch with an in-memory cache ----------

const CACHE_MS = 30 * 60_000
// GA4 allows 10 concurrent requests per property; leave room for the GA4 sync and other tabs.
const MAX_CONCURRENT = 4
let running = 0
const waiting: Array<() => void> = []

async function limited<T>(fn: () => Promise<T>): Promise<T> {
  if (running >= MAX_CONCURRENT) await new Promise<void>((resolve) => waiting.push(resolve))
  running++
  try {
    return await fn()
  } finally {
    running--
    waiting.shift()?.()
  }
}

const isQuotaError = (message: string) => /quota|exhausted|rate limit|429|concurrent/i.test(message)

/** One GA4 report through the limiter, retried once after a pause when GA4 says it's busy. */
async function runLimited(token: string, property: string, body: Record<string, unknown>): Promise<Report> {
  try {
    return await limited(() => runGa4Report(token, property, body))
  } catch (error) {
    if (!(error instanceof Error) || !isQuotaError(error.message)) throw error
    await new Promise((resolve) => setTimeout(resolve, 2000))
    return limited(() => runGa4Report(token, property, body))
  }
}
const cache = new Map<string, { at: number; value: Promise<AudiencesView> }>()

export function parseGrouping(value: string | undefined): Grouping {
  return (GROUPINGS as readonly string[]).includes(value ?? '') ? (value as Grouping) : 'channel'
}

export async function loadAudiencesView(opts: {
  range: { start: string; end: string; prevStart: string; prevEnd: string }
  ga4: Ga4Credentials
  group: Grouping
  fresh?: boolean
}): Promise<AudiencesView & { cachedAt: string }> {
  const key = `${opts.group}|${opts.range.start}|${opts.range.end}|${opts.range.prevStart}|${opts.range.prevEnd}`
  const hit = cache.get(key)
  if (!opts.fresh && hit && Date.now() - hit.at < CACHE_MS) {
    return { ...(await hit.value), cachedAt: new Date(hit.at).toISOString() }
  }
  const at = Date.now()
  const value = (async () => {
    const token = await createGa4AccessToken(opts.ga4.serviceAccountJson)
    return buildAudiencesView({ range: opts.range, group: opts.group, runReport: (body) => runLimited(token, opts.ga4.property, body) })
  })()
  cache.set(key, { at, value })
  // Don't keep failures or results GA4 cut short because it was busy.
  value.then(
    (v) => {
      if (v.warnings.some(isQuotaError)) cache.delete(key)
    },
    () => cache.delete(key),
  )
  if (cache.size > 60) cache.delete(cache.keys().next().value!)
  return { ...(await value), cachedAt: new Date(at).toISOString() }
}
