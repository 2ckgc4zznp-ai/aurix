'use strict';
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const htmlPath = path.join(root, 'app.html');
const serverPath = path.join(root, 'server.js');
const englishPath = path.join(root, 'en.html');
if (!fs.existsSync(englishPath)) throw new Error('English landing page is missing: ' + englishPath);
if (!fs.existsSync(htmlPath)) throw new Error('Mini App page is missing: ' + htmlPath);
if (!fs.existsSync(serverPath)) throw new Error('Server file is missing: ' + serverPath);

const server = fs.readFileSync(serverPath, 'utf8');
if (!server.includes("https://web.telegram.org")) {
  throw new Error('CSP does not allow Telegram Web to embed the Mini App.');
}
if (!server.includes("req.body?.consent !== true")) {
  throw new Error('Server must validate explicit order consent.');
}
if (!server.includes("app.post('/api/store/orders', requireTelegramUser, telegramOrderLimiter, asyncHandler(async (req, res) => {")) {
  throw new Error('Store order route must authenticate Telegram init data before applying the per-user rate limit.');
}
for (const required of ["frameguard: false", "scriptSrcAttr: [\"'none'\"]", "86400", "keyGenerator: req => `telegram:${req.telegramUser.id}`", "WHERE id=? AND status IN", "onStart: () => console.log", "const asyncHandler = handler =>", "persistOrderOnce", "request_id TEXT", "request_hash TEXT", "!isValidRequestId(requestId)", "telegramSupportLimiter", "Дата (UTC):", "ADMIN_TELEGRAM_ID должен содержать только цифры", "conversationCleanup.unref()", "process.exit(1)"]) {
  if (!server.includes(required)) throw new Error('Server hardening check failed: ' + required);
}
if (server.includes("scriptSrc: [\"'self'\", 'https://telegram.org', \"'unsafe-inline'\"]")) {
  throw new Error('Inline scripts must use per-response CSP nonces, not unsafe-inline.');
}
if (!fs.existsSync(path.join(root, '.env.example')) || !fs.existsSync(path.join(root, '.gitignore'))) {
  throw new Error('Environment template or gitignore is missing.');
}
if (!server.includes("path.join(__dirname, 'app.html')") || !server.includes("path.join(__dirname, 'en.html')") || !server.includes("app.post('/api/public-enquiries'")) {
  throw new Error('Mini App route does not point to the tracked app.html file.');
}
const priceCommand = server.match(/bot\.command\('setstoreprice'[\s\S]*?\.split\(\/([^/]+)\/\)/);
if (!priceCommand || priceCommand[1] !== '\\s+') {
  throw new Error('Store price command has an invalid whitespace pattern.');
}
const orderJoin = server.match(/\.filter\(Boolean\)\.join\('([^']+)'\)/);
if (!orderJoin || orderJoin[1] !== '\\n') {
  throw new Error('Store order details must use real newline separators.');
}

if (!server.includes("app.get('/api/store/catalog'") || !server.includes("app.post('/api/store/orders'") || !server.includes("app.post('/api/support'") || !server.includes("app.get('/api/account', requireTelegramUser")) {
  throw new Error('Store catalog, checkout, or support endpoint is missing.');
}
const english = fs.readFileSync(englishPath, 'utf8');
for (const required of ['<html lang="en">','id="enquiryForm"','/api/public-enquiries','name="email"','name="service"','id="consent"','requestId:getEnquiryRequestId()','new AbortController()']) {
  if (!english.includes(required)) throw new Error('English website is missing required element: ' + required);
}
const englishIds = [...english.matchAll(/\\bid="([^"]+)"/g)].map(match => match[1]);
const duplicateEnglishIds = englishIds.filter((id, index) => englishIds.indexOf(id) !== index);
if (duplicateEnglishIds.length) throw new Error('Duplicate English page ids found: ' + [...new Set(duplicateEnglishIds)].join(', '));
const extractInlineScripts = source => [...source.matchAll(/<script\\b(?![^>]*\\bsrc=)[^>]*>([\\s\\S]*?)<\\/script>/gi)]
  .map(match => match[1]).filter(source => source.trim().length > 0);
const englishScripts = extractInlineScripts(english);
if (englishScripts.length === 0) throw new Error('No inline English website script found.');
englishScripts.forEach((source, index) => {
  try { new Function(source); }
  catch (error) { throw new Error('English website JavaScript block ' + (index + 1) + ' has a syntax error: ' + error.message); }
});
if (/\\son[a-z]+\\s*=/i.test(html) || /\\son[a-z]+\\s*=/i.test(english)) {
  throw new Error('Inline HTML event handlers are forbidden by script-src-attr.');
}
if (!html.includes('requestId:getRequestId(ORDER_REQUEST_KEY)') || !html.includes('clearRequestId(ORDER_REQUEST_KEY)')) {
  throw new Error('Mini App checkout must reuse and clear idempotency keys safely.');
}
const gitignore = fs.readFileSync(path.join(root, '.gitignore'), 'utf8');
if (!gitignore.includes('.env') || !gitignore.includes('data/')) throw new Error('.gitignore must exclude secrets and SQLite runtime data.');
const envExample = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
if (!envExample.includes('BOT_TOKEN=') || !envExample.includes('PUBLIC_BASE_URL=') || !envExample.includes('ADMIN_TELEGRAM_ID=')) {
  throw new Error('.env.example is missing a required configuration variable.');
}
const html = fs.readFileSync(htmlPath, 'utf8');
for (const required of ['id="products"','id="cartDrawer"','id="checkoutForm"','id="consent"','id="successState"','id="supportOverlay"','id="supportForm"','id="supportMessage"','id="portfolio"','id="estimator"','id="account"','id="reviews"','id="accountOrders"','id="refreshAccount"','aria-label="Основная навигация"','/api/store/catalog','/api/store/orders','/api/support','/api/account']) {
  if (!html.includes(required)) throw new Error('Mini App is missing required store element: ' + required);
}

if (!html.includes('id="snowfall"') || !html.includes('snowfall-flake') || !html.includes('@keyframes snowfall-drift')) {
  throw new Error('Animated snowfall background is missing.');
}
const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
const duplicateIds = ids.filter((id, index) => ids.indexOf(id) !== index);
if (duplicateIds.length) throw new Error('Duplicate HTML ids found: ' + [...new Set(duplicateIds)].join(', '));
if (!html.includes('button:active') || !html.includes('transform: none !important;')) {
  throw new Error('Button interactions must not apply scale or transform effects.');
}
const inlineScripts = [...html.matchAll(/<script\b(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)]
  .map(match => match[1])
  .filter(source => source.trim().length > 0);
if (inlineScripts.length === 0) throw new Error('No inline Mini App script found.');
inlineScripts.forEach((source, index) => {
  try {
    new Function(source);
  } catch (error) {
    throw new Error('Mini App JavaScript block ' + (index + 1) + ' has a syntax error: ' + error.message);
  }
});
if (!html.includes('prefers-reduced-motion:reduce') && !html.includes('prefers-reduced-motion: reduce')) throw new Error('Reduced-motion accessibility support is missing.');
if (!html.includes('snow-ground') || !html.includes('animationiteration')) throw new Error('Snow accumulation effect is missing.');
if (html.includes('ориентир)') || html.includes('+1 000 ₽') || html.includes('+1 500 ₽')) throw new Error('Estimator must not invent unapproved add-on prices.');
if (!html.includes('syncEstimatorPrices(state.items)') || !html.includes('data-product-id="landing"')) throw new Error('Estimator must use live catalog prices.');
if (!html.includes("const CART_STORAGE_KEY='aurix_cart_v1'") || !html.includes('restoreCart();') || !html.includes('persistCart();')) {
  throw new Error('Cart must persist safely across Mini App reloads and discard unknown product ids.');
}
if (!server.includes('WHERE telegram_user_id = ?') || !server.includes('req.telegramUser.id')) throw new Error('Client account query must be scoped to the authenticated Telegram user.');
console.log('AURIX quality checks passed: server, authenticated account, unique HTML ids, accessibility, catalog, checkout, support and ' + inlineScripts.length + ' Mini App script block(s).');
