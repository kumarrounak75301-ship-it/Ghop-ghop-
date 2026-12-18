import 'dotenv/config';
import { Telegraf, Markup } from 'telegraf';
import fetch from 'node-fetch';
import {
  connectDb, upsertNumber, findNumber, listNumbers,
  distinctIso, deleteByIso, trafficByService, upsertUser, listUsers, countAll,
  setNumberOwner,
  addFirebase, listFirebases, listPendingFirebases, countUserFirebases,
  approvePendingFirebase, rejectPendingFirebase, deleteFirebase,
  deleteUserFirebase, getFirebaseById,
  hasAccess, getAccess, grantAccess, accessRemaining,
  createKey, listKeys, redeemKey,
  listPackages, getPackage,
  listPaymentMethods, addPaymentMethod, deletePaymentMethod,
  submitPayment, listPendingPayments, getPayment, approvePayment, rejectPayment,
  listForceChannels, addForceChannel, removeForceChannel,
  getOrCreateReferral, applyReferral, getReferralStats,
  canUseAdminPool, getReferralCount,
} from './db.js';
import { tg, btn, appEmoji, countryName } from './emoji.js';
import {
  mainKeyboard, adminKeyboard, deleteCountriesKeyboard,
  firebaseAdminKeyboard, userFirebaseKeyboard, forceJoinAdminKeyboard,
  packagesKeyboard, paymentMethodsKeyboard,
} from './keyboard.js';
import {
  sendRich, sendRichNoDelete, welcomeHtml, otpReceivedHtml, numbersTableHtml,
  serviceSelectHtml, countrySelectHtml, noNumbersHtml, helpHtml,
} from './rich.js';
import { allJoined, joinKeyboard } from './force.js';
import {
  parseFirebaseUrlsFromText, detectNumbersFromFirebase,
  detectNumbersFromMany, normalizeFbUrl, pingFirebase,
} from './firebase.js';

const BOT_TOKEN = process.env.BOT_TOKEN;
const GROUP_ID  = process.env.OTP_GROUP_ID;
const ADMINS    = (process.env.ADMIN_IDS || '').split(',').map(s => Number(s.trim())).filter(Boolean);

console.log('===== UNKOWN LOOTERS OTP BOT =====');
console.log('BOT_TOKEN set:', !!BOT_TOKEN);
console.log('ADMIN_IDS:', ADMINS);
console.log('=================================');

if (!BOT_TOKEN) { console.error('BOT_TOKEN missing'); process.exit(1); }

process.on('uncaughtException', (err) => console.error('[UNCAUGHT]', err.message));
process.on('unhandledRejection', (reason) => console.error('[UNHANDLED]', String(reason).slice(0, 200)));

const bot = new Telegraf(BOT_TOKEN, { handlerTimeout: 90_000 });
bot.catch((err, ctx) => console.error('[BOT ERROR]', ctx.updateType, '|', err.message));

const session = new Map();
let _botUsername = '';

function isAdmin(id) { return ADMINS.includes(Number(id)); }

function safe(handler) {
  return async (ctx, next) => {
    try { return await handler(ctx, next); }
    catch (e) {
      console.error('[HANDLER ERROR]', e.message);
      try { await ctx.reply('⚠️ Error. Try again.'); } catch {}
    }
  };
}

function fmtMs(ms) {
  if (ms <= 0) return 'Expired';
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return `${h}h ${m}m ${s}s`;
}

async function gate(ctx) {
  if (!(await allJoined(ctx))) {
    await ctx.replyWithHTML(
      `${tg('shield')} <b>Join required</b>\n\nJoin all channels, then press Verify.`,
      { reply_markup: await joinKeyboard() }
    );
    return false;
  }
  return true;
}

async function requireAccess(ctx) {
  // Paid/key access still works for admin pool; OR unlock via 1 referral
  if (isAdmin(ctx.from.id)) return true;
  if (await hasAccess(ctx.from.id, false)) return true;
  if (await canUseAdminPool(ctx.from.id, false)) return true;
  await ctx.reply(
    '🔒 *Admin Firebase pool locked*\n\n' +
    'Apna Firebase *free* use kar sakte ho (ADD FIREBASE).\n\n' +
    'Admin-generated numbers use karne ke liye:\n' +
    '• 👥 *1 friend refer* karo (unlock)\n' +
    '• ya 🛒 Buy Package / 🔑 Redeem Key\n',
    { parse_mode: 'Markdown', ...Markup.inlineKeyboard([
      [Markup.button.callback('👥 Refer to Unlock', 'refer_menu')],
      [Markup.button.callback('🛒 Buy Package', 'buy_menu')],
      [Markup.button.callback('🔑 Redeem Key', 'redeem_menu')],
      [Markup.button.callback('🔥 My Firebase (Free)', 'user_fb_menu')],
    ]) }
  );
  return false;
}

/* -------- START -------- */
bot.start(safe(async (ctx) => {
  if (!(await gate(ctx))) return;
  await upsertUser(ctx.from.id, true);

  // referral deep link: /start UKLxxxxx or ref_USERID
  const payload = (ctx.startPayload || '').trim();
  if (payload) {
    let refId = null;
    if (/^\d+$/.test(payload)) refId = Number(payload);
    else if (payload.startsWith('ref_')) refId = Number(payload.slice(4));
    else {
      // try match code later via stats - for code-based, scan referrals is heavy; support numeric
    }
    if (refId && refId !== ctx.from.id) {
      const r = await applyReferral(refId, ctx.from.id);
      if (r.success) {
        try {
          await ctx.telegram.sendMessage(refId,
            `🎉 New referral!\nUser ${ctx.from.id} joined.\n+1 hour + Admin FB pool unlocked.`);
        } catch {}
        await ctx.reply('✅ Referral applied. Welcome!');
      }
    }
  }

  const stats = await countAll();
  const rem = await accessRemaining(ctx.from.id);
  const refCount = await getReferralCount(ctx.from.id);
  const poolOk = isAdmin(ctx.from.id) || refCount >= 1 || rem > 0;
  const accessLine = isAdmin(ctx.from.id)
    ? '👑 Admin — unlimited'
    : [
        rem > 0 ? `⏱ Paid access: ${fmtMs(rem)}` : '⏱ Paid access: none',
        poolOk ? '🔥 Admin FB pool: UNLOCKED' : '🔥 Admin FB pool: LOCKED (refer 1 friend)',
        '✅ Own Firebase: always FREE',
      ].join('\n');
  await sendRich(BOT_TOKEN, ctx.chat.id, welcomeHtml(stats), { reply_markup: mainKeyboard() });
  await ctx.reply(accessLine);
}));

