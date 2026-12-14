import { serve } from '@hono/node-server'
import pg from 'pg'
import { loadGa4CredentialsFromEnv, syncGa4ToStore } from './analytics/ga4-sync.js'
import { createMemoryAnalyticsStore, createPgAnalyticsStore, type AnalyticsStore } from './analytics/store.js'
import { seedDemoStore } from './analytics/seed.js'
import { applySquarespaceHistory } from './analytics/squarespace-history.js'
import { createApp } from './app.js'
import { ensureBootstrapUsers } from './dashboard/routes.js'
import { loadConfig } from './env.js'
import { createPgContactStore } from './contact-store.js'
import { createPgExperimentStore, type ExperimentStore } from './experiments/store.js'
import { createMailer } from './mail.js'
import { createPgReviewStore } from './reviews.js'
import {
  createPgReviewEmailStore,
  createResendSender,
  createReviewEmailService,
  fetchOrdersForReviewEmails,
  loadReviewEmailConfig,
  type ReviewEmailService,
} from './review-emails.js'
import { loadShopifyCredentialsFromEnv } from './analytics/shopify.js'
import { createMerchantSyncRunnerFromEnv } from './merchant/merchant-scheduler.js'
import { AUTO_SYNC_SOURCES, createAutoSync, defaultAutoSyncSources } from './dashboard/auto-sync.js'
import { reportsSheetMissingEnv } from './analytics/reports-sheet.js'
import {
  conversionUploadMissingEnv,
  loadConversionUploadConfigFromEnv,
  startConversionUploads,
} from './analytics/google-ads-conversions.js'

const config = loadConfig()
const { sendContactEmail } = createMailer(config)

if (config.resendApiKey) {
  console.log(`Contact email: Resend (from ${config.resendFromEmail})`)
} else if (config.smtpUser && config.smtpPass) {
  console.warn(
    'Contact email: SMTP — only works on Railway Pro+. Prefer RESEND_API_KEY on Hobby (free plan: 3k/mo).',
  )
} else {
  console.warn(
    'No email transport configured (set RESEND_API_KEY). Contact forms still save to Postgres when DATABASE_URL is set.',
  )
}

const pool = config.databaseUrl
  ? new pg.Pool({ connectionString: config.databaseUrl, max: 5 })
  : undefined

let contacts: ReturnType<typeof createPgContactStore> | undefined
let reviews: ReturnType<typeof createPgReviewStore> | undefined
let analytics: AnalyticsStore | undefined
let experiments: ExperimentStore | undefined

const bootstrapUsers = config.dashboardBootstrapUsers.length
  ? config.dashboardBootstrapUsers
  : [
      { email: 'stwolfe10@gmail.com', name: 'Sam' },
      { email: 'funk20alex@gmail.com', name: 'Alex' },
      { email: 'derickkuchera04@gmail.com', name: 'Derick' },
    ]

async function setupDashboard(store: AnalyticsStore, label: string) {
  await store.migrate()
  if (config.dashboardDemoPassword) {
    await ensureBootstrapUsers(
      store,
      bootstrapUsers.map((u) => ({
        email: u.email,
        name: u.name || u.email,
        password: config.dashboardDemoPassword!,
      })),
    )
    console.log(`Dashboard users ensured (${bootstrapUsers.length}) on ${label}`)
  } else {
    console.log('DASHBOARD_DEMO_PASSWORD unset — create users with npm run user:set-password')
  }
  if (config.analyticsSeedDemoOnBoot) {
    await seedDemoStore(store)
    console.log(`Seeded analytics demo data on ${label}`)
  }
  // One-time Squarespace history (fees, shipping, refunds) from the accounting export; a no-op once applied.
  else if ((process.env.SQUARESPACE_HISTORY_ON_BOOT ?? 'true').trim() !== 'false') {
    try {
      const r = await applySquarespaceHistory(store)
      if (r.status === 'applied') console.log(`Squarespace history on ${label}: ${r.upserted} orders updated, ${r.deleted} removed`)
    } catch (error) {
      console.error('Squarespace history failed:', error instanceof Error ? error.message : error)
    }
  }
  const ga4Creds = loadGa4CredentialsFromEnv()
  if (config.ga4SyncOnBoot && ga4Creds) {
    try {
      const result = await syncGa4ToStore(store, ga4Creds, { days: config.ga4SyncDays })
      console.log(
        `GA4 sync on boot (${label}): ${result.trafficRows} traffic days, ${result.productViewRows} product rows, ${result.adSpendRows} ad spend rows`,
      )
    } catch (error) {
      console.error('GA4 sync on boot failed:', error instanceof Error ? error.message : error)
    }
  } else if (config.ga4SyncOnBoot && !ga4Creds) {
    console.warn('GA4_SYNC_ON_BOOT set but GOOGLE_SERVICE_ACCOUNT_JSON / GA4_PROPERTY_RESOURCE missing')
  }
}

if (pool) {
  contacts = createPgContactStore(pool)
  await contacts.migrate()

  reviews = createPgReviewStore(pool)
  await reviews.migrate()
  const seeded = await reviews.seedCatalog()
  if (seeded > 0) {
    console.log(`Seeded ${seeded} product reviews into Postgres`)
  }

  experiments = createPgExperimentStore(pool)
  await experiments.migrate()

  if (config.dashboardEnabled) {
    analytics = createPgAnalyticsStore(pool)
    await setupDashboard(analytics, 'postgres')
  }
} else if (config.dashboardEnabled && config.analyticsSeedDemoOnBoot) {
  analytics = createMemoryAnalyticsStore()
  await setupDashboard(analytics, 'memory')
  console.warn('DATABASE_URL unset — dashboard running in-memory (data lost on restart)')
} else {
  console.warn('DATABASE_URL is not set; /reviews, contact persistence, and /dashboard will be unavailable')
}

