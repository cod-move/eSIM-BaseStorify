# eSIM module

Everything eSIM-specific lives here and in the files named below; official Storify files change only at the patch points in `UPSTREAM-PATCHES.md`.

| Path | What |
|---|---|
| `providers/types.ts` | The adapter contract; shapes follow Stellar's wholesale API |
| `providers/{stellar,esim-access,roamwifi,bnesim,mobimatter}.ts` | One adapter per supplier; pure TS, no database. BNESIM buys in stages (license → eSIM → card), each stored before the next, and its top-ups are flagged `nonIdempotent` so an unclear answer stops for a person. MobiMatter creates an order (nothing charged) and completes it from `queryPurchase` / `queryTopup` only while it is still "created", so a retry never pays twice |
| `providers/registry.ts` | Supplier code → adapter, credential keys, which keys are secret |
| `provider-service.ts` | Supplier record → working adapter; encrypts/decrypts credentials |
| `catalog/sync.ts` | Supplier catalogue → `EsimPlan` (CAT-03) |
| `provider-log.ts`, `redact.ts` | Redacted log of every supplier call |
| `models/esim-*.model.ts` | `EsimProvider`, `EsimPlan`, `EsimProviderLog` |
| `app/api/cron/esim-catalog` | Scheduled catalogue sync (CRON_SECRET) |
| `scripts/esim-provider.ts` | CLI: set / probe / sync suppliers until the admin pages exist |
| `pricing/fx.ts`, `pricing/fx-service.ts` | ECB daily rates crossed to USD, manual overrides, history (CAT-08) |
| `pricing/price.ts`, `pricing/reprice.ts` | Cost → USD selling price: buffer, layered markup rules, margin floor, rounding (CAT-07) |
| `catalog/variants.ts`, `catalog/publish.ts` | Plans → one Storify product per destination, one variant per bundle with primary/fallback suppliers (CAT-05/06) |
| `models/esim-{fx-rate,pricing,product-link}.model.ts` | Rates, pricing rules + settings, product/variant ↔ plan links |
| `scripts/esim-catalog.ts` | CLI: fx, settings, rules, reprice, plans activate, publish |

| `fulfillment/policy.ts` | Retry / failover / poll decisions after each supplier answer (pure) |
| `fulfillment/policy.ts` (balance hold) | Every supplier refused for want of balance: the eSIM waits instead of failing — tried again from the first supplier every 10 minutes with fresh purchase keys, for up to a day, then failed and refunded. Issued eSIMs of the same order go out meanwhile and the shopper is told the rest follow; admins see it under Problems → Waiting for supplier balance |
| `fulfillment/service.ts` | Paid order → one job per eSIM unit; claims, buys, records `EsimProfile` + base `EsimPackage` |
| `fulfillment/delivery.ts` | Delivery email (QR attached, manual + one-tap install), eSIM-only orders → delivered; failures → admins + "delayed" email |
| `fulfillment/index.ts` | `esimQueueOrder` / `esimFulfilOrder` (called from payment settlement, patch P3) and the cron runner |
| `models/esim-{profile,package,fulfillment}.model.ts` | eSIM, its packages, fulfilment jobs |
| `app/api/cron/esim-fulfillment` | Every minute: due retries and polls, plus paid orders never queued |
| `providers/fake.ts` | Testing supplier (fulfil / pending / reject / uncertain), only with `ESIM_ENABLE_FAKE_PROVIDER=true` |
| `scripts/esim-dev-fulfilment.ts` | End-to-end fulfilment check with fake suppliers; cleans up after itself |
| `fulfillment/refund.ts`, `fulfillment/refund-amount.ts` | eSIMs every supplier failed → store credit, following the admin route's refund steps |
| `cart/line-attributes.ts` | A line's `lineAttributes` (patch P10): parse, check against the variant, price per day, name the days (pure) |
| `cart/index.ts` | What Storify's cart and checkout call: `esimCartLine` (add), `esimLinePrices` (checkout re-pricing), `withLineDays` (order line variant) |
| `components/esim/esim-day-picker.tsx`, `app/api/esim/catalog/products/[id]/day-pricing` | Days picker in the product page's buy box, for a day-priced variant only |
| `scripts/esim-dev-days.ts` | End-to-end check of a day-priced plan: publish → cart → re-price → order → fulfil; cleans up and reports leftovers |

| `storefront/catalog.ts` | Published, active destinations with their variants for the destination pages; 5-minute cache tagged `esim-storefront` (publishing clears it) |
| `storefront/selector.ts`, `storefront/continents.ts` | Plan selector steps (days → data → top-up → exit IP) and continent grouping (pure) |
| `storefront/flags.ts`, `components/esim/flag.tsx`, `public/esim/flags/` | Flags drawn as SVG pictures (Windows shows flag emoji as two letters): a country's own, or a region's when its emoji is a flag (EU); files from country-flag-icons (MIT, licence beside them) |
| `app/[locale]/(store)/esim/` | `/esim` overview, `/esim/<country>`, `/esim/region/<slug>`, `/esim/global`; in the sitemap via patch P17 |
| `components/esim/{destination-browser,destination-page,plan-selector}.tsx` | Overview search and tabs; a destination's page; the selector that adds straight to the cart |

| `storefront/sections/` | Page-builder blocks `esim-*` (search hero, popular, tabs, plan selector, steps, install guide, device check); registered by patch P1 |
| `storefront/theme.ts` | The "eSIM Travel" theme (id `esim-travel`): tokens and a home page of eSIM blocks; registered by patch P2 |
| `storefront/devices.ts` | Built-in eSIM phone list for the device check, until the admin's device table exists |
| `i18n/messages.ts`, `locales/esim/{en,zh}.json` | eSIM texts, block names and field labels, merged under Storify's messages by patch P9 |

