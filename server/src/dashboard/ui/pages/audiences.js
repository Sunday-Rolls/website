// Audiences: clicks and purchases by GA4 audience, where the clicks come from (world bubble map,
// traffic sources) and which products each audience buys.
//
// Data comes live from GA4 (and Google Ads for household income) through GET /api/audiences, built
// by server/src/analytics/audiences.ts. When GA4 isn't connected the page falls back to the sample
// generated in the browser (`buildSample`), with a banner saying so.
import { comboChart, destroyCharts, donutChart } from '../lib/charts.js'
import { COUNTRY_PATHS, VIEWBOX, project } from '../lib/world-map.js'
import { animateIn, badge, card, countUp, emptyState, escapeHtml, icon, kpiCard, money, num, pct, segmented, table } from '../lib/ui.js'

/**
 * @typedef {{ users: number, clicks: number, engaged: number, addToCart: number, purchases: number, revenue: number }} Totals
 * @typedef {{ key: string, name: string, description: string, totals: Totals, previous: Totals,
 *   newUserShare: number,
 *   demographics: { coverage: number, ages: { name: string, clicks: number, purchases: number }[], incomes: { name: string, clicks: number, purchases: number }[], gender: { name: string, share: number }[] },
 *   devices: { name: string, share: number }[], daily: { date: string, clicks: number, purchases: number }[],
 *   sources: { name: string, clicks: number, purchases: number }[],
 *   places: { city: string, country: string, lat: number, lon: number, clicks: number, purchases: number }[],
 *   products: { name: string, units: number, revenue: number }[] }} AudienceData
 * @typedef {{ range: { start: string, end: string }, audiences: AudienceData[] }} SampleShape
 */

// Survives re-renders (range changes) so the chosen audience and map metric stick.
const view = { audience: 'all', mapMetric: 'clicks', region: 'world' }

// Map regions: [west lon, south lat, east lon, north lat]. null = whole map.
const REGIONS = {
  world: null,
  na: [-128, 22, -62, 54],
  europe: [-12, 36, 30, 61],
}

function regionBox(region) {
  const b = REGIONS[region]
  if (!b) return { viewBox: VIEWBOX, scale: 1 }
  const [w, s, e, n] = b
  const pts = [project(w, n), project(e, n), project(w, s), project(e, s), project((w + e) / 2, n), project((w + e) / 2, s)]
  const xs = pts.map((p) => p[0])
  const ys = pts.map((p) => p[1])
  const x0 = Math.min(...xs)
  const y0 = Math.min(...ys)
  let width = Math.max(...xs) - x0
  let height = Math.max(...ys) - y0
  // Keep the card's aspect ratio (960 × 470) so the map fills it.
  const aspect = 960 / 470
  if (width / height < aspect) {
    const nw = height * aspect
    return { viewBox: `${(x0 - (nw - width) / 2).toFixed(1)} ${y0.toFixed(1)} ${nw.toFixed(1)} ${height.toFixed(1)}`, scale: nw / 960 }
  }
  const nh = width / aspect
  return { viewBox: `${x0.toFixed(1)} ${(y0 - (nh - height) / 2).toFixed(1)} ${width.toFixed(1)} ${nh.toFixed(1)}`, scale: width / 960 }
}

const STYLE = `
.aud-note { display: flex; align-items: center; gap: 12px; padding: 12px 16px; border-radius: 14px; background: var(--warn-bg); color: var(--warn); font-size: 13px; line-height: 1.5; }
.aud-note .icon { flex: none; }
.aud-picker { display: flex; flex-direction: column; gap: 10px; }
.aud-picker .segmented { overflow-x: auto; max-width: 100%; scrollbar-width: thin; }
.aud-picker .segmented button { white-space: nowrap; }
.aud-desc { margin: 0; font-size: 13px; color: var(--muted); }
.aud-map-wrap { position: relative; }
.aud-map { display: block; width: 100%; height: auto; }
.aud-map .land { fill: var(--surface-2); stroke: var(--border); stroke-width: calc(0.6px * var(--s, 1)); }
.aud-map .bubble { fill-opacity: 0.55; stroke-width: calc(1.2px * var(--s, 1)); cursor: pointer; transition: fill-opacity 0.15s var(--ease), r 0.5s var(--ease); }
.aud-map .bubble.clicks { fill: var(--chart-1); stroke: var(--chart-4); }
.aud-map .bubble.purchases { fill: var(--gold); stroke: var(--warn); }
.aud-map .bubble:hover, .aud-map .bubble.is-hot { fill-opacity: 0.85; }
.aud-tip { position: absolute; pointer-events: none; transform: translate(-50%, calc(-100% - 12px)); padding: 8px 12px; border-radius: 10px; background: var(--ink); color: var(--card); font-size: 12px; line-height: 1.45; white-space: nowrap; box-shadow: var(--shadow-lg); opacity: 0; transition: opacity 0.12s; }
.aud-tip.show { opacity: 1; }
.aud-tip strong { display: block; font-size: 13px; font-weight: 600; }
.aud-legend { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 18px; margin-top: 8px; font-size: 12px; color: var(--muted); }
.aud-legend svg { vertical-align: middle; margin-right: 4px; }
.aud-legend svg .bubble { stroke-width: 1.2px; }
.aud-map-tools { display: flex; flex-wrap: wrap; gap: 8px; }
@media (max-width: 767.98px) { .card-actions:has(.aud-map-tools) { width: 100%; } .aud-map-tools .segmented { flex: 1 1 auto; } }
.aud-places { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 14px; }
.aud-place-row { display: flex; justify-content: space-between; gap: 8px; font-size: 14px; color: var(--ink); }
.aud-place-row span:last-child { color: var(--muted); font-variant-numeric: tabular-nums; }
.aud-bar { height: 6px; margin-top: 6px; border-radius: 99px; background: var(--chart-track); overflow: hidden; }
.aud-bar span { display: block; height: 100%; border-radius: inherit; background: var(--chart-1); }
.aud-bar span.gold { background: var(--gold); }
.aud-table tbody tr { cursor: pointer; }
.aud-table tbody tr.is-active td { background: var(--chip-bg); }
.aud-table tbody tr.is-active td:first-child { box-shadow: inset 3px 0 0 var(--chart-1); }
.aud-name { font-weight: 600; color: var(--ink); }
.aud-sub { display: block; font-size: 12px; color: var(--faint); }
.aud-share { display: inline-flex; align-items: center; gap: 8px; min-width: 110px; }
.aud-share .aud-bar { flex: 1; margin: 0; }
`