const shopify = loadShopifyCredentialsFromEnv()
const merchant = createMerchantSyncRunnerFromEnv({ shopify, analytics })
const merchantRunner = merchant.runner
if (merchant.runner) {
  merchant.runner.start()
  console.log(`Merchant Center sync: on (account ${merchant.config.merchantId})`)
} else {
  console.log(`Merchant Center sync: off (${merchant.reason})`)
}

// Google Ads purchase uploads: orders carrying a Google click ID go back to Google Ads so the
// campaigns get credit for the sales (docs/GOOGLE_ADS_CONVERSIONS.md).
const conversionConfig = loadConversionUploadConfigFromEnv()
if (conversionConfig && shopify) {
  const stop = startConversionUploads({ config: conversionConfig, shopify })
  console.log(
    stop
      ? `Google Ads conversion upload: on (every ${conversionConfig.intervalMs / 60_000} min, last ${conversionConfig.lookbackDays} days of orders)`
      : 'Google Ads conversion upload: off (GOOGLE_ADS_CONVERSION_UPLOAD_MINUTES=0)',
  )
} else {
  console.log(
    `Google Ads conversion upload: off (missing ${[conversionUploadMissingEnv(), !shopify && 'Shopify credentials'].filter(Boolean).join(', ')})`,
  )
}

// Reports sheet: besides running after each dashboard sync, refresh every few hours on its own
// (sync the stale sources, then export) so the sheet is current even when nobody opens the dashboard.
const reportsMissing = reportsSheetMissingEnv()
const reportsMinutes = Number(process.env.REPORTS_SHEET_INTERVAL_MINUTES ?? '360')
if (analytics && !reportsMissing && Number.isFinite(reportsMinutes) && reportsMinutes > 0) {
  const store = analytics
  const autoSync = createAutoSync(store, defaultAutoSyncSources(), Date.now, 0)
  const refresh = async () => {
    for (const source of AUTO_SYNC_SOURCES) {
      try {
        await autoSync(source)
      } catch (error) {
        console.error(`Scheduled ${source} sync failed:`, error instanceof Error ? error.message : error)
      }
    }
  }
  const timer = setInterval(() => void refresh(), Math.max(30, reportsMinutes) * 60_000)
  timer.unref?.()
  console.log(`Reports sheet: on (every ${Math.max(30, reportsMinutes)} min and after dashboard syncs)`)
} else {
  console.log(`Reports sheet: off (${reportsMissing ? `missing ${reportsMissing}` : 'REPORTS_SHEET_INTERVAL_MINUTES=0'})`)
}

// Review request emails, 3 days after delivery (docs/REVIEW_EMAILS.md). The job always runs when
// it can; whether it sends is the on/off switch in Dashboard → Tools (off until someone turns it on).
let reviewEmails: ReviewEmailService | undefined
const reviewEmailConfig = loadReviewEmailConfig(process.env, shopify?.clientSecret ?? '')
if (pool && shopify && config.resendApiKey && reviewEmailConfig) {
  const reviewEmailStore = createPgReviewEmailStore(pool)
  await reviewEmailStore.migrate()
  const creds = shopify
  reviewEmails = createReviewEmailService({
    store: reviewEmailStore,
    config: reviewEmailConfig,
    fetchOrders: (since) => fetchOrdersForReviewEmails(creds, since),
    send: createResendSender(config.resendApiKey),
  })
  reviewEmails.start()
  const { enabled } = await reviewEmailStore.getSettings()
  console.log(
    `Review emails: ${enabled ? 'on' : 'off (turn on in Dashboard → Tools)'}, ${reviewEmailConfig.delayDays} days after delivery, from ${reviewEmailConfig.from}`,
  )
} else {
  console.log(
    `Review emails: unavailable (missing ${[!pool && 'DATABASE_URL', !shopify && 'Shopify credentials', !config.resendApiKey && 'RESEND_API_KEY'].filter(Boolean).join(', ') || 'REVIEW_EMAIL_SECRET'})`,
  )
}

const app = createApp({
  config,
  sendContactEmail,
  contacts,
  reviews,
  analytics,
  experiments,
  reviewEmails,
  shopifyWebhooks:
    merchantRunner && shopify
      ? { secret: shopify.clientSecret, onProductChange: (topic) => merchantRunner.trigger(topic) }
      : undefined,
})

if (experiments) {
  console.log(
    `Experiments: CI sync ${config.experimentsCiToken ? 'on' : 'off (EXPERIMENTS_CI_TOKEN unset)'}, ` +
      `GitHub dispatch ${config.githubDispatchToken ? `on (${config.githubRepository})` : 'off (GITHUB_DISPATCH_TOKEN unset)'}`,
  )
}

serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`Sunday Rolls API listening on :${info.port}`)
  console.log(`CORS allowlist: ${config.corsOrigins.join(', ') || '(empty)'}`)
  if (analytics) console.log(`Dashboard: http://localhost:${info.port}/dashboard/`)
})