bot.action('verify', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!(await allJoined(ctx))) return ctx.reply('❌ Not joined yet.');
  await upsertUser(ctx.from.id, true);
  await ctx.reply('✅ Verified! Send /start');
}));

bot.action('back_main', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  const stats = await countAll();
  await sendRich(BOT_TOKEN, ctx.chat.id, welcomeHtml(stats), { reply_markup: mainKeyboard() });
}));

/* -------- HELP / DEV / TRAFFIC -------- */
bot.hears('❓ HELP', safe(async (ctx) => {
  await sendRich(BOT_TOKEN, ctx.chat.id, helpHtml(), { reply_markup: mainKeyboard() });
}));
bot.command('help', safe(async (ctx) => {
  await sendRich(BOT_TOKEN, ctx.chat.id, helpHtml(), { reply_markup: mainKeyboard() });
}));
bot.action('help', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  await sendRich(BOT_TOKEN, ctx.chat.id, helpHtml(), { reply_markup: mainKeyboard() });
}));

bot.hears('👨‍💻 DEVELOPER', safe(async (ctx) => {
  await ctx.reply('👑 Developed by *UNKOWN LOOTERS*\nChannel: https://t.me/UKNOWN_LOOTERS', { parse_mode: 'Markdown' });
}));
bot.action('dev', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  await ctx.reply('👑 Developed by *UNKOWN LOOTERS*\nChannel: https://t.me/UKNOWN_LOOTERS', { parse_mode: 'Markdown' });
}));

bot.hears('📊 TRAFFIC', safe(async (ctx) => {
  const agg = await trafficByService();
  const lines = agg.map(a => `• ${a._id}: ${a.count}`).join('\n') || 'No data';
  await ctx.reply(`🔥 Traffic\n\n${lines}`);
}));
bot.action('traffic', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  const agg = await trafficByService();
  const lines = agg.map(a => `• ${a._id}: ${a.count}`).join('\n') || 'No data';
  await ctx.reply(`🔥 Traffic\n\n${lines}`);
}));

/* -------- MY ACCESS -------- */
bot.hears('⏱ MY ACCESS', safe(async (ctx) => {
  if (isAdmin(ctx.from.id)) return ctx.reply('👑 Admin — unlimited access');
  const rem = await accessRemaining(ctx.from.id);
  const a = await getAccess(ctx.from.id);
  const refCount = await getReferralCount(ctx.from.id);
  const poolOk = refCount >= 1 || rem > 0;
  await ctx.reply(
    `⏱ *Your Access*\n\n` +
    `Paid/Key time: *${rem > 0 ? fmtMs(rem) : 'none'}*\n` +
    `Source: ${a?.source || '-'}\n` +
    `Referrals: *${refCount}*\n` +
    `Admin Firebase pool: *${poolOk ? 'UNLOCKED' : 'LOCKED'}*\n` +
    `Own Firebase: *FREE always*\n\n` +
    (poolOk ? '' : 'Admin pool unlock: refer 1 friend, buy package, or redeem key.'),
    {
      parse_mode: 'Markdown',
      ...Markup.inlineKeyboard([
        [Markup.button.callback('👥 Refer', 'refer_menu')],
        [Markup.button.callback('🛒 Buy', 'buy_menu'), Markup.button.callback('🔑 Redeem', 'redeem_menu')],
        [Markup.button.callback('🔥 My Firebase', 'user_fb_menu')],
      ]),
    }
  );
}));

/* -------- REDEEM KEY -------- */
bot.hears('🔑 REDEEM KEY', safe(async (ctx) => {
  session.set(ctx.from.id, { awaiting: 'redeem_key' });
  await ctx.reply('🔑 Send your redeem key:\nExample: `UKL-ABC123-XY`\n/cancel to abort', { parse_mode: 'Markdown' });
}));
bot.action('redeem_menu', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  session.set(ctx.from.id, { awaiting: 'redeem_key' });
  await ctx.reply('🔑 Send your redeem key:\nExample: `UKL-ABC123-XY`', { parse_mode: 'Markdown' });
}));

/* -------- REFER -------- */
bot.hears('👥 REFER', safe(async (ctx) => {
  const stats = await getReferralStats(ctx.from.id);
  const link = `https://t.me/${_botUsername || process.env.BOT_USERNAME}?start=${ctx.from.id}`;
  await ctx.reply(
    `👥 *Referral*\n\nYour link:\n\`${link}\`\n\nReferrals: *${stats.count}*\nEach refer = *+1 hour* + unlocks *Admin Firebase pool*`,
    { parse_mode: 'Markdown' }
  );
}));
bot.action('refer_menu', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  const stats = await getReferralStats(ctx.from.id);
  const link = `https://t.me/${_botUsername || process.env.BOT_USERNAME}?start=${ctx.from.id}`;
  await ctx.reply(
    `👥 *Referral*\n\n\`${link}\`\n\nCount: *${stats.count}* · +1 hr + admin pool unlock`,
    { parse_mode: 'Markdown' }
  );
}));

/* -------- BUY PACKAGE -------- */
bot.hears('🛒 BUY PACKAGE', safe(async (ctx) => {
  const pkgs = await listPackages();
  const methods = await listPaymentMethods();
  if (!methods.length) {
    return ctx.reply('⚠️ Payment methods not set yet. Contact admin.');
  }
  await ctx.reply('🛒 *Choose package:*', { parse_mode: 'Markdown', ...packagesKeyboard(pkgs) });
}));
bot.action('buy_menu', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  const pkgs = await listPackages();
  const methods = await listPaymentMethods();
  if (!methods.length) return ctx.reply('⚠️ Payment methods not set. Contact admin.');
  await ctx.reply('🛒 *Choose package:*', { parse_mode: 'Markdown', ...packagesKeyboard(pkgs) });
}));

bot.action(/^buy_pkg:(.+)$/, safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  const pkgId = ctx.match[1];
  const pkg = await getPackage(pkgId);
  if (!pkg) return ctx.reply('Package not found');
  const methods = await listPaymentMethods();
  if (!methods.length) return ctx.reply('No payment methods configured.');
  await ctx.reply(
    `📦 *${pkg.label}* — ${pkg.price}\n\nSelect payment method:`,
    { parse_mode: 'Markdown', ...paymentMethodsKeyboard(methods, pkgId) }
  );
}));

