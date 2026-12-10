/**
 * City and country coordinates for the Audiences map. GA4 reports city and country names but no
 * coordinates, so they are looked up in src/data/geo-cities.tsv.gz.
 *
 * Data: GeoNames cities with population over 1,000 (CC BY 4.0, https://www.geonames.org) via the
 * `cities.json` package, and country centroids from the `world-countries` package (ODbL).
 * Lines are `cc<TAB>name<TAB>admin1<TAB>lat<TAB>lon` (admin1 = state code, US only) and
 * `C<TAB>cc<TAB>country name<TAB>lat<TAB>lon` for countries.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

type LatLon = { lat: number; lon: number }

const US_STATES: Record<string, string> = {
  alabama: 'AL', alaska: 'AK', arizona: 'AZ', arkansas: 'AR', california: 'CA', colorado: 'CO', connecticut: 'CT',
  delaware: 'DE', 'district of columbia': 'DC', florida: 'FL', georgia: 'GA', hawaii: 'HI', idaho: 'ID', illinois: 'IL',
  indiana: 'IN', iowa: 'IA', kansas: 'KS', kentucky: 'KY', louisiana: 'LA', maine: 'ME', maryland: 'MD',
  massachusetts: 'MA', michigan: 'MI', minnesota: 'MN', mississippi: 'MS', missouri: 'MO', montana: 'MT',
  nebraska: 'NE', nevada: 'NV', 'new hampshire': 'NH', 'new jersey': 'NJ', 'new mexico': 'NM', 'new york': 'NY',
  'north carolina': 'NC', 'north dakota': 'ND', ohio: 'OH', oklahoma: 'OK', oregon: 'OR', pennsylvania: 'PA',
  'rhode island': 'RI', 'south carolina': 'SC', 'south dakota': 'SD', tennessee: 'TN', texas: 'TX', utah: 'UT',
  vermont: 'VT', virginia: 'VA', washington: 'WA', 'west virginia': 'WV', wisconsin: 'WI', wyoming: 'WY',
  'puerto rico': 'PR',
}

type Index = {
  cities: Map<string, LatLon> // `${cc}|${name}|${admin1}` and `${cc}|${name}|` (first seen)
  countriesByCode: Map<string, LatLon & { name: string }>
  countriesByName: Map<string, LatLon & { code: string }>
}

let index: Index | null = null

function dataPath(): string {
  // src/analytics → src/data in dev; dist/analytics → dist/data in production.
  return join(dirname(fileURLToPath(import.meta.url)), '..', 'data', 'geo-cities.tsv.gz')
}

export function loadGeoIndex(text?: string): Index {
  if (index && text === undefined) return index
  const body = text ?? gunzipSync(readFileSync(dataPath())).toString('utf8')
  const built: Index = { cities: new Map(), countriesByCode: new Map(), countriesByName: new Map() }
  for (const line of body.split('\n')) {
    const [a, b, c, lat, lon] = line.split('\t')
    const point = { lat: Number(lat), lon: Number(lon) }
    if (!Number.isFinite(point.lat) || !Number.isFinite(point.lon)) continue
    if (a === 'C') {
      built.countriesByCode.set(b, { ...point, name: c })
      built.countriesByName.set(c.toLowerCase(), { ...point, code: b })
      continue
    }
    const name = b.toLowerCase()
    const exact = `${a}|${name}|${c}`
    if (!built.cities.has(exact)) built.cities.set(exact, point)
    const loose = `${a}|${name}|`
    if (!built.cities.has(loose)) built.cities.set(loose, point)
  }
  if (text === undefined) index = built
  return built
}

/** Coordinates for a GA4 city row; falls back to the country's centre, then null. */
export function locate(
  input: { city?: string; region?: string; country?: string; countryCode?: string },
  idx: Index = loadGeoIndex(),
): (LatLon & { precision: 'city' | 'country' }) | null {
  const code =
    (input.countryCode && /^[A-Z]{2}$/.test(input.countryCode) ? input.countryCode : '') ||
    idx.countriesByName.get((input.country ?? '').toLowerCase())?.code ||
    ''
  const city = (input.city ?? '').trim().toLowerCase()
  if (code && city && city !== '(not set)') {
    const admin1 = code === 'US' ? (US_STATES[(input.region ?? '').trim().toLowerCase()] ?? '') : ''
    const hit = (admin1 && idx.cities.get(`${code}|${city}|${admin1}`)) || idx.cities.get(`${code}|${city}|`)
    if (hit) return { ...hit, precision: 'city' }
  }
  const country = code ? idx.countriesByCode.get(code) : undefined
  return country ? { lat: country.lat, lon: country.lon, precision: 'country' } : null
}
