# Google Ads purchase uploads

Sends each Shopify order that came from a Google ad click back to Google Ads, with that click's
ID, so Performance Max is credited with the sales it drives.

## Why

Checkout's web pixel ("Purchase v2", Settings → Customer events → `GA4_MEASUREMENT_ID`) runs in
Shopify's sandbox and can't read the ad-click cookies on sundayrollsgolf.com. It can only tie a
sale to an ad when Google matches the buyer's email (enhanced conversions). From 2026-11-30 most
sales from ad clicks went uncounted: Shopify showed 6 orders carrying Google click IDs
(#1144, 1146, 1155, 1157, 1168, 1169) while Google Ads counted one, and ROAS read ~0.2 instead
of ~1.2.

## How it works

1. **Storefront** (`src/lib/attribution.ts`): on landing with `gclid`, `gbraid` or `wbraid`, the
   value is kept with the touch for 30 days, and the cart carries it as a hidden attribute
   (`_sr_gclid` / `_sr_gbraid` / `_sr_wbraid`) next to `_sr_source` etc.
2. **contact-api** (`server/src/analytics/google-ads-conversions.ts`): every hour it reads the last
   7 days of Shopify orders, picks those with a click ID, and calls Google Ads
   `uploadClickConversions` with the order id, order time and order total (the same value the
   pixel reports). Cancelled, refunded, voided and $0 orders are skipped.
   - Re-sends are harmless: Google answers `CLICK_CONVERSION_ALREADY_EXISTS`.
   - `CLICK_NOT_FOUND` (click too new) is retried next run; `EXPIRED_CLICK` etc. are dropped.
   - Each run logs one line: `Google Ads conversion upload: N orders checked, …`.

Orders placed before this shipped can't be uploaded: their click IDs were never saved.

## One-time setup

1. **Google Ads → Goals → Conversions → New conversion action → Import → Other data sources or
   CRMs → Track conversions from clicks.** Name it `Purchase (Shopify upload)`, category Purchase,
   value "Use different values for each conversion", count **Every**, click-through window 30
   days. Copy the id from its URL (`ctId=…`).
2. **Railway `contact-api`** → add `GOOGLE_ADS_PURCHASE_CONVERSION_ACTION_ID` = that id. The
   Google Ads API variables from [GOOGLE_ADS_API.md](./GOOGLE_ADS_API.md) must already be set.
   Optional: `GOOGLE_ADS_CONVERSION_UPLOAD_MINUTES` (default 60, 0 = off),
   `GOOGLE_ADS_CONVERSION_LOOKBACK_DAYS` (default 7).
3. Check the deploy log for `Google Ads conversion upload: on`, and an hour later for a run line.
4. Once uploads show in Google Ads (allow ~a day), make **Purchase (Shopify upload)** the primary
   purchase action and set the current primary to secondary, so a sale isn't counted twice.
   Since 2026-12-07 the primary is **GA4 Web Purchase** (imported from GA4, id `7395912431`);
   **Purchase v2** (the checkout pixel, `7452675971`) is secondary. Compare the three for a week
   before settling on one.

## Revert

Set `GOOGLE_ADS_CONVERSION_UPLOAD_MINUTES=0` (or remove the action id), and make GA4 Web Purchase
(or Purchase v2) primary again. The cart attribute is harmless on its own.