bot.action(/^pay_method:([^:]+):(.+)$/, safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  const pkgId = ctx.match[1];
  const methodId = ctx.match[2];
  const pkg = await getPackage(pkgId);
  const methods = await listPaymentMethods();
  const method = methods.find(m => m.id === methodId);
  if (!pkg || !method) return ctx.reply('Invalid selection');
  session.set(ctx.from.id, { awaiting: 'payment_proof', packageId: pkgId, methodId });
  await ctx.reply(
    `💳 *Pay for ${pkg.label}* (${pkg.price})\n\n` +
    `Method: *${method.name}*\n\`${method.details}\`\n\n` +
    `After payment, send:\n` +
    `1) Transaction ID / UTR\n` +
    `2) Or screenshot caption with Txn ID\n\n/cancel to abort`,
    { parse_mode: 'Markdown' }
  );
}));

/* -------- GET NUMBER (access gated) -------- */
async function startGetNumber(ctx) {
  if (!(await gate(ctx))) return;
  if (!(await requireAccess(ctx))) return;
  const db = await listNumbers({ received: false });
  if (!db.length) return sendRich(BOT_TOKEN, ctx.chat.id, noNumbersHtml('any', ''));
  const svcMap = {};
  for (const n of db) {
    const s = n.service || 'any';
    svcMap[s] = (svcMap[s] || 0) + 1;
  }
  const services = Object.entries(svcMap).map(([service, count]) => ({
    service, count,
    emojiKey: pickServiceEmoji(service),
    style: pickServiceStyle(service),
  }));
  await sendRich(BOT_TOKEN, ctx.chat.id, serviceSelectHtml(services));
}

bot.hears('🔢 GET NUMBER', safe(startGetNumber));
bot.action('get_num', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  await startGetNumber(ctx);
}));

bot.action(/^svc:(.+)$/, safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!(await requireAccess(ctx))) return;
  const service = ctx.match[1];
  const rows = (await listNumbers({ received: false })).filter(n => (n.service || 'any') === service);
  if (!rows.length) return sendRich(BOT_TOKEN, ctx.chat.id, noNumbersHtml(service, ''));
  const isoMap = {};
  for (const n of rows) {
    const c = (n.iso || '??').toUpperCase();
    isoMap[c] = (isoMap[c] || 0) + 1;
  }
  const countries = Object.entries(isoMap).map(([iso, count]) => ({ iso, count, name: countryName(iso) }));
  await sendRich(BOT_TOKEN, ctx.chat.id, countrySelectHtml(service, countries));
}));

bot.action(/^ctry:([^:]+):(.+)$/, safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!(await requireAccess(ctx))) return;
  const service = ctx.match[1];
  const iso = ctx.match[2];
  const rows = (await listNumbers({ received: false }))
    .filter(n => (n.service || 'any') === service && (n.iso || '??').toUpperCase() === iso);
  if (!rows.length) return sendRich(BOT_TOKEN, ctx.chat.id, noNumbersHtml(service, iso));
  await sendRich(BOT_TOKEN, ctx.chat.id, numbersTableHtml(rows, service, iso));
}));

bot.action(/^pick:([^:]+):([^:]+):(.+)$/, safe(async (ctx) => {
  if (!(await requireAccess(ctx))) return;
  const service = ctx.match[1], iso = ctx.match[2], num = ctx.match[3];
  await setNumberOwner(num, ctx.from.id);
  await upsertNumber({ number: num, picked: true });
  await ctx.answerCbQuery(`✅ ${num} selected! Wait for OTP.`, { show_alert: true }).catch(() => {});
  const all = (await listNumbers({ received: false }))
    .filter(n => (n.service || 'any') === service && (n.iso || '??').toUpperCase() === iso && n.number !== num);
  const newFour = all.sort(() => Math.random() - 0.5).slice(0, 4);
  await sendRich(BOT_TOKEN, ctx.chat.id, numbersTableHtml(newFour, service, iso, num));
}));

bot.action(/^add_cc:([^:]+):([^:]+)$/, safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  const service = ctx.match[1];
  const rows = (await listNumbers({ received: false })).filter(n => (n.service || 'any') === service);
  const isoMap = {};
  for (const n of rows) { const c = (n.iso || '??').toUpperCase(); isoMap[c] = (isoMap[c] || 0) + 1; }
  const countries = Object.entries(isoMap).map(([i, count]) => ({ iso: i, count, name: countryName(i) }));
  await sendRich(BOT_TOKEN, ctx.chat.id, countrySelectHtml(service, countries));
}));

bot.action(/^change:([^:]+):([^:]+)$/, safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!(await requireAccess(ctx))) return;
  const service = ctx.match[1], iso = ctx.match[2];
  const all = (await listNumbers({ received: false }))
    .filter(n => (n.service || 'any') === service && (n.iso || '??').toUpperCase() === iso);
  if (!all.length) return sendRich(BOT_TOKEN, ctx.chat.id, noNumbersHtml(service, iso));
  await sendRich(BOT_TOKEN, ctx.chat.id, numbersTableHtml(all.sort(() => Math.random() - 0.5).slice(0, 4), service, iso));
}));

bot.action(/^copy_all:([^:]+):([^:]+)$/, safe(async (ctx) => {
  const service = ctx.match[1], iso = ctx.match[2];
  const rows = (await listNumbers({ received: false }))
    .filter(n => (n.service || 'any') === service && (n.iso || '??').toUpperCase() === iso).slice(0, 4);
  if (!rows.length) return ctx.answerCbQuery('No numbers', { show_alert: true }).catch(() => {});
  await ctx.answerCbQuery(`📋 ${rows.map(r => r.number).join('\n')}`, { show_alert: true }).catch(() => {});
}));

bot.action(/^copy_otp:(.+)$/, safe(async (ctx) => {
  await ctx.answerCbQuery(`OTP: ${ctx.match[1]}`, { show_alert: true }).catch(() => {});
}));

/* -------- USER FIREBASE -------- */
bot.hears('🔥 ADD FIREBASE', safe(async (ctx) => {
  if (!(await gate(ctx))) return;
  await ctx.reply('🔥 *Your Firebase — FREE*\nMax 5. No refer/payment needed.\nAdmin pool alag hai — uske liye refer chahiye.', { parse_mode: 'Markdown', ...userFirebaseKeyboard() });
}));
bot.action('user_fb_menu', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  await ctx.reply('🔥 *Your Firebase — FREE*\nMax 5. No refer/payment needed.\nAdmin pool alag hai — uske liye refer chahiye.', { parse_mode: 'Markdown', ...userFirebaseKeyboard() });
}));
bot.action('user_fb_add', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if ((await countUserFirebases(ctx.from.id)) >= 5) return ctx.reply('❌ Limit 5 Firebases.');
  session.set(ctx.from.id, { awaiting: 'user_fb_add' });
  await ctx.reply('Send Firebase URL or config:\n`https://xxx.firebaseio.com`\nor projectId/apiKey lines\n/cancel', { parse_mode: 'Markdown' });
}));
bot.action('user_fb_list', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  const pending = (await listPendingFirebases()).filter(f => f.addedBy === ctx.from.id);
  const active = await listFirebases({ addedBy: ctx.from.id });
  const all = [...pending, ...active];
  if (!all.length) return ctx.reply('Empty');
  await ctx.reply(all.map((f, i) => `${i + 1}. ${f.projectId || f.url || f.id} [${f.status}]`).join('\n'));
}));
bot.action('user_fb_del', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  const pending = (await listPendingFirebases()).filter(f => f.addedBy === ctx.from.id);
  const active = await listFirebases({ addedBy: ctx.from.id });
  const all = [...pending, ...active];
  if (!all.length) return ctx.reply('Nothing to delete');
  const rows = all.map(f => [Markup.button.callback(`🗑 ${f.projectId || f.id}`, `user_fb_rm:${f.id}`)]);
  await ctx.reply('Select:', Markup.inlineKeyboard(rows));
}));
bot.action(/^user_fb_rm:(.+)$/, safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  const n = await deleteUserFirebase(ctx.match[1], ctx.from.id);
  await ctx.reply(n ? '✅ Removed' : '❌ Not found');
}));

