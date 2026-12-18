import { Markup } from 'telegraf';

export function mainKeyboard() {
  return Markup.keyboard([
    ['🔢 GET NUMBER', '⏱ MY ACCESS'],
    ['🛒 BUY PACKAGE', '🔑 REDEEM KEY'],
    ['👥 REFER', '🔥 ADD FIREBASE'],
    ['👨‍💻 DEVELOPER', '📊 TRAFFIC'],
    ['❓ HELP', '⚙️ ADMIN PANEL'],
  ]).resize();
}

export function adminKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('📢 Broadcast', 'adm_broadcast'), Markup.button.callback('➕ Add Numbers', 'adm_add')],
    [Markup.button.callback('🗑 Delete Numbers', 'adm_del'), Markup.button.callback('🔥 FIREBASE', 'adm_firebase')],
    [Markup.button.callback('📥 Pending FB', 'adm_pending_fb'), Markup.button.callback('💳 Pending Pay', 'adm_pending_pay')],
    [Markup.button.callback('🔑 Create Key', 'adm_genkey'), Markup.button.callback('🎁 Give Access', 'adm_gift')],
    [Markup.button.callback('📢 Force Join', 'adm_force'), Markup.button.callback('💰 Pay Methods', 'adm_paymethods')],
    [Markup.button.callback('📦 Packages', 'adm_packages'), Markup.button.callback('📋 List Keys', 'adm_listkeys')],
  ]);
}

export function deleteCountriesKeyboard(countries) {
  const rows = [];
  for (const c of countries) {
    rows.push([Markup.button.callback(`🗑 ${c}`, `del_c:${c}`)]);
  }
  rows.push([Markup.button.callback('⬅️ Back', 'adm_back')]);
  return Markup.inlineKeyboard(rows);
}

export function firebaseAdminKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('➕ Add Firebase', 'adm_fb_add'), Markup.button.callback('📦 Bulk Add FB', 'adm_fb_bulk')],
    [Markup.button.callback('📡 Scan Detect Numbers', 'adm_fb_scan')],
    [Markup.button.callback('📋 List Firebases', 'adm_fb_list')],
    [Markup.button.callback('🔢 Generate Numbers', 'adm_fb_generate')],
    [Markup.button.callback('🗑 Delete Firebase', 'adm_fb_del')],
    [Markup.button.callback('⬅️ Back', 'adm_back')],
  ]);
}

export function userFirebaseKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('➕ Add My Firebase', 'user_fb_add')],
    [Markup.button.callback('📋 My Firebases', 'user_fb_list')],
    [Markup.button.callback('🗑 Remove Firebase', 'user_fb_del')],
    [Markup.button.callback('⬅️ Back', 'back_main')],
  ]);
}

export function forceJoinAdminKeyboard() {
  return Markup.inlineKeyboard([
    [Markup.button.callback('➕ Add Channel', 'adm_force_add')],
    [Markup.button.callback('📋 List Channels', 'adm_force_list')],
    [Markup.button.callback('🗑 Remove Channel', 'adm_force_del')],
    [Markup.button.callback('⬅️ Back', 'adm_back')],
  ]);
}

export function packagesKeyboard(packages) {
  const rows = packages.map(p => [
    Markup.button.callback(`${p.label} — ${p.price}`, `buy_pkg:${p.id}`),
  ]);
  rows.push([Markup.button.callback('⬅️ Back', 'back_main')]);
  return Markup.inlineKeyboard(rows);
}

export function paymentMethodsKeyboard(methods, packageId) {
  const rows = methods.map(m => [
    Markup.button.callback(m.name, `pay_method:${packageId}:${m.id}`),
  ]);
  rows.push([Markup.button.callback('⬅️ Back', 'buy_menu')]);
  return Markup.inlineKeyboard(rows);
}
