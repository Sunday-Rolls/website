import { Hono, type Context } from 'hono'
import { cors } from 'hono/cors'
import type { AnalyticsStore } from './analytics/store.js'
import { createDashboardRoutes } from './dashboard/routes.js'
import { createMcpRoutes } from './mcp/routes.js'
import type { Config } from './env.js'
import type { ContactExperimentContext, ContactStore } from './contact-store.js'
import { applyCiRequest, bearerMatches, listStale } from './experiments/ci.js'
import { createConclusionDispatcher } from './experiments/dispatch.js'
import { buildPublicConfig, ingestBeacon } from './experiments/public.js'
import type { ExperimentStore } from './experiments/store.js'
import {
  isVisitorId,
  MAX_BEACON_BYTES,
  parseBeacon,
  parseCiRequest,
  parseExperimentsField,
} from './experiments/validation.js'
import type { ContactPayload } from './mail.js'
import { MERCHANT_WEBHOOK_TOPICS, verifyShopifyWebhook } from './merchant/shopify-webhook.js'
import { createRateLimiter } from './rate-limit.js'
import { isValidHandle, parseReviewBody, REVIEW_LIMITS, type ReviewStore } from './reviews.js'
import { unsubscribePage, verifyUnsubscribe, type ReviewEmailService } from './review-emails.js'

export type AppDeps = {
  config: Pick<Config, 'corsOrigins' | 'requireBrowserOrigin' | 'contactApiKey'> & {
    dashboardSecureCookies?: boolean
    websiteCutoverAt?: string | null
    resendApiKey?: string
    contactToEmail?: string
    /** Bearer for `/experiments/ci*`; blank → those routes answer 503. */
    experimentsCiToken?: string
    /** Conclusion dispatch to GitHub on promote/stop; blank token → off. */
    githubDispatchToken?: string
    githubRepository?: string
  }
  sendContactEmail: (payload: ContactPayload) => Promise<void>
  /** Persists contact form submissions (Postgres). Preferred path on Railway Hobby. */
  contacts?: ContactStore
  /** Omitted when DATABASE_URL is not set; review routes then answer 503. */
  reviews?: ReviewStore
  analytics?: AnalyticsStore
  /** A/B tests (Postgres). Omitted without DATABASE_URL; the /experiments routes then don't exist. */
  experiments?: ExperimentStore
  /** `fetch` for the GitHub conclusion dispatch (tests inject a fake). */
  githubFetch?: typeof fetch
  /**
   * Shopify product/inventory webhooks. Omitted when the Merchant Center sync
   * isn't configured; the route then answers 503.
   */
  shopifyWebhooks?: {
    secret: string
    onProductChange: (topic: string) => void
  }
  /** Review request emails (docs/REVIEW_EMAILS.md). Omitted without Postgres, Shopify or Resend. */
  reviewEmails?: ReviewEmailService
}

