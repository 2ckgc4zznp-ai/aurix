'use strict';
require('dotenv').config();

const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const Database = require('better-sqlite3');
const crypto = require('crypto');
const path = require('path'); 
const fs = require('fs');
const { Bot, InlineKeyboard } = require('grammy');

const REQUIRED = ['BOT_TOKEN'];
for (const key of REQUIRED) {
  const value = process.env[key];
  if (!value || value.includes('PASTE_') || value.includes('your-domain')) {
    console.error(`Не настроена переменная ${key} в .env`);
    process.exit(1);
  }
}
const PUBLIC_BASE_URL = (process.env.PUBLIC_BASE_URL || '').replace(/\/+$/, '');
if (PUBLIC_BASE_URL && !/^https:\/\//i.test(PUBLIC_BASE_URL)) {
  console.error('PUBLIC_BASE_URL должен начинаться с https://');
  process.exit(1);
}


const app = express();
const bot = new Bot(process.env.BOT_TOKEN);
fs.mkdirSync(path.join(__dirname, 'data'), { recursive: true });
const db = new Database(path.join(__dirname, 'data', 'aurix.sqlite'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(`
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  telegram_user_id TEXT NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  customer_name TEXT NOT NULL,
  service TEXT NOT NULL,
  budget TEXT NOT NULL DEFAULT '',
  details TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new'
    CHECK(status IN ('new','in_progress','done','cancelled')),
  source TEXT NOT NULL DEFAULT 'bot',
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_orders_status_created ON orders(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_tg_user ON orders(telegram_user_id);
CREATE TABLE IF NOT EXISTS support_messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  telegram_user_id TEXT NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`);

// Safe additive migrations for existing persistent SQLite volumes.
const orderColumnNames = new Set(db.pragma('table_info(orders)').map(column => column.name));
if (!orderColumnNames.has('request_id')) db.exec('ALTER TABLE orders ADD COLUMN request_id TEXT');
if (!orderColumnNames.has('request_hash')) db.exec('ALTER TABLE orders ADD COLUMN request_hash TEXT');
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_idempotency ON orders(telegram_user_id, request_id) WHERE request_id IS NOT NULL');

const DEFAULT_SETTINGS = {
  priceStart: 'от 500 ₽',
  priceBusiness: 'от 2 500 ₽',
  pricePremium: 'от 5 000 ₽',
  telegramContact: '@aurix_support',
  storePriceLanding: '500',
  storePriceBusiness: '2500',
  storePricePremium: '5000',
  storePriceDesign: '0'
};

const STORE_PRODUCTS = [
  {
    id: 'landing',
    category: 'Сайты',
    name: 'Сайт-визитка',
    description: 'Небольшой сайт на одной странице: расскажет о вас или вашем деле, покажет главное и даст клиенту понятный способ связаться.',
    priceKey: 'storePriceLanding',
    icon: '↗',
    label: 'Сайт на одной странице'
  },
  {
    id: 'business',
    category: 'Сайты',
    name: 'Сайт для бизнеса',
    description: 'Сайт для компании или частного специалиста. Разложим услуги по страницам, добавим нужную информацию и сделаем так, чтобы клиенту было легко сориентироваться.',
    priceKey: 'storePriceBusiness',
    icon: '▦',
    label: 'Сайт для компании'
  },
  {
    id: 'premium',
    category: 'Сайты',
    name: 'Сайт с несколькими страницами или интернет-магазин',
    description: 'Если одной страницы уже мало: несколько разделов, каталог или магазин. Состав работ обсудим заранее, чтобы не добавлять ненужные функции.',
    priceKey: 'storePricePremium',
    icon: '◇',
    label: 'Расширенный'
  },
  {
    id: 'design',
    category: 'Дизайн',
    name: 'Дизайн и доработка',
    description: 'Если сайт уже есть, но что-то выглядит или работает не так: разберу конкретные места и помогу поправить дизайн, тексты или отдельные блоки.',
    priceKey: 'storePriceDesign',
    icon: '✳',
    label: 'Доработка существующего сайта'
  }
];
const putSetting = db.prepare(`
  INSERT INTO settings(key,value) VALUES(?,?)
  ON CONFLICT(key) DO NOTHING
`);
for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) putSetting.run(key, value);

const ADMIN_ID = String(process.env.ADMIN_TELEGRAM_ID || '').trim();
if (ADMIN_ID && !/^\d+$/.test(ADMIN_ID)) {
  console.error('ADMIN_TELEGRAM_ID должен содержать только цифры.');
  process.exit(1);
}
const isAdmin = ctx => ADMIN_ID.length > 0 && String(ctx.from?.id) === ADMIN_ID;
const APP_URL = PUBLIC_BASE_URL ? `${PUBLIC_BASE_URL}/app` : null;
const conversation = new Map();
const CONVERSATION_TTL_MS = 30 * 60 * 1000;
const MAX_CONVERSATIONS = 5000;
function setConversation(userId, state) {
  const key = String(userId);
  if (!conversation.has(key) && conversation.size >= MAX_CONVERSATIONS) {
    const oldestKey = conversation.keys().next().value;
    if (oldestKey !== undefined) conversation.delete(oldestKey);
  }
  conversation.set(key, { ...state, expiresAt: Date.now() + CONVERSATION_TTL_MS });
}
function getConversation(userId) {
  const key = String(userId);
  const state = conversation.get(key);
  if (!state) return null;
  if (!Number.isFinite(state.expiresAt) || state.expiresAt <= Date.now()) {
    conversation.delete(key);
    return null;
  }
  state.expiresAt = Date.now() + CONVERSATION_TTL_MS;
  conversation.delete(key);
  conversation.set(key, state);
  return state;
}
const conversationCleanup = setInterval(() => {
  const now = Date.now();
  for (const [key, state] of conversation) {
    if (!Number.isFinite(state.expiresAt) || state.expiresAt <= now) conversation.delete(key);
  }
}, 5 * 60 * 1000);
conversationCleanup.unref();

const STATUS_LABELS = {
  new: 'Новая',
  in_progress: 'В работе',
  done: 'Завершена',
  cancelled: 'Отменена'
};

function mainKeyboard() {
  const keyboard = new InlineKeyboard();
  if (APP_URL) keyboard.webApp('🛍 Каталог услуг', APP_URL).row();
  return keyboard
    .text('✍️ Оставить заявку', 'customer:order').text('💰 Цены и услуги', 'customer:prices').row()
    .text('🖼 Портфолио', 'customer:portfolio').text('💬 Связаться', 'customer:support');
}
function adminKeyboard() {
  return new InlineKeyboard()
    .text('🆕 Новые заявки', 'admin:list:new').text('📋 Все заявки', 'admin:list:all').row()
    .text('📊 Статистика', 'admin:stats').text('⚙️ Помощь', 'admin:help').row()
    .text('↩️ Главное меню', 'customer:menu');
}
function formatOrder(order) {
  return [
    `Заявка №${order.id}`,
    `Клиент: ${order.customer_name}`,
    `Telegram: ${order.username ? '@' + order.username : 'ID ' + order.telegram_user_id}`,
    `Услуга: ${order.service}`,
    `Бюджет: ${order.budget || 'не указан'}`,
    `Описание: ${order.details || '—'}`,
    `Статус: ${STATUS_LABELS[order.status] || order.status}`,
    `Дата (UTC): ${order.created_at}`
  ].join('\n');
}
function orderAdminKeyboard(id, status) {
  const keyboard = new InlineKeyboard();
  if (status === 'new') keyboard.text('Взять в работу', `admin:status:${id}:in_progress`);
  if (status === 'in_progress') keyboard.text('Завершить', `admin:status:${id}:done`);
  if (status === 'new' || status === 'in_progress') keyboard.text('Отменить', `admin:status:${id}:cancelled`);
  return keyboard.inline_keyboard.length ? keyboard : undefined;
}
function persistOrderOnce({ telegramUserId, requestId, requestHash, insert }) {
  return db.transaction(() => {
    const existing = db.prepare('SELECT id, request_hash FROM orders WHERE telegram_user_id=? AND request_id=?').get(String(telegramUserId), requestId);
    if (existing) {
      return existing.request_hash === requestHash
        ? { id: existing.id, duplicate: true }
        : { conflict: true };
    }
    const result = insert();
    return { id: result.lastInsertRowid, duplicate: false };
  })();
}
function isValidRequestId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{16,80}$/.test(value);
}
function settings() {
  return Object.fromEntries(db.prepare('SELECT key,value FROM settings').all().map(x => [x.key, x.value]));
}
function storeCatalog() {
  const values = settings();
  return STORE_PRODUCTS.map(product => {
    const rawPrice = Number(values[product.priceKey]);
    const price = Number.isSafeInteger(rawPrice) && rawPrice >= 0 && rawPrice <= 1000000 ? rawPrice : 0;
    return {
      id: product.id,
      category: product.category,
      name: product.name,
      description: product.description,
      icon: product.icon,
      label: product.label,
      price,
      priceLabel: price > 0 ? 'от ' + price.toLocaleString('ru-RU') + ' ₽' : 'по запросу'
    };
  });
}
async function notifyAdmin(text, replyMarkup) {
  if (!ADMIN_ID) return;
  try {
    await bot.api.sendMessage(ADMIN_ID, text, replyMarkup ? { reply_markup: replyMarkup } : {});
  } catch (error) {
    console.error('Не удалось отправить сообщение администратору:', error.message);
  }
}
function startOrder(ctx) {
  setConversation(ctx.from.id, { step: 'name', values: {} });
  return ctx.reply(
    'Отлично, давай оформим заявку. Напиши, как к тебе обращаться.\n\nДля отмены отправь /cancel.',
    { reply_markup: new InlineKeyboard().text('✖️ Отменить заявку', 'customer:cancel') }
  );
}
async function completeChatOrder(ctx, state) {
  const u = ctx.from;
  const stmt = db.prepare(`
    INSERT INTO orders(telegram_user_id,username,customer_name,service,budget,details,source)
    VALUES(?,?,?,?,?,?,?)
  `);
  const result = stmt.run(
    String(u.id), u.username || '', state.values.name,
    state.values.service, state.values.budget, state.values.details, 'bot_chat'
  );
  conversation.delete(String(u.id));
  await ctx.reply(
    `Заявка №${result.lastInsertRowid} принята!\nЯ получил заявку и свяжусь с тобой. Спасибо!`,
    { reply_markup: mainKeyboard() }
  );
  const order = db.prepare('SELECT * FROM orders WHERE id=?').get(result.lastInsertRowid);
  await notifyAdmin(`◼️ Новая заявка из бота\n\n${formatOrder(order)}`, orderAdminKeyboard(order.id, order.status));
}
async function handleConversation(ctx) {
  const key = String(ctx.from.id);
  const state = getConversation(key);
  if (!state || !ctx.message?.text) return false;
  const value = ctx.message.text.trim();
  if (value.startsWith('/')) return false;

  if (state.step === 'name') {
    if (value.length < 2 || value.length > 60) {
      await ctx.reply('Имя должно содержать от 2 до 60 символов. Попробуй ещё раз.');
      return true;
    }
    state.values.name = value;
    state.step = 'service';
    await ctx.reply('Какой сайт тебе нужен?', {
      reply_markup: new InlineKeyboard()
        .text('🌐 Сайт-визитка', 'order:service:Сайт-визитка').row()
        .text('🏢 Сайт для бизнеса', 'order:service:Сайт для бизнеса').row()
        .text('🛒 Интернет-магазин', 'order:service:Интернет-магазин').row()
        .text('🎨 Дизайн или доработка', 'order:service:Дизайн или доработка').row()
        .text('💡 Другая задача', 'order:service:Другая задача').row()
        .text('✖️ Отменить', 'customer:cancel')
    });
    return true;
  }
  if (state.step === 'service') {
    await ctx.reply('Выбери услугу кнопкой под предыдущим сообщением. Если кнопки не видно, отправь /cancel и начни заново командой /order.');
    return true;
  }
  if (state.step === 'budget') {
    state.values.budget = value.slice(0, 60);
    state.step = 'details';
    await ctx.reply('Коротко опиши идею и необходимые функции. Можно написать «пока не знаю».');
    return true;
  }
  if (state.step === 'details') {
    state.values.details = value.slice(0, 1000);
    await completeChatOrder(ctx, state);
    return true;
  }
  return false;
}

