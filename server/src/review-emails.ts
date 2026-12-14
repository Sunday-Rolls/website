/**
 * Review request emails: a few days after Shopify marks a website order delivered, email the
 * buyer once, with a "Write a review" button for each product that opens the site's own review
 * form (`/products/<handle>?review=1`, the same form the review QR cards open).
 *
 * - Off until someone turns it on from Dashboard → Tools → Review emails. The switch lives in
 *   Postgres, so it survives deploys and needs no Railway variable.
 * - One email per order, ever. Orders from the same person that come due together share one email,
 *   and an address that got one in the last few days waits until the gap has passed.
 * - Skips TikTok Shop orders, test orders, cancelled or fully refunded orders and anyone who
 *   unsubscribed. Every email has a one-click unsubscribe link.
 * - Sends at most `dailyLimit` in any 24 hours, so the catch-up for orders delivered before this
 *   existed is spread over a few days and Resend's free plan (100/day, shared with the contact
 *   form) is never hit.
 *
 * Runbook: docs/REVIEW_EMAILS.md
 */
import { createHmac, timingSafeEqual } from 'node:crypto'
import { createShopifyAccessToken, type ShopifyCredentials } from './analytics/shopify.js'

// ---------- Config ----------

export type ReviewEmailConfig = {
  /** Days between delivery and the email. */
  delayDays: number
  /** Orders created before this are never emailed (the Shopify store went live Nov 2, 2026). */
  startAt: string
  /** Most emails in any rolling 24 hours. */
  dailyLimit: number
  /** Minimum days between two review emails to the same address. */
  minDaysBetweenPerAddress: number
  from: string
  replyTo: string
  /** Where the review buttons go. */
  siteOrigin: string
  /** Public origin of this API, for the unsubscribe link. */
  apiOrigin: string
  /** Signs unsubscribe links. */
  secret: string
  intervalMs: number
}

const num = (value: string | undefined, fallback: number, min: number, max: number) => {
  const n = Number(value)
  return Number.isFinite(n) && value !== undefined && value.trim() !== '' ? Math.min(max, Math.max(min, n)) : fallback
}

export function loadReviewEmailConfig(
  env: NodeJS.ProcessEnv = process.env,
  fallbackSecret = '',
): ReviewEmailConfig | null {
  const secret = (env.REVIEW_EMAIL_SECRET || fallbackSecret).trim()
  if (!secret) return null
  const strip = (v: string) => v.trim().replace(/\/+$/, '')
  return {
    delayDays: num(env.REVIEW_EMAIL_DELAY_DAYS, 3, 0, 60),
    startAt: (env.REVIEW_EMAIL_START || '2026-11-01T00:00:00Z').trim(),
    dailyLimit: Math.round(num(env.REVIEW_EMAIL_DAILY_LIMIT, 40, 1, 90)),
    minDaysBetweenPerAddress: num(env.REVIEW_EMAIL_MIN_DAYS_BETWEEN, 7, 0, 90),
    from: (env.REVIEW_EMAIL_FROM || 'Sunday Rolls Golf <hello@sundayrollsgolf.com>').trim(),
    replyTo: (env.REVIEW_EMAIL_REPLY_TO || 'hello@sundayrollsgolf.com').trim(),
    siteOrigin: strip(env.REVIEW_EMAIL_SITE_ORIGIN || 'https://www.sundayrollsgolf.com'),
    apiOrigin: strip(env.REVIEW_EMAIL_API_ORIGIN || env.PUBLIC_API_ORIGIN || 'https://contact-api-production-9af6.up.railway.app'),
    secret,
    intervalMs: Math.max(15, num(env.REVIEW_EMAIL_INTERVAL_MINUTES, 60, 15, 24 * 60)) * 60_000,
  }
}

// ---------- Orders ----------

export type ReviewProduct = { handle: string; title: string; imageUrl: string | null }

export type DeliveredOrder = {
  id: string
  name: string
  email: string | null
  firstName: string | null
  createdAt: string
  sourceName: string | null
  test: boolean
  cancelled: boolean
  financialStatus: string | null
  tags: string[]
  /** Latest delivery across the order's shipments; null until every shipment is delivered. */
  deliveredAt: string | null
  products: ReviewProduct[]
}

