import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Hono, type Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import {
  hashPassword,
  isValidEmail,
  newSessionId,
  normalizeEmail,
  SESSION_COOKIE,
  sessionExpiry,
  verifyPassword,
} from '../analytics/auth.js'
import { buildDataAudit } from '../analytics/data-audit.js'
import { extractDriveFileId, listDriveWorkbooks } from '../analytics/drive.js'
import { buildEtsyView } from '../analytics/etsy-view.js'
import { loadIncomeStatement } from '../analytics/income-statement.js'
import { loadGa4CredentialsFromEnv, syncGa4ToStore } from '../analytics/ga4-sync.js'
import { googleAdsMissingEnv } from '../analytics/google-ads.js'
import { loadAudiencesView, parseGrouping } from '../analytics/audiences.js'
import { buildGoogleAdsView } from '../analytics/google-ads-view.js'
import { loadGscCredentialsFromEnv, syncGscToStore } from '../analytics/gsc-sync.js'
import {
  CSV_TEMPLATES,
  orderFromManualRevenue,
  parseCashCsv,
  parseExpenseCsv,
  parseRevenueCsv,
  type ManualImportKind,
} from '../analytics/manual-import.js'
import {
  applyManualWorkbook,
  buildManualWorkbook,
  parseManualWorkbook,
} from '../analytics/manual-workbook.js'
import { buildOverview, buildPnL, buildRoas } from '../analytics/metrics.js'
import { listDashboardOrders } from '../analytics/orders.js'
import { skuCatalog } from '../analytics/product-groups.js'
import { ebayAuthorizeUrl, exchangeEbayCode, fetchEbayUsername } from '../analytics/ebay.js'
import { exchangeRedditCode, listRedditAdAccounts, redditAuthorizeUrl } from '../analytics/reddit-ads.js'
import { customerOrdersFromSquarespaceCsv } from '../analytics/squarespace-orders.js'
import { rangeForCustom, rangeForPeriod, storeDateOf, storeDay } from '../analytics/period.js'
import {
  buildAttention,
  buildFunnelView,
  buildHealth,
  buildMarketingView,
  buildMer,
  buildOrdersView,
  buildPace,
  buildProductsView,
} from '../analytics/views.js'
import { loadMerchantScheduleFromEnv } from '../merchant/merchant-scheduler.js'
import { loadMerchantConfigFromEnv } from '../merchant/merchant-sync.js'
import { seedDemoStore } from '../analytics/seed.js'
import {
  INVENTORY_ETSY_KEY,
  INVENTORY_SHEET_KEY,
  INVENTORY_SHOPIFY_KEY,
  buildInventoryView,
  type EtsyInventory,
  type SheetInventory,
  type ShopifyInventory,
} from '../analytics/inventory.js'
import { syncSalesTrackerFromBuffer, syncSalesTrackerFromDrive } from '../analytics/sales-tracker-sync.js'
import { loadShopifyCredentialsFromEnv, syncShopifyToStore } from '../analytics/shopify-sync.js'
import {
  AUTO_SYNC_SOURCES,
  createAutoSync,
  defaultAutoSyncSources,
  isAutoSyncSource,
  type AutoSyncSource,
  type AutoSyncSourceDef,
} from './auto-sync.js'
import { pingShopifyShop } from '../analytics/shopify.js'
import type { AnalyticsStore } from '../analytics/store.js'
import type { PeriodKey, PublicUser } from '../analytics/types.js'
import type { ContactStore } from '../contact-store.js'
import type { ContactPayload } from '../mail.js'
import type { ReviewStore } from '../reviews.js'
import { createExperimentDashboardRoutes } from '../experiments/dashboard-routes.js'
import type { ConclusionDispatcher } from '../experiments/dispatch.js'
import type { ExperimentStore } from '../experiments/store.js'
import { isWorkflowName, runWorkflow } from './workflows.js'
import type { ReviewEmailService } from '../review-emails.js'
import { clientIp } from '../app.js'
import type { RateLimiter } from '../rate-limit.js'
import {
  buildReviewQrPdf,
  loadReviewQrProducts,
  parseReviewQrTarget,
  REVIEW_QR_SITE_TARGETS,
} from '../review-qr-pdf.js'

const UI_DIR = join(dirname(fileURLToPath(import.meta.url)), 'ui')
const requireFromHere = createRequire(import.meta.url)

export type DashboardDeps = {
  store: AnalyticsStore
  checkRateLimit: RateLimiter
  /** When true, cookie Secure flag is set. */
  secureCookies: boolean
  cutoverAt: string | null
  reviews?: ReviewStore
  contacts?: ContactStore
  sendContactEmail?: (payload: ContactPayload) => Promise<void>
  resendApiKey?: string
  contactToEmail?: string
  /** Override the on-open sync sources (tests). Defaults read credentials from env. */
  autoSyncSources?: Record<AutoSyncSource, AutoSyncSourceDef>
  /** A/B tests. Omitted without Postgres; /api/experiments then answers 503. */
  experiments?: ExperimentStore
  /** GitHub `repository_dispatch` when an experiment is promoted or stopped. */
  experimentsDispatch?: ConclusionDispatcher | null
  /** Review request emails. Omitted without Postgres, Shopify or Resend; /api/review-emails then says what's missing. */
  reviewEmails?: ReviewEmailService
}