bot.command('start', async ctx => {
  conversation.delete(String(ctx.from.id));
  await ctx.reply(
    'AURIX · DIGITAL STUDIO\n\nПривет! Помогаю запускать сайты для бизнеса и личных проектов. Выберите, что вам сейчас нужно — каталог, консультация или заявка.',
    { reply_markup: mainKeyboard() }
  );
});
bot.command('menu', ctx => ctx.reply('AURIX · Главное меню\nВыберите, что хотите сделать:', { reply_markup: mainKeyboard() }));
bot.callbackQuery('customer:menu', async ctx => {
  await ctx.answerCallbackQuery();
  await ctx.reply('AURIX · Главное меню\nВыберите, что хотите сделать:', { reply_markup: mainKeyboard() });
});
bot.command('order', startOrder);
bot.command('cancel', async ctx => {
  conversation.delete(String(ctx.from.id));
  await ctx.reply('Оформление отменено. Главное меню:', { reply_markup: mainKeyboard() });
});
bot.command('prices', async ctx => {
  const s = settings();
  await ctx.reply(
    `УСЛУГИ AURIX\n\nСайт-визитка — ${s.priceStart}\nСайт для бизнеса — ${s.priceBusiness}\nРасширенный сайт — ${s.pricePremium}\n\nТочная стоимость зависит от объёма и функций. Согласуем её до начала работы.`,
    { reply_markup: mainKeyboard() }
  );
});
bot.command('myid', ctx => ctx.reply(`Твой Telegram ID: ${ctx.from.id}`));
bot.command('support', async ctx => {
  setConversation(ctx.from.id, { step: 'support', values: {} });
  await ctx.reply('Напиши одним сообщением, чем мы можем помочь. Для отмены отправь /cancel.');
});
bot.command('admin', async ctx => {
  if (!isAdmin(ctx)) return ctx.reply('Доступ закрыт.');
  await ctx.reply('Панель управления AURIX', { reply_markup: adminKeyboard() });
});
bot.command('setstoreprice', async ctx => {
  if (!isAdmin(ctx)) return ctx.reply('Доступ закрыт.');
  const parts = ctx.message.text.trim().split(/\s+/);
  const keyMap = {
    landing: 'storePriceLanding',
    business: 'storePriceBusiness',
    premium: 'storePricePremium',
    design: 'storePriceDesign'
  };
  const key = keyMap[parts[1]];
  const amount = Number(parts[2]);
  if (!key || !Number.isSafeInteger(amount) || amount < 0 || amount > 1000000) {
    return ctx.reply('Формат:\n/setstoreprice landing 500\n/setstoreprice business 2500\n/setstoreprice premium 5000\n/setstoreprice design 0 (цена по запросу)');
  }
  db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
    .run(key, String(amount));
  await ctx.reply(amount === 0 ? 'Цена установлена: по запросу.' : 'Цена обновлена: от ' + amount.toLocaleString('ru-RU') + ' ₽');
});
bot.command('shop', async ctx => {
  if (!APP_URL) return ctx.reply('Магазин пока не настроен. Сообщи администратору.');
  await ctx.reply('Магазин AURIX — выбери услуги и отправь заказ:', {
    reply_markup: new InlineKeyboard().webApp('Открыть магазин', APP_URL)
  });
});
bot.command('setprice', async ctx => {
  if (!isAdmin(ctx)) return ctx.reply('Доступ закрыт.');
  const parts = ctx.message.text.trim().split(/\s+/);
  const keyMap = { start: 'priceStart', business: 'priceBusiness', premium: 'pricePremium' };
  const key = keyMap[parts[1]];
  const value = parts.slice(2).join(' ').trim();
  if (!key || !value || value.length > 80) {
    return ctx.reply('Формат:\n/setprice start от 700 ₽\n/setprice business от 3000 ₽\n/setprice premium от 6000 ₽');
  }
  db.prepare('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, value);
  await ctx.reply(`Цена обновлена: ${value}`);
});
bot.command('reply', async ctx => {
  if (!isAdmin(ctx)) return ctx.reply('Доступ закрыт.');
  const match = ctx.message.text.match(/^\/reply(?:@\w+)?\s+(\d+)\s+([\s\S]+)$/);
  if (!match) return ctx.reply('Формат: /reply TELEGRAM_ID текст сообщения');
  try {
    await bot.api.sendMessage(match[1], `Сообщение от AURIX:\n\n${match[2].slice(0, 3500)}`);
    await ctx.reply('Сообщение отправлено.');
  } catch {
    await ctx.reply('Не удалось отправить сообщение. Возможно, клиент не запускал бота.');
  }
});

bot.callbackQuery('customer:order', async ctx => {
  await ctx.answerCallbackQuery();
  await startOrder(ctx);
});
bot.callbackQuery('customer:prices', async ctx => {
  await ctx.answerCallbackQuery();
  const s = settings();
  await ctx.reply(
    `💰 УСЛУГИ И ЦЕНЫ\n\n🌐 Сайт-визитка — ${s.priceStart}\n🏢 Сайт для бизнеса — ${s.priceBusiness}\n🛒 Расширенный сайт / магазин — ${s.pricePremium}\n\nСтоимость предварительная: точную сумму назову после обсуждения задачи. До начала работы согласуем объём и цену.`,
    { reply_markup: mainKeyboard() }
  );
});
bot.callbackQuery('customer:portfolio', async ctx => {
  await ctx.answerCallbackQuery();
  await ctx.reply('🖼 ПОРТФОЛИО\n\nСейчас собираю примеры работ в одном месте. Пока можно написать, какой сайт вам нужен — расскажу о подходящем формате и покажу доступные примеры лично.', { reply_markup: new InlineKeyboard().text('💬 Обсудить проект', 'customer:support').row().text('↩️ В главное меню', 'customer:menu') });
});
bot.callbackQuery('customer:support', async ctx => {
  await ctx.answerCallbackQuery();
  setConversation(ctx.from.id, { step: 'support', values: {} });
  await ctx.reply('💬 Напишите сообщение одним текстом — я прочитаю и отвечу здесь. Чтобы вернуться в меню, отправьте /menu.');
});
bot.callbackQuery('customer:cancel', async ctx => {
  await ctx.answerCallbackQuery({ text: 'Заявка отменена' });
  conversation.delete(String(ctx.from.id));
  await ctx.reply('Заявка отменена. Возвращаю в главное меню:', { reply_markup: mainKeyboard() });
});
bot.callbackQuery(/^order:service:(.+)$/, async ctx => {
  await ctx.answerCallbackQuery();
  const state = getConversation(ctx.from.id);
  if (!state || state.step !== 'service') return ctx.reply('Начни оформление заново командой /order.');
  state.values.service = ctx.match[1];
  state.step = 'budget';
  await ctx.reply('Какой бюджет планируешь? Например: до 2 500 ₽, 2 500–5 000 ₽ или «обсудим».');
});

bot.callbackQuery(/^support:reply:(\d+)$/, async ctx => {
  if (!isAdmin(ctx)) {
    await ctx.answerCallbackQuery({ text: 'Доступ закрыт', show_alert: true });
    return;
  }
  await ctx.answerCallbackQuery({ text: 'Напиши ответ следующим сообщением.' });
  const supportId = Number(ctx.match[1]);
  const ticket = db.prepare('SELECT * FROM support_messages WHERE id=?').get(supportId);
  if (!ticket) return ctx.reply('Обращение не найдено.');
  setConversation(ctx.from.id, { step: 'admin_support_reply', values: { supportId, userId: ticket.telegram_user_id } });
  await ctx.reply('Ответ на обращение #' + supportId + '. Напиши текст следующим сообщением или отправь /cancel.');
});

bot.callbackQuery(/^admin:list:(new|all)$/, async ctx => {
  await ctx.answerCallbackQuery();
  if (!isAdmin(ctx)) return ctx.reply('Доступ закрыт.');
  const mode = ctx.match[1];
  const rows = mode === 'new'
    ? db.prepare("SELECT * FROM orders WHERE status='new' ORDER BY id DESC LIMIT 10").all()
    : db.prepare('SELECT * FROM orders ORDER BY id DESC LIMIT 10').all();
  if (!rows.length) return ctx.reply('Заявок пока нет.');
  for (const order of rows) {
    const keyboard = orderAdminKeyboard(order.id, order.status);
    await ctx.reply(formatOrder(order), keyboard ? { reply_markup: keyboard } : {});
  }
});
bot.callbackQuery('admin:stats', async ctx => {
  await ctx.answerCallbackQuery();
  if (!isAdmin(ctx)) return ctx.reply('Доступ закрыт.');
  const counts = db.prepare('SELECT status, COUNT(*) AS count FROM orders GROUP BY status').all();
  const total = counts.reduce((sum, x) => sum + x.count, 0);
  const lines = Object.entries(STATUS_LABELS).map(([key,label]) => `${label}: ${counts.find(x => x.status === key)?.count || 0}`);
  await ctx.reply(`СТАТИСТИКА AURIX\nВсего заявок: ${total}\n${lines.join('\n')}`);
});
bot.callbackQuery('admin:help', async ctx => {
  await ctx.answerCallbackQuery();
  if (!isAdmin(ctx)) return ctx.reply('Доступ закрыт.');
  await ctx.reply(
    'КОМАНДЫ АДМИНИСТРАТОРА\n/admin — панель\n/setprice start от 700 ₽ — изменить стартовую цену\n/setprice business от 3000 ₽ — цена тарифа Бизнес\n/setprice premium от 6000 ₽ — цена расширенного сайта\n/reply TELEGRAM_ID текст — ответить клиенту\n/myid — узнать свой Telegram ID'
  );
});
bot.callbackQuery(/^admin:status:(\d+):(in_progress|done|cancelled)$/, async ctx => {
  await ctx.answerCallbackQuery();
  if (!isAdmin(ctx)) return ctx.reply('Доступ закрыт.');
  const id = Number(ctx.match[1]);
  const status = ctx.match[2];
  const allowedPreviousStatuses = status === 'in_progress' ? ['new'] : status === 'done' ? ['in_progress'] : ['new', 'in_progress'];
  const placeholders = allowedPreviousStatuses.map(() => '?').join(',');
  const result = db.prepare(`UPDATE orders SET status=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND status IN (${placeholders})`)
    .run(status, id, ...allowedPreviousStatuses);
  if (!result.changes) return ctx.reply('Статус уже изменён или такой переход недоступен. Обнови список заявок.');
  const order = db.prepare('SELECT * FROM orders WHERE id=?').get(id);
  const keyboard = orderAdminKeyboard(id, status);
  await ctx.reply(`Статус заявки №${id} изменён: ${STATUS_LABELS[status]}.`, keyboard ? { reply_markup: keyboard } : {});
  try {
    await bot.api.sendMessage(order.telegram_user_id, `Обновление по заявке №${id}: статус — ${STATUS_LABELS[status]}.`);
  } catch (error) {
    console.warn('Не удалось уведомить клиента о статусе:', error.message);
  }
});

bot.on('message:text', async ctx => {
  if (isAdmin(ctx)) {
    const adminState = getConversation(ctx.from.id);
    if (adminState?.step === 'admin_support_reply') {
      const answer = ctx.message.text.trim().slice(0, 3500);
      if (answer.startsWith('/') && answer !== '/cancel') {
        await ctx.reply('Неизвестная команда. Напиши текст ответа или отправь /cancel.');
        return;
      }
      if (answer === '/cancel') {
        conversation.delete(String(ctx.from.id));
        await ctx.reply('Ответ отменён.', { reply_markup: adminKeyboard() });
        return;
      }
      if (!answer) return ctx.reply('Напиши текст ответа или /cancel.');
      try {
        await bot.api.sendMessage(adminState.values.userId, 'Ответ поддержки AURIX:\n\n' + answer);
        db.prepare('INSERT INTO support_messages(telegram_user_id,username,message) VALUES(?,?,?)')
          .run(String(adminState.values.userId), 'AURIX Support', answer);
        conversation.delete(String(ctx.from.id));
        await ctx.reply('Ответ отправлен клиенту.', { reply_markup: adminKeyboard() });
      } catch (error) {
        console.error('Не удалось отправить ответ поддержки:', error.message);
        await ctx.reply('Не удалось доставить ответ. Возможно, клиент ещё не запускал бота.');
      }
      return;
    }
  }
  const state = getConversation(ctx.from.id);
  if (state?.step === 'support') {
    if (ctx.message.text.trim().startsWith('/')) {
      await ctx.reply('Неизвестная команда. Напиши обращение обычным текстом или используй /cancel для отмены.');
      return;
    }
    const message = ctx.message.text.trim().slice(0, 2000);
    if (!message) {
      await ctx.reply('Сообщение не должно быть пустым. Напиши, чем помочь.');
      return;
    }
    const result = db.prepare('INSERT INTO support_messages(telegram_user_id,username,message) VALUES(?,?,?)')
      .run(String(ctx.from.id), ctx.from.username || '', message);
    conversation.delete(String(ctx.from.id));
    await ctx.reply('Сообщение получил, спасибо! Отвечу тебе в этом чате.', { reply_markup: mainKeyboard() });
    const supportKeyboard = new InlineKeyboard().text('↩️ Ответить клиенту', 'support:reply:' + result.lastInsertRowid);
    await notifyAdmin(
      `Обращение в поддержку #${result.lastInsertRowid}\nКлиент: ${ctx.from.username ? '@' + ctx.from.username : ctx.from.id}\nTelegram ID: ${ctx.from.id}\n\n${message}`,
      supportKeyboard
    );
    return;
  }
  await handleConversation(ctx);
});

bot.catch(error => console.error('Ошибка Telegram-бота:', error));

app.disable('x-powered-by');
// Railway terminates TLS and forwards the original client address through one trusted proxy.
app.set('trust proxy', 1);
app.use((req, res, next) => {
  res.locals.cspNonce = crypto.randomBytes(18).toString('base64');
  next();
});
app.use(helmet({
  frameguard: false,
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", 'https://telegram.org', (req, res) => `'nonce-${res.locals.cspNonce}'`],
      scriptSrcAttr: ["'none'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:'],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      frameAncestors: ["'self'", 'https://web.telegram.org', 'https://*.telegram.org']
    }
  }
}));
app.use(express.json({ limit: '10kb', strict: true, type: 'application/json' }));
// Serve only the explicit Mini App route; never expose the project root or the SQLite data directory.
function sendHtmlPage(filePath, res) {
  fs.readFile(filePath, 'utf8', (error, html) => {
    if (error) return res.status(500).json({ error: 'Не удалось загрузить страницу.' });
    const nonce = res.locals.cspNonce;
    const safeHtml = html.replace(/<script(?![^>]*\bsrc=)/gi, '<script nonce="' + nonce + '"');
    res.type('html').send(safeHtml);
  });
}

const telegramOrderLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 8, standardHeaders: 'draft-7', legacyHeaders: false, keyGenerator: req => `telegram:${req.telegramUser.id}`, message: { error: 'Слишком много заявок. Попробуй позже.' } });
const telegramSupportLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 12, standardHeaders: 'draft-7', legacyHeaders: false, keyGenerator: req => `telegram:${req.telegramUser.id}`, message: { error: 'Слишком много обращений. Попробуй позже.' } });
const asyncHandler = handler => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
function requireTelegramUser(req, res, next) {
  const user = verifyTelegramInitData(req.get('X-Telegram-Init-Data'));
  if (!user) return res.status(401).json({ error: 'Открой магазин через Telegram и попробуй ещё раз.' });
  req.telegramUser = user;
  next();
}
function verifyTelegramInitData(initData) {
  if (typeof initData !== 'string' || initData.length === 0 || initData.length > 8192) return null;
  let params;
  try {
    params = new URLSearchParams(initData);
  } catch {
    return null;
  }
  // Telegram signs a unique set of fields. Reject duplicates to avoid ambiguous parsing.
  const entries = [...params.entries()];
  if (new Set(entries.map(([key]) => key)).size !== entries.length) return null;
  const hash = params.get('hash');
  if (!hash || !/^[a-f0-9]{64}$/i.test(hash)) return null;
  params.delete('hash');
  const authDateRaw = params.get('auth_date');
  if (!authDateRaw || !/^\d+$/.test(authDateRaw)) return null;
  const authDate = Number(authDateRaw);
  const now = Math.floor(Date.now() / 1000);
  // initData is signed by Telegram; accept it for up to 24 hours to support longer customer sessions.
  if (!Number.isSafeInteger(authDate) || authDate > now + 30 || now - authDate > 86400) return null;
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(process.env.BOT_TOKEN).digest();
  const calculated = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  const received = Buffer.from(hash, 'hex');
  const expected = Buffer.from(calculated, 'hex');
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) return null;
  try {
    const user = JSON.parse(params.get('user') || '{}');
    if (!user || !Number.isSafeInteger(user.id) || user.id <= 0) return null;
    return user;
  } catch {
    return null;
  }
}
app.get('/', (req, res) => {
  const language = String(req.get('accept-language') || '').toLowerCase();
  res.redirect(302, language.startsWith('en') ? '/en' : '/app');
});
app.get('/en', (req, res) => {
  res.set('Cache-Control', 'public, max-age=300');
  sendHtmlPage(path.join(__dirname, 'en.html'), res);
});
app.get('/app', (req, res) => {
  res.set('Cache-Control', 'private, no-store, max-age=0');
  res.set('Pragma', 'no-cache');
  sendHtmlPage(path.join(__dirname, 'app.html'), res);
});
app.get('/health', (req, res) => res.json({ ok: true, service: 'AURIX' }));
app.get('/api/public-config', (req, res) => {
  const s = settings();
  res.set('Cache-Control', 'no-store');
  res.json({
    priceStart: s.priceStart,
    priceBusiness: s.priceBusiness,
    pricePremium: s.pricePremium
  });
});
app.get('/api/store/catalog', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ items: storeCatalog() });
});