type OrderNode = {
  id: string
  name: string
  email: string | null
  createdAt: string
  test: boolean
  sourceName: string | null
  cancelledAt: string | null
  displayFinancialStatus: string | null
  tags: string[]
  customer: { firstName: string | null } | null
  shippingAddress: { firstName: string | null } | null
  fulfillments: Array<{ status: string; deliveredAt: string | null }>
  lineItems: {
    nodes: Array<{
      title: string
      product: {
        handle: string
        title: string
        featuredMedia: { preview: { image: { url: string } | null } | null } | null
      } | null
    }>
  }
}

const ORDERS_QUERY = `#graphql
  query ReviewEmailOrders($cursor: String, $query: String!) {
    orders(first: 100, after: $cursor, query: $query, sortKey: CREATED_AT) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id name email createdAt test sourceName cancelledAt displayFinancialStatus tags
        customer { firstName }
        shippingAddress { firstName }
        fulfillments(first: 10) { status deliveredAt }
        lineItems(first: 20) {
          nodes { title product { handle title featuredMedia { preview { image { url } } } } }
        }
      }
    }
  }`

export function toDeliveredOrder(node: OrderNode): DeliveredOrder {
  const shipped = (node.fulfillments ?? []).filter((f) => f.status === 'SUCCESS')
  const allDelivered = shipped.length > 0 && shipped.every((f) => Boolean(f.deliveredAt))
  const deliveredAt = allDelivered
    ? shipped.map((f) => f.deliveredAt as string).sort().at(-1) ?? null
    : null
  const seen = new Set<string>()
  const products: ReviewProduct[] = []
  for (const item of node.lineItems?.nodes ?? []) {
    const p = item.product
    if (!p?.handle || seen.has(p.handle)) continue
    seen.add(p.handle)
    products.push({
      handle: p.handle,
      title: p.title || item.title,
      imageUrl: p.featuredMedia?.preview?.image?.url ?? null,
    })
  }
  return {
    id: node.id,
    name: node.name,
    email: node.email?.trim() || null,
    firstName: node.customer?.firstName?.trim() || node.shippingAddress?.firstName?.trim() || null,
    createdAt: node.createdAt,
    sourceName: node.sourceName,
    test: Boolean(node.test),
    cancelled: Boolean(node.cancelledAt),
    financialStatus: node.displayFinancialStatus,
    tags: node.tags ?? [],
    deliveredAt,
    products,
  }
}

export async function fetchOrdersForReviewEmails(
  creds: ShopifyCredentials,
  since: string,
  fetchImpl: typeof fetch = fetch,
): Promise<DeliveredOrder[]> {
  const { accessToken } = await createShopifyAccessToken(creds, fetchImpl)
  const host = creds.shop.includes('.') ? creds.shop.replace(/^https?:\/\//, '') : `${creds.shop}.myshopify.com`
  const version = creds.apiVersion || '2025-01'
  const orders: DeliveredOrder[] = []
  let cursor: string | null = null
  for (let page = 0; page < 50; page += 1) {
    const res = await fetchImpl(`https://${host}/admin/api/${version}/graphql.json`, {
      method: 'POST',
      headers: { 'X-Shopify-Access-Token': accessToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: ORDERS_QUERY, variables: { cursor, query: `created_at:>=${since}` } }),
    })
    const json = (await res.json()) as {
      errors?: Array<{ message?: string }>
      data?: { orders?: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: OrderNode[] } }
    }
    if (!res.ok || json.errors?.length || !json.data?.orders) {
      throw new Error(json.errors?.[0]?.message || `Shopify orders failed (${res.status})`)
    }
    orders.push(...json.data.orders.nodes.map(toDeliveredOrder))
    if (!json.data.orders.pageInfo.hasNextPage) break
    cursor = json.data.orders.pageInfo.endCursor
    if (!cursor) break
  }
  return orders
}

// ---------- Who gets an email ----------

export type SkipReason =
  | 'tiktok'
  | 'test'
  | 'cancelled'
  | 'refunded'
  | 'no-email'
  | 'no-products'
  | 'before-start'
  | 'not-delivered'
  | 'unsubscribed'

