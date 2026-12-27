/**
 * Sends Shopify purchases back to Google Ads as click conversions, so Performance Max is
 * credited with the sales its ads really drive.
 *
 * Why: checkout's web pixel runs in a sandbox that can't read the site's ad-click cookies, so
 * the "Purchase v2" tag can only tie a sale to an ad when Google matches the buyer's email.
 * Most sales from ad clicks went uncounted. The storefront now copies the click ID itself onto
 * the cart (`_sr_gclid` / `_sr_gbraid` / `_sr_wbraid`, src/lib/attribution.ts); Shopify keeps it
 * on the order, and this job uploads each such order with that click ID.
 *
 * Every run looks back over the last few days of orders. Google refuses a second upload of the
 * same click, conversion action and time (CLICK_CONVERSION_ALREADY_EXISTS), so re-sending after a
 * restart is harmless, and a click too new for Google to know yet (CLICK_NOT_FOUND) is simply
 * tried again on the next run.
 *
 * Runbook: docs/GOOGLE_ADS_CONVERSIONS.md
 */
import { accessToken, adsErrorMessage, loadGoogleAdsCredentialsFromEnv, type GoogleAdsCredentials } from './google-ads.js'
import { fetchShopifyOrders, type ShopifyCredentials, type ShopifyOrderRaw } from './shopify.js'

/** Cart attributes carrying a Google click ID's value, in order of preference. */
export const CLICK_ID_ATTRS = [
  { attr: '_sr_gclid', field: 'gclid' },
  { attr: '_sr_gbraid', field: 'gbraid' },
  { attr: '_sr_wbraid', field: 'wbraid' },
] as const

type ClickField = (typeof CLICK_ID_ATTRS)[number]['field']

export type ClickConversion = {
  /** Shopify order id, also sent to Google as `orderId`. */
  orderId: string
  orderName: string
  conversionAction: string
  conversionDateTime: string
  conversionValue: number
  currencyCode: string
} & Partial<Record<ClickField, string>>

const digits = (value: string | undefined) => (value ?? '').replace(/\D/g, '')

export type ConversionUploadConfig = {
  ads: GoogleAdsCredentials
  /** `customers/<id>/conversionActions/<id>` */
  conversionAction: string
  currencyCode: string
  lookbackDays: number
  /** 0 turns the timer off. */
  intervalMs: number
}

/** Why uploads are off, or null when everything they need is set. */
export function conversionUploadMissingEnv(env: NodeJS.ProcessEnv = process.env): string | null {
  const missing = [
    !loadGoogleAdsCredentialsFromEnv(env) && 'Google Ads API credentials (docs/GOOGLE_ADS_API.md)',
    !digits(env.GOOGLE_ADS_PURCHASE_CONVERSION_ACTION_ID) && 'GOOGLE_ADS_PURCHASE_CONVERSION_ACTION_ID',
  ].filter(Boolean)
  return missing.length ? missing.join(', ') : null
}

export function loadConversionUploadConfigFromEnv(env: NodeJS.ProcessEnv = process.env): ConversionUploadConfig | null {
  const ads = loadGoogleAdsCredentialsFromEnv(env)
  const actionId = digits(env.GOOGLE_ADS_PURCHASE_CONVERSION_ACTION_ID)
  if (!ads || !actionId) return null
  const lookback = Number(env.GOOGLE_ADS_CONVERSION_LOOKBACK_DAYS ?? '7')
  const minutes = Number(env.GOOGLE_ADS_CONVERSION_UPLOAD_MINUTES ?? '60')
  return {
    ads,
    conversionAction: `customers/${ads.customerId}/conversionActions/${actionId}`,
    currencyCode: env.GOOGLE_ADS_CONVERSION_CURRENCY?.trim().toUpperCase() || 'USD',
    lookbackDays: Number.isFinite(lookback) && lookback > 0 ? Math.min(Math.round(lookback), 60) : 7,
    intervalMs: Number.isFinite(minutes) && minutes > 0 ? Math.max(15, minutes) * 60_000 : 0,
  }
}

/** Google wants `yyyy-mm-dd hh:mm:ss+00:00`. */
export function googleDateTime(iso: string): string | null {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return null
  return `${new Date(ms).toISOString().slice(0, 19).replace('T', ' ')}+00:00`
}

/**
 * The conversion to upload for one order, or null when it has no Google click ID or shouldn't
 * count (cancelled, refunded, voided, or $0). The value is the order total, the same figure the
 * "Purchase v2" checkout pixel reports, so ROAS targets keep their meaning.
 */