app.get('/api/account', requireTelegramUser, (req, res) => {
  const userId = String(req.telegramUser.id);
  const orders = db.prepare(`
    SELECT id, service, status, created_at
    FROM orders
    WHERE telegram_user_id = ?
    ORDER BY created_at DESC, id DESC
    LIMIT 50
  `).all(userId);
  res.set('Cache-Control', 'private, no-store, max-age=0');
  res.json({ orders });
});

app.post('/api/store/orders', requireTelegramUser, telegramOrderLimiter, asyncHandler(async (req, res) => {
  const user = req.telegramUser;

  const clean = value => String(value ?? '').trim();
  const customerName = clean(req.body?.customerName);
  const contact = clean(req.body?.contact);
  const comment = clean(req.body?.comment);
  const requestedItems = req.body?.items;
  const requestId = clean(req.body?.requestId);

  if (customerName.length < 2 || customerName.length > 60 ||
      contact.length < 3 || contact.length > 100 ||
      comment.length > 600 || !isValidRequestId(requestId) ||
      req.body?.consent !== true ||
      !Array.isArray(requestedItems) || requestedItems.length < 1 || requestedItems.length > STORE_PRODUCTS.length) {
    return res.status(400).json({ error: 'Проверь имя, контакт и состав заказа.' });
  }

  const products = new Map(storeCatalog().map(item => [item.id, item]));
  const selected = [];
  const seen = new Set();
  for (const entry of requestedItems) {
    const id = clean(entry?.id);
    const product = products.get(id);
    if (!product || seen.has(id)) {
      return res.status(400).json({ error: 'В корзине есть неизвестная или повторяющаяся позиция. Обнови каталог.' });
    }
    seen.add(id);
    selected.push(product);
  }

  const total = selected.reduce((sum, item) => sum + item.price, 0);
  if (!Number.isSafeInteger(total) || total > 4000000) {
    return res.status(400).json({ error: 'Слишком большая сумма заказа.' });
  }

  const itemLines = selected.map(item =>
    '- ' + item.name + ': ' + (item.price > 0 ? 'от ' + item.price.toLocaleString('ru-RU') + ' ₽' : 'цена по запросу')
  );
  const details = [
    'Заказ из магазина AURIX',
    'Позиции:',
    ...itemLines,
    'Контакт для связи: ' + contact,
    'Согласие на связь: да',
    comment ? 'Комментарий: ' + comment : ''
  ].filter(Boolean).join('\n');
  const budget = total > 0
    ? 'Предварительно от ' + total.toLocaleString('ru-RU') + ' ₽'
    : 'Стоимость уточняется';

  const requestHash = crypto.createHash('sha256').update(JSON.stringify({ customerName, contact, comment, items: selected.map(item => ({ id: item.id, price: item.price })) })).digest('hex');
  const saved = persistOrderOnce({
    telegramUserId: String(user.id), requestId, requestHash,
    insert: () => db.prepare(`
      INSERT INTO orders(telegram_user_id,username,customer_name,service,budget,details,source,request_id,request_hash)
      VALUES(?,?,?,?,?,?,?,?,?)
    `).run(String(user.id), String(user.username || '').slice(0, 64), customerName,
      'Заказ из магазина AURIX', budget, details, 'mini_app_store', requestId, requestHash)
  });
  if (saved.conflict) return res.status(409).json({ error: 'Этот запрос уже был отправлен с другими данными. Проверь личный кабинет перед повторной отправкой.' });
  if (!saved.duplicate) {
    const order = db.prepare('SELECT * FROM orders WHERE id=?').get(saved.id);
    await notifyAdmin('НОВЫЙ ЗАКАЗ ИЗ МАГАЗИНА\n\n' + formatOrder(order), orderAdminKeyboard(order.id, order.status));
  }
  res.status(saved.duplicate ? 200 : 201).json({ ok: true, id: saved.id, total, paymentRequired: false, duplicate: saved.duplicate });
}));