function injectStyle() {
  if (document.getElementById('style-audiences')) return
  const el = document.createElement('style')
  el.id = 'style-audiences'
  el.textContent = STYLE
  document.head.appendChild(el)
}

// ---------- Sample data ----------

const AUDIENCES = [
  { key: 'all', name: 'All users', description: 'Everyone who visited the site in the range. The baseline the other audiences are compared with.', size: 1, cvr: 1, aov: 1, tilt: {} },
  { key: 'purchasers', name: 'Purchasers', description: 'GA4 audience: anyone who has completed a purchase (membership 540 days).', size: 0.07, cvr: 4.2, aov: 1.12, tilt: { 'Email / Klaviyo': 6, Direct: 2.5, 'Google Ads': 0.6 } },
  { key: 'engaged', name: 'Engaged golfers', description: 'GA4 audience: 2+ sessions or 3+ minutes on site in the last 30 days.', size: 0.24, cvr: 2.1, aov: 1.05, tilt: { 'Organic search': 1.4, Instagram: 1.3 } },
  { key: 'cart', name: 'Cart abandoners', description: 'GA4 audience: added to cart, no purchase within 7 days.', size: 0.09, cvr: 1.6, aov: 0.95, tilt: { 'Google Ads': 1.4, 'Meta Ads': 1.3 } },
  { key: 'headcover', name: 'Putter cover browsers', description: 'GA4 audience: viewed a DF3 or mallet headcover product page.', size: 0.41, cvr: 1.35, aov: 1.02, tilt: { 'Google Ads': 1.5 }, products: { DF3: 1.4, Mallet: 1.5 } },
  { key: 'retro', name: 'Retro gaming fans', description: 'GA4 audience: viewed the Gameboy or Retro Roller designs.', size: 0.16, cvr: 1.5, aov: 1.08, tilt: { Instagram: 1.8, Reddit: 2.4, 'Meta Ads': 1.4 }, products: { retro: 3 } },
  { key: 'paid', name: 'Paid social visitors', description: 'GA4 audience: first visit from Meta, Instagram or Reddit ads.', size: 0.27, cvr: 0.7, aov: 0.92, tilt: { 'Meta Ads': 5, Instagram: 3, Reddit: 3, 'Organic search': 0.2, 'Google Ads': 0.1 } },
]

const SOURCES = [
  { name: 'Google Ads', weight: 0.3, cvr: 1.2 },
  { name: 'Organic search', weight: 0.22, cvr: 1.1 },
  { name: 'Instagram', weight: 0.16, cvr: 0.8 },
  { name: 'Meta Ads', weight: 0.12, cvr: 0.7 },
  { name: 'Direct', weight: 0.1, cvr: 1.4 },
  { name: 'Reddit', weight: 0.05, cvr: 0.9 },
  { name: 'Email / Klaviyo', weight: 0.05, cvr: 2.2 },
]

const PLACES = [
  ['Minneapolis', 'United States', 44.98, -93.27, 9],
  ['Chicago', 'United States', 41.88, -87.63, 6],
  ['Dallas', 'United States', 32.78, -96.8, 6],
  ['Scottsdale', 'United States', 33.49, -111.93, 7],
  ['Los Angeles', 'United States', 34.05, -118.24, 7],
  ['San Diego', 'United States', 32.72, -117.16, 4],
  ['Denver', 'United States', 39.74, -104.99, 4],
  ['Austin', 'United States', 30.27, -97.74, 4],
  ['Atlanta', 'United States', 33.75, -84.39, 4],
  ['Orlando', 'United States', 28.54, -81.38, 5],
  ['Miami', 'United States', 25.76, -80.19, 3],
  ['Charlotte', 'United States', 35.23, -80.84, 3],
  ['New York', 'United States', 40.71, -74.01, 6],
  ['Boston', 'United States', 42.36, -71.06, 3],
  ['Seattle', 'United States', 47.61, -122.33, 3],
  ['Nashville', 'United States', 36.16, -86.78, 3],
  ['Toronto', 'Canada', 43.65, -79.38, 3],
  ['Vancouver', 'Canada', 49.28, -123.12, 2],
  ['London', 'United Kingdom', 51.51, -0.13, 3],
  ['Dublin', 'Ireland', 53.35, -6.26, 1.5],
  ['Edinburgh', 'United Kingdom', 55.95, -3.19, 1],
  ['Sydney', 'Australia', -33.87, 151.21, 2],
  ['Melbourne', 'Australia', -37.81, 144.96, 1.5],
  ['Tokyo', 'Japan', 35.68, 139.69, 1.2],
  ['Seoul', 'South Korea', 37.57, 126.98, 0.8],
  ['Munich', 'Germany', 48.14, 11.58, 0.7],
  ['Cape Town', 'South Africa', -33.92, 18.42, 0.5],
  ['Mexico City', 'Mexico', 19.43, -99.13, 0.6],
]