export function createDashboardRoutes(deps: DashboardDeps) {
  const app = new Hono()
  const { store, checkRateLimit, secureCookies } = deps
  const syncSources = () =>
    deps.autoSyncSources ?? defaultAutoSyncSources(process.env, { experiments: deps.experiments })
  const autoSync = createAutoSync(store, syncSources())

  app.use('*', async (c, next) => {
    const path = c.req.path
    if (!path.includes('/api/') || /\/api\/(login|logout|me)$/.test(path)) return next()
    // Experiments: any signed-in dashboard user, not only admins (owner decision, AB_TESTING_PLAN §12).
    // The sub-router checks the session itself.
    if (/\/api\/experiments(\/|$)/.test(path)) return next()
    const gate = await requireAdmin(c, store)
    if (gate instanceof Response) return gate
    return next()
  })

  if (deps.experiments) {
    app.route(
      '/api/experiments',
      createExperimentDashboardRoutes({
        experiments: deps.experiments,
        currentUser: (c) => currentUser(c, store),
        dispatch: deps.experimentsDispatch,
      }),
    )
  } else {
    const unavailable = async (c: Context) => {
      if (!(await currentUser(c, store))) return c.json({ ok: false, error: 'Unauthorized' }, 401)
      return c.json({ ok: false, error: 'Experiments need Postgres (DATABASE_URL)' }, 503)
    }
    app.all('/api/experiments', unavailable)
    app.all('/api/experiments/*', unavailable)
  }

  app.get('/', async (c) => file(c, 'index.html', 'text/html; charset=utf-8'))
  app.get('/styles.css', async (c) => file(c, 'styles.css', 'text/css; charset=utf-8'))
  app.get('/app.js', async (c) => file(c, 'app.js', 'text/javascript; charset=utf-8'))
  app.get('/logo.svg', async (c) => file(c, 'logo.svg', 'image/svg+xml'))
  app.get('/mark.svg', async (c) => file(c, 'mark.svg', 'image/svg+xml'))
  app.get('/favicon.svg', async (c) => file(c, 'favicon.svg', 'image/svg+xml'))
  app.get('/favicon.png', async (c) => file(c, 'favicon.png', 'image/png'))
  // ES modules for the shell (lib/) and one module per page (pages/). Names are restricted to kebab-case .js.
  for (const dir of ['lib', 'pages'] as const) {
    app.get(`/${dir}/:name`, async (c) => {
      const name = c.req.param('name')
      if (!/^[a-z0-9-]+\.js$/.test(name)) return c.text('Not found', 404)
      return file(c, `${dir}/${name}`, 'text/javascript; charset=utf-8')
    })
  }
  app.get('/vendor/apexcharts.js', async (c) => {
    try {
      const body = await readFile(requireFromHere.resolve('apexcharts/dist/apexcharts.min.js'))
      return c.body(body, 200, {
        'Content-Type': 'text/javascript; charset=utf-8',
        'Cache-Control': 'public, max-age=86400',
      })
    } catch {
      return c.text('Not found', 404)
    }
  })

  app.get('/api/me', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    return c.json({ ok: true, user })
  })

  app.post('/api/login', async (c) => {
    const rate = checkRateLimit(`dashboard-login:${clientIp(c)}`, { limit: 10, windowMs: 15 * 60_000 })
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
    const record = body && typeof body === 'object' ? (body as Record<string, unknown>) : {}
    const email = typeof record.email === 'string' ? normalizeEmail(record.email) : ''
    const password = typeof record.password === 'string' ? record.password : ''
    if (!isValidEmail(email) || !password) {
      return c.json({ ok: false, error: 'Email and password are required' }, 400)
    }

    const user = await store.getUserByEmail(email)
    if (!user || !(await verifyPassword(password, user.passwordHash))) {
      return c.json({ ok: false, error: 'Invalid email or password' }, 401)
    }
    if (!user.isAdmin) {
      return c.json({ ok: false, error: 'Admin access required' }, 403)
    }

    const sessionId = newSessionId()
    await store.createSession({
      id: sessionId,
      userId: user.id,
      expiresAt: sessionExpiry().toISOString(),
    })
    setCookie(c, SESSION_COOKIE, sessionId, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: secureCookies,
      path: '/dashboard',
      maxAge: 14 * 24 * 60 * 60,
    })
    return c.json({ ok: true, user: publicUser(user) })
  })

  app.post('/api/logout', async (c) => {
    const sessionId = getCookie(c, SESSION_COOKIE)
    if (sessionId) await store.deleteSession(sessionId)
    deleteCookie(c, SESSION_COOKIE, { path: '/dashboard' })
    return c.json({ ok: true })
  })

  app.get('/api/overview', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)

    let range
    try {
      range = resolveRange(c.req.query('period'), c.req.query('start'), c.req.query('end'), c.req.query('asOf'))
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : 'Invalid date range' }, 400)
    }
    const [orders, traffic, keywords, productViews, abandoned, adSpend, syncs, cashForecast] = await Promise.all([
      listDashboardOrders(store),
      store.listTraffic(),
      store.listKeywords(),
      store.listProductViews(),
      store.getAbandoned(range.start, range.end),
      store.listAdSpend(),
      store.latestSyncs(),
      store.listCashForecast(),
    ])
    const today = storeDateOf(new Date())
    return c.json({
      ok: true,
      data: {
        ...buildOverview({ range, orders, traffic, keywords, abandoned, productViews }),
        mer: buildMer({ range, orders, adSpend }),
        // Pace is about the month containing the range end, never a future day.
        pace: buildPace({ orders, asOf: range.end < today ? range.end : today }),
        attention: buildAttention({ abandoned, syncs, cashForecast, today }),
      },
    })
  })

  app.get('/api/orders', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    const range = rangeOrError(c)
    if (range instanceof Response) return range
    const orders = await listDashboardOrders(store)
    return c.json({ ok: true, data: buildOrdersView({ range, orders, channel: c.req.query('channel') }) })
  })

  app.get('/api/products', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    const range = rangeOrError(c)
    if (range instanceof Response) return range
    const [orders, productViews, shopify] = await Promise.all([
      listDashboardOrders(store),
      store.listProductViews(),
      store.getIntegrationState(INVENTORY_SHOPIFY_KEY).catch(() => null),
    ])
    const catalog = skuCatalog(shopify as Partial<ShopifyInventory> | null)
    return c.json({ ok: true, data: buildProductsView({ range, orders, productViews, catalog }) })
  })

  app.get('/api/etsy', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    const range = rangeOrError(c)
    if (range instanceof Response) return range
    const [orders, customerOrders, receipts, fees, listings, reviews, shopDaily, syncs] = await Promise.all([
      listDashboardOrders(store),
      store.listCustomerOrders(),
      store.listEtsyReceipts(),
      store.listEtsyFeesDaily(),
      store.listEtsyListings(),
      store.listEtsyReviews(),
      store.listEtsyShopDaily(),
      store.latestSyncs(),
    ])
    // Same credential check as the Etsy auto-sync and /api/health.
    const connected = (deps.autoSyncSources ?? defaultAutoSyncSources()).etsy.missing() === null
    return c.json({
      ok: true,
      data: buildEtsyView({ range, orders, customerOrders, receipts, fees, listings, reviews, shopDaily, syncs, connected }),
    })
  })

  // Inventory isn't range-based: it's on hand right now.
  app.get('/api/inventory', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    const [orders, sheet, etsy, shopify] = await Promise.all([
      listDashboardOrders(store),
      store.getIntegrationState(INVENTORY_SHEET_KEY),
      store.getIntegrationState(INVENTORY_ETSY_KEY),
      store.getIntegrationState(INVENTORY_SHOPIFY_KEY),
    ])
    const fileId = extractDriveFileId(process.env.SALES_TRACKER_DRIVE_FILE_ID?.trim() || '')
    return c.json({
      ok: true,
      data: {
        ...buildInventoryView({
          orders,
          sheet: sheet as SheetInventory | null,
          etsy: etsy as EtsyInventory | null,
          shopify: shopify as ShopifyInventory | null,
        }),
        sheetUrl: fileId ? `https://docs.google.com/spreadsheets/d/${fileId}/edit` : null,
      },
    })
  })

  app.get('/api/marketing', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    const range = rangeOrError(c)
    if (range instanceof Response) return range
    const [orders, adSpend, traffic, keywords, customerOrders] = await Promise.all([
      listDashboardOrders(store),
      store.listAdSpend(),
      store.listTraffic(),
      store.listKeywords(),
      store.listCustomerOrders(),
    ])
    return c.json({ ok: true, data: buildMarketingView({ range, orders, adSpend, traffic, keywords, customerOrders }) })
  })

  app.get('/api/google-ads', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    const range = rangeOrError(c)
    if (range instanceof Response) return range
    const [daily, searchTerms] = await Promise.all([store.listGoogleAdsDaily(), store.listGoogleAdsSearchTerms()])
    return c.json({
      ok: true,
      data: buildGoogleAdsView({ range, daily, searchTerms, connected: !googleAdsMissingEnv() }),
    })
  })

  app.get('/api/audiences', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    const range = rangeOrError(c)
    if (range instanceof Response) return range
    const ga4 = loadGa4CredentialsFromEnv()
    if (!ga4) return c.json({ ok: true, data: { live: false, reason: 'GA4 isn’t connected (GOOGLE_SERVICE_ACCOUNT_JSON / GA4_PROPERTY_RESOURCE).' } })
    try {
      const data = await loadAudiencesView({
        range,
        ga4,
        group: parseGrouping(c.req.query('group')),
        fresh: c.req.query('fresh') === '1',
      })
      return c.json({ ok: true, data })
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : 'Could not read GA4' }, 502)
    }
  })

  app.get('/api/funnel', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    const range = rangeOrError(c)
    if (range instanceof Response) return range
    const [orders, traffic, abandoned, customerOrders] = await Promise.all([
      listDashboardOrders(store),
      store.listTraffic(),
      store.getAbandoned(range.start, range.end),
      store.listCustomerOrders(),
    ])
    return c.json({ ok: true, data: buildFunnelView({ range, orders, traffic, abandoned, customerOrders }) })
  })

  app.get('/api/health', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    const defs = syncSources()
    const merchantInterval = loadMerchantScheduleFromEnv().intervalMs
    const sources = [
      ...AUTO_SYNC_SOURCES.map((source) => ({
        source,
        label: AUTO_SYNC_LABELS[source],
        missing: defs[source].missing(),
        freshMs: defs[source].freshMs,
      })),
      {
        source: 'merchant',
        label: 'Google Merchant Center',
        missing: merchantMissing(),
        freshMs: merchantInterval > 0 ? merchantInterval : null,
        // merchant-scheduler.ts records its runs as 'merchant-center'.
        syncSource: 'merchant-center',
      },
    ]
    return c.json({ ok: true, data: buildHealth(sources, await store.latestSyncs()) })
  })

  app.get('/api/pnl', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)

    const year = Number(c.req.query('year') ?? new Date().getUTCFullYear())
    const month = c.req.query('month') || null
    const [orders, expenses, cashForecast] = await Promise.all([
      listDashboardOrders(store),
      store.listExpenses(),
      store.listCashForecast(),
    ])
    return c.json({
      ok: true,
      data: buildPnL({ year, month, orders, expenses, cashForecast, today: storeDateOf(new Date()) }),
    })
  })

  app.get('/api/income-statement', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    try {
      return c.json({ ok: true, data: await loadIncomeStatement() })
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : 'Could not read the Reports sheet' }, 502)
    }
  })

  app.get('/api/roas', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    let range
    try {
      range = resolveRange(
        c.req.query('period') ?? '30d',
        c.req.query('start'),
        c.req.query('end'),
        c.req.query('asOf'),
      )
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : 'Invalid date range' }, 400)
    }
    const [orders, adSpend, traffic] = await Promise.all([listDashboardOrders(store), store.listAdSpend(), store.listTraffic()])
    return c.json({ ok: true, data: { range, platforms: buildRoas({ range, orders, adSpend, traffic }) } })
  })

  app.get('/api/sync-status', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    return c.json({ ok: true, data: await store.latestSyncs(), cutoverAt: deps.cutoverAt })
  })

  /** Wipe all analytics metrics (keeps login users). Then re-sync live sources as needed. */
  app.post('/api/reset-analytics', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    await store.clearAnalyticsData()
    return c.json({ ok: true, message: 'Cleared orders, traffic, ads, expenses, cash, sync history' })
  })

  app.get('/api/data-audit', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    return c.json({ ok: true, data: await buildDataAudit(store) })
  })

  /** Dev/demo helper — disabled unless ANALYTICS_ALLOW_DEMO_SEED=true */
  app.post('/api/seed-demo', async (c) => {
    if (process.env.ANALYTICS_ALLOW_DEMO_SEED !== 'true') {
      return c.json({ ok: false, error: 'Demo seed disabled' }, 403)
    }
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    await seedDemoStore(store)
    return c.json({ ok: true })
  })

  /** Pull live GA4 traffic / product pageviews / Google Ads cost into Postgres. */
  app.post('/api/sync-ga4', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    const creds = loadGa4CredentialsFromEnv()
    if (!creds) {
      return c.json(
        {
          ok: false,
          error: 'GA4 not configured (need GOOGLE_SERVICE_ACCOUNT_JSON + GA4_PROPERTY_RESOURCE)',
        },
        503,
      )
    }
    const body = await c.req.json().catch(() => ({} as Record<string, unknown>))
    const days = Math.max(
      1,
      Math.min(Number(body.days ?? c.req.query('days') ?? 90) || 90, 365),
    )
    try {
      const result = await syncGa4ToStore(store, creds, { days })
      let gsc: Awaited<ReturnType<typeof syncGscToStore>> | null = null
      const gscCreds = loadGscCredentialsFromEnv()
      if (gscCreds) {
        try {
          gsc = await syncGscToStore(store, gscCreds, { days })
        } catch (error) {
          console.error('Search Console sync failed:', error instanceof Error ? error.message : error)
        }
      }
      return c.json({ ok: true, data: { ...result, searchConsole: gsc } })
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : 'GA4 sync failed' }, 502)
    }
  })

  app.post('/api/sync/search-console', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    const creds = loadGscCredentialsFromEnv()
    if (!creds) {
      return c.json({ ok: false, error: 'GOOGLE_SERVICE_ACCOUNT_JSON / SEARCH_CONSOLE_SITE_URL missing' }, 503)
    }
    const body = await c.req.json().catch(() => ({} as Record<string, unknown>))
    const days = Math.max(1, Math.min(Number(body.days ?? 90) || 90, 365))
    try {
      const result = await syncGscToStore(store, creds, { days })
      return c.json({ ok: true, data: result })
    } catch (error) {
      return c.json(
        { ok: false, error: error instanceof Error ? error.message : 'Search Console sync failed' },
        502,
      )
    }
  })

  app.get('/api/drive/files', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    const sa = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim()
    if (!sa) {
      return c.json({ ok: false, error: 'GOOGLE_SERVICE_ACCOUNT_JSON not configured' }, 503)
    }
    const folderId = (c.req.query('folderId') || process.env.SALES_TRACKER_DRIVE_FOLDER_ID || '').trim() || null
    const defaultFileId = (process.env.SALES_TRACKER_DRIVE_FILE_ID || '').trim() || null
    try {
      const files = await listDriveWorkbooks(sa, { folderId })
      return c.json({
        ok: true,
        data: {
          files,
          defaultFileId,
          folderId,
        },
      })
    } catch (error) {
      return c.json(
        { ok: false, error: error instanceof Error ? error.message : 'Drive list failed' },
        502,
      )
    }
  })

  app.post('/api/sync/sales-tracker', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    const sa = process.env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim()
    if (!sa) {
      return c.json({ ok: false, error: 'GOOGLE_SERVICE_ACCOUNT_JSON not configured' }, 503)
    }
    const body = await c.req.json().catch(() => ({} as Record<string, unknown>))
    const rawId = String(body.fileId || body.fileUrl || process.env.SALES_TRACKER_DRIVE_FILE_ID || '').trim()
    const fileId = extractDriveFileId(rawId)
    if (!fileId) {
      return c.json({ ok: false, error: 'Provide a Drive file id or spreadsheet URL' }, 400)
    }
    const start = typeof body.start === 'string' && body.start ? body.start : null
    const end = typeof body.end === 'string' && body.end ? body.end : null
    if (start && end && end < start) {
      return c.json({ ok: false, error: 'End date must be on or after start date' }, 400)
    }
    try {
      const result = await syncSalesTrackerFromDrive(store, sa, fileId, {
        start,
        end,
        replaceAll: body.replaceAll === true,
        includeCash: body.includeCash !== false,
        skipShopifyChannel: body.includeShopify !== true,
      })
      return c.json({ ok: true, data: result })
    } catch (error) {
      return c.json(
        { ok: false, error: error instanceof Error ? error.message : 'Sales Tracker sync failed' },
        502,
      )
    }
  })

  app.post('/api/sync/shopify', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    const creds = loadShopifyCredentialsFromEnv()
    if (!creds) {
      return c.json(
        {
          ok: false,
          error: 'Shopify not configured (need SHOPIFY_SHOP + SHOPIFY_CLIENT_ID + SHOPIFY_CLIENT_SECRET)',
        },
        503,
      )
    }
    const body = await c.req.json().catch(() => ({} as Record<string, unknown>))
    const start = typeof body.start === 'string' && body.start ? body.start : null
    const end = typeof body.end === 'string' && body.end ? body.end : null
    if (start && end && end < start) {
      return c.json({ ok: false, error: 'End date must be on or after start date' }, 400)
    }
    try {
      const result = await syncShopifyToStore(store, creds, { start, end, experiments: deps.experiments })
      return c.json({ ok: true, data: result })
    } catch (error) {
      return c.json(
        { ok: false, error: error instanceof Error ? error.message : 'Shopify sync failed' },
        502,
      )
    }
  })

  /** One source of the sync the dashboard runs on open/login (see auto-sync.ts). */
  // One-time Reddit Ads sign-in (docs/REDDIT_ADS_SYNC.md). Admin-only like every /api/ route.
  // Shows the refresh token once so an admin can paste it into Railway; nothing is stored.
  app.get('/api/reddit/connect', async (c) => {
    const clientId = process.env.REDDIT_ADS_CLIENT_ID?.trim()
    if (!clientId || !process.env.REDDIT_ADS_CLIENT_SECRET?.trim()) {
      return c.html(redditPage('Reddit Ads: add the app first', '<p>Set <code>REDDIT_ADS_CLIENT_ID</code> and <code>REDDIT_ADS_CLIENT_SECRET</code> in Railway (contact-api → Variables), wait for the deploy, then open this page again.</p>'), 400)
    }
    const state = randomUUID()
    setCookie(c, REDDIT_STATE_COOKIE, state, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: secureCookies,
      path: '/dashboard/api/reddit',
      maxAge: 10 * 60,
    })
    return c.redirect(redditAuthorizeUrl(clientId, redditRedirectUri(c), state), 302)
  })

  app.get('/api/reddit/callback', async (c) => {
    const expected = getCookie(c, REDDIT_STATE_COOKIE)
    deleteCookie(c, REDDIT_STATE_COOKIE, { path: '/dashboard/api/reddit' })
    const error = c.req.query('error')
    if (error) return c.html(redditPage('Reddit sign-in was cancelled', `<p>Reddit said: <code>${escapeHtml(error)}</code>. <a href="connect">Try again</a>.</p>`), 400)
    const code = c.req.query('code')
    if (!code || !expected || c.req.query('state') !== expected) {
      return c.html(redditPage('Reddit sign-in expired', '<p>The sign-in link is too old or was opened in another browser. <a href="connect">Start again</a>.</p>'), 400)
    }
    try {
      const clientId = process.env.REDDIT_ADS_CLIENT_ID!.trim()
      const clientSecret = process.env.REDDIT_ADS_CLIENT_SECRET!.trim()
      const tokens = await exchangeRedditCode(clientId, clientSecret, code, redditRedirectUri(c))
      const accounts = await listRedditAdAccounts(tokens.accessToken).catch(() => [])
      const accountList = accounts.length
        ? `<p>Ad accounts this Reddit login can see:</p><ul>${accounts
            .map((a) => `<li><code>${escapeHtml(a.id)}</code> ${escapeHtml(a.name)}${a.business ? ` (${escapeHtml(a.business)})` : ''}</li>`)
            .join('')}</ul>`
        : '<p>Copy the ad account ID from Reddit Ads Manager (top-left account menu, starts with <code>a2_</code> or <code>t2_</code>).</p>'
      const scopes = tokens.scope.split(/[\s,]+/)
      const editNote = scopes.includes('adsedit')
        ? '<p>This sign-in includes edit access, so the Claude connector can change ads after you approve each change.</p>'
        : '<p><strong>Reddit didn’t grant edit access</strong> (<code>adsedit</code>), so the Claude connector can only read. Spend sync still works.</p>'
      return c.html(
        redditPage(
          'Reddit Ads connected',
          `${editNote}<p>Paste this into Railway → contact-api → Variables as <code>REDDIT_ADS_REFRESH_TOKEN</code>. It is shown only once and isn't saved anywhere; don't paste it into chat.</p>
<pre>${escapeHtml(tokens.refreshToken)}</pre>
${accountList}
<p>Set <code>REDDIT_ADS_ACCOUNT_ID</code> to the account Sunday Rolls advertises from, let Railway redeploy, then reopen the dashboard. Reddit Ads appears in the sync bar.</p>`,
        ),
      )
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Reddit sign-in failed'
      return c.html(redditPage('Reddit sign-in failed', `<p>${escapeHtml(message)}</p><p><a href="connect">Try again</a>.</p>`), 502)
    }
  })

  // One-time eBay seller sign-in (docs/EBAY_SYNC.md). Admin-only like every /api/ route.
  // The RuName's "auth accepted URL" on developer.ebay.com must point at /dashboard/api/ebay/callback.
  // Shows the refresh token once so an admin can paste it into Railway; nothing is stored.
  app.get('/api/ebay/connect', async (c) => {
    const clientId = process.env.EBAY_CLIENT_ID?.trim()
    const ruName = process.env.EBAY_RUNAME?.trim()
    if (!clientId || !process.env.EBAY_CLIENT_SECRET?.trim() || !ruName) {
      return c.html(redditPage('eBay: add the keys first', '<p>Set <code>EBAY_CLIENT_ID</code>, <code>EBAY_CLIENT_SECRET</code> and <code>EBAY_RUNAME</code> in Railway (contact-api → Variables), wait for the deploy, then open this page again.</p>'), 400)
    }
    const state = randomUUID()
    setCookie(c, EBAY_STATE_COOKIE, state, {
      httpOnly: true,
      sameSite: 'Lax',
      secure: secureCookies,
      path: '/dashboard/api/ebay',
      maxAge: 10 * 60,
    })
    return c.redirect(ebayAuthorizeUrl(clientId, ruName, state), 302)
  })

  app.get('/api/ebay/callback', async (c) => {
    const expected = getCookie(c, EBAY_STATE_COOKIE)
    deleteCookie(c, EBAY_STATE_COOKIE, { path: '/dashboard/api/ebay' })
    const code = c.req.query('code')
    if (!code) {
      const said = c.req.query('error_description') || c.req.query('error') || 'no code'
      return c.html(redditPage('eBay sign-in was cancelled', `<p>eBay said: <code>${escapeHtml(said)}</code>. <a href="connect">Try again</a>.</p>`), 400)
    }
    if (!expected || c.req.query('state') !== expected) {
      return c.html(redditPage('eBay sign-in expired', '<p>The sign-in link is too old or was opened in another browser. <a href="connect">Start again</a>.</p>'), 400)
    }
    try {
      const clientId = process.env.EBAY_CLIENT_ID!.trim()
      const clientSecret = process.env.EBAY_CLIENT_SECRET!.trim()
      const ruName = process.env.EBAY_RUNAME!.trim()
      const tokens = await exchangeEbayCode(clientId, clientSecret, code, ruName)
      const username = await fetchEbayUsername(tokens.accessToken).catch(() => null)
      const months = tokens.refreshExpiresInSec ? Math.round(tokens.refreshExpiresInSec / (30 * 86_400)) : null
      return c.html(
        redditPage(
          'eBay connected',
          `<p>Signed in as eBay user <strong>${escapeHtml(username ?? 'unknown')}</strong>. If that isn't the Sunday Rolls seller account, sign out of eBay and <a href="connect">start again</a>.</p>
<p>Paste this into Railway → contact-api → Variables as <code>EBAY_REFRESH_TOKEN</code>${months ? ` (good for about ${months} months)` : ''}. It is shown only once and isn't saved anywhere; don't paste it into chat.</p>
<pre>${escapeHtml(tokens.refreshToken)}</pre>
<p>Let Railway redeploy, then reopen the dashboard. eBay appears under Tools → Connections.</p>`,
        ),
      )
    } catch (err) {
      const message = err instanceof Error ? err.message : 'eBay sign-in failed'
      return c.html(redditPage('eBay sign-in failed', `<p>${escapeHtml(message)}</p><p><a href="connect">Try again</a>.</p>`), 502)
    }
  })

  app.post('/api/sync/auto/:source', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    const source = c.req.param('source')
    if (!isAutoSyncSource(source)) return c.json({ ok: false, error: `Unknown source: ${source}` }, 404)
    try {
      const force = ['1', 'true'].includes(c.req.query('force') ?? '')
      return c.json({ ok: true, data: await autoSync(source, { force }) })
    } catch (error) {
      return c.json({ ok: false, error: error instanceof Error ? error.message : `${source} sync failed` }, 502)
    }
  })

  app.get('/api/shopify/status', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    const creds = loadShopifyCredentialsFromEnv()
    if (!creds) return c.json({ ok: true, data: { configured: false } })
    try {
      const shop = await pingShopifyShop(creds)
      return c.json({ ok: true, data: { configured: true, shop } })
    } catch (error) {
      return c.json({
        ok: true,
        data: {
          configured: true,
          error: error instanceof Error ? error.message : 'Shopify ping failed',
        },
      })
    }
  })

  app.post('/api/sync/sales-tracker/upload', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    const body = await c.req.parseBody()
    const file = body.file
    if (!file || typeof file === 'string') {
      return c.json({ ok: false, error: 'Upload an .xlsx file as field "file"' }, 400)
    }
    const start = typeof body.start === 'string' && body.start ? body.start : null
    const end = typeof body.end === 'string' && body.end ? body.end : null
    if (start && end && end < start) {
      return c.json({ ok: false, error: 'End date must be on or after start date' }, 400)
    }
    try {
      const ab = await file.arrayBuffer()
      const result = await syncSalesTrackerFromBuffer(store, Buffer.from(ab), file.name || 'upload.xlsx', {
        start,
        end,
        replaceAll: body.replaceAll === 'true',
        includeCash: body.includeCash !== 'false',
        skipShopifyChannel: body.includeShopify !== 'true',
      })
      return c.json({ ok: true, data: result })
    } catch (error) {
      return c.json(
        { ok: false, error: error instanceof Error ? error.message : 'Upload import failed' },
        502,
      )
    }
  })

  app.get('/api/import/templates/:kind', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    const kind = c.req.param('kind') as ManualImportKind
    const tpl = CSV_TEMPLATES[kind]
    if (!tpl) return c.json({ ok: false, error: 'Unknown template (revenue|expenses|cash)' }, 404)
    return new Response(tpl.body, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${tpl.filename}"`,
        'Cache-Control': 'no-store',
      },
    })
  })

  /** Full editable workbook: Revenue + Expenses + Cash (Shopify excluded — live sync). */
  app.get('/api/workbook', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    try {
      const xlsx = await buildManualWorkbook(store)
      const stamp = new Date().toISOString().slice(0, 10)
      return new Response(new Uint8Array(xlsx), {
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': `attachment; filename="sunday-rolls-dashboard-${stamp}.xlsx"`,
          'Cache-Control': 'no-store',
        },
      })
    } catch (error) {
      console.error('Workbook export failed', error)
      return c.json({ ok: false, error: 'Failed to build workbook' }, 502)
    }
  })

  app.post('/api/workbook', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)

    const sync = await store.startSync('manual-workbook')
    try {
      const body = await c.req.parseBody()
      const file = body.file
      if (!file || typeof file === 'string') {
        await store.finishSync(sync.id, 'error', 'Expected .xlsx file', 0)
        return c.json({ ok: false, error: 'Upload an .xlsx workbook file' }, 400)
      }
      const buffer = Buffer.from(await file.arrayBuffer())
      const parsed = await parseManualWorkbook(buffer)
      const result = await applyManualWorkbook(store, parsed)
      const rows =
        result.upsertedOrders + result.expenses + result.cash
      await store.finishSync(
        sync.id,
        'ok',
        `Workbook applied: ${result.upsertedOrders} revenue rows, ${result.expenses} expenses, ${result.cash} cash months` +
          (result.warnings.length ? ` (${result.warnings.length} warnings)` : ''),
        rows,
      )
      return c.json({ ok: true, data: result })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Workbook import failed'
      await store.finishSync(sync.id, 'error', message, 0)
      return c.json({ ok: false, error: message }, 502)
    }
  })

  app.get('/api/review-qrs', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    const target = parseReviewQrTarget(c.req.query('target'))
    const site = REVIEW_QR_SITE_TARGETS[target]
    const { products, source } = await loadReviewQrProducts()
    return c.json({
      ok: true,
      data: {
        target,
        label: site.label,
        siteUrl: site.url,
        count: products.length,
        source,
        downloadPath: `/dashboard/api/review-qrs.pdf?target=${target}`,
      },
    })
  })

  app.get('/api/review-qrs.pdf', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)

    const target = parseReviewQrTarget(c.req.query('target'))
    try {
      const { pdf } = await buildReviewQrPdf(target)
      const filename =
        target === 'live'
          ? 'sunday-rolls-review-qrs-live.pdf'
          : 'sunday-rolls-review-qrs-pages.pdf'
      return new Response(new Uint8Array(pdf), {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'Cache-Control': 'no-store',
        },
      })
    } catch (error) {
      console.error('Failed to build review QR PDF', error)
      return c.json({ ok: false, error: 'Failed to build QR PDF' }, 502)
    }
  })

  // ---------- Review request emails (docs/REVIEW_EMAILS.md) ----------

  app.get('/api/review-emails', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    const svc = deps.reviewEmails
    if (!svc) {
      return c.json({
        ok: true,
        data: { available: false, reason: reviewEmailsMissing() },
      })
    }
    const settings = await svc.store.getSettings()
    const recent = await svc.store.recent(25)
    const sentLast24h = await svc.store.sentSince(new Date(Date.now() - 86_400_000).toISOString())
    let plan: Awaited<ReturnType<typeof svc.plan>> | null = null
    let planError: string | null = null
    try {
      plan = await svc.plan()
    } catch (error) {
      planError = error instanceof Error ? error.message : 'Couldn’t read Shopify orders'
    }
    return c.json({
      ok: true,
      data: {
        available: true,
        enabled: settings.enabled,
        updatedBy: settings.updatedBy,
        updatedAt: settings.updatedAt,
        from: svc.config.from,
        delayDays: svc.config.delayDays,
        dailyLimit: svc.config.dailyLimit,
        sentLast24h,
        recent,
        planError,
        plan: plan && {
          due: plan.due.map((g) => ({
            email: g.email,
            orders: g.orders.map((o) => o.name),
            products: g.products.map((p) => p.title),
          })),
          waiting: plan.waiting,
          upcoming: plan.upcoming.slice(0, 25),
          upcomingCount: plan.upcoming.length,
          alreadySent: plan.alreadySent,
          skipped: plan.skipped,
        },
      },
    })
  })

  app.post('/api/review-emails/enabled', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    if (!deps.reviewEmails) return c.json({ ok: false, error: reviewEmailsMissing() }, 503)
    const body = (await c.req.json().catch(() => ({}))) as { enabled?: unknown }
    if (typeof body.enabled !== 'boolean') return c.json({ ok: false, error: 'enabled must be true or false' }, 400)
    const settings = await deps.reviewEmails.store.setEnabled(body.enabled, user.email)
    if (settings.enabled) void deps.reviewEmails.run().catch((error) => console.error('Review emails run failed', error))
    return c.json({ ok: true, data: settings })
  })

  app.post('/api/review-emails/test', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    if (!deps.reviewEmails) return c.json({ ok: false, error: reviewEmailsMissing() }, 503)
    const rate = checkRateLimit(`review-email-test:${user.email}`, { limit: 5, windowMs: 60 * 60_000 })
    if (!rate.ok) return c.json({ ok: false, error: 'Too many test emails. Try again in a bit.' }, 429)
    try {
      return c.json({ ok: true, data: await deps.reviewEmails.sendTest(user.email) })
    } catch (error) {
      console.error('Review email test failed', error)
      return c.json({ ok: false, error: error instanceof Error ? error.message : 'Send failed' }, 502)
    }
  })

  app.get('/api/import/manual-orders', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    const all = await store.listOrders()
    const manual = all
      .filter((o) => o.source === 'manual')
      .sort((a, b) => b.orderedAt.localeCompare(a.orderedAt))
      .slice(0, 25)
      .map((o) => ({
        date: storeDay(o.orderedAt),
        channel: o.channel,
        revenue: o.revenue,
        product: o.lines[0]?.productName ?? '',
        externalId: o.externalId,
      }))
    return c.json({
      ok: true,
      data: {
        count: all.filter((o) => o.source === 'manual').length,
        recent: manual,
      },
    })
  })

  app.post('/api/import/revenue', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    const contentType = c.req.header('content-type') || ''
    const sync = await store.startSync('manual-revenue')
    try {
      // Single-row JSON form: { date, channel, revenue, ... }
      if (contentType.includes('application/json')) {
        const body = (await c.req.json().catch(() => null)) as Record<string, unknown> | null
        if (body && typeof body.csv === 'string') {
          const parsed = parseRevenueCsv(body.csv)
          if (!parsed.rows.length) {
            await store.finishSync(sync.id, 'error', parsed.warnings[0] || 'No revenue rows', 0)
            return c.json(
              { ok: false, error: parsed.warnings[0] || 'No revenue rows', warnings: parsed.warnings },
              400,
            )
          }
          const n = await store.upsertOrders(parsed.rows)
          await store.finishSync(sync.id, 'ok', `Manual revenue: ${n} rows`, n)
          return c.json({ ok: true, data: { rows: n, warnings: parsed.warnings } })
        }
        if (body && typeof body.date === 'string' && typeof body.channel === 'string') {
          const order = orderFromManualRevenue({
            date: body.date,
            channel: body.channel,
            revenue: Number(body.revenue),
            fees: body.fees != null ? Number(body.fees) : undefined,
            shipping: body.shipping != null ? Number(body.shipping) : undefined,
            marketing: body.marketing != null ? Number(body.marketing) : undefined,
            product: typeof body.product === 'string' ? body.product : undefined,
            externalId: typeof body.externalId === 'string' ? body.externalId : undefined,
          })
          if (!order) {
            await store.finishSync(sync.id, 'error', 'Invalid date, channel, or revenue', 0)
            return c.json({ ok: false, error: 'Invalid date, channel, or revenue' }, 400)
          }
          const n = await store.upsertOrders([order])
          await store.finishSync(sync.id, 'ok', `Manual revenue: 1 row (${order.channel})`, n)
          return c.json({ ok: true, data: { rows: n, warnings: [] as string[] } })
        }
        await store.finishSync(sync.id, 'error', 'Expected CSV upload or { date, channel, revenue }', 0)
        return c.json({ ok: false, error: 'Expected CSV upload or { date, channel, revenue }' }, 400)
      }

      const text = await readUploadText(c)
      if (!text) {
        await store.finishSync(sync.id, 'error', 'Upload a CSV as field "file"', 0)
        return c.json({ ok: false, error: 'Upload a CSV as field "file" or JSON { csv }' }, 400)
      }
      const parsed = parseRevenueCsv(text)
      if (!parsed.rows.length) {
        await store.finishSync(sync.id, 'error', parsed.warnings[0] || 'No revenue rows', 0)
        return c.json({ ok: false, error: parsed.warnings[0] || 'No revenue rows', warnings: parsed.warnings }, 400)
      }
      const n = await store.upsertOrders(parsed.rows)
      await store.finishSync(sync.id, 'ok', `Manual revenue: ${n} rows`, n)
      return c.json({ ok: true, data: { rows: n, warnings: parsed.warnings } })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Revenue import failed'
      await store.finishSync(sync.id, 'error', message, 0)
      return c.json({ ok: false, error: message }, 502)
    }
  })

  // Customer history (emails) from a platform orders export. Doesn't touch revenue or the P&L.
  app.post('/api/import/customer-orders', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    const text = await readUploadText(c)
    if (!text) return c.json({ ok: false, error: 'Upload a CSV as field "file" or JSON { csv }' }, 400)
    const sync = await store.startSync('customer-history')
    try {
      const parsed = customerOrdersFromSquarespaceCsv(text)
      if (!parsed.rows.length) {
        const error = parsed.warnings[0] || 'No orders with an email found. Is this a Squarespace orders export?'
        await store.finishSync(sync.id, 'error', error, 0)
        return c.json({ ok: false, error, warnings: parsed.warnings }, 400)
      }
      const n = await store.upsertCustomerOrders(parsed.rows)
      const customers = new Set(parsed.rows.map((r) => r.email)).size
      await store.finishSync(sync.id, 'ok', `Squarespace customer history: ${n} orders, ${customers} customers`, n)
      return c.json({ ok: true, data: { rows: n, customers, warnings: parsed.warnings } })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Customer history import failed'
      await store.finishSync(sync.id, 'error', message, 0)
      return c.json({ ok: false, error: message }, 502)
    }
  })

  app.post('/api/import/expenses', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    const text = await readUploadText(c)
    if (!text) return c.json({ ok: false, error: 'Upload a CSV as field "file" or JSON { csv }' }, 400)
    const sync = await store.startSync('manual-expenses')
    try {
      const parsed = parseExpenseCsv(text)
      if (!parsed.rows.length) {
        await store.finishSync(sync.id, 'error', parsed.warnings[0] || 'No expense rows', 0)
        return c.json({ ok: false, error: parsed.warnings[0] || 'No expense rows', warnings: parsed.warnings }, 400)
      }
      const n = await store.upsertExpenses(parsed.rows)
      await store.finishSync(sync.id, 'ok', `Manual expenses: ${n} rows`, n)
      return c.json({ ok: true, data: { rows: n, warnings: parsed.warnings } })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Expense import failed'
      await store.finishSync(sync.id, 'error', message, 0)
      return c.json({ ok: false, error: message }, 502)
    }
  })

  app.post('/api/workflows/:name', async (c) => {
    const name = c.req.param('name')
    if (!isWorkflowName(name)) return c.json({ ok: false, error: 'Unknown workflow' }, 404)
    const result = await runWorkflow(name, {
      reviews: deps.reviews,
      contacts: deps.contacts,
      sendContactEmail: deps.sendContactEmail,
      resendApiKey: deps.resendApiKey,
      contactToEmail: deps.contactToEmail,
      shopify: loadShopifyCredentialsFromEnv(),
      storefrontToken: (
        process.env.VITE_SHOPIFY_STOREFRONT_TOKEN ||
        process.env.SHOPIFY_STOREFRONT_TOKEN ||
        ''
      ).trim(),
    })
    return c.json({ ok: result.ok, data: { steps: result.steps } })
  })

  app.post('/api/import/cash', async (c) => {
    const user = await currentUser(c, store)
    if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
    const text = await readUploadText(c)
    if (!text) return c.json({ ok: false, error: 'Upload a CSV as field "file" or JSON { csv }' }, 400)
    const sync = await store.startSync('manual-cash')
    try {
      const parsed = parseCashCsv(text)
      if (!parsed.rows.length) {
        await store.finishSync(sync.id, 'error', parsed.warnings[0] || 'No cash rows', 0)
        return c.json({ ok: false, error: parsed.warnings[0] || 'No cash rows', warnings: parsed.warnings }, 400)
      }
      const n = await store.upsertCashForecast(parsed.rows)
      await store.finishSync(sync.id, 'ok', `Manual cash: ${n} rows`, n)
      return c.json({ ok: true, data: { rows: n, warnings: parsed.warnings } })
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Cash import failed'
      await store.finishSync(sync.id, 'error', message, 0)
      return c.json({ ok: false, error: message }, 502)
    }
  })

  return app
}

