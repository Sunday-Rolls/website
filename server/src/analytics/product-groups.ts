/**
 * Group sold items by SKU across channels and name them the way the website does.
 *
 * Each channel titles the same product differently (Etsy and eBay titles are written for search),
 * so the Products page groups by SKU instead. A line's SKU is, in order:
 * 1. its own SKU, when the website (Shopify) knows it;
 * 2. the SKU of the website product whose name matches the line's title
 *    (old Squarespace "SQ…" codes and Shopify lines without a SKU land here);
 * 3. the same, ignoring old-name noise ("Pre-Order", "(L.A.B. DF3)", "SR -", word order),
 *    when that points at exactly one website product;
 * 4. old marketplace titles by design: Retro Roller / retro gaming listings from before colors
 *    existed go to the grey DF3 or grey mallet cover (a named color wins); other designs by name
 *    (Seersucker is Sunday Stripes; "Blue Stripe" is the Sunday Stripes mallet), DF3 or mallet by the title;
 * 5. its own SKU even if Shopify doesn't list it (e.g. an archived product).
 * Lines with no SKU at all stay grouped by their title.
 *
 * SKUs sold from one product page (a tee's sizes) share one row, and page views join by the page's
 * URL slug, so renaming a product in Shopify can't split its views from its sales.
 */
import type { ProductPage, ShopifyInventory } from './inventory.js'

export type SkuCatalog = {
  /** SKU → website name. */
  skuNames: Record<string, string>
  /** Loose website name → SKU, only where the name points at one SKU. */
  nameToSku: Map<string, string>
  /** Same, keyed by the name's word set without old-name noise. */
  wordsToSku: Map<string, string>
  /** Page slug as GA4 names it ("oz-sunday-stripes" → "oz sunday stripes") → product page. */
  pageBySlug: Map<string, ProductPage>
  /** Same, ignoring word order and "the", for old Squarespace slugs (see slugWords). */
  pageBySlugWords: Map<string, ProductPage>
  pageBySku: Map<string, ProductPage>
}

const NOISE = new Set(['sr', 'pre', 'preorder', 'order', 'listing', 'lab', 'l', 'a', 'b', 'df3', 'taylormade', 'spider', 'striped', 'solid'])

/** "Sunday Stripes (L.A.B. DF3)" and "PRE ORDER - Sunday Stripes" → "stripes sunday". */
export function nameWords(name: string): string {
  const words = name
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((w) => w && !NOISE.has(w))
  return [...new Set(words)].sort().join(' ')
}

function uniqueMap<T>(entries: Array<[string, T]>): Map<string, T> {
  const seen = new Map<string, Set<T>>()
  for (const [key, value] of entries) {
    if (!key) continue
    const set = seen.get(key) ?? new Set<T>()
    set.add(value)
    seen.set(key, set)
  }
  const out = new Map<string, T>()
  for (const [key, values] of seen) if (values.size === 1) out.set(key, [...values][0])
  return out
}

/**
 * Old Squarespace slugs reorder and inflect words: "sunday stripes mallet" is "mallet-sunday-stripes"
 * and "golf towel striped green" is "golf-towel-green-stripe". Same rule as the site's redirects
 * (scripts/lib/legacy-redirects.mjs), so old-page views land on the page visitors are sent to now.
 */
function slugWords(slug: string): string {
  return looseName(slug)
    .split(' ')
    .filter((w) => w && w !== 'the')
    .map((w) => (w === 'striped' || w === 'stripes' ? 'stripe' : w))
    .sort()
    .join(' ')
}

/** Old slugs no word rule can place, as in legacy-redirects.mjs. */
const SLUG_ALIASES: Record<string, string> = {
  'the tee': 'sr tee black',
  'the sr tee': 'sr tee black',
  'sr tee': 'sr tee black',
}

/** The product page behind a GA4 view row, whose name is the page's URL slug ("Oz Sunday Stripes"). */
export function pageForViews(name: string, catalog: SkuCatalog): ProductPage | null {
  const slug = looseName(name)
  return catalog.pageBySlug.get(SLUG_ALIASES[slug] ?? slug) ?? catalog.pageBySlugWords.get(slugWords(slug)) ?? null
}