/* -------- ADMIN PANEL -------- */
bot.hears('⚙️ ADMIN PANEL', safe(async (ctx) => {
  if (!isAdmin(ctx.from.id)) return ctx.reply('❌ Not admin');
  await ctx.reply('⚙️ Admin — UNKOWN LOOTERS', adminKeyboard());
}));
bot.action('admin', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return ctx.reply('❌ Not admin');
  await ctx.reply('⚙️ Admin — UNKOWN LOOTERS', adminKeyboard());
}));
bot.action('adm_back', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  await ctx.reply('⚙️ Admin — UNKOWN LOOTERS', adminKeyboard());
}));

bot.action('adm_broadcast', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  session.set(ctx.from.id, { awaiting: 'broadcast' });
  await ctx.reply('📢 Send broadcast text');
}));

bot.action('adm_add', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  session.set(ctx.from.id, { awaiting: 'add' });
  await ctx.reply('➕ Send numbers (one per line) or .txt file');
}));

bot.action('adm_del', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  const isos = await distinctIso();
  if (!isos.length) return ctx.reply('No countries');
  await ctx.reply('🗑 Select:', deleteCountriesKeyboard(isos));
}));
bot.action(/^del_c:(.+)$/, safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  const n = await deleteByIso(ctx.match[1]);
  await ctx.reply(`Deleted ${n} numbers`);
}));

/* Admin Firebase */
bot.action('adm_firebase', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  await ctx.reply('🔥 Firebase Admin', firebaseAdminKeyboard());
}));
bot.action('adm_fb_add', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  session.set(ctx.from.id, { awaiting: 'adm_fb_add' });
  await ctx.reply('Send Firebase URL or config\n/cancel');
}));

bot.action('adm_fb_bulk', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  session.set(ctx.from.id, { awaiting: 'adm_fb_bulk' });
  await ctx.reply(
    '📦 *Bulk Add Firebase*\n\n' +
    'Paste multiple URLs (one per line) or send a `.txt` file.\\n' +
    'Example:\\n`https://xxx.firebaseio.com`\\n`https://yyy.firebaseio.com`\\n\\n/cancel',
    { parse_mode: 'Markdown' }
  );
}));

bot.action('adm_fb_scan', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  const list = await listFirebases();
  if (!list.length) return ctx.reply('❌ No Firebases. Add first.');
  const msg = await ctx.reply(`📡 Scanning ${list.length} Firebase(s) for numbers...`);
  const urls = list.map(f => f.url || f.databaseURL).filter(Boolean);
  if (!urls.length) {
    // try project-based rebuild not possible without URL — skip empty
    return ctx.telegram.editMessageText(ctx.chat.id, msg.message_id, undefined,
      '❌ Stored Firebases have no URL. Re-add with full https://...firebaseio.com links.');
  }
  let added = 0;
  let found = 0;
  let live = 0;
  const { numbers, live: liveN, dead } = await detectNumbersFromMany(urls, async (p) => {
    if (p.index % 3 === 0 || p.index === p.total) {
      try {
        await ctx.telegram.editMessageText(ctx.chat.id, msg.message_id, undefined,
          `📡 Scan ${p.index}/${p.total}\\n${p.live ? '🟢' : '🔴'} ${p.url.slice(0, 40)}...\\nfound: ${p.found}`);
      } catch {}
    }
  });
  live = liveN;
  found = numbers.length;
  for (const n of numbers) {
    try {
      // detect country roughly
      const iso = detectIso(n.number);
      await upsertNumber({
        number: n.number,
        iso: iso === '??' ? 'in' : iso,
        service: 'any',
        pool: 'admin',
      });
      added++;
    } catch {}
  }
  await ctx.telegram.editMessageText(ctx.chat.id, msg.message_id, undefined,
    `✅ Scan done\\nLive FB: ${live} · Dead: ${dead}\\nNumbers found: ${found}\\nUpserted: ${added}`);
}));


bot.action('adm_fb_list', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  const list = await listFirebases();
  if (!list.length) return ctx.reply('No firebases');
  await ctx.reply(list.map((f, i) => `${i + 1}. ${f.projectId || f.url || f.id}`).join('\n'));
}));
bot.action('adm_fb_generate', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  if (!(await listFirebases()).length) return ctx.reply('Add Firebase first');
  session.set(ctx.from.id, { awaiting: 'adm_fb_generate' });
  await ctx.reply('Format: `10 whatsapp`', { parse_mode: 'Markdown' });
}));
bot.action('adm_fb_del', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  const list = await listFirebases();
  if (!list.length) return ctx.reply('Empty');
  const rows = list.map(f => [Markup.button.callback(`🗑 ${f.projectId || f.id}`, `adm_fb_rm:${f.id}`)]);
  rows.push([Markup.button.callback('⬅️ Back', 'adm_firebase')]);
  await ctx.reply('Delete:', Markup.inlineKeyboard(rows));
}));
bot.action(/^adm_fb_rm:(.+)$/, safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  await ctx.reply((await deleteFirebase(ctx.match[1])) ? '✅ Deleted' : '❌');
}));
bot.action('adm_pending_fb', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  const pending = await listPendingFirebases();
  if (!pending.length) return ctx.reply('No pending FB');
  for (const f of pending) {
    await ctx.reply(
      `🔥 Pending FB\nID: ${f.id}\nProject: ${f.projectId || f.url || '-'}\nUser: ${f.addedBy}`,
      Markup.inlineKeyboard([[
        Markup.button.callback('✅', `fb_approve:${f.id}`),
        Markup.button.callback('❌', `fb_reject:${f.id}`),
      ]])
    );
  }
}));
bot.action(/^fb_approve:(.+)$/, safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  const e = await approvePendingFirebase(ctx.match[1]);
  if (!e) return ctx.reply('Not found');
  await ctx.reply('✅ Approved');
  try { await ctx.telegram.sendMessage(e.addedBy, '✅ Your Firebase was approved'); } catch {}
}));
bot.action(/^fb_reject:(.+)$/, safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  const e = await getFirebaseById(ctx.match[1]);
  await rejectPendingFirebase(ctx.match[1]);
  await ctx.reply('❌ Rejected');
  if (e) try { await ctx.telegram.sendMessage(e.addedBy, '❌ Firebase rejected'); } catch {}
}));

