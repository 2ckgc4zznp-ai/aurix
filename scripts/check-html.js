'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const ensure = (condition, message) => {
  if (!condition) throw new Error(message);
};
const server = read('server.js');
const appHtml = read('app.html');
const englishHtml = read('en.html');
const envExample = read('.env.example');
const gitignore = read('.gitignore');
const packageJson = JSON.parse(read('package.json'));

const idsOf = source => [...source.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
const inlineScriptsOf = source => [...source.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)]
  .map(match => match[1]).filter(source => source.trim().length > 0);
function validateHtml(name, source) {
  const ids = idsOf(source);
  const duplicates = ids.filter((id, index) => ids.indexOf(id) !== index);
  ensure(duplicates.length === 0, name + ' has duplicate IDs: ' + [...new Set(duplicates)].join(', '));
  ensure(!/\son[a-z]+\s*=/i.test(source), name + ' contains inline event handlers blocked by CSP.');
  const scripts = inlineScriptsOf(source);
  ensure(scripts.length > 0, name + ' has no inline JavaScript.');
  scripts.forEach((script, index) => {
    try {
      new Function(script);
    } catch (error) {
      throw new Error(name + ' JavaScript block ' + (index + 1) + ' has a syntax error: ' + error.message);
    }
  });
  return scripts.length;
}

ensure(packageJson.engines && packageJson.engines.node === '>=20', 'Node.js 20 or newer must be declared.');
ensure(server.includes("fs.mkdirSync(path.join(__dirname, 'data'), { recursive: true });"), 'SQLite data directory must be created before the database is opened.');
ensure(server.includes("path.join(__dirname, 'app.html')") && server.includes("path.join(__dirname, 'en.html')"), 'Both frontend pages must be served from tracked root files.');
ensure(server.includes("app.get('/api/store/catalog'") && server.includes("app.post('/api/store/orders'") &&
  server.includes("app.post('/api/support'") && server.includes("app.get('/api/account', requireTelegramUser"), 'A required Mini App API route is missing.');
ensure(server.includes("app.post('/api/store/orders', requireTelegramUser, telegramOrderLimiter, asyncHandler(async (req, res) => {"), 'Store orders must authenticate before rate limiting and use the async error wrapper.');
ensure(server.includes("app.post('/api/public-enquiries', publicEnquiryLimiter, asyncHandler(async (req, res) => {"), 'Public enquiries must use the async error wrapper.');
ensure(server.includes("app.post('/api/support', requireTelegramUser, telegramSupportLimiter, asyncHandler(async (req, res) => {"), 'Support must authenticate first and use its own per-user limit.');
ensure(server.includes('keyGenerator: req =>') && server.includes('req.telegramUser.id'), 'Authenticated rate limits must be keyed by Telegram user ID.');
ensure(server.includes("app.set('trust proxy', 1)"), 'Railway reverse proxy trust must be configured.');
ensure(server.includes("if (!Number.isSafeInteger(authDate) || authDate > now + 30 || now - authDate > 86400)"), 'Telegram initData validity window is not configured as expected.');
ensure(server.includes('frameguard: false') && server.includes("frameAncestors: [\"'self'\", 'https://web.telegram.org', 'https://*.telegram.org']"), 'CSP must allow Telegram Web embedding without X-Frame-Options.');
ensure(server.includes("scriptSrcAttr: [\"'none'\"]") && server.includes('res.locals.cspNonce') &&
  server.includes("scriptSrc: [\"'self'\", 'https://telegram.org', (req, res) =>"), 'Inline scripts must use per-response CSP nonces.');
ensure(!server.includes("scriptSrc: [\"'self'\", 'https://telegram.org', \"'unsafe-inline'\"]"), 'unsafe-inline must not be enabled for script-src.');
ensure(server.includes("WHERE id=? AND status IN") && server.includes("return keyboard.inline_keyboard.length ? keyboard : undefined;"), 'Order status transitions and terminal-state keyboards must be guarded.');
ensure(server.includes("onStart: () => console.log"), 'Bot startup must log from grammY onStart.');
ensure(server.includes("process.exit(1)"), 'Bot startup failure must stop the service process.');
ensure(server.includes("conversationCleanup.unref()") && server.includes("state.expiresAt = Date.now() + CONVERSATION_TTL_MS"), 'Conversation state must have a sliding TTL and cleanup.');
ensure(server.includes("ADMIN_TELEGRAM_ID должен содержать только цифры") && server.includes("!/^\\d+$/.test(ADMIN_ID)"), 'Admin Telegram ID must be validated as numeric.');
ensure(server.includes('Дата (UTC):') && server.includes('Заявка №'), 'Order numbers and UTC timestamps must be labelled consistently.');
ensure(server.includes('const asyncHandler = handler =>') && server.includes("Некорректный формат запроса.") && server.includes('Слишком большой запрос.'), 'Express async and JSON parsing errors must return controlled JSON.');
ensure(server.includes('persistOrderOnce') && server.includes('request_id TEXT') && server.includes('request_hash TEXT') &&
  server.includes('!isValidRequestId(requestId)'), 'Database-backed order idempotency is missing.');
ensure(envExample.includes('BOT_TOKEN=') && envExample.includes('PUBLIC_BASE_URL=') && envExample.includes('ADMIN_TELEGRAM_ID='), '.env.example is missing a required variable.');
ensure(gitignore.includes('.env') && gitignore.includes('data/'), '.gitignore must exclude credentials and SQLite runtime data.');

for (const required of [
  'id="products"', 'id="cartDrawer"', 'id="checkoutForm"', 'id="consent"',
  'id="successState"', 'id="supportOverlay"', 'id="supportForm"',
  'id="portfolio"', 'id="estimator"', 'id="account"', 'id="reviews"',
  'id="accountOrders"', '/api/store/catalog', '/api/store/orders',
  '/api/support', '/api/account', 'requestId:getRequestId(ORDER_REQUEST_KEY)',
  'clearRequestId(ORDER_REQUEST_KEY)', 'id="snowfall"', 'snowfall-flake'
]) ensure(appHtml.includes(required), 'Mini App is missing required feature: ' + required);
ensure(appHtml.includes('prefers-reduced-motion:reduce') || appHtml.includes('prefers-reduced-motion: reduce'), 'Mini App must respect reduced-motion preferences.');
ensure(appHtml.includes("const CART_STORAGE_KEY='aurix_cart_v1'") && appHtml.includes('restoreCart();') && appHtml.includes('persistCart();'), 'Mini App cart persistence is missing.');
ensure(appHtml.includes('syncEstimatorPrices(state.items)') && appHtml.includes('data-product-id="landing"'), 'Estimator must use live catalogue prices.');

for (const required of [
  '<html lang="en">', 'id="enquiryForm"', '/api/public-enquiries',
  'name="email"', 'name="service"', 'id="consent"',
  'requestId:getEnquiryRequestId()', 'new AbortController()'
]) ensure(englishHtml.includes(required), 'English website is missing required feature: ' + required);

const appScriptCount = validateHtml('Mini App', appHtml);
const englishScriptCount = validateHtml('English website', englishHtml);
console.log('AURIX checks passed: server hardening, Telegram auth, idempotent orders, error handling, frontend routes, unique IDs, CSP compatibility, accessibility and ' +
  appScriptCount + ' Mini App script block(s) plus ' + englishScriptCount + ' English script block(s).');