export function skipReason(order: DeliveredOrder, startAt: string, optedOut: Set<string>): SkipReason | null {
  const email = order.email?.toLowerCase() ?? ''
  if (order.sourceName === 'tiktok' || email.endsWith('tiktokw.us') || order.tags.some((t) => /tiktok/i.test(t))) {
    return 'tiktok'
  }
  if (order.test || order.tags.some((t) => /^(analytics-test|test)$/i.test(t))) return 'test'
  if (order.cancelled) return 'cancelled'
  if (order.financialStatus && ['REFUNDED', 'VOIDED'].includes(order.financialStatus)) return 'refunded'
  if (!email || !email.includes('@')) return 'no-email'
  if (!order.products.length) return 'no-products'
  if (Date.parse(order.createdAt) < Date.parse(startAt)) return 'before-start'
  if (!order.deliveredAt) return 'not-delivered'
  if (optedOut.has(email)) return 'unsubscribed'
  return null
}

export type ReviewEmailGroup = {
  email: string
  firstName: string | null
  orders: Array<{ id: string; name: string; deliveredAt: string }>
  products: ReviewProduct[]
}

export type ReviewEmailPlan = {
  /** Ready to send now, newest delivery first, already cut to the daily allowance. */
  due: ReviewEmailGroup[]
  /** Due, but held back by the daily limit or the per-address gap. */
  waiting: number
  /** Delivered, but the delay hasn't passed yet. */
  upcoming: Array<{ name: string; email: string; sendAfter: string }>
  alreadySent: number
  skipped: Partial<Record<SkipReason, number>>
}

export type SentRecord = { orderId: string; status: 'pending' | 'sent' | 'failed'; attempts: number }

export const MAX_ATTEMPTS = 3

export function planReviewEmails(input: {
  orders: DeliveredOrder[]
  records: Map<string, SentRecord>
  optedOut: Set<string>
  /** Addresses emailed recently enough that they must wait. */
  recentlyEmailed: Set<string>
  sentLast24h: number
  config: Pick<ReviewEmailConfig, 'delayDays' | 'startAt' | 'dailyLimit'>
  now: number
}): ReviewEmailPlan {
  const { orders, records, optedOut, recentlyEmailed, config, now } = input
  const delayMs = config.delayDays * 86_400_000
  const skipped: ReviewEmailPlan['skipped'] = {}
  const upcoming: ReviewEmailPlan['upcoming'] = []
  const byEmail = new Map<string, ReviewEmailGroup & { newest: string }>()
  let alreadySent = 0
  let waiting = 0

  for (const order of orders) {
    const record = records.get(order.id)
    if (record && (record.status !== 'failed' || record.attempts >= MAX_ATTEMPTS)) {
      alreadySent += 1
      continue
    }
    const reason = skipReason(order, config.startAt, optedOut)
    if (reason) {
      if (reason !== 'not-delivered') skipped[reason] = (skipped[reason] ?? 0) + 1
      continue
    }
    const email = order.email!.toLowerCase()
    const sendAfter = Date.parse(order.deliveredAt!) + delayMs
    if (sendAfter > now) {
      upcoming.push({ name: order.name, email, sendAfter: new Date(sendAfter).toISOString() })
      continue
    }
    if (recentlyEmailed.has(email)) {
      waiting += 1
      continue
    }
    const group = byEmail.get(email) ?? { email, firstName: null, orders: [], products: [], newest: '' }
    group.firstName ??= order.firstName
    group.orders.push({ id: order.id, name: order.name, deliveredAt: order.deliveredAt! })
    for (const p of order.products) {
      if (!group.products.some((q) => q.handle === p.handle)) group.products.push(p)
    }
    if (order.deliveredAt! > group.newest) group.newest = order.deliveredAt!
    byEmail.set(email, group)
  }

  const ready = [...byEmail.values()].sort((a, b) => b.newest.localeCompare(a.newest))
  const allowance = Math.max(0, config.dailyLimit - input.sentLast24h)
  const due = ready.slice(0, allowance).map(({ newest: _newest, ...group }) => group)
  waiting += ready.slice(allowance).reduce((n, g) => n + g.orders.length, 0)
  upcoming.sort((a, b) => a.sendAfter.localeCompare(b.sendAfter))
  return { due, waiting, upcoming, alreadySent, skipped }
}