async function readUploadText(c: Context): Promise<string | null> {
  const contentType = c.req.header('content-type') || ''
  if (contentType.includes('application/json')) {
    const body = await c.req.json().catch(() => null)
    if (body && typeof body === 'object' && typeof (body as { csv?: unknown }).csv === 'string') {
      return (body as { csv: string }).csv
    }
    return null
  }
  const body = await c.req.parseBody()
  const file = body.file
  if (file && typeof file !== 'string') {
    return await file.text()
  }
  if (typeof body.csv === 'string') return body.csv
  return null
}

function publicUser(user: PublicUser): PublicUser {
  return { id: user.id, email: user.email, name: user.name, isAdmin: user.isAdmin }
}

async function currentUser(c: Context, store: AnalyticsStore) {
  const sessionId = getCookie(c, SESSION_COOKIE)
  if (!sessionId) return null
  const session = await store.getSession(sessionId)
  return session?.user ?? null
}

/** 401 without a session, 403 for a signed-in user who is not an admin. */
async function requireAdmin(c: Context, store: AnalyticsStore): Promise<Response | PublicUser> {
  const user = await currentUser(c, store)
  if (!user) return c.json({ ok: false, error: 'Unauthorized' }, 401)
  if (!user.isAdmin) return c.json({ ok: false, error: 'Admin access required' }, 403)
  return user
}