export function clickConversionFromOrder(
  raw: ShopifyOrderRaw,
  conversionAction: string,
  currencyCode = 'USD',
): ClickConversion | null {
  if (raw.cancelled_at) return null
  if (['refunded', 'voided'].includes((raw.financial_status ?? '').toLowerCase())) return null
  const value = Math.round(Number(raw.total_price ?? 0) * 100) / 100
  if (!Number.isFinite(value) || value <= 0) return null
  const conversionDateTime = googleDateTime(raw.created_at)
  if (!conversionDateTime) return null

  const attrs = new Map((raw.note_attributes ?? []).map((a) => [(a.name ?? '').trim(), (a.value ?? '').trim()] as const))
  const click = CLICK_ID_ATTRS.find(({ attr }) => attrs.get(attr))
  if (!click) return null

  return {
    orderId: String(raw.id),
    orderName: raw.name,
    conversionAction,
    conversionDateTime,
    conversionValue: value,
    currencyCode,
    [click.field]: attrs.get(click.attr)!,
  }
}

/** What happened to one conversion in an upload. */
export type UploadOutcome =
  | { status: 'uploaded' }
  /** Google already has it (an earlier run): nothing more to do. */
  | { status: 'duplicate' }
  /** Try again next run (e.g. the click is too new for Google to know yet). */
  | { status: 'retry'; error: string }
  /** Google will never accept it (e.g. the click expired). */
  | { status: 'rejected'; error: string }

const DUPLICATE = /ALREADY_EXISTS|ALREADY_IN_USE|DUPLICATE/
const PERMANENT = /EXPIRED_CLICK|CONVERSION_PRECEDES_CLICK|UNPARSEABLE|INVALID_ORDER_ID|GBRAID_WBRAID_BOTH_SET/

type FailureError = {
  errorCode?: Record<string, string>
  message?: string
  location?: { fieldPathElements?: Array<{ fieldName?: string; index?: number }> }
}

/** Per-conversion errors from a partial-failure response, keyed by the conversion's index. */
export function partialFailureErrors(data: unknown): Map<number, { code: string; message: string }> {
  const out = new Map<number, { code: string; message: string }>()
  const details = (data as { partialFailureError?: { details?: Array<{ errors?: FailureError[] }> } })
    ?.partialFailureError?.details ?? []
  for (const err of details.flatMap((d) => d.errors ?? [])) {
    const index = err.location?.fieldPathElements?.find((f) => f.fieldName === 'conversions')?.index
    if (typeof index !== 'number') continue
    const code = Object.values(err.errorCode ?? {})[0] ?? 'UNKNOWN'
    out.set(index, { code, message: err.message ?? code })
  }
  return out
}

function outcomeFor(error: { code: string; message: string } | undefined): UploadOutcome {
  if (!error) return { status: 'uploaded' }
  const text = `${error.code}: ${error.message}`
  if (DUPLICATE.test(error.code)) return { status: 'duplicate' }
  if (PERMANENT.test(error.code)) return { status: 'rejected', error: text }
  return { status: 'retry', error: text }
}

/** Upload conversions with partial failure on, so one bad click doesn't sink the batch. */
export async function uploadClickConversions(
  creds: GoogleAdsCredentials,
  conversions: ClickConversion[],
  options: { fetchImpl?: typeof fetch; token?: string; validateOnly?: boolean } = {},
): Promise<UploadOutcome[]> {
  if (!conversions.length) return []
  const fetchImpl = options.fetchImpl ?? fetch
  const headers: Record<string, string> = {
    Authorization: `Bearer ${options.token ?? (await accessToken(creds))}`,
    'Content-Type': 'application/json',
  }
  if (creds.loginCustomerId) headers['login-customer-id'] = creds.loginCustomerId
  if (creds.developerToken) headers['developer-token'] = creds.developerToken
  const url = `https://googleads.googleapis.com/${creds.apiVersion}/customers/${creds.customerId}:uploadClickConversions`
  const body = {
    conversions: conversions.map(({ orderName: _name, ...c }) => c),
    partialFailure: true,
    validateOnly: Boolean(options.validateOnly),
  }
  const res = await fetchImpl(url, { method: 'POST', headers, body: JSON.stringify(body) })
  const text = await res.text()
  let data: unknown = {}
  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    throw new Error(`Google Ads conversion upload failed (${res.status}): ${text.slice(0, 200)}`)
  }
  if (!res.ok) {
    throw new Error(`Google Ads conversion upload failed (${res.status}): ${adsErrorMessage(data) ?? text.slice(0, 200)}`)
  }
  const errors = partialFailureErrors(data)
  return conversions.map((_, i) => outcomeFor(errors.get(i)))
}