/* Admin keys */
bot.action('adm_genkey', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  session.set(ctx.from.id, { awaiting: 'adm_genkey' });
  await ctx.reply('🔑 Format: `hours uses`\nExample: `2 5` (2hr key, 5 uses)\nOr just `1` for 1hr single use', { parse_mode: 'Markdown' });
}));
bot.action('adm_listkeys', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  const keys = await listKeys(20);
  if (!keys.length) return ctx.reply('No keys');
  await ctx.reply(keys.map(k =>
    `${k.active ? '🟢' : '🔴'} \`${k.code}\` ${k.hours}h ${k.used}/${k.maxUses}`
  ).join('\n'), { parse_mode: 'Markdown' });
}));

/* Admin gift access */
bot.action('adm_gift', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  session.set(ctx.from.id, { awaiting: 'adm_gift' });
  await ctx.reply('🎁 Format: `userId hours`\nExample: `123456789 3`');
}));

/* Force join admin */
bot.action('adm_force', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  await ctx.reply('📢 Force Join Manager', forceJoinAdminKeyboard());
}));
bot.action('adm_force_add', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  session.set(ctx.from.id, { awaiting: 'adm_force_add' });
  await ctx.reply('Send channel:\n`@username`\nor `id|title|https://t.me/...`', { parse_mode: 'Markdown' });
}));
bot.action('adm_force_list', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  const ch = await listForceChannels();
  if (!ch.length) return ctx.reply('No channels');
  await ctx.reply(ch.map((c, i) => `${i + 1}. ${c.title} (${c.id})\n${c.url}`).join('\n\n'));
}));
bot.action('adm_force_del', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  const ch = await listForceChannels();
  if (!ch.length) return ctx.reply('Empty');
  const rows = ch.map(c => [Markup.button.callback(`🗑 ${c.title || c.id}`, `force_rm:${c.id}`)]);
  rows.push([Markup.button.callback('⬅️ Back', 'adm_force')]);
  await ctx.reply('Remove:', Markup.inlineKeyboard(rows));
}));
bot.action(/^force_rm:(.+)$/, safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  await ctx.reply((await removeForceChannel(ctx.match[1])) ? '✅ Removed' : '❌');
}));

/* Payment methods admin */
bot.action('adm_paymethods', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  const methods = await listPaymentMethods();
  const lines = methods.length
    ? methods.map(m => `• ${m.name}\n  \`${m.details}\` (\`${m.id}\`)`).join('\n\n')
    : 'No methods yet';
  await ctx.reply(`💰 Payment Methods\n\n${lines}`, {
    parse_mode: 'Markdown',
    ...Markup.inlineKeyboard([
      [Markup.button.callback('➕ Add Method', 'adm_pm_add')],
      [Markup.button.callback('🗑 Delete Method', 'adm_pm_del')],
      [Markup.button.callback('⬅️ Back', 'adm_back')],
    ]),
  });
}));
bot.action('adm_pm_add', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  session.set(ctx.from.id, { awaiting: 'adm_pm_add' });
  await ctx.reply('Format:\n`UPI|yourname@upi`\nor\n`PhonePe|9876543210`', { parse_mode: 'Markdown' });
}));
bot.action('adm_pm_del', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  const methods = await listPaymentMethods();
  if (!methods.length) return ctx.reply('Empty');
  const rows = methods.map(m => [Markup.button.callback(`🗑 ${m.name}`, `pm_rm:${m.id}`)]);
  await ctx.reply('Delete:', Markup.inlineKeyboard(rows));
}));
bot.action(/^pm_rm:(.+)$/, safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  await ctx.reply((await deletePaymentMethod(ctx.match[1])) ? '✅ Deleted' : '❌');
}));

bot.action('adm_packages', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  const pkgs = await listPackages();
  await ctx.reply('📦 Packages\n\n' + pkgs.map(p => `• ${p.label} — ${p.price} (${p.hours}h)`).join('\n'));
}));

/* Pending payments */
bot.action('adm_pending_pay', safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  const pending = await listPendingPayments();
  if (!pending.length) return ctx.reply('No pending payments');
  for (const p of pending) {
    await ctx.reply(
      `💳 Pending Payment\n` +
      `ID: ${p.id}\nUser: ${p.tgId} @${p.username || '-'}\n` +
      `Package: ${p.packageLabel} (${p.hours}h) ${p.price}\n` +
      `Method: ${p.methodName}\nTxn: ${p.txnId || p.proof || '-'}`,
      Markup.inlineKeyboard([[
        Markup.button.callback('✅ Approve', `pay_ok:${p.id}`),
        Markup.button.callback('❌ Reject', `pay_no:${p.id}`),
      ]])
    );
  }
}));
bot.action(/^pay_ok:(.+)$/, safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  const r = await approvePayment(ctx.match[1]);
  if (!r) return ctx.reply('Not found / already processed');
  await ctx.reply(`✅ Approved — ${r.payment.hours}h granted to ${r.payment.tgId}`);
  try {
    await ctx.telegram.sendMessage(r.payment.tgId,
      `✅ Payment approved!\n+${r.payment.hours} hour(s) access granted.`);
  } catch {}
}));
bot.action(/^pay_no:(.+)$/, safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  const p = await rejectPayment(ctx.match[1]);
  if (!p) return ctx.reply('Not found');
  await ctx.reply('❌ Rejected');
  try { await ctx.telegram.sendMessage(p.tgId, '❌ Payment rejected. Contact admin.'); } catch {}
}));