const AUTO_SYNC_LABELS: Record<AutoSyncSource, string> = {
  shopify: 'Shopify',
  etsy: 'Etsy',
  ebay: 'eBay',
  'sales-tracker': 'Sales Tracker',
  ga4: 'Google Analytics 4',
  'google-ads': 'Google Ads',
  'meta-ads': 'Meta Ads',
  'reddit-ads': 'Reddit Ads',
  'search-console': 'Google Search Console',
  'reports-sheet': 'Reports sheet',
}

/** Same checks as createMerchantSyncRunnerFromEnv; null when the merchant sync can run. */
function merchantMissing(env: NodeJS.ProcessEnv = process.env): string | null {
  if ((env.MERCHANT_SYNC_ENABLED ?? 'true').trim() === 'false') return 'MERCHANT_SYNC_ENABLED=false'
  const config = loadMerchantConfigFromEnv(env)
  const missing = [
    !config.merchantId && 'MERCHANT_CENTER_ID',
    !config.dataSourceId && 'MERCHANT_DATA_SOURCE_ID',
    !(env.MERCHANT_SERVICE_ACCOUNT_JSON?.trim() || env.GOOGLE_SERVICE_ACCOUNT_JSON?.trim()) &&
      'MERCHANT_SERVICE_ACCOUNT_JSON',
    !loadShopifyCredentialsFromEnv(env) && 'SHOPIFY_CLIENT_ID/SECRET',
  ].filter(Boolean)
  return missing.length ? missing.join(', ') : null
}