export type UploadRunResult = {
  ordersChecked: number
  withClickId: number
  uploaded: string[]
  duplicate: string[]
  retry: Array<{ order: string; error: string }>
  rejected: Array<{ order: string; error: string }>
}

/**
 * One run: fetch recent orders, upload those with a click ID that this process hasn't settled
 * yet. `settled` (order ids) skips re-sending within a process; across restarts Google's
 * duplicate check does the same job.
 */
export async function uploadRecentOrderConversions(deps: {
  config: ConversionUploadConfig
  shopify: ShopifyCredentials
  settled: Set<string>
  now?: () => number
  fetchOrders?: typeof fetchShopifyOrders
  upload?: typeof uploadClickConversions
}): Promise<UploadRunResult> {
  const { config, shopify, settled } = deps
  const now = deps.now ?? Date.now
  const fetchOrders = deps.fetchOrders ?? fetchShopifyOrders
  const upload = deps.upload ?? uploadClickConversions

  const since = new Date(now() - config.lookbackDays * 24 * 60 * 60 * 1000).toISOString()
  const orders = await fetchOrders(shopify, { createdAtMin: since })
  const conversions = orders
    .map((o) => clickConversionFromOrder(o, config.conversionAction, config.currencyCode))
    .filter((c): c is ClickConversion => c !== null)
  const pending = conversions.filter((c) => !settled.has(c.orderId))

  const result: UploadRunResult = {
    ordersChecked: orders.length,
    withClickId: conversions.length,
    uploaded: [],
    duplicate: [],
    retry: [],
    rejected: [],
  }
  // Google takes up to 2,000 conversions per request; batch well under that.
  for (let i = 0; i < pending.length; i += 200) {
    const batch = pending.slice(i, i + 200)
    const outcomes = await upload(config.ads, batch)
    batch.forEach((c, j) => {
      const outcome = outcomes[j] ?? { status: 'retry', error: 'no result' }
      if (outcome.status === 'uploaded') result.uploaded.push(c.orderName)
      else if (outcome.status === 'duplicate') result.duplicate.push(c.orderName)
      else if (outcome.status === 'retry') result.retry.push({ order: c.orderName, error: outcome.error })
      else result.rejected.push({ order: c.orderName, error: outcome.error })
      if (outcome.status !== 'retry') settled.add(c.orderId)
    })
  }
  return result
}

export function summarizeRun(r: UploadRunResult): string {
  const parts = [
    `${r.ordersChecked} orders checked, ${r.withClickId} from Google ad clicks`,
    `${r.uploaded.length} uploaded${r.uploaded.length ? ` (${r.uploaded.join(', ')})` : ''}`,
  ]
  if (r.duplicate.length) parts.push(`${r.duplicate.length} already in Google Ads`)
  if (r.retry.length) parts.push(`${r.retry.length} to retry (${r.retry.map((x) => `${x.order}: ${x.error}`).join('; ')})`)
  if (r.rejected.length) parts.push(`${r.rejected.length} rejected (${r.rejected.map((x) => `${x.order}: ${x.error}`).join('; ')})`)
  return parts.join(' · ')
}

/** Start the hourly upload inside contact-api. Returns a stop function, or null when off. */
export function startConversionUploads(options: {
  config: ConversionUploadConfig
  shopify: ShopifyCredentials
  log?: (msg: string) => void
  /** Delay before the first run, so boot isn't slowed. */
  firstRunDelayMs?: number
}): (() => void) | null {
  const { config, shopify, log = console.log } = options
  if (!config.intervalMs) return null
  const settled = new Set<string>()
  let running = false
  const run = async () => {
    if (running) return
    running = true
    try {
      const result = await uploadRecentOrderConversions({ config, shopify, settled })
      log(`Google Ads conversion upload: ${summarizeRun(result)}`)
    } catch (error) {
      log(`Google Ads conversion upload failed: ${error instanceof Error ? error.message : error}`)
    } finally {
      running = false
    }
  }
  const first = setTimeout(() => void run(), options.firstRunDelayMs ?? 60_000)
  const timer = setInterval(() => void run(), config.intervalMs)
  first.unref?.()
  timer.unref?.()
  return () => {
    clearTimeout(first)
    clearInterval(timer)
  }
}
