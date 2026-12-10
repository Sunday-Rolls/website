# Ads, tracking and SEO configuration

What is configured outside this repo (Tag Manager, Google Ads, Merchant Center, Search Console), what changed after the 2026-11-01 cutover, and how to change or revert each piece. Event names and the GTM tag list are in [ANALYTICS.md](./ANALYTICS.md); the Shopify purchase pixel is in [SHOPIFY_WEB_PIXEL.md](./SHOPIFY_WEB_PIXEL.md).

## Where everything lives

| System | ID | Open it | Devops (`sundayrollsdevops@gmail.com`) access |
|--------|----|---------|------------------------------------------------|
| Google Tag Manager | `GTM-PPTR6V3B` (account `6333037927`, container `240141963`) | [tagmanager.google.com](https://tagmanager.google.com/#/container/accounts/6333037927/containers/240141963) | Publish (granted by Sam) |
| GA4 | `G-YK0BB0TPM4` (zeros, not the letter O); dashboard reads property `513898453` | [analytics.google.com](https://analytics.google.com) | None |
| Google Ads | `AW-17744695066` (URL `ocid=7809216417`) | [ads.google.com](https://ads.google.com/aw/overview?ocid=7809216417) | Can edit (made the changes below) |
| Merchant Center | `5685591896` "Sunday Rolls", linked to Ads since 2025-11-19 | [merchants.google.com](https://merchants.google.com/mc/overview?a=5685591896) | User (invited by Sam, accepted 2026-11-02) |
| Search Console | URL-prefix property `https://www.sundayrollsgolf.com/` (the domain property `sundayrollsgolf.com` exists but devops isn't on it) | [search.google.com/search-console](https://search.google.com/search-console?resource_id=https%3A%2F%2Fwww.sundayrollsgolf.com%2F) | Yes (granted 2026-11-02) |
| Meta Pixel | `1274109674861464` | Events Manager | Not checked |
| Reddit Pixel | `a2_k15k2zr8av7g` (Railway `website` → `VITE_REDDIT_PIXEL_ID`, and the custom pixel) | [ads.reddit.com](https://ads.reddit.com) → Events Manager | Not checked |

## Change log: 2026-12-07

### Google Ads purchase uploads

- Google Ads counted ~2 purchases from 2026-11-30 to 12-07 while Shopify had 6 orders from Google ad clicks: the checkout pixel can't see the click. The cart now carries the click ID (`_sr_gclid` / `_sr_gbraid` / `_sr_wbraid`) and contact-api uploads those orders to Google Ads hourly. Setup and revert: [GOOGLE_ADS_CONVERSIONS.md](./GOOGLE_ADS_CONVERSIONS.md).
- Google Ads purchase goal: **GA4 Web Purchase** (`7395912431`, imported from GA4 property `513898453`) is now the primary purchase action; **Purchase v2** (`7452675971`, checkout pixel) was switched to secondary. GA4 credits sales to the ad visit through the `_sr_ga_cid` / `_sr_ga_sid` cart attributes. Revert in Google Ads → Goals → each action → Settings → Action optimization.

## Change log: 2026-12-01

### SEO fixes after the Semrush audit (2026-11-26)

- **One H1 per page.** `/about/` and `/contact/` had no H1 in their HTML (the shells' hidden copy was empty). `scripts/emit-spa-shells.mjs` now writes each page's heading and copy; the rendered pages say "About Sunday Rolls Golf" and "Contact Sunday Rolls Golf". The cart, thank-you and 404 pages have one too.
- **Structured data in the HTML.** Product JSON-LD now has `brand: "Sunday Rolls Golf"`, `sku` (from `sku` in `product-catalog.json`, copied from Shopify) and `offers.availability` (InStock unless the catalog sets `"available": false`; the app swaps in live stock). Product, collection, shop, about, contact and gift-guide pages get a `BreadcrumbList`. Organization is in `index.html`.
- **Copy.** Collection pages have a `body` (headings + paragraphs) under the grid and longer FAQs (`src/content/pages/collections.json`). Products can have `details`, `seoTitle` and `metaDescription` in `product-catalog.json` (the seven towels, Coin Collector and the SR Tee do). The shop page has an `intro` with links. Links in copy are written `[label](/path)`.
- **Gift guide** at `/golf-gifts/` (`src/content/pages/gift-guide.json`), linked from the footer's Shop column, the crawler nav, `sitemap.xml` and `llms.txt`.
- **Redirect.** `/shop/p/the-tee` now 301s to `/products/sr-tee-black/` (`PRODUCT_ALIASES` in `scripts/lib/legacy-redirects.mjs`).
- **HSTS.** `serve-spa.mjs` sends `Strict-Transport-Security: max-age=31536000; includeSubDomains` on every response. Semrush saw no header on `https://sundayrollsgolf.com/`, which means that response doesn't come from this server (most likely a Cloudflare redirect to `www`). Set it in Cloudflare: **SSL/TLS → Edge Certificates → HTTP Strict Transport Security (HSTS) → Enable HSTS**, Max Age 12 months, Apply HSTS policy to subdomains on, Preload off. It only applies to proxied (orange-cloud) records. Revert by turning it off there and removing `; includeSubDomains` from `HSTS_HEADER`.

## Change log: 2026-11-24

### Reddit Pixel

- Reddit Ads could see clicks but nothing after them, so it couldn't report or optimize for sales. The site now loads the Reddit Pixel next to the Meta Pixel (`src/lib/gtm.ts`, same deferred boot; `rdt_cid` landings boot right away). It sends `PageVisit`, `ViewContent`, `AddToCart`, `SignUp` (newsletter) and `Lead` (contact form).
- `Purchase` comes only from the `Sunday Rolls purchase` custom pixel at Shopify checkout, keyed on the order ID, with email and phone for matching.
- **Manual steps:** add `VITE_REDDIT_PIXEL_ID` to the Railway `website` service, and replace the custom pixel's script in Shopify Admin (Settings → Customer events) with the one in [`SHOPIFY_WEB_PIXEL.md`](SHOPIFY_WEB_PIXEL.md). Revert by removing the variable and pasting the previous script back.

## Change log: 2026-11-17

### Meta purchases counted once

- Meta was counting sales about twice: 135 Purchase events and 41 ad-credited sales for ~50 real orders (~18 from Meta ads), Nov 2–17. Three senders each reported every purchase: the Facebook & Instagram app, the `Sunday Rolls purchase` custom pixel, and the SPA thank-you page. The app's event ID differs from the order ID the other two used, so Meta could only dedupe about half (51.6%).
- Purchase now comes only from the **Facebook & Instagram app**. The SPA no longer sends Meta `Purchase` (`src/lib/gtm.ts`); `ViewContent`, `AddToCart`, `InitiateCheckout`, `Lead` and `Contact` are unchanged, since the app can't see the headless site's pages.
- **Manual step in Shopify Admin:** replace the custom pixel's script (Settings → Customer events) with the updated one in [`SHOPIFY_WEB_PIXEL.md`](SHOPIFY_WEB_PIXEL.md), which drops the Meta base code and `fbq` calls. GA4 and Google Ads are unchanged. Revert by pasting the previous script back.
- Expect Ads Manager purchases and ROAS to fall to the real level; compare only against data from after the change.

## Change log: 2026-11-14

### GA4 purchase attribution

- GA4 credited every purchase to Direct / "(not set)": the Shopify custom pixel runs in a sandbox that can't read the site's `_ga` cookies, so each purchase arrived as a new visitor with no source, and organic search never showed a conversion.
- The checkout button now copies the GA4 client ID and session ID onto the cart as hidden attributes `_sr_ga_cid` / `_sr_ga_sid` (`src/lib/ga-ids.ts`, `prepareCheckout` in `src/lib/cart.tsx`; waits at most 1.5 s).
- **Manual step in Shopify Admin:** update the `Sunday Rolls purchase` custom pixel (Settings → Customer events) with the new script in [`SHOPIFY_WEB_PIXEL.md`](SHOPIFY_WEB_PIXEL.md), which sends `purchase` under those IDs. Revert by pasting the previous script back.

## Change log: 2026-11-13

### Search Atlas OTTO

- Added the Search Atlas OTTO script (`id="sa-dynamic-optimization"`, project uuid `9a5ab3ac-16eb-4a6f-b32d-b854fe99937d`) to the `<head>` of `index.html`, right after the charset meta. It goes in the site code, not the Shopify theme: the storefront is headless, so `theme.liquid` never loads for visitors.

## Change log: 2026-11-11

### Google Ads API

- Cloud project **Sunday Rolls Ads** (`sunday-rolls-ads`, owner `stwolfe10@gmail.com`) with the Google Ads API enabled and **Explorer** access approved.
- OAuth app (External, Testing) with Desktop client "Sunday Rolls Ads MCP"; test user `stwolfe10@gmail.com`.
- Dashboard reads Google Ads directly (campaign clicks/impressions/cost/conversions and search terms). Setup and Railway variables: [`GOOGLE_ADS_API.md`](GOOGLE_ADS_API.md). Replaces the Windsor.ai connector.
- Claude connector at `https://dashboard.sundayrollsgolf.com/mcp` reads Ads and makes approved changes (negatives, tROAS, budgets, status): [`GOOGLE_ADS_CONNECTOR.md`](GOOGLE_ADS_CONNECTOR.md).

### Meta Ads

- Dashboard syncs Meta ad spend per campaign/day from ad account `2001554000739418` once `META_ACCESS_TOKEN` is set: [`META_ADS_SYNC.md`](META_ADS_SYNC.md).
- Dashboard data (orders, order lines, products by month, ad spend, traffic) is exported to a Google Sheet for team reports once `REPORTS_SHEET_ID` is set: [`REPORTS_SHEET.md`](REPORTS_SHEET.md).

## Change log: 2026-11-03

Each entry lists what it was before, so it can be put back.

**Why:** the GA4 ID had been entered as `G-YKOBBOTPM4` (letter O). The real stream in property `513898453` is `G-YK0BB0TPM4` (zeros), so every GA4 ecommerce event and the checkout-pixel purchase went to a stream that doesn't exist. Page views still arrived, because the `AW-17744695066` Google tag ("Sunday Rolls") already lists `G-YK0BB0TPM4` as a destination.

### Tag Manager: version 17

- **GA4 - ecommerce funnel** and **Google Analytics Purchases**: Measurement ID `G-YKOBBOTPM4` → `G-YK0BB0TPM4`.
- Paused the Google tag named **G-YKOBBOTPM4** (was firing on Initialization - All Pages). Changing it to the zero ID instead would double page views, since the Sunday Rolls Google tag already sends them. **Tag to Analytics** stays paused for the same reason.
- **Purchase v2**: turned off *Provide product-level sales data* (Merchant ID was `{{Product ID}}`), *Provide new customer data* (New Customer was `{{Email}}`) and *Provide shipping data* (`{{Shipping}}` read `eventModel.shipping`, which the site never pushes).
- **User-Provided Data** variable: Phone was `{{Customer Number}}` (DOM element `#customer-phone-number`, not on the site). Now unset; Email stays.

### Shopify

- Custom pixel `GA4_MEASUREMENT_ID` (Settings → Customer events): `GA4_MEASUREMENT_ID` `'G-YKOBBOTPM4'` → `'G-YK0BB0TPM4'`.
- Store name (Settings → General → Store contact details): `My Store` → `Sunday Rolls`. Checkout showed "Checkout - My Store".

### Site code (this repo)

- `view_cart` and `begin_checkout` send the product GID as `item_id`, like the other events. They sent the variant GID (`CartLineItem.productId`, from `merchandise.product.id`).
- GTM and the Meta pixel boot 2 s after the load event for visitors who haven't interacted (`GTM_POST_LOAD_DELAY_MS`). It was 15 s, so quick bounces weren't counted.

## Change log: 2026-11-02

Each entry lists what it was before, so it can be put back.

### Site code (this repo)

All merged to `main` and deployed to Railway `website`. Revert any one with `git revert -m 1 <merge>` on a branch and a PR.

| PR | Merge | What it does |
|----|-------|--------------|
| [#74](https://github.com/Sunday-Rolls/website/pull/74) | `5af895d` | `pushEcommerce` in `src/lib/gtm.ts` pushes a bare `{ ecommerce: null }` before each event, so GTM triggers fire once per action instead of twice. |
| [#75](https://github.com/Sunday-Rolls/website/pull/75) | `f20c545` | `view_item` fires once with the loaded product; `view_cart` fires once per distinct cart. |
| [#76](https://github.com/Sunday-Rolls/website/pull/76) | `3f830ec` | Dashboard GA4 sync (`server/src/analytics/ga4.ts`) counts product views on `/products/<handle>` as well as the old `/shop/p/<slug>`. |
| [#77](https://github.com/Sunday-Rolls/website/pull/77) | `1da891d` | A tab left open across a deploy reloads once instead of showing the 404 page (`src/lib/preload-route.ts`). |
| [#78](https://github.com/Sunday-Rolls/website/pull/78) | `113830e` | 301s old Squarespace URLs to the new pages (`scripts/lib/legacy-redirects.mjs`, used by `scripts/serve-spa.mjs`). |
| [#79](https://github.com/Sunday-Rolls/website/pull/79) | `8785f03` | Towel and `/contact-us-1` redirects; analytics loads immediately on ad landings; canonical URLs, sitemap and robots.txt point at `www.sundayrollsgolf.com`. |

### Tag Manager: version 16

Published by devops. To revert, open **Versions**, pick the version published before 16, and **Publish** it.

- Reworked the old `Begin Checkout` tag into **GA4 - ecommerce funnel** on the new trigger `CE - GA4 ecommerce funnel`.
- Added **Ads - Add to cart (site event)** on `CE - add_to_cart` and **Ads - Begin checkout (site event)** on `CE - begin_checkout`, with the new variables `{{Value}}` (`ecommerce.value`) and `{{Currency}}` (`ecommerce.currency`).
- Deleted the `Checkout Page` trigger, which waited for clicks on a `/checkout` link that no longer exists.

The full tag table is in [ANALYTICS.md](./ANALYTICS.md#live-gtm-container-gtm-pptr6v3b). The site's code depends on v16: if you revert GTM, the funnel steps stop reaching GA4 and the two Ads actions stop recording.

### Google Ads conversion actions

**Goals → Conversions → Summary.** Added two secondary actions (count: Every, 90-day window). Secondary means they are reported but not used for bidding.

| Action | Label | Fired by |
|--------|-------|----------|
| Add to cart (site event) | `jF7_CK6g-LAdEJqeqo1C` | GTM `Ads - Add to cart (site event)` |
| Begin checkout (site event) | `oKa5CLGg-LAdEJqeqo1C` | GTM `Ads - Begin checkout (site event)` |

Left in place: the old URL-rule actions `Shopping Cart` and `Begin checkout (Page load …/checkout)`. They no longer match anything on the headless site, so remove them once the two new actions show **Recording conversions**. Purchase is unchanged (label `PznHCIOf2-EbEJqeqo1C`, from the Shopify pixel).

To revert, open the action → **Edit settings** → set it to remove, or delete its GTM tag.

### Google Ads sitelinks

**Campaigns → Assets → Associations → Sitelink.** Sitelinks are shared assets: one edit with **All associations of this asset** changes it at account level and in every campaign that uses it. Hover a sitelink's name to see its final URL; use the pencil to edit it.

| Sitelink | Before | After |
|----------|--------|-------|
| Oz and Mezz Putter Cover | `https://www.sundayrollsgolf.com/shop/oz-headcovers` | `https://www.sundayrollsgolf.com/shop/?category=oz-mezz` |
| Contact Us (account level) | `https://www.sundayrollsgolf.com/contact-us-1` | `https://www.sundayrollsgolf.com/contact/` |

Unchanged because they already work: Sunday Rolls Shop and Shop Products (`/shop`), Sunday Rolls and Sunday Rolls Home Page (`/`). The paused `Contact Us` copy in Search v1 still has `/contact-us-1`, which redirects.

`/shop/?category=<section>` scrolls to a shop section. Section ids come from `src/content/pages/shop.json`: `towels`, `center-shafted`, `mallet`, `oz-mezz`.

Product-level links in Shopping and Performance Max ads (towel listings, for example) come from Merchant Center, not sitelinks. See the next section.

### Merchant Center product links

**Settings → Data sources.** The only active primary source is **Squarespace** (Merchant API, feed label US, 23 products), still synced daily by the old Squarespace store. Its `link` for every product is the Squarespace URL, such as `https://www.sundayrollsgolf.com/shop/p/sunday-stripes`. Those URLs 301 to the new pages, but Google treats redirecting landing pages as a quality problem. A second primary source, `Content API`, has no products.

The fix is a **supplemental source** that overrides only `link`, matched on the Squarespace product `id`. Price, stock and images keep coming from the Squarespace feed.

- Sheet: [Merchant Center link overrides (Sunday Rolls)](https://docs.google.com/spreadsheets/d/1A4ehnYSHxekcP5JFmSEZrmoV-DCVM8BjKhPOdmeK77k/edit) in the devops Drive, with columns `id` and `link`.
- A copy is in this repo: [data/merchant-center-link-overrides.tsv](./data/merchant-center-link-overrides.tsv). The links were produced by running each old slug through `legacyRedirect()`, and every one returned 200.
- In Merchant Center it's **SUPPLEMENTAL SOURCE 1** (Google Sheet, feed label US, English, applied to the Squarespace source). It matched all 23 products on 2026-11-02, and Merchant Center re-reads it every 24 hours. Use **Update** on the source's page to apply an edit straight away.

**Keeping it current.** The sheet only needs to change when a product's handle changes or a product is removed from the site. Squarespace adds no new products now, so the list is otherwise fixed.
- `src/data/merchant-center-links.test.ts` runs in CI (`npm test`). It fails if any link in the TSV points at a handle that isn't in `src/data/product-catalog.json`, or if an id is listed twice.
- A PR that renames or removes a product therefore fails until the TSV is fixed. Copy the same change into the sheet in the same PR.
- Edit the TSV and the sheet together; the sheet is what Merchant Center reads.
- To revert, open **Data sources → Supplemental sources** and remove the sheet; the Squarespace links come back on the next sync.

When Squarespace is cancelled, its feed stops and these 23 products expire from Merchant Center within about 30 days, which takes the Shopping ads down with them. Before cancelling, add a primary source from Shopify (the **Google & YouTube** app, connected to this Merchant Center account). Then remove the Squarespace source and this sheet, because Shopify sends `/products/<handle>` links itself.

### Search Console

Property `https://www.sundayrollsgolf.com/`.

- **Sitemaps:** `sitemap.xml` was resubmitted on 2026-11-02 and read straight away: Success, 27 pages. The previous submission (2026-10-21) was the Squarespace sitemap, with 33 pages.
- **URL Inspection:** indexing was requested on 2026-11-02 for `/` and `/shop/`. `/shop/` was "Discovered – currently not indexed" before that. The quota is about 10 requests a day; use the inspect bar at the top of any page, because direct `/inspect?...` links return 404.

### Other changes outside the repo

- **Shopify theme:** Horizon `layout/theme.liquid` forwards the Shopify storefront to `www`. See [CUTOVER_DAY_CHECKLIST.md](./CUTOVER_DAY_CHECKLIST.md).
- **1Password:** the four dashboard logins now open `https://dashboard.sundayrollsgolf.com/dashboard`. The old URL was the Railway `*.up.railway.app/dashboard/` address.

## How the site handles old URLs and ad clicks

**Legacy redirects.** `scripts/serve-spa.mjs` calls `legacyRedirect()` before serving files and answers with a 301 (cached for a day). The query string is kept, so `gclid`, `srsltid` and `utm_*` survive.

- `/shop/p/<slug>`: exact handle → same words in a different order (ignoring "the"; striped/stripes = stripe) → `inferProductHandleFromListing` → `/shop/`.
- Other `/shop/...` paths go to `/shop/`.
- Fixed page aliases are in `PAGE_ALIASES` (`/about-us`, `/our-story`, `/contact-us`, `/contact-us-1` → `/contact/#returns`, `/home`).

To add one, edit `scripts/lib/legacy-redirects.mjs`, add a case to `scripts/lib/legacy-redirects.test.mjs`, and run `node --test scripts/lib/legacy-redirects.test.mjs`. Railway's `website` watch patterns don't include `scripts/lib/**`. A change only there won't redeploy on its own: redeploy `website` from Railway, or ship it with another file it watches.

**Ad click IDs.** `initGtm()` in `src/lib/gtm.ts` normally defers GTM and the Meta pixel until the first interaction or 2 s after the page load event (`GTM_POST_LOAD_DELAY_MS`). If the landing URL has `gclid`, `gbraid`, `wbraid`, `fbclid` or `rdt_cid`, it loads them immediately, so `_gcl_aw` / `_fbc` are set before the first in-app navigation drops the query. The list is `AD_CLICK_PARAMS`.

**Canonical URLs and sitemap.**
- `build:railway` in `package.json` sets `VITE_SITE_ORIGIN=https://www.sundayrollsgolf.com`.
- `scripts/emit-spa-shells.mjs` uses it to write each route's `<link rel="canonical">`, `dist/sitemap.xml` (home, shop, about, contact and every catalog product) and `dist/robots.txt`.
- `index.html` hard-codes the home canonical, `og:url` and JSON-LD URL.
- `public/sitemap.xml` and `public/robots.txt` are fallbacks for builds without an origin.
- Before #79, every page declared `https://sunday-rolls.github.io/website/` as canonical.

**Crawlable pages (Nov 2026).** Most AI search crawlers and link previews don't run JavaScript, so `scripts/emit-spa-shells.mjs` writes into each shell what those bots need:
- Product pages: the search title from `src/lib/product-seo.mjs` (shared with `ProductPage.tsx`, e.g. "Coin Collector — L.A.B. Oz & Mezz Putter Cover | Sunday Rolls Golf"), `og:image` = the product photo, `og:type=product`, Product JSON-LD with `id="product-jsonld"` (the app replaces it with live price and stock), and a visually hidden copy of the name, price, description and features inside `#root`. React's `createRoot` replaces that copy on first render.
- Home and shop: a visually hidden heading, summary and link to every product.
- The shell's fallback price is `price` in `src/data/product-catalog.json`. Keep it in step with Shopify when prices change.

`serve-spa.mjs` sends `.html`, `.txt` and `.xml` with `Cache-Control: no-cache`, and hashed assets as immutable.

## Verify

```bash
curl -s https://www.sundayrollsgolf.com/robots.txt
```

```bash
curl -s https://www.sundayrollsgolf.com/sitemap.xml | grep -c '<loc>'
```

```bash
curl -s https://www.sundayrollsgolf.com/products/morning-dew/ | grep -o '<link rel="canonical"[^>]*>'
```

```bash
curl -s -o /dev/null -w '%{http_code} %{redirect_url}\n' 'https://www.sundayrollsgolf.com/shop/p/golf-towel-striped-green?gclid=x'
```

Expected:
- robots.txt points at the www sitemap.
- The sitemap has 32 or more URLs.
- The product's canonical is its own www URL.
- The old towel URL returns `301 …/products/golf-towel-green-stripe/?gclid=x`.

For ad clicks, open `https://www.sundayrollsgolf.com/shop/?gclid=TEST`. Without clicking anything, `gtm.js` and `fbevents.js` should load and the `_gcl_aw` cookie should be set.

## Still to do

- **Before cancelling Squarespace:** connect Shopify's **Google & YouTube** app to Merchant Center `5685591896`. The current product feed comes from Squarespace (see [Merchant Center product links](#merchant-center-product-links)).
- Search Console: request indexing for the top products, and ask the owner to add devops to the domain property `sundayrollsgolf.com` too.
- Remove the old `Shopping Cart` / `Begin checkout (Page load …/checkout)` Ads actions once the site-event actions record.
- Meta ROAS in the dashboard: there is no Meta spend sync yet. It needs a Marketing API token and the ad account id ([DASHBOARD_ACCESS.md](./DASHBOARD_ACCESS.md#5-meta-marketing-api-token--meta-business-admin)).
- ~~Confirm GA4 property `513898453` is the `G-YK0BB0TPM4` stream.~~ Confirmed 2026-11-03: stream `13024044957`, ID with zeros.