/* -------- TEXT ROUTER -------- */
bot.on('text', safe(async (ctx) => {
  const text = (ctx.message.text || '').trim();
  if (text === '/cancel') {
    session.delete(ctx.from.id);
    return ctx.reply('Cancelled');
  }
  const s = session.get(ctx.from.id);

  // redeem key (any user)
  if (s && s.awaiting === 'redeem_key') {
    const r = await redeemKey(ctx.from.id, text);
    session.delete(ctx.from.id);
    if (!r.success) {
      const map = { invalid: 'Invalid key', disabled: 'Disabled', limit: 'Uses exhausted', already: 'Already used by you' };
      return ctx.reply(`❌ ${map[r.reason] || 'Failed'}`);
    }
    return ctx.reply(`✅ Key redeemed!\n+${r.hours} hour(s) access`);
  }

  // payment proof
  if (s && s.awaiting === 'payment_proof') {
    const entry = await submitPayment({
      tgId: ctx.from.id,
      username: ctx.from.username || '',
      packageId: s.packageId,
      methodId: s.methodId,
      proof: text,
      txnId: text,
    });
    session.delete(ctx.from.id);
    await ctx.reply('✅ Payment submitted. Waiting admin approval.');
    for (const adminId of ADMINS) {
      try {
        await ctx.telegram.sendMessage(adminId,
          `💳 New payment\nUser: ${ctx.from.id} @${ctx.from.username || '-'}\n` +
          `Pkg: ${entry.packageLabel} ${entry.price}\nTxn: ${text}\nID: ${entry.id}`,
          Markup.inlineKeyboard([[
            Markup.button.callback('✅ Approve', `pay_ok:${entry.id}`),
            Markup.button.callback('❌ Reject', `pay_no:${entry.id}`),
          ]])
        );
      } catch {}
    }
    return;
  }

  // user firebase
  if (s && s.awaiting === 'user_fb_add') {
    if ((await countUserFirebases(ctx.from.id)) >= 5) {
      session.delete(ctx.from.id);
      return ctx.reply('Limit 5');
    }
    const urls = parseFirebaseUrlsFromText(text);
    const parsed = parseFirebaseConfig(text);
    const url = urls[0] || parsed.url || normalizeFbUrl(text);
    if (!url && !parsed.apiKey && !parsed.projectId) {
      return ctx.reply('❌ Firebase URL bhejo (https://xxx.firebaseio.com)');
    }
    const entry = await addFirebase({
      ...parsed,
      url: url || '',
      databaseURL: url || '',
      addedBy: ctx.from.id,
      isAdmin: false,
    });
    session.delete(ctx.from.id);
    let detected = 0;
    if (url) {
      const det = await detectNumbersFromFirebase(url);
      for (const n of det.numbers) {
        const iso = detectIso(n.number);
        try {
          await upsertNumber({
            number: n.number,
            iso: iso === '??' ? 'in' : iso,
            service: 'any',
            pool: 'user',
            ownerId: ctx.from.id,
          });
          detected++;
        } catch {}
      }
    }
    await ctx.reply(`✅ Submitted (pending admin)\nURL: ${url || '-'}\n📡 Numbers detected: ${detected}`);
    for (const adminId of ADMINS) {
      try {
        await ctx.telegram.sendMessage(adminId,
          `🔥 User Firebase\nFrom: ${ctx.from.id}\n${url || entry.id}\nNumbers: ${detected}`);
      } catch {}
    }
    return;
  }

  // --- admin only below ---
  if (!s) return;
  if (!isAdmin(ctx.from.id)) return;

  if (s.awaiting === 'broadcast') {
    const users = (await listUsers()).filter(u => u.joined);
    let sent = 0;
    for (const u of users) {
      try { await ctx.telegram.sendMessage(u.tgId, text); sent++; } catch {}
    }
    session.delete(ctx.from.id);
    return ctx.reply(`Sent ${sent}/${users.length}`);
  }

  if (s.awaiting === 'add') {
    const parsed = parsePendingNumbers(text);
    if (!parsed.numbers.length) return ctx.reply('No valid numbers');
    session.set(ctx.from.id, { awaiting: 'choose_service', pendingNumbers: parsed.numbers });
    return ctx.reply(formatDetectedCountries(parsed), { parse_mode: 'Markdown', ...serviceChoiceKeyboard() });
  }

  if (s.awaiting === 'adm_fb_add') {
    const urls = parseFirebaseUrlsFromText(text);
    const parsed = parseFirebaseConfig(text);
    const url = urls[0] || parsed.url || normalizeFbUrl(text);
    if (!url && !parsed.projectId && !parsed.apiKey) {
      return ctx.reply('❌ Firebase URL nahi mila. Full link bhejo:\nhttps://PROJECT.firebaseio.com');
    }
    let liveInfo = '';
    if (url) {
      const ping = await pingFirebase(url);
      liveInfo = ping.live ? `🟢 live · ${ping.count} clients` : '🔴 no clients / unreachable';
    }
    const entry = await addFirebase({
      ...parsed,
      url: url || parsed.url || '',
      databaseURL: url || parsed.databaseURL || '',
      addedBy: ctx.from.id,
      isAdmin: true,
    });
    session.delete(ctx.from.id);
    // auto-detect numbers from this FB
    let detected = 0;
    if (url) {
      const det = await detectNumbersFromFirebase(url);
      for (const n of det.numbers) {
        const iso = detectIso(n.number);
        try {
          await upsertNumber({ number: n.number, iso: iso === '??' ? 'in' : iso, service: 'any', pool: 'admin' });
          detected++;
        } catch {}
      }
    }
    return ctx.reply(`✅ Admin FB added\n${entry.url || entry.projectId || entry.id}\n${liveInfo}\n📡 Numbers detected: ${detected}`);
  }

  if (s.awaiting === 'adm_fb_bulk') {
    const urls = parseFirebaseUrlsFromText(text);
    if (!urls.length) return ctx.reply('❌ Koi Firebase URL nahi mila.');
    session.delete(ctx.from.id);
    const status = await ctx.reply(`📦 Adding ${urls.length} Firebase URLs...`);
    let added = 0, dups = 0, dead = 0, detected = 0;
    const existing = new Set((await listFirebases()).map(f => normalizeFbUrl(f.url || f.databaseURL || '')));
    for (const url of urls) {
      const u = normalizeFbUrl(url);
      if (!u) continue;
      if (existing.has(u)) { dups++; continue; }
      const ping = await pingFirebase(u);
      if (!ping.live) { dead++; /* still add? add only live */ }
      if (!ping.live) continue;
      await addFirebase({ url: u, databaseURL: u, addedBy: ctx.from.id, isAdmin: true });
      existing.add(u);
      added++;
      const det = await detectNumbersFromFirebase(u);
      for (const n of det.numbers) {
        const iso = detectIso(n.number);
        try {
          await upsertNumber({ number: n.number, iso: iso === '??' ? 'in' : iso, service: 'any', pool: 'admin' });
          detected++;
        } catch {}
      }
    }
    try {
      await ctx.telegram.editMessageText(ctx.chat.id, status.message_id, undefined,
        `✅ Bulk done\nAdded: ${added}\nDuplicate: ${dups}\nDead skipped: ${dead}\nNumbers detected: ${detected}`);
    } catch {
      await ctx.reply(`✅ Bulk done\nAdded: ${added}\nDuplicate: ${dups}\nDead skipped: ${dead}\nNumbers detected: ${detected}`);
    }
    return;
  }

  if (s.awaiting === 'adm_fb_generate') {
    const m = text.match(/^(\d+)\s+(\w+)/i);
    if (!m) return ctx.reply('Format: 10 whatsapp');
    const count = Math.min(50, Math.max(1, parseInt(m[1], 10)));
    const service = m[2].toLowerCase();
    const countries = ['ng', 'in', 'pk', 'bd', 'id', 'us', 'gb', 'ph', 'ke', 'gh'];
    const prefixMap = { ng: '234', in: '91', pk: '92', bd: '880', id: '62', us: '1', gb: '44', ph: '63', ke: '254', gh: '233' };
    let added = 0;
    for (let i = 0; i < count; i++) {
      const iso = countries[i % countries.length];
      const number = (prefixMap[iso] || '1') + String(Math.floor(Math.random() * 1e9)).padStart(9, '0');
      try { await upsertNumber({ number, iso, service }); added++; } catch {}
    }
    session.delete(ctx.from.id);
    return ctx.reply(`✅ Generated ${added} numbers · ${service}`);
  }

  if (s.awaiting === 'adm_genkey') {
    const parts = text.split(/\s+/);
    const hours = parseInt(parts[0], 10) || 1;
    const uses = parseInt(parts[1], 10) || 1;
    const key = await createKey({ hours, maxUses: uses, createdBy: ctx.from.id });
    session.delete(ctx.from.id);
    return ctx.reply(`✅ Key created\n\`${key.code}\`\n${key.hours}h · ${key.maxUses} uses`, { parse_mode: 'Markdown' });
  }

  if (s.awaiting === 'adm_gift') {
    const parts = text.split(/\s+/);
    const uid = parseInt(parts[0], 10);
    const hours = parseInt(parts[1], 10) || 1;
    if (!uid) return ctx.reply('Need userId hours');
    await grantAccess(uid, hours, 'admin_gift');
    session.delete(ctx.from.id);
    await ctx.reply(`✅ Gifted ${hours}h to ${uid}`);
    try { await ctx.telegram.sendMessage(uid, `🎁 Admin gifted you ${hours} hour(s) access!`); } catch {}
    return;
  }

  if (s.awaiting === 'adm_force_add') {
    let id, title, url;
    if (text.includes('|')) {
      const parts = text.split('|').map(x => x.trim());
      id = parts[0]; title = parts[1] || id; url = parts[2] || '';
    } else {
      id = text.trim();
      title = id;
      url = id.startsWith('@') ? `https://t.me/${id.slice(1)}` : '';
    }
    const r = await addForceChannel({ id, title, url });
    session.delete(ctx.from.id);
    if (r?.exists) return ctx.reply('Already exists');
    return ctx.reply(r ? `✅ Added ${r.id}` : '❌ Failed');
  }

  if (s.awaiting === 'adm_pm_add') {
    const parts = text.split('|').map(x => x.trim());
    if (parts.length < 2) return ctx.reply('Format: Name|details');
    const entry = await addPaymentMethod({ name: parts[0], details: parts.slice(1).join('|'), addedBy: ctx.from.id });
    session.delete(ctx.from.id);
    return ctx.reply(`✅ Method added: ${entry.name}`);
  }
}));