// ---------- Unsubscribe links ----------

const b64url = (value: string | Buffer) => Buffer.from(value).toString('base64url')

export function unsubscribeToken(secret: string, email: string): string {
  return createHmac('sha256', `review-email-unsubscribe:${secret}`)
    .update(email.trim().toLowerCase())
    .digest('base64url')
    .slice(0, 32)
}

export function unsubscribeUrl(config: Pick<ReviewEmailConfig, 'apiOrigin' | 'secret'>, email: string): string {
  const e = b64url(email.trim().toLowerCase())
  return `${config.apiOrigin}/review-emails/unsubscribe?e=${e}&t=${unsubscribeToken(config.secret, email)}`
}

/** The address an unsubscribe link is for, or null when the link was tampered with. */
export function verifyUnsubscribe(secret: string, e: string | undefined, t: string | undefined): string | null {
  if (!e || !t) return null
  let email: string
  try {
    email = Buffer.from(e, 'base64url').toString('utf8').trim().toLowerCase()
  } catch {
    return null
  }
  if (!email.includes('@') || email.length > 320) return null
  const expected = Buffer.from(unsubscribeToken(secret, email))
  const given = Buffer.from(t)
  return expected.length === given.length && timingSafeEqual(expected, given) ? email : null
}

// ---------- The email ----------

export function reviewLink(siteOrigin: string, handle: string): string {
  const params = new URLSearchParams({
    review: '1',
    utm_source: 'review_email',
    utm_medium: 'email',
    utm_campaign: 'review_request',
  })
  return `${siteOrigin}/products/${encodeURIComponent(handle)}?${params}`
}

const esc = (value: string) =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')

export function renderReviewEmail(input: {
  firstName: string | null
  products: ReviewProduct[]
  siteOrigin: string
  unsubscribeUrl: string
}): { subject: string; html: string; text: string } {
  const products = input.products.slice(0, 4)
  const one = products.length === 1
  const subject = one ? `How's the ${products[0].title}?` : `How's your Sunday Rolls order?`
  const hi = input.firstName ? `Hi ${input.firstName},` : 'Hi there,'
  const what = one ? `your ${products[0].title}` : 'your order'
  const intro = `${what.charAt(0).toUpperCase()}${what.slice(1)} landed a few days ago, and we hope it's already getting some looks on the green.`
  const ask = `If you have a minute, would you leave a quick review? It helps other golfers find us, and we read every one.`

  const productRows = products
    .map((p) => {
      const href = esc(reviewLink(input.siteOrigin, p.handle))
      const img = p.imageUrl
        ? `<td width="96" style="padding:0 16px 0 0;vertical-align:middle;"><a href="${href}"><img src="${esc(p.imageUrl)}" width="96" height="96" alt="${esc(p.title)}" style="display:block;width:96px;height:96px;object-fit:cover;border-radius:12px;background:#f4efe4;border:0;" /></a></td>`
        : ''
      return `<tr><td style="padding:12px 0;border-top:1px solid #ece6d9;">
  <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>${img}
    <td style="vertical-align:middle;">
      <div style="font-size:16px;line-height:22px;font-weight:600;color:#1f2a24;">${esc(p.title)}</div>
      <a href="${href}" style="display:inline-block;margin-top:10px;padding:10px 18px;border-radius:999px;background:#1f4d3a;color:#ffffff;font-size:14px;font-weight:600;text-decoration:none;">Write a review</a>
    </td>
  </tr></table>
</td></tr>`
    })
    .join('\n')

  const html = `<!DOCTYPE html>
<html><body style="margin:0;padding:0;background:#f7f3ea;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f7f3ea;"><tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:520px;background:#ffffff;border-radius:16px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#1f2a24;">
<tr><td style="padding:32px 32px 8px;">
  <div style="font-size:13px;letter-spacing:0.08em;text-transform:uppercase;color:#6b7a70;font-weight:600;">Sunday Rolls Golf</div>
  <p style="margin:20px 0 0;font-size:16px;line-height:24px;">${esc(hi)}</p>
  <p style="margin:12px 0 0;font-size:16px;line-height:24px;">${esc(intro)}</p>
  <p style="margin:12px 0 0;font-size:16px;line-height:24px;">${esc(ask)}</p>
</td></tr>
<tr><td style="padding:16px 32px 8px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
${productRows}
</table></td></tr>
<tr><td style="padding:16px 32px 32px;font-size:16px;line-height:24px;">
  <p style="margin:0;">Thanks for rolling with us,<br />The Sunday Rolls crew</p>
  <p style="margin:16px 0 0;font-size:14px;line-height:20px;color:#6b7a70;">Something not right with your order? Just reply to this email and we'll make it right.</p>
</td></tr>
</table>
<p style="margin:16px 0 0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:12px;line-height:18px;color:#8a948d;">
  You're getting this because you ordered from <a href="${esc(input.siteOrigin)}" style="color:#8a948d;">sundayrollsgolf.com</a>.
  <a href="${esc(input.unsubscribeUrl)}" style="color:#8a948d;">Unsubscribe from review emails</a>
</p>
</td></tr></table>
</body></html>`

  const text = [
    hi,
    '',
    intro,
    '',
    ask,
    '',
    ...products.flatMap((p) => [`${p.title}: ${reviewLink(input.siteOrigin, p.handle)}`]),
    '',
    'Thanks for rolling with us,',
    'The Sunday Rolls crew',
    '',
    "Something not right with your order? Just reply to this email and we'll make it right.",
    '',
    `Unsubscribe from review emails: ${input.unsubscribeUrl}`,
  ].join('\n')

  return { subject, html, text }
}