// Public English website enquiry form. No Telegram identity is required.
const publicEnquiryLimiter = rateLimit({ windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many requests. Please try again later.' } });
app.post('/api/public-enquiries', publicEnquiryLimiter, asyncHandler(async (req, res) => {
  const clean = value => String(value ?? '').trim();
  const name = clean(req.body?.name);
  const email = clean(req.body?.email).toLowerCase();
  const service = clean(req.body?.service);
  const details = clean(req.body?.details);
  const website = clean(req.body?.website); // honeypot field
  const requestId = clean(req.body?.requestId);
  if (website) return res.status(201).json({ ok: true });
  if (name.length < 2 || name.length > 80 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 160 ||
      service.length < 2 || service.length > 100 ||
      details.length < 10 || details.length > 2000 || !isValidRequestId(requestId) ||
      req.body?.consent !== true) {
    return res.status(400).json({ error: 'Please check your details and consent, then try again.' });
  }
  const message = [
    'New enquiry from the AURIX English website',
    'Name: ' + name,
    'Email: ' + email,
    'Service: ' + service,
    'Project details: ' + details
  ].join('\n');
  const requestHash = crypto.createHash('sha256').update(JSON.stringify({ name, email, service, details })).digest('hex');
  const saved = persistOrderOnce({
    telegramUserId: 'website', requestId, requestHash,
    insert: () => db.prepare(`
      INSERT INTO orders(telegram_user_id,username,customer_name,service,budget,details,source,request_id,request_hash)
      VALUES(?,?,?,?,?,?,?,?,?)
    `).run('website', '', name, service, 'Quote requested', message, 'website_en', requestId, requestHash)
  });
  if (saved.conflict) return res.status(409).json({ error: 'This enquiry was already submitted with different details. Please check before sending it again.' });
  if (!saved.duplicate) {
    const order = db.prepare('SELECT * FROM orders WHERE id=?').get(saved.id);
    await notifyAdmin('NEW WEBSITE ENQUIRY\n\n' + formatOrder(order), orderAdminKeyboard(order.id, order.status));
  }
  res.status(saved.duplicate ? 200 : 201).json({ ok: true, id: saved.id, duplicate: saved.duplicate });
}));

app.post('/api/support', requireTelegramUser, telegramSupportLimiter, asyncHandler(async (req, res) => {
  const user = req.telegramUser;
  const name = String(req.body?.name ?? '').trim().slice(0, 60);
  const message = String(req.body?.message ?? '').trim();
  if (message.length < 3 || message.length > 2000) {
    return res.status(400).json({ error: 'Напиши сообщение от 3 до 2000 символов.' });
  }
  const result = db.prepare('INSERT INTO support_messages(telegram_user_id,username,message) VALUES(?,?,?)')
    .run(String(user.id), String(user.username || '').slice(0, 64), message);
  const keyboard = new InlineKeyboard().text('↩️ Ответить клиенту', 'support:reply:' + result.lastInsertRowid);
  const label = name || [user.first_name, user.last_name].filter(Boolean).join(' ') || 'Клиент';
  await notifyAdmin(
    'НОВОЕ ОБРАЩЕНИЕ В ПОДДЕРЖКУ #' + result.lastInsertRowid +
    '\nКлиент: ' + label +
    '\nTelegram: ' + (user.username ? '@' + user.username : user.id) +
    '\nTelegram ID: ' + user.id +
    '\n\n' + message,
    keyboard
  );
  res.status(201).json({ ok: true, id: result.lastInsertRowid });
}));

app.post('/api/orders', requireTelegramUser, telegramOrderLimiter, (req, res) => {
  const user = req.telegramUser;
  const clean = value => String(value ?? '').trim();
  const name = clean(req.body?.name);
  const service = clean(req.body?.service);
  const budget = clean(req.body?.budget);
  const details = clean(req.body?.details);
  if (name.length < 2 || name.length > 60 || service.length < 2 || service.length > 100 ||
      budget.length > 60 || details.length > 1000) {
    return res.status(400).json({ error: 'Проверь поля формы и ограничения по длине.' });
  }
  const result = db.prepare(`
    INSERT INTO orders(telegram_user_id,username,customer_name,service,budget,details,source)
    VALUES(?,?,?,?,?,?,?)
  `).run(String(user.id), String(user.username || '').slice(0, 64), name, service, budget, details, 'mini_app');
  const order = db.prepare('SELECT * FROM orders WHERE id=?').get(result.lastInsertRowid);
  if (ADMIN_ID) {
    const markup = new InlineKeyboard().text('Взять в работу', `admin:status:${order.id}:in_progress`);
    bot.api.sendMessage(ADMIN_ID, `НОВАЯ ЗАЯВКА ИЗ MINI APP\n\n${formatOrder(order)}`, { reply_markup: markup })
      .catch(error => console.error('Не удалось уведомить админа:', error.message));
  }
  res.status(201).json({ ok: true, id: result.lastInsertRowid });
});

// Return predictable API errors without leaking stack traces or internal paths.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err && (err.type === 'entity.too.large' || err.status === 413)) {
    return res.status(413).json({ error: 'Слишком большой запрос.' });
  }
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    return res.status(400).json({ error: 'Некорректный формат запроса.' });
  }
  console.error('Ошибка HTTP:', err?.message || 'unknown error');
  res.status(500).json({ error: 'Внутренняя ошибка сервера.' });
});

const port = Number(process.env.PORT || 3000);
const server = app.listen(port, async () => {
  console.log(`AURIX web server запущен на порту ${port}`);
  try {
    if (APP_URL) {
      try {
        await bot.api.setChatMenuButton({
          menu_button: {
            type: 'web_app',
            text: 'Магазин',
            web_app: { url: APP_URL }
          }
        });
        console.log('Кнопка магазина настроена в меню Telegram');
      } catch (error) {
        console.error('Не удалось настроить кнопку Mini App:', error.message);
      }
    }
    await bot.start({ onStart: () => console.log('AURIX Telegram bot запущен (long polling)') });
  } catch (error) {
    console.error('Не удалось запустить Telegram-бота:', error);
    process.exit(1);
  }
});
function shutdown(signal) {
  console.log(`${signal}: завершение работы AURIX…`);
  bot.stop();
  clearInterval(conversationCleanup);
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10000).unref();
}
process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));