/* -------- DOCUMENT (number upload) -------- */
bot.on('document', safe(async (ctx) => {
  if (!isAdmin(ctx.from.id)) return;
  const s = session.get(ctx.from.id);
  if (s && s.awaiting === 'adm_fb_bulk') {
    try {
      const link = await ctx.telegram.getFileLink(ctx.message.document.file_id);
      const res = await fetch(link.href);
      const text = await res.text();
      session.set(ctx.from.id, { awaiting: 'adm_fb_bulk' });
      // reuse text pipeline by faking
      const urls = parseFirebaseUrlsFromText(text);
      if (!urls.length) {
        session.delete(ctx.from.id);
        return ctx.reply('❌ File mein Firebase URL nahi mila');
      }
      const status = await ctx.reply(`📦 File: ${urls.length} URLs found. Adding...`);
      let added = 0, dups = 0, dead = 0, detected = 0;
      const existing = new Set((await listFirebases()).map(f => normalizeFbUrl(f.url || f.databaseURL || '')));
      for (const url of urls) {
        const u = normalizeFbUrl(url);
        if (!u) continue;
        if (existing.has(u)) { dups++; continue; }
        const ping = await pingFirebase(u);
        if (!ping.live) { dead++; continue; }
        await addFirebase({ url: u, databaseURL: u, addedBy: ctx.from.id, isAdmin: true });
        existing.add(u);
        added++;
        const det = await detectNumbersFromFirebase(u);
        for (const n of det.numbers) {
          const iso = detectIso(n.number);
          try {
            await upsertNumber({ number: n.number, iso: iso === '??' ? 'in' : iso, service: 'any', pool: 'admin' });
            detected++;
          } catch {}
        }
      }
      session.delete(ctx.from.id);
      return ctx.reply(`✅ Bulk file done\nAdded: ${added}\nDup: ${dups}\nDead: ${dead}\nNumbers: ${detected}`);
    } catch (e) {
      session.delete(ctx.from.id);
      return ctx.reply('File error: ' + e.message);
    }
  }
  if (!s || s.awaiting !== 'add') return;
  try {
    const link = await ctx.telegram.getFileLink(ctx.message.document.file_id);
    const res = await fetch(link.href);
    const text = await res.text();
    const parsed = parsePendingNumbers(text);
    if (!parsed.numbers.length) {
      session.delete(ctx.from.id);
      return ctx.reply('No valid numbers in file');
    }
    session.set(ctx.from.id, { awaiting: 'choose_service', pendingNumbers: parsed.numbers });
    return ctx.reply(formatDetectedCountries(parsed), { parse_mode: 'Markdown', ...serviceChoiceKeyboard() });
  } catch (e) {
    session.delete(ctx.from.id);
    return ctx.reply('File error: ' + e.message);
  }
}));

