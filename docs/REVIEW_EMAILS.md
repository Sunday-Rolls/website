# Review request emails

Three days after Shopify marks a website order **delivered**, the buyer gets one email from
`Sunday Rolls Golf <hello@sundayrollsgolf.com>` asking for a review. It has a **Write a review**
button for each product in the order, which opens that product's review form on the site
(`/products/<handle>?review=1`, the same form the review QR cards open). Reviews land in the
`product_reviews` table like any other site review.

Code: `server/src/review-emails.ts`. Tests: `server/src/review-emails.test.ts`.

## Turning it on and off

**Dashboard → Tools → Review emails.** It ships **off**. The card shows who would get an email
right now, how many are waiting, and what was sent recently.

1. Press **Send me a test email**. It goes to your dashboard login address with `[Test]` in the
   subject and isn't logged against any order.
2. Check the list under **Would go out once turned on**.
3. Press **Turn on review emails**. The first batch goes out within a few minutes, then the job
   runs every hour. **Turn off** stops it straight away.

The switch is stored in Postgres (`review_email_settings`), so it survives deploys.

## Who gets one

- Website orders only (Shopify's headless channel). **TikTok Shop** orders are skipped, along
  with test, cancelled and fully refunded orders. Partly refunded orders still get one.
- Only once **every** shipment in the order shows delivered in Shopify. Shopify gets delivery
  scans from the USPS/UPS tracking that Shippo adds to the fulfillment.
- Orders created on or after `REVIEW_EMAIL_START` (default Nov 1, 2026, just before the Shopify
  store went live). The first run catches up on everything delivered since then.
- **One email per order, ever** (`review_request_emails`). A failed send is retried up to 3 times.
- Orders from the same person that come due together share one email. An address that got a
  review email in the last 7 days waits until the gap has passed.
- People who unsubscribe (`review_email_optouts`) never get another one. Every email has an
  unsubscribe link and one-click `List-Unsubscribe` headers. Unsubscribing only stops review
  emails, not order or shipping emails.
- At most 40 emails in any 24 hours, newest deliveries first, so the catch-up is spread over a few
  days and Resend's free plan (100/day, shared with the contact form) never runs out.

## Settings (Railway → contact-api → Variables, all optional)

| Variable | Default | What it does |
|---|---|---|
| `REVIEW_EMAIL_DELAY_DAYS` | `3` | Days between delivery and the email |
| `REVIEW_EMAIL_DAILY_LIMIT` | `40` | Most emails in any 24 hours (max 90) |
| `REVIEW_EMAIL_MIN_DAYS_BETWEEN` | `7` | Minimum days between two review emails to one address |
| `REVIEW_EMAIL_START` | `2026-11-01T00:00:00Z` | Orders created before this are never emailed |
| `REVIEW_EMAIL_FROM` | `Sunday Rolls Golf <hello@sundayrollsgolf.com>` | Sender (must be on a Resend-verified domain) |
| `REVIEW_EMAIL_REPLY_TO` | `hello@sundayrollsgolf.com` | Where replies go |
| `REVIEW_EMAIL_SITE_ORIGIN` | `https://www.sundayrollsgolf.com` | Where the review buttons point |
| `REVIEW_EMAIL_API_ORIGIN` | `https://contact-api-production-9af6.up.railway.app` | Public address of this API, for unsubscribe links |
| `REVIEW_EMAIL_SECRET` | the Shopify client secret | Signs unsubscribe links. Changing it breaks links in emails already sent |
| `REVIEW_EMAIL_INTERVAL_MINUTES` | `60` | How often the job checks Shopify |

It also needs what the server already has: `DATABASE_URL`, `RESEND_API_KEY` and the Shopify
`SHOPIFY_CLIENT_ID` / `SHOPIFY_CLIENT_SECRET`. Without them the dashboard card says what's missing.

## Endpoints

- `GET /dashboard/api/review-emails`: status, the queue and recent sends (admin)
- `POST /dashboard/api/review-emails/enabled` `{ "enabled": true|false }` (admin)
- `POST /dashboard/api/review-emails/test`: sample to the signed-in user (admin, 5 an hour)
- `GET /review-emails/unsubscribe?e=…&t=…`: confirm page (a button, so mail scanners can't unsubscribe anyone)
- `POST /review-emails/unsubscribe?e=…&t=…`: unsubscribes; also the one-click target mail apps call