// GA4 age brackets (Google signals users only). cvr = relative conversion rate.
const AGES = [
  { name: '18–24', weight: 0.08, cvr: 0.5 },
  { name: '25–34', weight: 0.27, cvr: 0.85 },
  { name: '35–44', weight: 0.26, cvr: 1.1 },
  { name: '45–54', weight: 0.19, cvr: 1.2 },
  { name: '55–64', weight: 0.13, cvr: 1.15 },
  { name: '65+', weight: 0.07, cvr: 1.0 },
]
// Per-audience age tilt: multiplier by bracket index (young → old).
const AGE_TILT = {
  purchasers: [0.6, 0.85, 1.05, 1.2, 1.25, 1.2],
  retro: [1.6, 1.6, 1.15, 0.7, 0.45, 0.3],
  paid: [1.3, 1.2, 1, 0.9, 0.8, 0.7],
  engaged: [0.9, 1, 1.05, 1.05, 1, 0.9],
}
// Google Ads household income (ad clicks, mainly US).
const INCOMES = [
  { name: 'Top 10%', weight: 0.14, cvr: 1.45 },
  { name: '11–20%', weight: 0.13, cvr: 1.25 },
  { name: '21–30%', weight: 0.12, cvr: 1.1 },
  { name: '31–40%', weight: 0.11, cvr: 1.0 },
  { name: '41–50%', weight: 0.1, cvr: 0.9 },
  { name: 'Lower 50%', weight: 0.25, cvr: 0.7 },
  { name: 'Unknown', weight: 0.15, cvr: 0.9 },
]

const PRODUCTS = [
  { name: 'Gameboy DF3 headcover', price: 80, weight: 18, tags: ['DF3', 'retro'] },
  { name: 'Retro Roller DF3 headcover', price: 80, weight: 9, tags: ['DF3', 'retro'] },
  { name: 'The Corduroy DF3 headcover', price: 80, weight: 10, tags: ['DF3'] },
  { name: 'The Corduroy Mallet headcover', price: 80, weight: 7, tags: ['Mallet'] },
  { name: 'Blue Stripe Mallet headcover', price: 80, weight: 6, tags: ['Mallet'] },
  { name: 'Scooby DF3 headcover', price: 80, weight: 8, tags: ['DF3'] },
  { name: 'Wheaties DF3 headcover', price: 80, weight: 7, tags: ['DF3'] },
  { name: 'Morning Dew DF3 headcover', price: 80, weight: 6, tags: ['DF3'] },
  { name: 'The Birdie Machine DF3 headcover', price: 80, weight: 5, tags: ['DF3'] },
  { name: 'Doodle DF3 headcover', price: 80, weight: 4, tags: ['DF3'] },
  { name: 'Golf towel', price: 30, weight: 9, tags: ['towel'] },
  { name: 'Sunday Rolls T-shirt', price: 28, weight: 5, tags: ['shirt'] },
]