/** Lowercase, punctuation-free: "Mallet - Retro Roller Grey" matches "Mallet – Retro Roller - Grey". */
export function looseName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

export function skuCatalog(shopify: Pick<ShopifyInventory, 'skuNames' | 'pages'> | null | undefined): SkuCatalog {
  const skuNames = { ...(shopify?.skuNames ?? {}) }
  const pages = shopify?.pages ?? []
  const entries = Object.entries(skuNames)
  return {
    skuNames,
    nameToSku: uniqueMap(entries.map(([sku, name]) => [looseName(name), sku])),
    wordsToSku: uniqueMap(entries.map(([sku, name]) => [nameWords(name), sku])),
    pageBySlug: new Map(pages.map((p) => [looseName(p.handle), p])),
    pageBySlugWords: uniqueMap(pages.map((p) => [slugWords(p.handle), p])),
    pageBySku: new Map(pages.flatMap((p) => p.skus.map((sku): [string, ProductPage] => [sku, p]))),
  }
}

const COLORS: Array<[RegExp, string]> = [
  [/\bwhite\b/, 'WHT'],
  [/\bpurple\b/, 'PUR'],
  [/\byellow\b/, 'YEL'],
  [/\b(grey|gray)\b/, 'GRY'],
]

/** Design words in old marketplace titles → SKU stem. Mallet/heel-shaft titles use the -MAL cover. */
const DESIGNS: Array<[RegExp, string, 'putter' | 'fixed']> = [
  [/corduroy/, 'SR-CORD', 'putter'],
  [/morning dew/, 'SR-DEW', 'putter'],
  [/birdie/, 'SR-BIRDIE', 'putter'],
  [/doodle/, 'SR-DOODLE', 'putter'],
  [/breakfast/, 'SR-BREAKFAST', 'putter'],
  [/flagstick|fuel/, 'SR-FUEL', 'putter'],
  // "Blue Stripe" covers were the Sunday Stripes mallet; Seersucker is Sunday Stripes (towels are
  // handled by name, not here).
  [/blue stripe/, 'SR-STRIPES-MAL', 'fixed'],
  [/sunday stripes|seersucker|stripe/, 'SR-STRIPES', 'putter'],
  [/sunny side/, 'SR-SUNNY-OZ', 'fixed'],
  [/coin collector/, 'SR-COIN-OZ', 'fixed'],
]

function isMalletTitle(s: string): boolean {
  return /heel/.test(s) || (/mallet/.test(s) && !/center|centre|df3|l\.?a\.?b/.test(s))
}

/**
 * Old marketplace titles → a website SKU. Retro Roller / retro gaming / Game Boy titles from before
 * colors existed go to the grey DF3 or grey mallet cover (a named color wins); other designs are
 * found by name. Only SKUs the website has are returned.
 */
export function legacyRetroSku(name: string, catalog: SkuCatalog): string | null {
  const s = name.toLowerCase()
  if (/towel/.test(s)) return null
  if (/retro|game ?boy|gaming/.test(s)) {
    const base = isMalletTitle(s) ? 'SR-RETRO-MAL' : 'SR-RETRO-DF3'
    const color = COLORS.find(([re]) => re.test(s))?.[1]
    const sku = `${base}-${color ?? 'GRY'}`
    return catalog.skuNames[sku] ? sku : null
  }
  for (const [re, stem, kind] of DESIGNS) {
    if (!re.test(s)) continue
    const sku = kind === 'fixed' ? stem : `${stem}-${isMalletTitle(s) ? 'MAL' : 'DF3'}`
    return catalog.skuNames[sku] ? sku : null
  }
  return null
}

export function resolveSku(line: { productName: string; productSku: string | null }, catalog: SkuCatalog): string | null {
  const own = line.productSku?.trim() || null
  if (own && catalog.skuNames[own]) return own
  const byName = catalog.nameToSku.get(looseName(line.productName)) ?? catalog.wordsToSku.get(nameWords(line.productName))
  if (byName) return byName
  return legacyRetroSku(line.productName, catalog) ?? own
}