const REDDIT_STATE_COOKIE = 'sr_reddit_state'
const EBAY_STATE_COOKIE = 'sr_ebay_state'

/**
 * Where Reddit sends the admin back after sign-in. Must match the redirect URI saved on the Reddit
 * app exactly; REDDIT_ADS_REDIRECT_URI overrides the address worked out from the request.
 */
function redditRedirectUri(c: Context): string {
  const override = process.env.REDDIT_ADS_REDIRECT_URI?.trim()
  if (override) return override
  const url = new URL(c.req.url)
  const proto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim() || url.protocol.replace(':', '')
  const host = c.req.header('x-forwarded-host')?.split(',')[0]?.trim() || c.req.header('host') || url.host
  return `${proto}://${host}/dashboard/api/reddit/callback`
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`)
}

function redditPage(title: string, body: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>${escapeHtml(title)}</title>
<style>body{font-family:system-ui,sans-serif;max-width:640px;margin:48px auto;padding:0 20px;line-height:1.5;color:#1d2a1f}pre{white-space:pre-wrap;word-break:break-all;background:#f3efe6;padding:12px;border-radius:8px;user-select:all}code{background:#f3efe6;padding:1px 4px;border-radius:4px}</style>
</head><body><h1>${escapeHtml(title)}</h1>${body}<p><a href="/dashboard">Back to the dashboard</a></p></body></html>`
}