/** Deterministic PRNG so the sample doesn't jump around on every render. */
function rng(seedText) {
  let h = 2166136261
  for (const ch of seedText) h = Math.imul(h ^ ch.charCodeAt(0), 16777619)
  return () => {
    h += 0x6d2b79f5
    let t = h
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const isoDay = (d) => d.toISOString().slice(0, 10)

function resolveRange(range) {
  if (range.start && range.end) return { start: range.start, end: range.end }
  const end = new Date()
  end.setUTCHours(0, 0, 0, 0)
  const start = new Date(end)
  if (range.period === 'year') start.setUTCMonth(0, 1)
  else start.setUTCDate(start.getUTCDate() - ({ '7d': 7, '30d': 30, '90d': 90 }[range.period] ?? 30) + 1)
  return { start: isoDay(start), end: isoDay(end) }
}

function days(range) {
  const out = []
  const d = new Date(`${range.start}T00:00:00Z`)
  const end = new Date(`${range.end}T00:00:00Z`)
  while (d <= end && out.length < 800) {
    out.push(isoDay(d))
    d.setUTCDate(d.getUTCDate() + 1)
  }
  return out
}

/** @returns {SampleShape} */
function buildSample(ctxRange) {
  const range = resolveRange(ctxRange)
  const dayList = days(range)
  const BASE_CLICKS_PER_DAY = 210
  const BASE_CVR = 0.016
  const BASE_AOV = 86

  const audiences = AUDIENCES.map((a) => {
    const rand = rng(`${a.key}:${range.start}:${range.end}`)
    const jitter = (spread = 0.15) => 1 + (rand() - 0.5) * 2 * spread

    // Sources: base weight × this audience's tilt, normalised.
    const sourceWeights = SOURCES.map((s) => s.weight * (a.tilt[s.name] ?? 1) * jitter(0.1))
    const sourceTotal = sourceWeights.reduce((x, y) => x + y, 0)

    const daily = dayList.map((date) => {
      const dow = new Date(`${date}T00:00:00Z`).getUTCDay()
      const weekend = dow === 0 || dow === 6 ? 1.25 : 1
      const clicks = Math.max(0, Math.round(BASE_CLICKS_PER_DAY * a.size * weekend * jitter(0.3)))
      const purchases = Math.max(0, Math.round(clicks * BASE_CVR * a.cvr * jitter(0.6)))
      return { date, clicks, purchases }
    })
    const clicks = daily.reduce((s, d) => s + d.clicks, 0)
    const purchases = daily.reduce((s, d) => s + d.purchases, 0)
    const revenue = Math.round(purchases * BASE_AOV * a.aov * jitter(0.05))
    const users = Math.round(clicks / (1.35 * jitter(0.08)))
    const engaged = Math.round(clicks * Math.min(0.92, 0.52 * Math.sqrt(a.cvr) * jitter(0.05)))
    const addToCart = Math.round(clicks * Math.min(0.4, 0.065 * Math.sqrt(a.cvr) * 1.3 * jitter(0.08)))
    const prevFactor = jitter(0.22)
    const previous = {
      users: Math.round(users * prevFactor),
      clicks: Math.round(clicks * prevFactor),
      engaged: Math.round(engaged * prevFactor),
      addToCart: Math.round(addToCart * prevFactor * jitter(0.1)),
      purchases: Math.round(purchases * prevFactor * jitter(0.25)),
      revenue: Math.round(revenue * prevFactor * jitter(0.25)),
    }

    const sources = SOURCES.map((s, i) => {
      const c = Math.round((clicks * sourceWeights[i]) / sourceTotal)
      return { name: s.name, clicks: c, purchases: 0, cvr: s.cvr }
    })
    spread(purchases, sources, (s) => s.clicks * s.cvr)

    const places = PLACES.map(([city, country, lat, lon, w]) => ({ city, country, lat, lon, clicks: 0, purchases: 0, w: w * jitter(0.35) }))
    spread(clicks, places, (p) => p.w, 'clicks')
    spread(purchases, places, (p) => p.clicks * (p.country === 'United States' ? 1.15 : 0.6) * jitter(0.4))

    const productWeights = PRODUCTS.map((p) => {
      let w = p.weight * jitter(0.25)
      for (const tag of p.tags) w *= a.products?.[tag] ?? 1
      return w
    })
    const productRows = PRODUCTS.map((p, i) => ({ name: p.name, price: p.price, units: 0, w: productWeights[i] }))
    // Orders average ~1.15 items.
    spread(Math.round(purchases * 1.15), productRows, (p) => p.w, 'units')
    const products = productRows.map((p) => ({ name: p.name, units: p.units, revenue: p.units * p.price })).filter((p) => p.units > 0)

    return {
      key: a.key,
      name: a.name,
      description: a.description,
      totals: { users, clicks, engaged, addToCart, purchases, revenue },
      previous,
      newUserShare: Math.max(0.05, Math.min(0.92, (a.key === 'purchasers' ? 0.12 : a.key === 'paid' ? 0.84 : 0.68) * jitter(0.06))),
      demographics: (() => {
        const tilt = AGE_TILT[a.key] ?? [1, 1, 1, 1, 1, 1]
        const ageRows = AGES.map((g, i) => ({ name: g.name, clicks: 0, purchases: 0, w: g.weight * tilt[i] * jitter(0.12), c: g.cvr * jitter(0.15) }))
        const coverage = 0.38 + rand() * 0.1 // share of users GA4 has age/gender for
        spread(Math.round(clicks * coverage), ageRows, (r) => r.w, 'clicks')
        spread(Math.round(purchases * coverage * 1.05), ageRows, (r) => r.clicks * r.c)
        const incomeTilt = a.key === 'purchasers' ? 1.5 : a.key === 'paid' ? 0.8 : 1
        const adClicks = Math.round(sources.find((x) => x.name === 'Google Ads')?.clicks ?? 0)
        const incomeRows = INCOMES.map((g, i) => ({ name: g.name, clicks: 0, purchases: 0, w: g.weight * (i < 3 ? incomeTilt : 1) * jitter(0.12), c: g.cvr * jitter(0.15) }))
        spread(adClicks, incomeRows, (r) => r.w, 'clicks')
        spread(Math.round(sources.find((x) => x.name === 'Google Ads')?.purchases ?? 0), incomeRows, (r) => r.clicks * r.c)
        const male = Math.min(0.95, (a.key === 'retro' ? 0.86 : 0.8) * jitter(0.04))
        const strip = ({ w, c, ...r }) => r
        return {
          coverage: coverage * 100,
          ages: ageRows.map(strip),
          incomes: incomeRows.map(strip),
          gender: [
            { name: 'Male', share: male * 100 },
            { name: 'Female', share: (1 - male) * 100 },
          ],
        }
      })(),
      devices: (() => {
        const mobile = Math.min(0.85, (a.key === 'paid' ? 0.8 : a.key === 'purchasers' ? 0.55 : 0.66) * jitter(0.06))
        const tablet = 0.05 * jitter(0.3)
        return [
          { name: 'Mobile', share: mobile * 100 },
          { name: 'Desktop', share: (1 - mobile - tablet) * 100 },
          { name: 'Tablet', share: tablet * 100 },
        ]
      })(),
      daily,
      sources: sources.map(({ cvr, ...s }) => s),
      places: places.filter((p) => p.clicks > 0).map(({ w, ...p }) => p),
      products,
    }
  })
  return { range, audiences }
}

/** Split an integer `total` across `rows` proportionally to `weight(row)`, into `row[field]`. */
function spread(total, rows, weight, field = 'purchases') {
  const ws = rows.map((r) => Math.max(0, weight(r)))
  const sum = ws.reduce((a, b) => a + b, 0) || 1
  const exact = ws.map((w) => (total * w) / sum)
  const floors = exact.map(Math.floor)
  let left = total - floors.reduce((a, b) => a + b, 0)
  const order = exact.map((v, i) => [v - floors[i], i]).sort((a, b) => b[0] - a[0])
  for (const [, i] of order) {
    if (left <= 0) break
    floors[i] += 1
    left -= 1
  }
  rows.forEach((r, i) => {
    r[field] = floors[i]
  })
}

// ---------- Metrics ----------

const ratio = (a, b) => (b > 0 ? (a / b) * 100 : null)
const change = (cur, prev) => (prev > 0 ? ((cur - prev) / prev) * 100 : null)
const derived = (t) => ({
  cvr: ratio(t.purchases, t.clicks),
  engagementRate: ratio(t.engaged, t.clicks),
  atcRate: ratio(t.addToCart, t.clicks),
  aov: t.purchases > 0 ? t.revenue / t.purchases : null,
  revPerClick: t.clicks > 0 ? t.revenue / t.clicks : null,
})

// ---------- Rendering ----------

function mapSvg(places, metric, region) {
  const max = Math.max(1, ...places.map((p) => p[metric]))
  const { viewBox, scale } = regionBox(region)
  // Bubbles keep the same on-screen size when zoomed; zoomed views can afford slightly bigger ones.
  const MAX_R = (region === 'world' ? 24 : 34) * scale
  const MIN_R = 3 * scale
  const land = COUNTRY_PATHS.map((d) => `<path class="land" d="${d}"/>`).join('')
  // Biggest first so small bubbles stay on top and hoverable.
  const bubbles = [...places]
    .filter((p) => p[metric] > 0)
    .sort((a, b) => b[metric] - a[metric])
    .map((p) => {
      const [x, y] = project(p.lon, p.lat)
      const r = Math.max(MIN_R, Math.sqrt(p[metric] / max) * MAX_R) // area ∝ value
      return `<circle class="bubble ${metric}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r.toFixed(1)}" data-city="${escapeHtml(p.city)}" tabindex="0" aria-label="${escapeHtml(`${p.city}, ${p.country}: ${p.clicks} clicks, ${p.purchases} purchases`)}"/>`
    })
    .join('')
  return `<svg class="aud-map" viewBox="${viewBox}" style="--s:${scale}" role="img" aria-label="World map of ${metric} by city">${land}${bubbles}</svg>`
}

function legendHtml(places, metric) {
  const max = Math.max(1, ...places.map((p) => p[metric]))
  const steps = [max, Math.round(max / 4), Math.round(max / 16)].filter((v, i, a) => v > 0 && a.indexOf(v) === i)
  return steps
    .map((v) => {
      const r = Math.max(3, Math.sqrt(v / max) * 13)
      return `<span><svg width="${r * 2 + 2}" height="${r * 2 + 2}" aria-hidden="true"><circle class="bubble ${metric}" cx="${r + 1}" cy="${r + 1}" r="${r}" style="fill: var(${metric === 'clicks' ? '--chart-1' : '--gold'}); fill-opacity: .55"/></svg>${num(v)} ${metric === 'clicks' ? (v === 1 ? 'click' : 'clicks') : v === 1 ? 'purchase' : 'purchases'}</span>`
    })
    .join('')
}

function topCountries(places) {
  const by = new Map()
  for (const p of places) {
    const c = by.get(p.country) ?? { country: p.country, clicks: 0, purchases: 0 }
    c.clicks += p.clicks
    c.purchases += p.purchases
    by.set(p.country, c)
  }
  return [...by.values()].sort((a, b) => b.clicks - a.clicks)
}

function placesList(places) {
  const countries = topCountries(places).slice(0, 5)
  const cities = places.filter((p) => p.precision !== 'country').sort((a, b) => b.clicks - a.clicks).slice(0, 4)
  const maxC = Math.max(1, ...countries.map((c) => c.clicks))
  const maxCity = Math.max(1, ...cities.map((c) => c.clicks))
  const row = (label, c, maxV) => `<li>
    <div class="aud-place-row"><span>${escapeHtml(label)}</span><span>${num(c.clicks)} clicks · ${num(c.purchases)} ${c.purchases === 1 ? "order" : "orders"}</span></div>
    <div class="aud-bar"><span style="width:${((c.clicks / maxV) * 100).toFixed(1)}%"></span></div>
  </li>`
  return `<h4 class="card-sub" style="margin:0 0 10px">Countries</h4>
  <ul class="aud-places">${countries.map((c) => row(c.country, c, maxC)).join('')}</ul>
  <h4 class="card-sub" style="margin:22px 0 10px">Top cities</h4>
  <ul class="aud-places">${cities.map((c) => row(c.city, c, maxCity)).join('')}</ul>`
}

function comparisonTable(audiences, active) {
  const totalRevenue = audiences.find((a) => a.key === 'all')?.totals.revenue || 1
  const rows = audiences.map((a) => ({ ...a.totals, ...derived(a.totals), key: a.key, name: a.name, share: ratio(a.totals.revenue, totalRevenue) }))
  const html = table({
    columns: [
      { key: 'name', label: 'Audience', format: (v, r) => `<span class="aud-name">${escapeHtml(v)}</span>${r.key === 'all' ? '<span class="aud-sub">Baseline</span>' : ''}` },
      { key: 'users', label: 'Users', align: 'right', format: num },
      { key: 'clicks', label: 'Clicks', align: 'right', format: num },
      { key: 'engagementRate', label: 'Engaged', align: 'right', format: (v) => pct(v) },
      { key: 'atcRate', label: 'Add to cart', align: 'right', format: (v) => pct(v) },
      { key: 'cvr', label: 'Conv. rate', align: 'right', format: (v, r) => cvrCell(v, rows[0].cvr, r.key) },
      { key: 'purchases', label: 'Purchases', align: 'right', format: num },
      { key: 'revenue', label: 'Revenue', align: 'right', format: money },
      { key: 'aov', label: 'AOV', align: 'right', format: money },
      { key: 'revPerClick', label: 'Rev / click', align: 'right', format: (v) => (v == null ? '—' : `$${v.toFixed(2)}`) },
      {
        key: 'share',
        label: 'Share of revenue',
        format: (v) => `<span class="aud-share"><span class="aud-bar"><span class="gold" style="width:${Math.min(100, v ?? 0).toFixed(1)}%"></span></span>${pct(v, 0)}</span>`,
      },
    ],
    rows,
  })
  return html.replace('class="table"', 'class="table aud-table"')
}

/** Bracket rows: share of clicks (bar), conversion rate, and index vs All users. */
function bracketList(rows, baseRows, showIndex) {
  const total = rows.reduce((a, r) => a + r.clicks, 0) || 1
  const max = Math.max(1, ...rows.map((r) => r.clicks))
  const baseTotal = baseRows.reduce((a, r) => a + r.clicks, 0) || 1
  const baseShare = new Map(baseRows.map((r) => [r.name, r.clicks / baseTotal]))
  return table({
    columns: [
      { key: 'name', label: 'Bracket', format: (v) => `<span class="aud-name">${escapeHtml(v)}</span>` },
      {
        key: 'clicks',
        label: 'Share of clicks',
        format: (v) => `<span class="aud-share"><span class="aud-bar"><span style="width:${((v / max) * 100).toFixed(1)}%"></span></span>${pct((v / total) * 100, 0)}</span>`,
      },
      { key: 'purchases', label: 'Purchases', align: 'right', format: num },
      { key: 'cvr', label: 'Conv. rate', align: 'right', format: (v) => pct(v, 2) },
      ...(showIndex
        ? [{ key: 'index', label: 'Index', align: 'right', format: (v) => (v == null ? '—' : badge(String(v), v >= 120 ? 'success' : v <= 80 ? 'danger' : 'neutral')) }]
        : []),
    ],
    rows: rows.map((r) => {
      const base = baseShare.get(r.name)
      return { ...r, cvr: ratio(r.purchases, r.clicks), index: base ? Math.round((r.clicks / total / base) * 100) : null }
    }),
  })
}

function sourcesTable(aud) {
  const rows = [...aud.sources].sort((a, b) => b.clicks - a.clicks).map((r) => ({ ...r, cvr: ratio(r.purchases, r.clicks) }))
  const max = Math.max(1, ...rows.map((r) => r.clicks))
  return table({
    columns: [
      { key: 'name', label: 'Source', format: (v) => `<span class="aud-name">${escapeHtml(v)}</span>` },
      {
        key: 'clicks',
        label: 'Clicks',
        format: (v) => `<span class="aud-share"><span class="aud-bar"><span style="width:${((v / max) * 100).toFixed(1)}%"></span></span>${num(v)}</span>`,
      },
      { key: 'purchases', label: 'Purchases', align: 'right', format: num },
      { key: 'cvr', label: 'Conv. rate', align: 'right', format: (v) => pct(v, 2) },
    ],
    rows,
  })
}

function cvrCell(v, base, key) {
  if (v == null) return '—'
  if (key === 'all' || base == null) return pct(v, 2)
  const lift = ((v - base) / base) * 100
  const tone = lift >= 10 ? 'success' : lift <= -10 ? 'danger' : 'neutral'
  return `${pct(v, 2)} ${badge(`${lift >= 0 ? '+' : ''}${lift.toFixed(0)}%`, tone)}`
}

function productsTable(aud, all) {
  const units = aud.products.reduce((s, p) => s + p.units, 0) || 1
  const allUnits = all.products.reduce((s, p) => s + p.units, 0) || 1
  const allShare = new Map(all.products.map((p) => [p.name, p.units / allUnits]))
  const rows = [...aud.products]
    .sort((a, b) => b.revenue - a.revenue)
    .map((p) => {
      const share = p.units / units
      const base = allShare.get(p.name)
      return { ...p, share: share * 100, index: base ? Math.round((share / base) * 100) : null }
    })
  const maxShare = Math.max(1, ...rows.map((r) => r.share))
  const showIndex = aud.key !== 'all'
  return table({
    columns: [
      { key: 'name', label: 'Product', format: (v) => `<span class="aud-name">${escapeHtml(v)}</span>` },
      { key: 'units', label: 'Units', align: 'right', format: num },
      { key: 'revenue', label: 'Revenue', align: 'right', format: money },
      {
        key: 'share',
        label: 'Share of units',
        format: (v) => `<span class="aud-share"><span class="aud-bar"><span style="width:${((v / maxShare) * 100).toFixed(1)}%"></span></span>${pct(v, 0)}</span>`,
      },
      ...(showIndex
        ? [
            {
              key: 'index',
              label: 'Affinity',
              align: 'right',
              format: (v) => (v == null ? '—' : badge(String(v), v >= 120 ? 'success' : v <= 80 ? 'danger' : 'neutral')),
            },
          ]
        : []),
    ],
    rows,
    empty: 'No purchases from this audience in the range.',
  })
}

function fmtDay(iso) {
  return new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' })
}

/** Daily points, grouped into weeks past 60 days so the chart stays readable. */
function bucket(daily) {
  if (daily.length <= 60) return daily.map((d) => ({ label: fmtDay(d.date), ...d }))
  const out = []
  for (let i = 0; i < daily.length; i += 7) {
    const chunk = daily.slice(i, i + 7)
    out.push({
      label: `Wk of ${fmtDay(chunk[0].date)}`,
      clicks: chunk.reduce((s, d) => s + d.clicks, 0),
      purchases: chunk.reduce((s, d) => s + d.purchases, 0),
    })
  }
  return out
}

export async function render(root, ctx) {
  injectStyle()
  const res = await ctx.api(`/audiences?${ctx.rangeQuery()}`)
  const live = res.data?.live === true
  const data = live ? res.data : buildSample(ctx.range)
  const notLiveReason = live ? '' : res.data?.reason || 'GA4 isn’t connected.'
  const incomeLive = live && data.income?.connected && (data.income.rows ?? []).some((r) => r.clicks > 0)
  ctx.setRangeLabel?.(data.range)
  if (!data.audiences.length) {
    root.innerHTML = card({ className: 'col-12', title: 'No GA4 audience data yet', body: '<p class="card-sub">GA4 returned no audiences with visits in this range. Try a longer range, or check that audiences exist in GA4 → Admin → Audiences.</p>' })
    return
  }
  const all = data.audiences.find((a) => a.key === 'all') ?? data.audiences[0]
  if (!data.audiences.some((a) => a.key === view.audience)) view.audience = 'all'

  const draw = () => {
    const aud = data.audiences.find((a) => a.key === view.audience) ?? all
    const t = aud.totals
    const d = derived(t)
    const p = aud.previous
    const pd = derived(p)
    const rangeLen = days(data.range).length

    root.innerHTML = `
      ${
        live
          ? data.warnings?.length
            ? `<div class="col-12 aud-note" role="note">${icon('alert', { size: 18 })}<span><strong>Some GA4 reports didn’t load:</strong> ${escapeHtml(data.warnings.join(' · '))}</span></div>`
            : ''
          : `<div class="col-12 aud-note" role="note">${icon('alert', { size: 18 })}<span><strong>Sample data.</strong> ${escapeHtml(notLiveReason)} These numbers are made up.</span></div>`
      }
      ${card({
        className: 'col-12',
        title: 'Audience',
        subtitle: `Pick a GA4 audience to filter every card below. Audiences overlap, so they don’t add up to All users.${live ? ` Live from GA4 · updated ${new Date(data.cachedAt || data.generatedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}.` : ''}`,
        body: `<div class="aud-picker">${segmented({ name: 'audience', value: view.audience, options: data.audiences.map((a) => ({ value: a.key, label: a.name })) })}<p class="aud-desc">${escapeHtml(aud.description)}</p></div>`,
      })}
      ${kpiCard({ className: 'col-3', icon: 'target', label: 'Clicks', value: num(t.clicks), delta: change(t.clicks, p.clicks), hint: `Site visits (GA4 sessions) · ${num(t.users)} users · ${pct(d.engagementRate, 0)} engaged` })}
      ${kpiCard({ className: 'col-3', icon: 'cart', label: 'Purchases', value: num(t.purchases), delta: change(t.purchases, p.purchases), hint: `${pct(d.atcRate)} of clicks added to cart` })}
      ${kpiCard({ className: 'col-3', icon: 'trend', label: 'Conversion rate', value: pct(d.cvr, 2), delta: d.cvr != null && pd.cvr != null ? { changePts: d.cvr - pd.cvr } : null, deltaFormat: 'pts', hint: aud.key === 'all' ? 'Purchases ÷ clicks' : `All users: ${pct(derived(all.totals).cvr, 2)}` })}
      ${kpiCard({ className: 'col-3', icon: 'wallet', label: 'Revenue', value: money(t.revenue), delta: change(t.revenue, p.revenue), hint: `AOV ${money(d.aov)} · $${(d.revPerClick ?? 0).toFixed(2)} per click` })}
      ${card({
        className: 'col-8',
        title: 'Where the clicks come from',
        subtitle: `${aud.name} · bubble size grows with ${view.mapMetric === 'clicks' ? 'clicks' : 'purchases'}`,
        actions: `<div class="aud-map-tools">${segmented({ name: 'region', value: view.region, options: [{ value: 'world', label: 'World' }, { value: 'na', label: 'US & Canada' }, { value: 'europe', label: 'Europe' }] })}${segmented({ name: 'map-metric', value: view.mapMetric, options: [{ value: 'clicks', label: 'Clicks' }, { value: 'purchases', label: 'Purchases' }] })}</div>`,
        body: `<div class="aud-map-wrap">${mapSvg(aud.places, view.mapMetric, view.region)}<div class="aud-tip" role="tooltip"></div></div><div class="aud-legend">${legendHtml(aud.places, view.mapMetric)}</div>`,
      })}
      ${card({ className: 'col-4', title: 'Top locations', subtitle: 'By clicks', body: placesList(aud.places) })}
      ${card({
        className: 'col-12',
        title: 'Audience comparison',
        subtitle: 'Click a row to switch audience. Conversion-rate badge = lift vs All users.',
        body: comparisonTable(data.audiences, view.audience),
      })}
      ${card({ className: 'col-6', title: 'Clicks by source', subtitle: `${aud.name} · first-click channel`, body: sourcesTable(aud) })}
      ${card({ className: 'col-6', title: 'Clicks and conversion rate', subtitle: rangeLen > 60 ? 'Weekly' : 'Daily', body: '<div id="aud-trend"></div>' })}
      ${card({
        className: 'col-7',
        title: 'Age',
        subtitle: aud.demographics.coverage == null ? 'GA4 · needs Google signals' : `GA4 · known for ${pct(aud.demographics.coverage, 0)} of clicks (Google signals)`,
        body: aud.demographics.ages.some((g) => g.clicks > 0)
          ? `<div id="aud-age"></div>${bracketList(aud.demographics.ages, all.demographics.ages, aud.key !== 'all')}`
          : emptyState('GA4 has no age data for this audience yet. Age needs Google signals turned on (GA4 → Admin → Data collection) and enough visitors to pass GA4’s privacy thresholds.'),
      })}
      ${card({
        className: 'col-5',
        title: 'Household income',
        subtitle: live ? 'Google Ads clicks and conversions, all audiences · mostly US' : 'Google Ads clicks only, mostly US · percentile of household income',
        body:
          live && !incomeLive
            ? emptyState(data.income?.error ? `Google Ads: ${data.income.error}` : data.income?.connected ? 'Google Ads reported no income data for this range. Income is only reported for Search and Display campaigns, not Performance Max.' : 'Google Ads isn’t connected.')
            : bracketList(aud.demographics.incomes, all.demographics.incomes, !live && aud.key !== 'all'),
      })}
      ${card({
        className: 'col-8',
        title: 'Products this audience buys',
        subtitle: aud.key === 'all' ? 'Units and revenue by product' : 'Affinity 100 = same mix as All users; 150 = 1.5× as likely to buy it',
        body: productsTable(aud, all),
      })}
      ${card({
        className: 'col-4',
        title: 'Audience profile',
        subtitle: 'New vs returning users, gender and device',
        body: `<div id="aud-newret"></div><h4 class="card-sub" style="margin:18px 0 10px">Gender <span style="color:var(--faint)">(GA4)</span></h4>${aud.demographics.gender.length ? '' : emptyState('Needs Google signals.')}<ul class="aud-places">${aud.demographics.gender
          .map((g) => `<li><div class="aud-place-row"><span>${escapeHtml(g.name)}</span><span>${pct(g.share, 0)}</span></div><div class="aud-bar"><span class="gold" style="width:${g.share.toFixed(1)}%"></span></div></li>`)
          .join('')}</ul><h4 class="card-sub" style="margin:18px 0 10px">Device</h4><ul class="aud-places">${aud.devices
          .map((dv) => `<li><div class="aud-place-row"><span>${escapeHtml(dv.name)}</span><span>${pct(dv.share, 0)}</span></div><div class="aud-bar"><span style="width:${dv.share.toFixed(1)}%"></span></div></li>`)
          .join('')}</ul>`,
      })}
    `

    const pts = bucket(aud.daily)
    comboChart(root.querySelector('#aud-trend'), {
      categories: pts.map((x) => x.label),
      bar: { name: 'Clicks', data: pts.map((x) => x.clicks), format: 'num' },
      line: { name: 'Conv. rate', data: pts.map((x) => (x.clicks ? Number(((x.purchases / x.clicks) * 100).toFixed(2)) : 0)), format: 'pct' },
      height: 320,
    })
    const ages = aud.demographics.ages
    if (ages.some((g) => g.clicks > 0)) comboChart(root.querySelector('#aud-age'), {
      categories: ages.map((g) => g.name),
      bar: { name: 'Clicks', data: ages.map((g) => g.clicks), format: 'num' },
      line: { name: 'Conv. rate', data: ages.map((g) => (g.clicks ? Number(((g.purchases / g.clicks) * 100).toFixed(2)) : 0)), format: 'pct' },
      height: 240,
    })
    const newUsers = Math.round(t.users * (aud.newUserShare ?? 0))
    if (aud.newUserShare != null) donutChart(root.querySelector('#aud-newret'), { series: [newUsers, t.users - newUsers], labels: ['New', 'Returning'], height: 260 })

    root.querySelectorAll('.aud-table tbody tr').forEach((tr, i) => {
      const key = data.audiences[i]?.key
      if (!key) return
      tr.dataset.audience = key
      tr.classList.toggle('is-active', key === view.audience)
    })
    bindMap(root, aud)
  }

  root.addEventListener('click', (e) => {
    const seg = e.target.closest('.segmented[data-name] button[data-value]')
    if (seg) {
      const name = seg.closest('.segmented').dataset.name
      if (name === 'audience' && seg.dataset.value !== view.audience) return switchTo(seg.dataset.value)
      if (name === 'region' && seg.dataset.value !== view.region) {
        view.region = seg.dataset.value
        return redraw(false)
      }
      if (name === 'map-metric' && seg.dataset.value !== view.mapMetric) {
        view.mapMetric = seg.dataset.value
        return redraw(false)
      }
      return
    }
    const tr = e.target.closest('tr[data-audience]')
    if (tr && tr.dataset.audience !== view.audience) switchTo(tr.dataset.audience)
  })

  function redraw(animate) {
    const y = window.scrollY
    destroyCharts()
    draw()
    if (animate) countUp(root)
    window.scrollTo({ top: y })
  }
  function switchTo(key) {
    view.audience = key
    redraw(true)
    animateIn(root.querySelector('.aud-map-wrap')?.closest('.card'))
  }

  draw()
}

function bindMap(root, aud) {
  const wrap = root.querySelector('.aud-map-wrap')
  const tip = wrap?.querySelector('.aud-tip')
  if (!wrap || !tip) return
  const byCity = new Map(aud.places.map((p) => [p.city, p]))
  const show = (circle) => {
    const p = byCity.get(circle.dataset.city)
    if (!p) return
    const box = wrap.getBoundingClientRect()
    const c = circle.getBoundingClientRect()
    tip.innerHTML = `<strong>${escapeHtml(p.precision === 'country' ? p.city : `${p.city}, ${p.country}`)}</strong>${num(p.clicks)} clicks · ${num(p.purchases)} purchases · ${pct(ratio(p.purchases, p.clicks), 1)} conv.`
    tip.style.left = `${c.left + c.width / 2 - box.left}px`
    tip.style.top = `${c.top - box.top}px`
    tip.classList.add('show')
    circle.classList.add('is-hot')
  }
  const hide = (circle) => {
    tip.classList.remove('show')
    circle?.classList.remove('is-hot')
  }
  for (const circle of wrap.querySelectorAll('.bubble')) {
    circle.addEventListener('mouseenter', () => show(circle))
    circle.addEventListener('mouseleave', () => hide(circle))
    circle.addEventListener('focus', () => show(circle))
    circle.addEventListener('blur', () => hide(circle))
  }
}