export function createApp({
  config,
  sendContactEmail,
  contacts,
  reviews,
  analytics,
  experiments,
  githubFetch,
  shopifyWebhooks,
  reviewEmails,
}: AppDeps) {
  const app = new Hono()
  const checkRateLimit = createRateLimiter()
  const allowlist = new Set(config.corsOrigins)

  function isAllowedOrigin(origin: string | undefined): boolean {
    if (!origin) return false
    return allowlist.has(origin)
  }

  function hasAllowedBrowserOrigin(c: Context): boolean {
    if (!config.requireBrowserOrigin) return true
    const referer = c.req.header('referer')
    const refererOrigin = referer ? safeOrigin(referer) : undefined
    return isAllowedOrigin(c.req.header('origin')) || isAllowedOrigin(refererOrigin)
  }

  app.use(
    '*',
    cors({
      origin: (origin) => (isAllowedOrigin(origin) ? origin : null),
      allowMethods: ['GET', 'POST', 'OPTIONS'],
      allowHeaders: ['Content-Type', 'X-Contact-Key'],
      maxAge: 86400,
    }),
  )

  app.get('/health', (c) => c.json({ ok: true }))

  const experimentsDispatch =
    experiments && config.githubDispatchToken
      ? createConclusionDispatcher({
          token: config.githubDispatchToken,
          repository: config.githubRepository,
          store: experiments,
          fetch: githubFetch,
        })
      : null

  if (analytics) {
    app.route(
      '/dashboard',
      createDashboardRoutes({
        store: analytics,
        checkRateLimit,
        secureCookies: config.dashboardSecureCookies ?? false,
        cutoverAt: config.websiteCutoverAt ?? null,
        reviews,
        contacts,
        sendContactEmail,
        resendApiKey: config.resendApiKey,
        contactToEmail: config.contactToEmail,
        experiments,
        experimentsDispatch,
        reviewEmails,
      }),
    )
    app.get('/dashboard/', (c) => c.redirect('/dashboard', 302))
    // Google Ads connector for Claude (/mcp + OAuth). See docs/GOOGLE_ADS_CONNECTOR.md.
    app.route('/', createMcpRoutes({ store: analytics, checkRateLimit }))
  }

  if (experiments) {
    // Polled by serve-spa every 30 s and by the browser fallback (docs/EXPERIMENTS_CONTRACT.md).
    app.get('/experiments/config', async (c) => {
      try {
        const body = await buildPublicConfig(experiments)
        c.header('Cache-Control', 'public, max-age=30')
        return c.json(body)
      } catch (error) {
        console.error('Failed to load experiments config', error)
        c.header('Cache-Control', 'no-store')
        return c.json({ ok: false, error: 'Experiments unavailable' }, 502)
      }
    })

    // sendBeacon posts text/plain (no CORS preflight), so the body is parsed as JSON whatever the type.
    app.post('/experiments/events', async (c) => {
      if (!hasAllowedBrowserOrigin(c)) {
        return c.json({ ok: false, error: 'Forbidden origin' }, 403)
      }
      const rate = checkRateLimit(`experiment-events:${clientIp(c)}`, { limit: 120 })
      if (!rate.ok) {
        c.header('Retry-After', String(rate.retryAfterSec))
        return c.json({ ok: false, error: 'Too many requests' }, 429)
      }
      const text = await c.req.text()
      if (text.length > MAX_BEACON_BYTES) return c.json({ ok: false, error: 'Payload too large' }, 413)
      let body: unknown
      try {
        body = JSON.parse(text)
      } catch {
        return c.json({ ok: false, error: 'Invalid JSON body' }, 400)
      }
      const parsed = parseBeacon(body)
      if (!parsed.ok) return c.json({ ok: false, error: parsed.error }, 400)
      try {
        const accepted = await ingestBeacon(experiments, parsed.value)
        return c.json({ ok: true, accepted })
      } catch (error) {
        console.error('Failed to store experiment events', error)
        return c.json({ ok: false, error: 'Failed to store events' }, 502)
      }
    })

    // GitHub Actions → contact-api (server to server: bearer token, no browser origin).
    const ciGate = (c: Context): Response | null => {
      const token = config.experimentsCiToken ?? ''
      if (!token) return c.json({ ok: false, error: 'Experiments CI is not configured' }, 503)
      const rate = checkRateLimit(`experiments-ci:${clientIp(c)}`, { limit: 30 })
      if (!rate.ok) {
        c.header('Retry-After', String(rate.retryAfterSec))
        return c.json({ ok: false, error: 'Too many requests' }, 429)
      }
      if (!bearerMatches(c.req.header('authorization'), token)) return c.json({ ok: false, error: 'Unauthorized' }, 401)
      return null
    }

    app.post('/experiments/ci', async (c) => {
      const denied = ciGate(c)
      if (denied) return denied
      const body = await c.req.json().catch(() => undefined)
      if (body === undefined) return c.json({ ok: false, error: 'Invalid JSON body' }, 400)
      const parsed = parseCiRequest(body)
      if (!parsed.ok) return c.json({ ok: false, error: parsed.error }, 400)
      try {
        return c.json({ ok: true, results: await applyCiRequest(experiments, parsed.value) })
      } catch (error) {
        console.error('Experiments CI sync failed', error)
        return c.json({ ok: false, error: 'Failed to sync experiments' }, 502)
      }
    })

    app.get('/experiments/ci/stale', async (c) => {
      const denied = ciGate(c)
      if (denied) return denied
      try {
        return c.json({ ok: true, experiments: await listStale(experiments) })
      } catch (error) {
        console.error('Failed to list stale experiments', error)
        return c.json({ ok: false, error: 'Failed to list experiments' }, 502)
      }
    })
  }

  // Unsubscribe link in review request emails. GET shows a confirm button (so link scanners in
  // mail filters can't unsubscribe anyone); POST unsubscribes, and is also the one-click
  // `List-Unsubscribe-Post` target that Gmail and Apple Mail call directly.
  if (reviewEmails) {
    const { secret, siteOrigin } = reviewEmails.config
    const html = (c: Context, title: string, body: string, status: 200 | 400 = 200) =>
      c.html(unsubscribePage(title, body, siteOrigin), status)
    const invalid = (c: Context) =>
      html(c, 'That link didn’t work', '<p>This unsubscribe link is incomplete. Reply to any of our emails and we’ll take you off the list.</p>', 400)

    app.get('/review-emails/unsubscribe', (c) => {
      const e = c.req.query('e')
      const t = c.req.query('t')
      const email = verifyUnsubscribe(secret, e, t)
      if (!email) return invalid(c)
      const action = `?e=${encodeURIComponent(e!)}&t=${encodeURIComponent(t!)}`
      return html(
        c,
        'Stop review emails?',
        `<p>We’ll stop asking <strong>${email.replace(/[<>&"]/g, '')}</strong> for reviews. Order and shipping emails still come as usual.</p>
<form method="post" action="${action}"><button type="submit" style="margin-top:8px;padding:12px 20px;border:0;border-radius:999px;background:#1f4d3a;color:#fff;font-size:15px;font-weight:600;cursor:pointer;">Unsubscribe</button></form>`,
      )
    })

    app.post('/review-emails/unsubscribe', async (c) => {
      const email = verifyUnsubscribe(secret, c.req.query('e'), c.req.query('t'))
      if (!email) return invalid(c)
      try {
        await reviewEmails.store.addOptOut(email)
      } catch (error) {
        console.error('Review email unsubscribe failed', error)
        return html(c, 'Something went wrong', '<p>Please try again in a minute, or reply to our email and we’ll do it for you.</p>', 400)
      }
      return html(c, 'You’re unsubscribed', '<p>You won’t get any more review emails from us. Thanks for being a Sunday Rolls customer.</p>')
    })
  }

  // Server-to-server from Shopify: no browser origin, authenticated by HMAC instead.
  app.post('/webhooks/shopify', async (c) => {
    if (!shopifyWebhooks) return c.json({ ok: false, error: 'Webhooks not configured' }, 503)
    const raw = await c.req.text()
    if (!verifyShopifyWebhook(raw, c.req.header('x-shopify-hmac-sha256'), shopifyWebhooks.secret)) {
      return c.json({ ok: false, error: 'Invalid signature' }, 401)
    }
    const topic = c.req.header('x-shopify-topic') ?? ''
    if (MERCHANT_WEBHOOK_TOPICS.has(topic)) shopifyWebhooks.onProductChange(topic)
    // Always 200 a verified delivery, or Shopify retries and eventually drops the subscription.
    return c.json({ ok: true })
  })

  app.post('/contact', async (c) => {
    if (!hasAllowedBrowserOrigin(c)) {
      return c.json({ ok: false, error: 'Forbidden origin' }, 403)
    }

    if (config.contactApiKey) {
      const key = c.req.header('x-contact-key')
      if (key !== config.contactApiKey) {
        return c.json({ ok: false, error: 'Unauthorized' }, 401)
      }
    }

    const rate = checkRateLimit(`contact:${clientIp(c)}`)
    if (!rate.ok) {
      c.header('Retry-After', String(rate.retryAfterSec))
      return c.json({ ok: false, error: 'Too many requests' }, 429)
    }

    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ ok: false, error: 'Invalid JSON body' }, 400)
    }

    const parsed = parseContactBody(body)
    if (!parsed.ok) {
      return c.json({ ok: false, error: parsed.error }, 400)
    }

    let emailDelivered = false
    try {
      await sendContactEmail(parsed.value)
      emailDelivered = true
    } catch (error) {
      console.error('Failed to send contact email', error)
    }

    if (contacts) {
      try {
        await contacts.create(parsed.value, emailDelivered, parsed.context)
        return c.json({ ok: true, emailed: emailDelivered })
      } catch (error) {
        console.error('Failed to store contact message', error)
        if (emailDelivered) return c.json({ ok: true, emailed: true })
        return c.json({ ok: false, error: 'Failed to send message' }, 502)
      }
    }

    if (emailDelivered) {
      return c.json({ ok: true, emailed: true })
    }

    return c.json({ ok: false, error: 'Failed to send message' }, 502)
  })

  app.get('/reviews', async (c) => {
    if (!reviews) {
      return c.json({ ok: false, error: 'Reviews are not available' }, 503)
    }

    const handle = c.req.query('handle')
    if (handle !== undefined && handle !== '' && !isValidHandle(handle)) {
      return c.json({ ok: false, error: 'Unknown product' }, 400)
    }

    const rate = checkRateLimit(`reviews-read:${clientIp(c)}`, { limit: 120 })
    if (!rate.ok) {
      c.header('Retry-After', String(rate.retryAfterSec))
      return c.json({ ok: false, error: 'Too many requests' }, 429)
    }

    try {
      const items = handle
        ? await reviews.listByHandle(handle, REVIEW_LIMITS.list)
        : await reviews.listAll(REVIEW_LIMITS.listAll)
      return c.json({ ok: true, reviews: items })
    } catch (error) {
      console.error('Failed to list reviews', error)
      return c.json({ ok: false, error: 'Failed to load reviews' }, 502)
    }
  })

  app.post('/reviews', async (c) => {
    if (!reviews) {
      return c.json({ ok: false, error: 'Reviews are not available' }, 503)
    }

    if (!hasAllowedBrowserOrigin(c)) {
      return c.json({ ok: false, error: 'Forbidden origin' }, 403)
    }

    const rate = checkRateLimit(`reviews-write:${clientIp(c)}`, {
      limit: 3,
      windowMs: 10 * 60_000,
    })
    if (!rate.ok) {
      c.header('Retry-After', String(rate.retryAfterSec))
      return c.json({ ok: false, error: 'Too many requests' }, 429)
    }

    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return c.json({ ok: false, error: 'Invalid JSON body' }, 400)
    }

    const parsed = parseReviewBody(body)
    if (!parsed.ok) {
      return c.json({ ok: false, error: parsed.error }, 400)
    }

    if (parsed.spam) {
      return c.json({ ok: true }, 201)
    }

    try {
      const review = await reviews.create(parsed.value)
      return c.json({ ok: true, review }, 201)
    } catch (error) {
      console.error('Failed to save review', error)
      return c.json({ ok: false, error: 'Failed to save review' }, 502)
    }
  })

  return app
}