// ---------- Storage ----------

export type ReviewEmailSettings = { enabled: boolean; updatedBy: string | null; updatedAt: string | null }

export type ReviewEmailLogRow = {
  orderId: string
  orderName: string
  email: string
  status: 'pending' | 'sent' | 'failed'
  attempts: number
  error: string | null
  deliveredAt: string | null
  sentAt: string | null
}

export interface ReviewEmailStore {
  migrate(): Promise<void>
  getSettings(): Promise<ReviewEmailSettings>
  setEnabled(enabled: boolean, by: string): Promise<ReviewEmailSettings>
  records(orderIds: string[]): Promise<Map<string, SentRecord>>
  recent(limit: number): Promise<ReviewEmailLogRow[]>
  sentSince(iso: string): Promise<number>
  emailedSince(emails: string[], iso: string): Promise<Set<string>>
  optedOut(emails: string[]): Promise<Set<string>>
  addOptOut(email: string): Promise<void>
  /** Reserves the orders before sending; false when another run already has them. */
  claim(group: ReviewEmailGroup): Promise<boolean>
  markSent(orderIds: string[]): Promise<void>
  markFailed(orderIds: string[], error: string): Promise<void>
}

type Queryable = {
  query: (text: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>
}

export const REVIEW_EMAILS_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS review_email_settings (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  enabled boolean NOT NULL DEFAULT false,
  updated_by text,
  updated_at timestamptz
);
INSERT INTO review_email_settings (id, enabled) VALUES (1, false) ON CONFLICT (id) DO NOTHING;
CREATE TABLE IF NOT EXISTS review_request_emails (
  order_id text PRIMARY KEY,
  order_name text NOT NULL,
  email text NOT NULL,
  status text NOT NULL,
  attempts integer NOT NULL DEFAULT 0,
  error text,
  delivered_at timestamptz,
  sent_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS review_request_emails_sent_idx ON review_request_emails (sent_at DESC);
CREATE INDEX IF NOT EXISTS review_request_emails_email_idx ON review_request_emails (email, sent_at DESC);
CREATE TABLE IF NOT EXISTS review_email_optouts (
  email text PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT now()
);
`

const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v == null ? null : String(v))

export function createPgReviewEmailStore(db: Queryable): ReviewEmailStore {
  return {
    async migrate() {
      await db.query(REVIEW_EMAILS_SCHEMA_SQL)
    },
    async getSettings() {
      const { rows } = await db.query(`SELECT enabled, updated_by, updated_at FROM review_email_settings WHERE id = 1`)
      const row = rows[0]
      return {
        enabled: Boolean(row?.enabled),
        updatedBy: row?.updated_by == null ? null : String(row.updated_by),
        updatedAt: iso(row?.updated_at),
      }
    },
    async setEnabled(enabled, by) {
      await db.query(
        `INSERT INTO review_email_settings (id, enabled, updated_by, updated_at) VALUES (1, $1, $2, now())
         ON CONFLICT (id) DO UPDATE SET enabled = $1, updated_by = $2, updated_at = now()`,
        [enabled, by],
      )
      return this.getSettings()
    },
    async records(orderIds) {
      if (!orderIds.length) return new Map()
      const { rows } = await db.query(
        `SELECT order_id, status, attempts FROM review_request_emails WHERE order_id = ANY($1::text[])`,
        [orderIds],
      )
      return new Map(
        rows.map((r) => [
          String(r.order_id),
          { orderId: String(r.order_id), status: r.status as SentRecord['status'], attempts: Number(r.attempts) },
        ]),
      )
    },
    async recent(limit) {
      const { rows } = await db.query(
        `SELECT order_id, order_name, email, status, attempts, error, delivered_at, sent_at
         FROM review_request_emails ORDER BY COALESCE(sent_at, updated_at) DESC LIMIT $1`,
        [limit],
      )
      return rows.map((r) => ({
        orderId: String(r.order_id),
        orderName: String(r.order_name),
        email: String(r.email),
        status: r.status as ReviewEmailLogRow['status'],
        attempts: Number(r.attempts),
        error: r.error == null ? null : String(r.error),
        deliveredAt: iso(r.delivered_at),
        sentAt: iso(r.sent_at),
      }))
    },
    async sentSince(since) {
      // Count emails, not orders: orders sent together share a sent_at.
      const { rows } = await db.query(
        `SELECT COUNT(DISTINCT (email, sent_at))::int AS n FROM review_request_emails
         WHERE status = 'sent' AND sent_at >= $1`,
        [since],
      )
      return Number(rows[0]?.n ?? 0)
    },
    async emailedSince(emails, since) {
      if (!emails.length) return new Set()
      const { rows } = await db.query(
        `SELECT DISTINCT email FROM review_request_emails
         WHERE status = 'sent' AND sent_at >= $2 AND email = ANY($1::text[])`,
        [emails, since],
      )
      return new Set(rows.map((r) => String(r.email)))
    },
    async optedOut(emails) {
      if (!emails.length) return new Set()
      const { rows } = await db.query(`SELECT email FROM review_email_optouts WHERE email = ANY($1::text[])`, [emails])
      return new Set(rows.map((r) => String(r.email)))
    },
    async addOptOut(email) {
      await db.query(`INSERT INTO review_email_optouts (email) VALUES ($1) ON CONFLICT (email) DO NOTHING`, [
        email.trim().toLowerCase(),
      ])
    },
    async claim(group) {
      let claimed = 0
      for (const order of group.orders) {
        const { rows } = await db.query(
          `INSERT INTO review_request_emails (order_id, order_name, email, status, attempts, delivered_at, updated_at)
           VALUES ($1, $2, $3, 'pending', 1, $4, now())
           ON CONFLICT (order_id) DO UPDATE
             SET status = 'pending', attempts = review_request_emails.attempts + 1, updated_at = now()
             WHERE review_request_emails.status = 'failed' AND review_request_emails.attempts < ${MAX_ATTEMPTS}
           RETURNING order_id`,
          [order.id, order.name, group.email, order.deliveredAt],
        )
        claimed += rows.length
      }
      return claimed === group.orders.length
    },
    async markSent(orderIds) {
      await db.query(
        `UPDATE review_request_emails SET status = 'sent', error = NULL, sent_at = date_trunc('second', now()), updated_at = now()
         WHERE order_id = ANY($1::text[])`,
        [orderIds],
      )
    },
    async markFailed(orderIds, error) {
      await db.query(
        `UPDATE review_request_emails SET status = 'failed', error = $2, updated_at = now() WHERE order_id = ANY($1::text[])`,
        [orderIds, error.slice(0, 500)],
      )
    },
  }
}

/** For tests. */
export function createMemoryReviewEmailStore(): ReviewEmailStore & { rows: Map<string, ReviewEmailLogRow>; optOuts: Set<string> } {
  const rows = new Map<string, ReviewEmailLogRow>()
  const optOuts = new Set<string>()
  let settings: ReviewEmailSettings = { enabled: false, updatedBy: null, updatedAt: null }
  let tick = 0
  const sentAt = () => new Date(Date.now() + tick++).toISOString()
  return {
    rows,
    optOuts,
    async migrate() {},
    async getSettings() {
      return settings
    },
    async setEnabled(enabled, by) {
      settings = { enabled, updatedBy: by, updatedAt: new Date().toISOString() }
      return settings
    },
    async records(ids) {
      return new Map(
        ids.filter((id) => rows.has(id)).map((id) => {
          const r = rows.get(id)!
          return [id, { orderId: id, status: r.status, attempts: r.attempts }]
        }),
      )
    },
    async recent(limit) {
      return [...rows.values()].reverse().slice(0, limit)
    },
    async sentSince(since) {
      const keys = new Set([...rows.values()].filter((r) => r.status === 'sent' && r.sentAt! >= since).map((r) => `${r.email}|${r.sentAt}`))
      return keys.size
    },
    async emailedSince(emails, since) {
      return new Set([...rows.values()].filter((r) => r.status === 'sent' && r.sentAt! >= since && emails.includes(r.email)).map((r) => r.email))
    },
    async optedOut(emails) {
      return new Set(emails.filter((e) => optOuts.has(e)))
    },
    async addOptOut(email) {
      optOuts.add(email.trim().toLowerCase())
    },
    async claim(group) {
      for (const o of group.orders) {
        const r = rows.get(o.id)
        if (r && !(r.status === 'failed' && r.attempts < MAX_ATTEMPTS)) return false
      }
      for (const o of group.orders) {
        const r = rows.get(o.id)
        rows.set(o.id, {
          orderId: o.id,
          orderName: o.name,
          email: group.email,
          status: 'pending',
          attempts: (r?.attempts ?? 0) + 1,
          error: null,
          deliveredAt: o.deliveredAt,
          sentAt: null,
        })
      }
      return true
    },
    async markSent(ids) {
      const at = sentAt()
      for (const id of ids) {
        const r = rows.get(id)
        if (r) rows.set(id, { ...r, status: 'sent', error: null, sentAt: at })
      }
    },
    async markFailed(ids, error) {
      for (const id of ids) {
        const r = rows.get(id)
        if (r) rows.set(id, { ...r, status: 'failed', error })
      }
    },
  }
}

// ---------- Sending ----------

export type OutgoingEmail = {
  from: string
  to: string
  replyTo: string
  subject: string
  html: string
  text: string
  headers?: Record<string, string>
}

export function createResendSender(apiKey: string, fetchImpl: typeof fetch = fetch) {
  return async function send(email: OutgoingEmail): Promise<void> {
    const res = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: email.from,
        to: [email.to],
        reply_to: email.replyTo,
        subject: email.subject,
        html: email.html,
        text: email.text,
        headers: email.headers,
      }),
    })
    if (!res.ok) {
      const detail = await res.text().catch(() => '')
      throw new Error(`Resend HTTP ${res.status}${detail ? `: ${detail.slice(0, 300)}` : ''}`)
    }
  }
}

export function buildOutgoing(config: ReviewEmailConfig, group: Pick<ReviewEmailGroup, 'email' | 'firstName' | 'products'>): OutgoingEmail {
  const unsub = unsubscribeUrl(config, group.email)
  const { subject, html, text } = renderReviewEmail({
    firstName: group.firstName,
    products: group.products,
    siteOrigin: config.siteOrigin,
    unsubscribeUrl: unsub,
  })
  return {
    from: config.from,
    to: group.email,
    replyTo: config.replyTo,
    subject,
    html,
    text,
    headers: {
      'List-Unsubscribe': `<${unsub}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  }
}