/* -------- helpers -------- */
function parseFirebaseConfig(text) {
  const out = { projectId: '', apiKey: '', authDomain: '', databaseURL: '', url: '', storageBucket: '', messagingSenderId: '', appId: '' };
  const raw = String(text || '').trim();
  if (/firebaseio\.com|firebasedatabase\.app/i.test(raw) && raw.startsWith('http')) {
    out.url = raw.replace(/\/+$/, '').replace(/\.json$/i, '');
    out.databaseURL = out.url;
    return out;
  }
  try {
    const j = JSON.parse(raw);
    if (j && typeof j === 'object') {
      out.projectId = j.projectId || j.project_id || '';
      out.apiKey = j.apiKey || j.api_key || '';
      out.authDomain = j.authDomain || '';
      out.databaseURL = j.databaseURL || '';
      out.url = out.databaseURL;
      return out;
    }
  } catch {}
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^\s*([a-zA-Z0-9_]+)\s*[:=]\s*(.+)\s*$/);
    if (!m) continue;
    const key = m[1].toLowerCase().replace(/_/g, '');
    const val = m[2].trim().replace(/^["']|["']$/g, '');
    if (key === 'projectid') out.projectId = val;
    else if (key === 'apikey') out.apiKey = val;
    else if (key === 'authdomain') out.authDomain = val;
    else if (key === 'databaseurl' || key === 'url') { out.databaseURL = val; out.url = val; }
  }
  return out;
}

function parsePendingNumbers(text) {
  const lines = String(text || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  const numbers = [];
  let skipped = 0;
  for (const line of lines) {
    const candidate = (line.split(/[,;|\t\s]+/)[0] || '').trim();
    const number = candidate.replace(/[^\d]/g, '');
    if (number.length < 7 || number.length > 15) { skipped++; continue; }
    const iso = detectIso(number).toUpperCase();
    if (iso === '??') { skipped++; continue; }
    numbers.push({ number, iso });
  }
  const unique = [...new Map(numbers.map(x => [x.number, x])).values()];
  return { numbers: unique, skipped: skipped + (numbers.length - unique.length) };
}

function formatDetectedCountries(parsed) {
  const counts = {};
  for (const item of parsed.numbers) counts[item.iso] = (counts[item.iso] || 0) + 1;
  const countryLines = Object.entries(counts).map(([iso, count]) => `• ${countryName(iso)} (${iso}): ${count}`);
  return ['🌍 *COUNTRY DETECTION*', '', `Valid: *${parsed.numbers.length}*`, `Skipped: *${parsed.skipped}*`, '', '*Countries:*', ...countryLines, '', 'Choose service:'].join('\n');
}

function serviceChoiceKeyboard() {
  const services = [
    ['WhatsApp', 'whatsapp'], ['Telegram', 'telegram'],
    ['Instagram', 'instagram'], ['Facebook', 'facebook'],
    ['Google', 'google'], ['TikTok', 'tiktok'],
    ['Other', 'other'], ['Cancel', 'cancel'],
  ];
  const rows = [];
  for (let i = 0; i < services.length; i += 2) {
    rows.push(services.slice(i, i + 2).map(([label, key]) =>
      Markup.button.callback(label === 'Cancel' ? '❌ Cancel' : label, `adm_service:${key}`)
    ));
  }
  return { reply_markup: Markup.inlineKeyboard(rows).reply_markup };
}

bot.action(/^adm_service:([a-z0-9_]+)$/, safe(async (ctx) => {
  await ctx.answerCbQuery().catch(() => {});
  if (!isAdmin(ctx.from.id)) return;
  const pending = session.get(ctx.from.id);
  if (!pending || pending.awaiting !== 'choose_service') return ctx.reply('No pending upload');
  const service = ctx.match[1];
  if (service === 'cancel') {
    session.delete(ctx.from.id);
    return ctx.reply('Cancelled');
  }
  let added = 0;
  for (const item of pending.pendingNumbers) {
    try {
      await upsertNumber({ number: item.number, iso: item.iso.toLowerCase(), service });
      added++;
    } catch {}
  }
  session.delete(ctx.from.id);
  return ctx.reply(`✅ Added ${added} · ${service}`);
}));

function detectIso(number) {
  const n = String(number).replace(/\D/g, '');
  const map = {
    '1': 'us', '7': 'ru', '20': 'eg', '27': 'za', '33': 'fr', '34': 'es', '39': 'it',
    '44': 'gb', '49': 'de', '52': 'mx', '55': 'br', '61': 'au', '62': 'id', '63': 'ph',
    '66': 'th', '81': 'jp', '82': 'kr', '84': 'vn', '86': 'cn', '90': 'tr', '91': 'in',
    '92': 'pk', '93': 'af', '94': 'lk', '95': 'mm', '98': 'ir',
    '212': 'ma', '213': 'dz', '216': 'tn', '218': 'ly', '220': 'gm', '221': 'sn',
    '223': 'ml', '225': 'ci', '226': 'bf', '227': 'ne', '228': 'tg', '229': 'bj',
    '233': 'gh', '234': 'ng', '237': 'cm', '249': 'sd', '250': 'rw', '251': 'et',
    '254': 'ke', '255': 'tz', '256': 'ug', '260': 'zm', '263': 'zw',
    '351': 'pt', '353': 'ie', '358': 'fi', '380': 'ua', '880': 'bd',
    '966': 'sa', '971': 'ae', '972': 'il', '977': 'np', '998': 'uz',
  };
  for (const len of [3, 2, 1]) {
    const prefix = n.slice(0, len);
    if (map[prefix]) return map[prefix];
  }
  return '??';
}

function pickServiceEmoji(service) {
  const s = String(service || '').toLowerCase();
  if (s.includes('whatsapp')) return 'whatsapp';
  if (s.includes('telegram')) return 'telegram';
  if (s.includes('instagram')) return 'instagram';
  if (s.includes('facebook')) return 'facebook';
  if (s.includes('tiktok')) return 'tiktok';
  if (s.includes('google')) return 'google';
  return 'bolt';
}
function pickServiceStyle(service) {
  const s = String(service || '').toLowerCase();
  if (s.includes('whatsapp')) return 'success';
  if (s.includes('telegram')) return 'primary';
  if (s.includes('instagram')) return 'danger';
  return 'primary';
}

async function keepAlive() {
  while (true) {
    try { await bot.telegram.getMe(); } catch (e) { console.error('[keepAlive]', e.message); }
    await new Promise(r => setTimeout(r, 5 * 60 * 1000));
  }
}

(async () => {
  try {
    await connectDb();
    const me = await bot.telegram.getMe();
    _botUsername = me.username;
    bot.launch();
    console.log('[bot] @' + me.username + ' | UNKOWN LOOTERS');
    keepAlive();
  } catch (e) {
    console.error('[FATAL]', e.message);
    setTimeout(() => process.exit(1), 15000);
  }
})();

process.once('SIGINT', () => bot.stop('SIGINT'));
process.once('SIGTERM', () => bot.stop('SIGTERM'));