/** The query's range (period/start/end/asOf, default 30d), or a 400 response. */
function rangeOrError(c: Context) {
  try {
    return resolveRange(c.req.query('period'), c.req.query('start'), c.req.query('end'), c.req.query('asOf'))
  } catch (error) {
    return c.json({ ok: false, error: error instanceof Error ? error.message : 'Invalid date range' }, 400)
  }
}

function parsePeriod(value: string | undefined): PeriodKey {
  if (value === '7d' || value === '90d' || value === 'year') return value
  return '30d'
}

function resolveRange(
  period: string | undefined,
  start: string | undefined,
  end: string | undefined,
  asOf: string | undefined,
) {
  if (start && end) return rangeForCustom(start, end)
  return rangeForPeriod(parsePeriod(period), asOf ?? undefined)
}

async function file(c: Context, name: string, contentType: string) {
  try {
    const body = await readFile(join(UI_DIR, name))
    // no-cache: browsers and Cloudflare must revalidate, so a deploy never mixes a new index.html
    // with a stale app.js or page module (Cloudflare otherwise keeps them for hours).
    return c.body(body, 200, { 'Content-Type': contentType, 'Cache-Control': 'no-cache' })
  } catch {
    return c.text('Not found', 404)
  }
}

export async function ensureBootstrapUsers(
  store: AnalyticsStore,
  users: Array<{ email: string; name: string; password: string }>,
): Promise<void> {
  for (const user of users) {
    const email = normalizeEmail(user.email)
    const existing = await store.getUserByEmail(email)
    if (existing) continue
    await store.upsertUser({
      id: randomUUID(),
      email,
      name: user.name,
      passwordHash: await hashPassword(user.password),
      isAdmin: true,
    })
  }
}

function reviewEmailsMissing(): string {
  const missing = [
    !process.env.DATABASE_URL && 'DATABASE_URL',
    !process.env.RESEND_API_KEY && 'RESEND_API_KEY',
    !(process.env.SHOPIFY_CLIENT_ID && process.env.SHOPIFY_CLIENT_SECRET) && 'Shopify credentials',
  ].filter(Boolean)
  return missing.length ? `Review emails need ${missing.join(', ')}` : 'Review emails aren’t set up on this server'
}
