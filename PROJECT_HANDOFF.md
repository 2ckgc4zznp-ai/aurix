# AURIX — project handoff

Last updated: 2026-12-19

## Purpose
AURIX is a Telegram Mini App / web studio storefront for presenting web-development and design services, collecting project enquiries, and letting Telegram users view their own requests.

## Source of truth
- GitHub repository: https://github.com/2ckgc4zznp-ai/aurix
- Branch: main
- Latest recorded commit: 18079af66ce7329f7b6e776f0536b2bf3d2f1249
- Important files:
  - `app.html` — storefront UI, styles, client-side interactions, catalog, cart, estimator, account view, support and checkout forms.
  - `server.js` — Express API, Telegram bot, SQLite persistence, Telegram Mini App authentication, order/support workflows and admin functions.
  - `scripts/check-html.js` — static quality checks.
  - `package.json` — scripts and dependencies.

## Hosting
- Railway service: `aurix-bot`
- Public app: https://aurix-bot-production.up.railway.app/app
- Telegram bot: @AurixWebBot
- Railway project/service identifiers are available in the connected Railway project; do not hardcode or expose secrets in documentation.
- Persistent SQLite data is stored under `/app/data` on the Railway volume.
- Environment variable names used by the service: `BOT_TOKEN`, `ADMIN_TELEGRAM_ID`, `PUBLIC_BASE_URL`. Never commit their values.

## Implemented functionality
- Service catalog loaded from the server.
- Category filters and add/remove cart interactions.
- Project estimator synchronized to catalog base prices.
- Telegram Mini App authenticated order submission.
- Telegram support message submission.
- User-specific account/order list.
- Telegram bot menu, customer actions and admin workflows.
- SQLite storage for orders, support messages and settings.
- Basic security controls including Helmet, rate limiting, input validation and Telegram initData verification.
- Reduced-motion handling and responsive layout work.
- Cart persistence using localStorage key `aurix_cart_v1`; restored entries are filtered against current catalog IDs. Successful order submission clears the saved cart.
- Quality check verifies cart persistence and catalog-ID filtering.

## Latest verification
- Latest Railway deployment for commit `18079af66ce7329f7b6e776f0536b2bf3d2f1249` reported `SUCCESS` on 2026-12-19.
- The preceding quality-check script reported passing server syntax, authenticated account, unique HTML IDs, accessibility, catalog, checkout, support and Mini App script checks.
- A successful deployment and static checks do not prove every live customer workflow works end-to-end.

## Known gaps / next-version priorities
1. Test a real Telegram order from Mini App through SQLite storage to admin notification.
2. Test support message delivery and admin reply flow end-to-end.
3. Test account isolation with more than one Telegram user.
4. Test responsive layout on several real device sizes and browsers.
5. Review keyboard navigation, focus trapping/restoration, form errors and screen-reader labels.
6. Add/verify automated database backups and a restore procedure.
7. Run dependency/security audit and review rate limits, input validation and admin authorization.
8. Decide on a payment provider and legal/payment availability before implementing online payments. No payment processing is currently connected.
9. Add proper real client portfolio examples and verified reviews only with permission.
10. Improve visual hierarchy, content clarity, loading/empty/error states and overall brand consistency.

## Development rules
- Inspect current files and SHAs before editing.
- Keep secrets out of GitHub and chat.
- Make small, reviewable commits.
- Run syntax and quality checks before deployment.
- Never create fake customer orders or support messages as tests in production.
- Confirm deployment status and inspect logs after each release.
- Do not claim the system is fully secure or fully tested without evidence.

This file is a handoff note. The complete source code and its commit history remain in the GitHub repository.

## International website update — 2026-12-19
- Added English landing page: `en.html`, served at `/en`.
- Root route now selects `/en` for browsers whose preferred language begins with English; otherwise it opens `/app`.
- Added EN and Русский language switches between the English and Russian storefronts.
- Added public enquiry endpoint `POST /api/public-enquiries` with input validation, consent requirement, a honeypot field and rate limiting.
- English website enquiries are stored in the existing SQLite orders table with source `website_en` and are sent to the existing Telegram admin notification workflow.
- No payment provider is connected. The English site asks customers to request a quote; payment terms must be agreed separately.
- The English site has a concept-portfolio notice and does not claim demo work as paid client work.
- Deployment of commit `a16febeff547fd106d6fdb8de270fbc2f289f23f` reported SUCCESS. Subsequent language-switch commits are in GitHub and require deployment verification.
- Live end-to-end submission of an English enquiry has not yet been tested; do not claim it has been tested.