// ---------- The service ----------

export type ReviewEmailRunResult = {
  ran: boolean
  reason?: string
  sent: number
  failed: number
  plan?: Omit<ReviewEmailPlan, 'due'> & { due: number }
}

export function createReviewEmailService(deps: {
  store: ReviewEmailStore
  config: ReviewEmailConfig
  fetchOrders: (since: string) => Promise<DeliveredOrder[]>
  send: (email: OutgoingEmail) => Promise<void>
  now?: () => number
}) {
  const { store, config, send } = deps
  const now = deps.now ?? Date.now
  let running: Promise<ReviewEmailRunResult> | null = null

  async function plan(): Promise<ReviewEmailPlan> {
    const orders = await deps.fetchOrders(config.startAt)
    const emails = [...new Set(orders.map((o) => o.email?.toLowerCase()).filter((e): e is string => Boolean(e)))]
    const t = now()
    const [records, optedOut, recentlyEmailed, sentLast24h] = await Promise.all([
      store.records(orders.map((o) => o.id)),
      store.optedOut(emails),
      store.emailedSince(emails, new Date(t - config.minDaysBetweenPerAddress * 86_400_000).toISOString()),
      store.sentSince(new Date(t - 86_400_000).toISOString()),
    ])
    return planReviewEmails({ orders, records, optedOut, recentlyEmailed, sentLast24h, config, now: t })
  }

  async function runOnce(): Promise<ReviewEmailRunResult> {
    const settings = await store.getSettings()
    if (!settings.enabled) return { ran: false, reason: 'Turned off in the dashboard', sent: 0, failed: 0 }
    const p = await plan()
    let sent = 0
    let failed = 0
    for (const group of p.due) {
      if (!(await store.claim(group))) continue
      const ids = group.orders.map((o) => o.id)
      try {
        await send(buildOutgoing(config, group))
        await store.markSent(ids)
        sent += 1
      } catch (error) {
        failed += 1
        await store.markFailed(ids, error instanceof Error ? error.message : String(error))
      }
    }
    return { ran: true, sent, failed, plan: { ...p, due: p.due.length } }
  }

  return {
    config,
    store,
    plan,
    /** One run at a time; a second call while one is going shares its result. */
    run(): Promise<ReviewEmailRunResult> {
      running ??= runOnce().finally(() => {
        running = null
      })
      return running
    },
    /** A sample to a teammate. Not logged, and never counts as an order's email. */
    async sendTest(to: string, products?: ReviewProduct[]) {
      const sample = products?.length
        ? products
        : (await plan()).due[0]?.products ?? [{ handle: 'retro-roller-grey', title: 'Retro Roller - Grey', imageUrl: null }]
      const email = buildOutgoing(config, { email: to, firstName: null, products: sample })
      await send({ ...email, subject: `[Test] ${email.subject}` })
      return { to, subject: `[Test] ${email.subject}` }
    },
    start(): () => void {
      const tick = () =>
        void this.run()
          .then((r) => {
            if (r.ran && (r.sent || r.failed)) console.log(`Review emails: sent ${r.sent}, failed ${r.failed}`)
          })
          .catch((error) => console.error('Review emails run failed:', error instanceof Error ? error.message : error))
      const first = setTimeout(tick, 2 * 60_000)
      const timer = setInterval(tick, config.intervalMs)
      first.unref?.()
      timer.unref?.()
      return () => {
        clearTimeout(first)
        clearInterval(timer)
      }
    },
  }
}

export type ReviewEmailService = ReturnType<typeof createReviewEmailService>

// ---------- Unsubscribe page ----------

export function unsubscribePage(title: string, body: string, siteOrigin: string): string {
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${esc(title)} · Sunday Rolls Golf</title><meta name="robots" content="noindex" /></head>
<body style="margin:0;background:#f7f3ea;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;color:#1f2a24;">
<main style="max-width:440px;margin:64px auto;padding:32px;background:#fff;border-radius:16px;">
<div style="font-size:13px;letter-spacing:0.08em;text-transform:uppercase;color:#6b7a70;font-weight:600;">Sunday Rolls Golf</div>
<h1 style="margin:16px 0 8px;font-size:22px;">${esc(title)}</h1>
${body}
<p style="margin-top:24px;"><a href="${esc(siteOrigin)}" style="color:#1f4d3a;">Back to sundayrollsgolf.com</a></p>
</main></body></html>`
}