export function clientIp(c: Context): string {
  return (
    c.req.header('cf-connecting-ip') ??
    c.req.header('x-forwarded-for')?.split(',')[0]?.trim() ??
    c.req.header('x-real-ip') ??
    'unknown'
  )
}

function safeOrigin(url: string): string | undefined {
  try {
    return new URL(url).origin
  } catch {
    return undefined
  }
}

export function parseContactBody(
  body: unknown,
): { ok: true; value: ContactPayload; context: ContactExperimentContext } | { ok: false; error: string } {
  if (!body || typeof body !== 'object') {
    return { ok: false, error: 'Expected JSON object' }
  }

  const record = body as Record<string, unknown>
  const name = asTrimmedString(record.name)
  const email = asTrimmedString(record.email)
  const subject = asTrimmedString(record.subject)
  const message = asTrimmedString(record.message)

  if (!name || !email || !subject || !message) {
    return { ok: false, error: 'Name, email, subject, and message are required' }
  }

  if (name.length > 200 || subject.length > 200 || email.length > 320) {
    return { ok: false, error: 'Field too long' }
  }

  if (message.length > 5000) {
    return { ok: false, error: 'Message too long' }
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, error: 'Invalid email' }
  }

  // A/B context is stored but never emailed. A malformed value is dropped rather than
  // blocking a customer's message.
  const experiments = parseExperimentsField(record.experiments)
  const context: ContactExperimentContext = {
    visitorId: isVisitorId(record.visitorId) ? record.visitorId : null,
    experiments: experiments.ok ? experiments.value : null,
  }

  return { ok: true, value: { name, email, subject, message }, context }
}

export function asTrimmedString(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed || null
}