| `admin/{providers,plans,pricing}.ts` | Admin services: suppliers (credentials, test, sync), plan library (filters, bulk on/off, hand-set price, publish), pricing settings/rules with preview, exchange rates |
| `app/[locale]/admin/esim/`, `app/api/esim/admin/` | Admin pages Plans, Pricing, Suppliers and their API; access via the team permissions `view_esim` / `manage_esim` (patch P6), menu via patch P5; every change is audit-logged as a "settings" change with an `esim:` id |

| `admin/{esims,queue,logs}.ts` | Admin operations: eSIM list and detail (refresh usage, resend email, cancel at supplier), the problem queue, supplier call logs |
| `fulfillment/service.ts` (`adminRetryJob`, `adminFailJob`, `adminMarkRefunded`, `adminBindEsim`) | Queue actions: retry or another supplier (refused while the current one may still deliver), give up and refund, a guest refund made by hand, bind an eSIM bought by hand by its ICCID |
| `scripts/esim-dev-ops.ts` | End-to-end check of the queue actions with fake suppliers; cleans up and reports leftovers |

| `admin/{jobs,cron-config}.ts`, `app/api/cron/esim-fx` | Scheduled jobs page (status from Storify's `CronRun`, run now); schedules in `vercel.json` and the stale-job alert via patch P18 |
| `admin/destinations.ts`, `models/esim-destination.model.ts` | Destinations (feature, show/hide, all plans on/off, publish) and the variant ↔ supplier mapping with a pinned primary that publishing honours |
| `admin/devices.ts`, `models/esim-device.model.ts` | The device-compatibility list kept in the admin; the storefront uses the built-in list until it has rows |
| `scripts/esim-dev-admin2.ts` | End-to-end check of jobs, destinations, pinning and devices; cleans up and reports leftovers |

| `storefront/product-facts.ts`, `storefront/sections/product.tsx` | Product-page block `esim-product-details` (WEB-34): coverage, networks, speed, data type, activation, hotspot, top-up, extras — in the eSIM theme's product page |
| `admin/help-pages.ts`, `scripts/esim-dev-help-pages.ts` | The help pages `/pages/esim-compatibility` and `/pages/esim-install` (WEB-35), created from Admin → eSIM → Devices |

| `topup/eligibility.ts` | Whether an eSIM can be topped up now (TOP-01): before_expiry / while_profile_exists (pure) |
| `topup/offers.ts`, `app/api/esim/me/esims/[id]/topup` | The supplier's top-ups for an eSIM, priced by the pricing rules (TOP-02); a chosen one becomes an `EsimTopupQuote` (TOP-03) |
| `topup/product.ts` | The hidden "eSIM Top-up" store product: active, not on the online store, so only the cart and checkout see it |
| `cart/index.ts` (top-up lines) | A top-up line carries `lineAttributes.topup` (the quote) — signed-in owner only, one unit, priced from the quote; checkout refuses an invalid one |
| `topup/service.ts`, `models/esim-topup.model.ts` | Paid order → one job per top-up line; tried at the eSIM's own supplier with key `provider-topup:{id}`, polled while processing; stack adds to the base package, addon adds one (TOP-04/05); admin retry / give up / refunded by hand |
| `fulfillment/refund.ts`, `fulfillment/delivery.ts` | Failed top-ups are refunded with the order's failed eSIMs (TOP-07); completed ones are emailed; all-digital orders close as delivered |
| `app/[locale]/(store)/account/esims/[id]/topup`, `topup/history.ts` | The shopper's top-up page and the eSIM's top-up history (TOP-06) |
| `admin/topups.ts`, `app/[locale]/admin/esim/topups` | Admin → eSIM → Top-ups: by status, shopper (email), supplier and date, with the actions (TOP-06) |
| `scripts/esim-dev-topup.ts` | End-to-end check of top-ups with fake suppliers; cleans up and reports leftovers |

| `usage/sync.ts`, `app/api/cron/esim-usage` | Every 30 minutes: live eSIMs' usage and status from their suppliers (hourly in use, 3-hourly installed, twice a day waiting), then the reminders due |
| `reminders/policy.ts`, `reminders/send.ts` | Shopper reminders, each once: connected (NTF-03), low data with a top-up link (NTF-04, again after a top-up), plan ending (NTF-05), install-by (NTF-07); email, plus an in-app notice for registered shoppers |
| `admin/reminders.ts`, `components/esim/admin/reminders-card.tsx` | Reminders on/off and thresholds, on Admin → eSIM → Scheduled jobs |
| `alerts.ts` | Admin alerts (NTF-09), once per supplier, kind and day: catalogue sync failed, usage checks failing, a refusal that reads like an empty balance |
| `scripts/esim-dev-reminders.ts` | End-to-end check of the sync and reminders on the script's own eSIMs; cleans up and reports leftovers |

| `wallet/booking.ts` | Wallet top-ups (WAL-01): the fee, and how much of a paid top-up line is balance — read by the ledger and the refund ceiling (patch P19) and the credit (pure) |
| `wallet/product.ts`, `catalog/hidden-product.ts` | The hidden "Wallet top-up" product (and the top-up product), made by the catalogue publish |
| `cart/index.ts` (wallet lines) | `lineAttributes.wallet` (cents): signed-in only, within the set amounts, one unit, alone in the cart; priced as amount + fee |
| `wallet/credit.ts` | Paid → one store-credit lot, source `wallet_topup` (patch P12), once per order; the order is delivered and the cart lines set aside for it go back |
| `app/[locale]/(store)/account/esims/balance`, `components/esim/wallet-topup-form.tsx` | The shopper's balance and Add money (amount, fee, what is paid) |
| `wallet/park.ts`, `models/esim-parked-cart.model.ts`, `app/api/esim/me/wallet` | Topping up mid-checkout: the top-up is bought alone, so the cart's other lines are set aside as stored and go back once it is credited or the shopper returns to checkout without it (never while the top-up is still in the cart, never doubled) |
| `components/esim/checkout-balance.tsx` | The balance as a payment method (patch P27): "Account balance" first in the list, chosen when it covers the order; short of it, greyed out with "Top up" (the tick still spends part). Never on a wallet top-up |
| `gift-cards/` (`rules.ts`, `code.ts`, `line.ts`, `plans.ts`, `numbers.ts`, `product.ts`), `models/esim-gift-card.model.ts` | Gift cards: a code (16 characters, stored encrypted, found by keyed fingerprint) that gives balance, one eSIM plan (KYC plans refused; day plans with their days) or a random ordinary phone number (premium 0) held for the card until it is redeemed, cancelled or runs out. Bought as a cart line `lineAttributes.giftCard` on the hidden "Gift card" product, signed-in only, alone in the cart (parked like a top-up); a balance card is booked like a top-up (P19) |
| `gift-cards/service.ts` | Paid → one card per line (`issueOrderGiftCards`, from the fulfilment queue and sweep); admins make free cards in batches; redeem claims the card atomically, then gives balance (`wallet_topup` for a bought card, `goodwill` for the store's) or a 0-priced order (`createAdminOrder`, patch P10) fulfilled as usual; cancel or expiry of a bought card refunds the buyer's balance and frees the number; the cron expires cards and frees stuck claims |
| `app/[locale]/(store)/account/esims/gift-cards`, `components/esim/gift-cards-view.tsx`, `app/api/esim/me/gift-cards`, `lib/esim/mobile/gift-cards.ts` | The shopper's gift cards on the website and in the app: redeem (check first), buy, show a bought code, cancel |
| `app/[locale]/admin/esim/gift-cards`, `components/esim/admin/gift-cards-admin.tsx`, `app/api/esim/admin/gift-cards` | Admin: every card with filters, show code (audited), cancel, make cards (kind, amount or plan, count, expiry, message, note), and the shopper settings (on/off, kinds, days a card lasts, balance range) |
| `checkout/address.ts`, `app/api/esim/catalog/esim-only` | An eSIM-only cart (eSIMs, top-ups, balance) is asked no address at checkout (patch P28); its order keeps a stand-in: the shopper's name or email and the store's ship-from country |
| `payments/fee-rules.ts`, `payments/fee-line.ts`, `app/api/esim/checkout/fee` | Payment fees (patch P29): a fixed amount plus a percent of the goods per checkout method, charged as a "Payment fee" line of the cart (a hidden, untaxed product) kept in step with the chosen method and priced from the other lines; none on the balance or a wallet top-up |
| `admin/payment-fees.ts`, `components/esim/admin/payment-fees-card.tsx` | Each method's fee, on Admin → eSIM → Payments |
| `admin/wallet.ts`, `components/esim/admin/wallet-settings-card.tsx` | Wallet top-up on/off, amounts and fee, on Admin → eSIM → Pricing |
| `wallet/cashback-rules.ts`, `wallet/cashback.ts`, `models/esim-cashback.model.ts`, `admin/cashback.ts`, `components/esim/cashback-tip.tsx` | Cashback for paying with the balance (patch P97; off by default, Admin → eSIM → Pricing): given once per paid order on the part the balance paid of the store's own eSIM lines (plans, eSIM top-ups, number eSIMs, gift cards for them), never on sellers' products, number top-ups or balance gift cards; refunds take back their share, what the balance cannot cover is left to the admins; the fulfilment cron makes up what was missed. `scripts/esim-dev-cashback.ts` checks it end to end |
| `scripts/esim-dev-wallet.ts` | End-to-end check: cart, checkout, booking through Storify's posting rules, refund ceiling, credit once |
| `scripts/esim-dev-park.ts` | Check of setting the cart aside for a top-up and putting it back |
| `scripts/esim-dev-fees.ts` | Check of the payment fee line: added, kept, removed, priced from the other lines |
| `wallet/admin-deduct.ts`, `wallet/deduct-policy.ts`, `components/esim/admin/store-credit-deduct.tsx`, `app/api/esim/admin/customers/[id]/store-credit-deduction` | An admin takes money off a customer's balance (patch P62): "Deduct" beside "Give credit" on the customer page's Store credit tab, amount and reason, confirmed. One transaction: lots that expire first, never below zero, a `redeem` row with source `admin_deduction`, an audit row; once per key; booked debit store credit payable / credit promotions |
| `scripts/esim-dev-deduct.ts` | End-to-end check of a deduction: expiring lot first, across lots, once per key, never below zero, the ledger entry and audit row |
| `scripts/esim-dev-balance-hold.ts` | Check of the balance hold: part of an order issued, the rest held then bought after a top-up, a day-long hold refunded |

| `referral/rules.ts` | Referral codes, the commission (percent or fixed), what an order earns on (paid less refunds and wallet top-ups), validity and order limit (pure) |
| `referral/service.ts`, `app/[locale]/(store)/esim/invite/[code]` | Codes (made on first ask, changeable), the invite link's 30-day cookie, recording the referral at sign-up (patch P14) and the friend's one-use welcome coupon (REF-01/06) |
| `referral/commission.ts`, `models/esim-referral.model.ts` | A commission per delivered referred order; paid as store credit (`goodwill`, a promotion) after the holding period by the usage cron; refunded during the hold → cancelled, after → marked to take back by hand (REF-02..04) |
| `referral/centre.ts`, `app/[locale]/(store)/account/esims/referrals` | The shopper's referral centre: link, code, offer, friends (emails masked), rewards (REF-05) |
| `admin/referrals.ts`, `app/[locale]/admin/esim/referrals` | Admin → eSIM → Referrals: settings, every reward, cancel one on hold, mark a take-back dealt with |
| `scripts/esim-dev-referrals.ts` | End-to-end check of codes, sign-up, coupon, commission, payout and refunds; cleans up and reports leftovers |

| `kyc/rules.ts` | Customer KYC (KYC-01/03): form fields, answer checks, and whether a plan needs it — its own setting, else a listed country, else its supplier's default (pure) |
| `kyc/service.ts`, `models/esim-kyc.model.ts` | Form versions (each publish immutable), submissions with documents in private storage (`biz-private/esim-kyc/<user>/`), review with a reason, the shopper told; which cart variants need KYC |
| `cart/index.ts` (KYC gate) | A plan that needs KYC: a guest cannot add it, and checkout refuses until the shopper is verified |
| `app/[locale]/(store)/account/esims/verification`, `components/esim/kyc-form.tsx` | The shopper's verification status and form |
| `admin/kyc.ts`, `app/[locale]/admin/esim/kyc`, `app/api/esim/admin/kyc/file` | Admin → eSIM → KYC: review (documents through a protected download), the form builder, countries and supplier defaults; per-plan settings in the plan library's bulk actions |
| `scripts/esim-dev-kyc.ts` | End-to-end check of the gate, the form, a submission with a file, rejection and approval; cleans up and reports leftovers |

| `migration/legacy-password.ts` | Shoppers migrated from the old store sign in with their old (bcrypt) password; on the first sign-in it is re-hashed in Better Auth's own format (patch P16) |
| `scripts/esim-dev-legacy-login.ts` | End-to-end check of a migrated password signing in and being re-hashed |
| `migration/legacy-rows.ts` | The old store's users and eSIMs and what they become here (verified users only, bcrypt kept, balances to exact cents, active eSIMs mapped by supplier + plan id) — pure, tested |
| `migration/legacy-source.ts` | Reads the old MySQL database named in `.env` (`LEGACY_MYSQL_*`), in one read-only consistent snapshot |
| `migration/import.ts` | Writes users, balances (store credit + an opening-balance ledger entry, patch P20), referrals and active eSIMs (on one zero-value import order per shopper); every row linked, so running it again changes nothing |
| `admin/migration.ts`, `/admin/esim/migration` | "Check" (counts only) and "Import", in the background; the page shows counts, never people |
| `scripts/esim-dev-migration.ts` | End-to-end check of the import with sample rows (no MySQL) |
| `mobile/esims.ts`, `mobile/dto.ts`, `contracts/mobile/shop/v1/esim.ts` | The shopper app's eSIM endpoints (APP-03/04): list, one eSIM with its QR code and one-tap install links, refresh — the website's readers in the contract's shape (patch P22) |
| `mobile/destinations.ts`, `mobile/topups.ts`, `mobile/devices.ts`, `mobile/home.ts` | The app's destinations and plans (APP-02), top-ups (APP-06), device table (APP-05) and home blocks (APP-01, patch P7) |
| `payments/mobile.ts` | The extension method in the app's redirect flow (APP-09, patch P15): its place in the quote, the payment page in app mode, the verify |
| `cancel/service.ts` | Cancelling issued eSIMs (USR-07/08): the shopper's cancellation of a refundable eSIM not installed yet (supplier first, then the refund to the balance less the fee, shared with the failed-eSIM refund), and a whole-order refund in Storify (patch P4) stopping jobs not bought and cancelling eSIMs not installed |
| `scripts/esim-dev-cancel.ts` | End-to-end check of both |
| `reports/snapshot.ts`, `EsimProfile.snapshot`, `EsimTopup.costUsdMinor` | The sale as it was (ORD-04), written once when the eSIM is bought: supplier plan, coverage, data and days, the unit's share of what the order was charged, and the supplier cost (what the supplier says it charged, else its list price) in its own currency and in USD at that day's rate. Top-ups keep their price and cost from the quote |
| `reports/build.ts`, `reports/service.ts`, `/admin/esim/reports` | eSIM reports (ADM-17): sales and gross margin by supplier, destination and day or month, first-time issue rate and time to issue. Margin counts only sales whose USD cost is known; cancelled or refunded eSIMs and eSIMs without a snapshot are shown apart. Not on the Storify admin dashboard: that needs a new patch point |
| `scripts/esim-dev-reports.ts` | Check of the report's sums against dated test rows |
| `storefront/compare.ts`, `components/esim/plan-comparison.tsx` | A destination's plans side by side (WEB-14): days, data, top-up, price, per GB (best value marked) and per day; "Choose" selects the plan in the plan selector |
| `storefront/compare.ts`, `components/esim/coverage-list.tsx` | The countries a regional or global plan covers, each with its operators fastest network first, searchable by country, code or operator (WEB-15); a country plan lists its operators |
| `cart/plan-check.ts` | Checkout's last look at the plans behind a cart (CAT-09), from `esimLinePrices` (patch P10): a variant with no active, available plan from an active supplier is refused like an item out of stock; the first such plan is asked about at its supplier where `getPlan` is one quick call (`planLookup`: eSIM Access, Stellar), and a plan the supplier withdrew is marked unavailable and the next one asked. A slow or failing supplier never blocks checkout |
| `fulfillment/risk.ts`, `admin/risk.ts`, Pricing → Order review | Order review (ORD-13): a paid order over an amount, or a buyer's order past a count in a time window, has its eSIMs held (`review`) before anything is bought; Problems → Held for review approves (bought now) or rejects (nothing bought; the payment is refunded by hand in Storify, never to store credit). Off by default |
| `scripts/esim-dev-risk.ts` | End-to-end check of both |
| `campaigns/`, `models/esim-campaign.model.ts`, `/admin/esim/campaigns` | Campaigns (CAT-11): a page at `/esim/campaign/<slug>` (banner, SEO, destinations with the price after the code) and a Storify coupon kept in step — the code, the percentage, the dates, `applicableProducts` set to the destinations' products, active only while the campaign is, switched off (never deleted) when it is removed. Running campaigns join the sitemap through `destinationSitemap` (patch P17 unchanged) |
| `components/esim/campaign-banner.tsx` | The running campaign's banner (WEB-19) on /esim and on the pages of the destinations it covers, with the code to copy |
| `scripts/esim-dev-campaigns.ts` | End-to-end check of campaigns with Storify's own coupon calculation |
| `orders/order-panel.ts`, `components/esim/order-esim-panel.tsx` | The eSIM part of Storify's order pages (ORD-11, patch P13): each eSIM and top-up with where it stands and a link to it; the admin's page adds supplier, job state and last error (full admins only); the shopper's shows only their own order |
| `fulfillment/delivery.ts` (`noticeToShopper`) | "eSIM ready", "top-up done" and "could not issue / refunded" also reach a registered shopper as a store notification and an app push (NTF-01/02/06), once each; a guest has the email only |
| `cart/line-attributes.ts` (`activateOn`), `providers/registry.ts` (`scheduledActivation`) | A start date for the eSIM (ORD-03): offered in the plan selector for a variant whose plans all come from suppliers that schedule activation (BNESIM); from tomorrow up to 180 days ahead; kept on the cart and order line (patch P10) and on the fulfilment job, and sent with the purchase (BNESIM's `add-esim`). Checkout refuses a date that has passed. The product page's buy box offers it too (`esim-day-picker.tsx`, from `/api/esim/catalog/products/<id>/start-dates`); the customer app gets the allowed window as `startDate` on each plan (`lib/esim/mobile/dto.ts`) and sends `lineAttributes.activateOn` |
| `scripts/esim-dev-activation.ts` | End-to-end check of the start date with the fake supplier |
| `catalog/networks.ts`, `EsimPlan.supplierNetworks` | Operators for plans whose catalogue entry names none (CAT-10): once a destination page is sent with a covered country lacking operators, its plans are asked about at suppliers with a call for it (`planNetworks`: MobiMatter, whose catalogue lists operators only for single-country products), at most once a week each; the answer is kept apart from `coverage` so a sync never wipes it, and the storefront and product facts read it when `coverage.networks` is empty |
| `scripts/esim-dev-networks.ts` | Check of the on-demand operator lookup with the fake supplier |
| `finance/cost.ts`, ledger account `esim_supplier_prepaid` (patch P20) | eSIM supplier costs in Storify's books (ORD-12): each eSIM or top-up issued posts "Dr Cost of goods / Cr eSIM supplier balance (prepaid)" at the USD cost recorded at purchase, an eSIM cancelled at the supplier posts the reverse, an unknown cost posts nothing; fixed keys make each entry once. Topping up a supplier is entered by hand in Finance (custom adjustment: debit the supplier balance, credit the bank). Only eSIMs issued from now on are booked |
| `scripts/esim-dev-cost.ts` | Check of the cost postings with the fake supplier |
| `scripts/esim-dev-storefront.ts` | Puts a sample regional destination ("Dev Europe", fake supplier) on sale in a development store; `--remove` takes it away |
| `payments/plugins/` | Extension payment plugins (patch P15): Airwallex (hosted payment page), BEpusdt (USDT/USDC) and RedeePay (WeChat Pay, Alipay), ported from the old store's signing rules, Binance Pay (USDT/USDC one to one with the dollar; its notification is only a hint, the order is asked about with `order/query`, and the sweep asks too), and a fake one for tests. A plugin only calls its gateway and checks its notifications |
| `payments/registry.ts` | The payment methods the eSIM payment page can offer, each one plugin with its own defaults |
| `payments/checkout.ts` | Storify's checkout for "extension": a checkout attempt (never a pre-written order) and the eSIM payment page |
| `payments/service.ts` | The payment page, starting a payment, the gateway's notification, settling a paid payment through Storify's `finalizeCapturedAttempt` (one order however often it is replayed; a second paid payment is recorded as owed back), and the sweep run with the fulfilment cron |
| `admin/payments.ts`, `/admin/esim/payments` | Switching methods on, their settings (secrets encrypted), the payments that need a person |
| `scripts/esim-dev-payments.ts` | End-to-end check of a checkout paid with the fake method |

**Scheduled jobs.** `esim-fulfillment` (every minute), `esim-catalog` (every 6 hours), `esim-fx` (daily) and `esim-usage` (every 30 minutes) are scheduled in `vercel.json`. A Vercel Hobby plan runs crons at most daily; the fulfilment job then needs Pro. On your own server, call each address with `Authorization: Bearer $CRON_SECRET` from the system scheduler.

Day-priced plans (Stellar's "pick the days" plans) are one variant per allowance, sold per day for the days the shopper picks. A cart holds one line per variant: adding the same variant with other days replaces the line.

A wallet top-up is bought on its own and needs an account. Its amount is the shopper's balance, booked as owed to them (not revenue); only the fee is income and only the fee can be refunded.

Top-ups need an account: the shopper buys one from the eSIM's page in My eSIMs (guests have no such page). A cart holds one top-up line at a time — the top-up product has one variant, and a cart holds one line per variant.

Not automatic: refunding a guest order (needs the gateway refund flow) — admins are told the exact amount.

Requires MongoDB as a replica set (Storify's product writes run in transactions); locally a single-node `--replSet rs0` is enough.

## Environment

- `ESIM_ENCRYPTION_KEY` — 32+ random characters for supplier credentials; falls back to `MESSAGING_ENCRYPTION_KEY`. Changing it means entering the credentials again.
- `ESIM_TELEGRAM_BOT_TOKEN`, `ESIM_TELEGRAM_WEBHOOK_SECRET` — the Telegram check-in bot (see below): the token from @BotFather, and a random string (A–Z a–z 0–9 _ -, up to 256) Telegram sends back with every update. Its own bot: a bot has one webhook, so it cannot be the chat inbox's bot.

## Commands

```bash
# unit tests (no database, no network)
pnpm exec tsx --test "lib/esim/**/*.test.ts"

# configure a supplier, prove the credentials, pull its catalogue
pnpm exec tsx --env-file-if-exists=.env --require ./scripts/lib/finance-cli.cjs scripts/esim-provider.ts set stellar --status active --cred apiKey=$STELLAR_API_KEY
pnpm exec tsx --env-file-if-exists=.env --require ./scripts/lib/finance-cli.cjs scripts/esim-provider.ts probe stellar
pnpm exec tsx --env-file-if-exists=.env --require ./scripts/lib/finance-cli.cjs scripts/esim-provider.ts sync stellar

# price and publish (new products are drafts until --status active)
pnpm exec tsx --env-file-if-exists=.env --require ./scripts/lib/finance-cli.cjs scripts/esim-catalog.ts fx refresh
pnpm exec tsx --env-file-if-exists=.env --require ./scripts/lib/finance-cli.cjs scripts/esim-catalog.ts reprice
pnpm exec tsx --env-file-if-exists=.env --require ./scripts/lib/finance-cli.cjs scripts/esim-catalog.ts plans activate --product japan-esim
pnpm exec tsx --env-file-if-exists=.env --require ./scripts/lib/finance-cli.cjs scripts/esim-catalog.ts publish --product japan-esim
```

## Telegram check-in rewards

Shoppers link Telegram to their account, send `/checkin` (or 签到) once a day in the store's group for a random amount of data, and exchange the data saved for an eSIM (`lib/esim/telegram`, `models/esim-telegram.model.ts`).

1. Make a bot with @BotFather; put its token and a random secret in `.env` (above) and restart the site.
2. Admin → eSIM → Telegram check-in → "Connect the bot": points its webhook at `/api/esim/telegram/webhook` and sets its command menu.
3. Add the bot to the group, send `/chatid` there, paste the ID into the settings; set the amounts, the day's cap, the time zone and the eSIMs the data buys, and switch it on.

Linking: "Link Telegram" on `/account/esims/rewards` (a one-time start link, 15 minutes), or `/bind email` in the bot and the 6-digit code mailed to the account (10 minutes, 5 tries, 3 codes an hour; the bot answers the same whether or not the email has an account). One Telegram account per store account. A check-in counts once a day per Telegram account and per store account (ledger key `checkin:<telegram id>:<day>`). Exchanging takes the data off in a transaction with its ledger row (keyed by the page's request id), then makes a paid order at no charge (`paymentMethod: esim_reward`) issued like any other; an order that cannot be made gives the data back. An eSIM that fails later is refunded as money (nothing) by the usual settlement: give the data back by hand under "Adjust a shopper's balance". With the bot's privacy mode on, a plain "签到" in a group never reaches it; `/checkin` always does.

Group tidy-up: with "Delete check-in messages after N minutes" set, a check-in and the bot's answer are queued (`EsimTelegramDeletion`) and deleted by the fulfilment cron once due; the bot must be a group admin with "Delete messages" (a refused delete is tried 3 times, then dropped).

Rewards centre (`/account/esims/rewards`, 福利中心): one data balance, three tabs — check-in on Telegram, invite friends (the referral centre; `/account/esims/referrals` redirects here) and data received for joining. Referrals reward in money **or** data (`referral.rewardType`, 二选一, also per referrer in REF-07): in data, the inviter gets `referrerMb` once per friend and the friend `inviteeMb`, each at the friend's sign-up or first delivered order (`referrerOn` / `inviteeOn`); ledger keys `referral:<referral>` and `invited:<referral>` (`lib/esim/referral/data-rewards.ts`). An eSIM exchanged for data is never a "first order".

## Adding a payment gateway

1. Write `payments/plugins/<code>.ts` implementing `PaymentPlugin`: start a payment (a page or QR data) and read a notification, returning `null` for anything not authentic.
2. Add one or more methods to `PAYMENT_METHOD_DEFINITIONS` in `payments/registry.ts`, and its required settings to `REQUIRED` in `payments/service.ts`.
3. Add tests under `payments/__tests__/` with a faked `fetch`. The gateway posts to `/api/esim/pay/notify/<method>`.

Refunds of these payments are recorded as made by hand (Storify does that for any method it cannot refund itself). The shopper app does not offer the method yet. In maintenance mode notifications are refused like other storefront requests, and the gateway retries them.

## Adding a supplier

1. Write `providers/<code>.ts` implementing `EsimProviderAdapter`, mapping onto `ProviderPlan` / `ProviderEsim`.
2. Add an entry to `PROVIDER_DEFINITIONS` in `providers/registry.ts`.
3. Add tests under `providers/__tests__/` with a faked `fetch`.

| `providers/topconnect.ts` | TopConnect (TravelSim) XML gateway for number cards: card state, data packages, `sbalance` transfers with the account's sequential order id (a wrong one is refused with the expected one, `TopConnectOrderIdError`). Pure TS, amounts in cents. On the Suppliers page for its credentials and connection test only (`numbersOnly`: no catalogue, never synced). The gateway answers only registered IPs and has no test environment |
| `providers/topconnect-fake.ts` | The gateway in memory, in its own XML: unit tests, and a developer's store with `ESIM_ENABLE_FAKE_PROVIDER=true` and base URL `fake://topconnect` |
| `numbers/import.ts`, `models/esim-number.model.ts` | Number stock (NUM-01): the supplier's sheet (MSISDN ICCID LPA PIN1 PUK1 PIN2 PUK2 [price premium]) or a CSV → numbers with their country code, price and premium in USD cents; install details (LPA, PIN/PUK) never selected by default |
| `admin/numbers.ts`, `app/[locale]/admin/esim/numbers` | Admin → eSIM → Numbers: import (check first), free / held / sold / off sale with the customer, search by number, ICCID, batch or email, edit or remove a number never sold |
| `scripts/esim-dev-numbers.ts` | End-to-end check of the stock and the fake gateway; cleans up its own batch |
| `numbers/packages.ts`, `models/esim-number-package.model.ts` | Number data packages (NUM-02): a TopConnect packet with its cost in TopConnect's currency (moved onto the card before switching the packet on) and a USD price from the pricing rules (one country prices as local, several as regional), or set by hand. Re-priced with the plans. `getdiscount` megabytes are 1,024,000 bytes |
| `admin/number-packages.ts`, `app/[locale]/admin/esim/number-packages` | Admin → eSIM → Number data packages: add or edit a packet, show or hide it, or load TopConnect's list for a stock number (new packets arrive hidden; known ones get the new cost, validity and volume, keeping their name) |
| `scripts/esim-dev-number-packages.ts` | End-to-end check of the price list against the fake gateway, with a temporary supplier, number and EUR rate |
| `numbers/product.ts` | The hidden "Phone number eSIM" product a number is sold as (made by the catalogue publish or a number import) |
| `numbers/line.ts`, `cart/line-attributes.ts` (`number`) | A number line (NUM-03): `lineAttributes.number` = the number, a first recharge in the card's currency (none, or whole amounts 3–300; the shopper pays its USD at the rate plus the FX buffer, no markup) and a data package; checkout settles it to a priced snapshot the order keeps (pure) |
| `numbers/cart-line.ts`, `cart/index.ts` (number lines) | Signed-in only, one unit. Adding to the cart only checks the number is free; every checkout re-pricing holds it for the shopper for 10 minutes in one atomic write (NUM-04), so of two shoppers paying for one number the second is refused; holds nobody paid for are released by the fulfilment cron |
| `numbers/fulfil.ts`, `models/esim-number-order.model.ts` | Paid → one job per number line, run with the order's eSIMs: the number is the buyer's (free, their hold, or a hold that ran out), its recharge and package marked pending (NUM-05); a number taken meanwhile fails the job and is refunded with the order's failed eSIMs |
| `numbers/storefront.ts`, `/esim/numbers`, `components/esim/number-picker.tsx` | The numbers page: filter by country code, digits and premium; a number's dialog adds the first credit and a data package with the total, then checkout. Guests browse; buying sends them to sign in and back |
| `scripts/esim-dev-number-orders.ts` | End-to-end check of the page, cart, holds, paid orders and the refund of a taken number; cleans up and reports leftovers |
| `numbers/account.ts`, `numbers/install.ts`, `/account/esims/numbers/<id>` | The shopper's numbers (NUM-06/07): listed first in My eSIMs; a number's page reads the card from TopConnect as it opens (at most once a minute, the refresh button every 10 seconds; a failed read shows the last known state) — balance, blocked or not, last use, data packages — and keeps the number "until a year after its last use". Install: QR code, one-tap links, SM-DP+ and activation code, PIN/PUK; only for the owner, after payment |
| `account/install-qr.ts`, `account/numbers-view.ts`, `components/esim/my-numbers.tsx`, `components/esim/install-qr-button.tsx` | My eSIMs list: numbers paged (`npage`, 10 a page) apart from the eSIMs (`page`), shown as cards or a list (the shopper's choice, cookie `esim-numbers-view`); every eSIM and number row has a QR icon that opens its install QR code, read only when opened (`GET /api/esim/me/esims/<id>/qr`, `GET /api/esim/me/numbers/<id>/qr`, owner only; a number as stored, without asking TopConnect) |
| `fulfillment/delivery.ts` (`sendNumberDelivery`), `orders/order-panel.ts` | A handed-over number is emailed (QR attached, manual details; PIN/PUK only in the account) and noticed in the app once; the order page lists number lines with their state and link |
| `numbers/requests.ts`, `numbers/import.ts` (`parseReplacementCard`), Admin → eSIM → Numbers | A new QR code: the shopper asks (fee off the card), a person orders the new profile at TopConnect and moves the number to it there, then pastes the new card's line `ICCID LPA PIN1 PUK1 PIN2 PUK2`; the number takes that ICCID and its codes once `card_stat` shows TopConnect has it there (an ICCID another number has is refused). The shopper gets a notice (pushed to the app) and an email with the new QR code (`numbers/request-notices.ts`; a decline sends its note), and sees "Done" and the new QR code on the number's page (website and app). Check: `scripts/esim-dev-qr-replace.ts` |
| `numbers/ops.ts`, `numbers/op-policy.ts`, `models/esim-number-op.model.ts`, `models/esim-number-sequence.model.ts` | Recharges and data packages on number cards (NUM-05/08/09), made only after payment: one runner at a time holds the TopConnect lock and hands out the account's sequential order ids; each operation keeps its id before sending and resends the same id, so an unclear answer never moves money twice ("must be N" on a resend → the card's transfer log says whether ours went through). A package's price is moved onto the card, then the packet switched on; refused → the price is moved back and that part refunded. Unsettled → `manual`, the admins are told, nothing refunded automatically. Run by settlement and the fulfilment cron |
| `numbers/topup.ts`, `numbers/topup-choice.ts`, `cart/index.ts` (number top-up lines) | Credit or a package bought from the number's page: the hidden "Number top-up" product, `lineAttributes.numberTopup`, the number's owner only, one unit; credit is chosen in the card's currency and priced at the rate plus the FX buffer, packages from the price list |
| `components/esim/number-actions.tsx`, `app/api/esim/me/numbers/<id>/packets` | The number's page: add credit, buy a package, cancel a package the card lists with its code (that one only; unused data not refunded) |
| `cancel/service.ts` (numbers), `fulfillment/refund.ts` (parts) | A number's order refunded in full: queued operations stop, the number is taken back off sale for an admin to check; a failed operation refunds its own share of the line |
| `numbers/admin-adjust.ts`, `numbers/adjust-policy.ts`, `models/esim-number-adjustment.model.ts`, `components/esim/admin/number-credit-dialog.tsx`, `app/api/esim/admin/numbers/[id]/credit` | Admin → eSIM → Numbers → Card credit (wallet icon): the card read from TopConnect, "Add credit" (from the dealer account) or "Deduct credit" (back to it, never below zero), with a reason, confirmed; `sbalance` under the TopConnect lock with a kept order id, as operations do; once per key; the card read again after; an unclear answer is resent by the fulfilment cron; audited |
| `scripts/esim-dev-number-credit.ts` | End-to-end check against the fake gateway: add, deduct, refused below zero, once per key, a lost answer settled without deducting twice |
| `scripts/esim-dev-number-ops.ts` | End-to-end check against the fake gateway: first recharge and package, a counter behind, a lost answer, a refused package moved back and refunded, cancelling, a refunded order |

| `models/esim-code.model.ts`, `lib/esim/codes/parse.ts` | Card codes (卡密): `EsimCodeProduct` says which product — the platform's own or a sub-merchant's (`vendor`) — or one variant, else all its variants, is delivered as codes; `EsimCode` is one code, encrypted (`lib/esim/secrets.ts`), with a keyed fingerprint that refuses the same code twice in a stock and its last characters for lists; pasted codes are one per line (pure) |
| `lib/esim/codes/stock.ts`, `cart/index.ts` | The cart and checkout (patch P10) refuse more units than codes left, the lines of one stock summed. The product itself is an ordinary digital product (no Storify stock), so a product page does not show it sold out |
| `lib/esim/codes/fulfil.ts`, `fulfillment/index.ts` | Paid → one `EsimCodeOrder` per unit, run with the order's eSIMs (patch P3) and by the fulfilment cron; a code is taken in one write that names the job, so a re-run finds it instead of taking another. None left → the unit waits (`waitingStock`), the admins are told, and it gets its code within a minute of an import; given up → refunded like a failed eSIM. A low-stock alert once per pool until an import lifts it |
| `fulfillment/delivery.ts` (`sendCodeDelivery`), `orders/order-panel.ts`, `components/esim/code-reveal.tsx` | Codes are emailed with the product's instructions as soon as they are handed out; a waiting unit sends a "follows shortly" notice and does not hold back the rest; the order closes as delivered when every line is done. The order page (patch P13) lists them with their last characters; the buyer shows one on request (`/api/esim/me/codes/<unit>`), counted on the code (`firstViewedAt`, `views`) |
| `lib/esim/mobile/codes.ts`, app `features/esim/code-list.tsx` | The app: `GET /me/esim-codes` and `POST /me/esim-codes/<unit>/reveal`; "My codes" above the numbers and eSIMs in My eSIMs, tap to show, tap again to copy |
| `admin/codes.ts`, `/admin/esim/codes`, `app/api/esim/admin/codes` | Admin → eSIM → Card codes: set up a product (platform products only; merchants' pools are listed with their name and can be switched off, voided, given up on), selling on/off, instructions, low-stock mark; import (check first), list by status / order / batch, void unsold codes, show one (audited); units waiting for a code with "refund instead". A stock with sales can be switched off, not removed. A whole-order refund stops waiting units; codes handed out stay the buyer's |
| `codes/actions.ts`, `/vendor/esim/codes`, `app/api/esim/vendor/codes` | A sub-merchant's own Card codes under Products (patch P93): the same actions as the admin page through `CodeScope`, held to its own products, pools, codes and waiting units (anything else reads as unknown); reading needs the product view permission, changes and showing a code need product editing; audited with the merchant's name. Its low-stock and sold-out notices go to the merchant (in-app, push, email); the admins still hear of a waiting paid order |
| `fulfillment/refund-amount.ts` (`unitRefundAllocation`), `fulfillment/refund.ts` | On an order with more than one seller, a refund of failed units (eSIMs, codes, numbers) or a cancellation carries which seller gives it back (`refundAllocation`), so a merchant's failed code comes off that merchant's payout only and never the platform's or another merchant's; single-seller orders keep the proportional rule |
| `scripts/esim-dev-codes.ts` | End-to-end check: set-up, import, cart and checkout refusals, a paid order handed its codes, the order page and the buyer's showing, a sold-out line filled by an import, a unit given up and refunded, void, low stock, admin reveal; cleans up and reports leftovers |
| `storefront/sections/numbers.tsx` (`esim-numbers-entry`) | Page-builder block "eSIM: phone numbers": a slim, picture-free entry to `/esim/numbers` — title, line, a few numbers on sale (memorable first; wide screens only), count and starting price, button. Hidden while no number is on sale |
