import fs from 'fs/promises';
import path from 'path';
import crypto from 'crypto';

const DATA_FILE = path.resolve('./data.json');
const DEFAULT = {
  numbers: [],
  users: [],
  lastMessages: {},
  firebases: [],
  pendingFirebases: [],
  access: {},          // tgId -> { until: iso, source }
  keys: [],            // redeem keys
  packages: [
    { id: 'pkg_1h', hours: 1, label: '1 Hour', price: '₹29' },
    { id: 'pkg_2h', hours: 2, label: '2 Hours', price: '₹49' },
    { id: 'pkg_3h', hours: 3, label: '3 Hours', price: '₹69' },
    { id: 'pkg_4h', hours: 4, label: '4 Hours', price: '₹89' },
  ],
  paymentMethods: [],  // { id, name, details }
  payments: [],        // pending/approved payments
  forceChannels: [
    { id: '@UKNOWN_LOOTERS', title: 'UNKOWN LOOTERS', url: 'https://t.me/UKNOWN_LOOTERS' },
  ],
  referrals: {},       // tgId -> { code, referred: [], count }
  referredBy: {},      // tgId -> referrerId
};
let _cache = null;

async function load() {
  if (_cache) return _cache;
  try {
    const raw = await fs.readFile(DATA_FILE, 'utf8');
    _cache = JSON.parse(raw);
    for (const k of Object.keys(DEFAULT)) {
      if (_cache[k] === undefined) _cache[k] = JSON.parse(JSON.stringify(DEFAULT[k]));
    }
  } catch {
    _cache = JSON.parse(JSON.stringify(DEFAULT));
    await save();
  }
  return _cache;
}

async function save() {
  await fs.writeFile(DATA_FILE, JSON.stringify(_cache, null, 2));
}

export async function upsertNumber({
  number, iso = '??', service = 'any', otp, received, ownerId, picked, pool = 'admin',
}) {
  const db = await load();
  let row = db.numbers.find(n => n.number === number);
  if (!row) {
    row = { number, iso, service, received: false, pool: pool || 'admin', addedAt: new Date().toISOString() };
    db.numbers.push(row);
  }
  if (iso) row.iso = iso;
  if (service) row.service = service;
  if (pool) row.pool = pool;
  if (otp !== undefined) row.otp = otp;
  if (received !== undefined) {
    row.received = received;
    row.receivedAt = new Date().toISOString();
  }
  if (ownerId !== undefined) row.ownerId = ownerId;
  if (picked !== undefined) row.picked = picked;
  await save();
  return row;
}

export async function setNumberOwner(number, ownerId) {
  const db = await load();
  const row = db.numbers.find(n => n.number === number);
  if (row) {
    row.ownerId = ownerId;
    row.claimedAt = new Date().toISOString();
    await save();
  }
  return row;
}

export async function findNumber(query) {
  const db = await load();
  return db.numbers.find(n => {
    for (const k of Object.keys(query)) if (n[k] !== query[k]) return false;
    return true;
  });
}

export async function listNumbers(filter = {}, limit = 0) {
  const db = await load();
  let rows = db.numbers.filter(n => {
    for (const k of Object.keys(filter)) {
      const v = filter[k];
      if (k === 'received' && v === false) {
        if (n.received === true) return false;
        continue;
      }
      if (n[k] !== v) return false;
    }
    return true;
  });
  if (limit > 0) rows = rows.slice(0, limit);
  return rows;
}

export async function distinctIso() {
  const db = await load();
  return [...new Set(db.numbers.map(n => n.iso).filter(Boolean))];
}

export async function deleteByIso(iso) {
  const db = await load();
  const before = db.numbers.length;
  db.numbers = db.numbers.filter(n => n.iso !== iso);
  await save();
  return before - db.numbers.length;
}

export async function trafficByService() {
  const db = await load();
  const map = {};
  for (const n of db.numbers) {
    const k = n.service || 'any';
    map[k] = (map[k] || 0) + 1;
  }
  return Object.entries(map)
    .map(([_id, count]) => ({ _id, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 20);
}

export async function upsertUser(tgId, joined = true) {
  const db = await load();
  let u = db.users.find(x => x.tgId === tgId);
  if (!u) {
    u = { tgId, joined, createdAt: new Date().toISOString() };
    db.users.push(u);
  } else {
    u.joined = joined;
  }
  await save();
  return u;
}

export async function listUsers() {
  const db = await load();
  return db.users;
}

export async function countAll() {
  const db = await load();
  return {
    numbers: db.numbers.length,
    available: db.numbers.filter(n => n.received !== true).length,
    received: db.numbers.filter(n => n.received === true).length,
    users: db.users.length,
    firebases: (db.firebases || []).length,
    pendingFb: (db.pendingFirebases || []).length,
    pendingPay: (db.payments || []).filter(p => p.status === 'pending').length,
  };
}

export async function setLastMessage(chatId, messageId) {
  const db = await load();
  db.lastMessages = db.lastMessages || {};
  db.lastMessages[String(chatId)] = messageId;
  await save();
}

export async function getLastMessage(chatId) {
  const db = await load();
  db.lastMessages = db.lastMessages || {};
  return db.lastMessages[String(chatId)] || null;
}

/* -------- ACCESS -------- */
export async function getAccess(tgId) {
  const db = await load();
  const a = (db.access || {})[String(tgId)];
  if (!a || !a.until) return null;
  if (new Date(a.until).getTime() <= Date.now()) return null;
  return a;
}

export async function hasAccess(tgId, isAdmin = false) {
  if (isAdmin) return true;
  return !!(await getAccess(tgId));
}

export async function grantAccess(tgId, hours, source = 'admin') {
  const db = await load();
  db.access = db.access || {};
  const key = String(tgId);
  const now = Date.now();
  let base = now;
  const cur = db.access[key];
  if (cur && cur.until) {
    const t = new Date(cur.until).getTime();
    if (t > now) base = t;
  }
  const until = new Date(base + hours * 3600 * 1000).toISOString();
  db.access[key] = { until, source, grantedAt: new Date().toISOString(), hours };
  await save();
  return db.access[key];
}

export async function revokeAccess(tgId) {
  const db = await load();
  db.access = db.access || {};
  delete db.access[String(tgId)];
  await save();
}

export async function accessRemaining(tgId) {
  const a = await getAccess(tgId);
  if (!a) return 0;
  return Math.max(0, new Date(a.until).getTime() - Date.now());
}

/* -------- KEYS -------- */
export async function createKey({ hours = 1, maxUses = 1, createdBy, note = '' }) {
  const db = await load();
  const code = `UKL-${crypto.randomBytes(3).toString('hex').toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
  const entry = {
    code,
    hours: Number(hours) || 1,
    maxUses: Number(maxUses) || 1,
    used: 0,
    usedBy: [],
    active: true,
    note: note || '',
    createdBy: Number(createdBy) || 0,
    createdAt: new Date().toISOString(),
  };
  db.keys = db.keys || [];
  db.keys.push(entry);
  await save();
  return entry;
}

export async function listKeys(limit = 30) {
  const db = await load();
  return (db.keys || []).slice().reverse().slice(0, limit);
}

export async function redeemKey(tgId, code) {
  const db = await load();
  const key = (db.keys || []).find(k => k.code.toUpperCase() === String(code).trim().toUpperCase());
  if (!key) return { success: false, reason: 'invalid' };
  if (!key.active) return { success: false, reason: 'disabled' };
  if (key.used >= key.maxUses) return { success: false, reason: 'limit' };
  if ((key.usedBy || []).includes(Number(tgId))) return { success: false, reason: 'already' };
  key.used = (key.used || 0) + 1;
  key.usedBy = key.usedBy || [];
  key.usedBy.push(Number(tgId));
  if (key.used >= key.maxUses) key.active = false;
  await save();
  const access = await grantAccess(tgId, key.hours, `key:${key.code}`);
  return { success: true, hours: key.hours, access, remaining: key.maxUses - key.used };
}

/* -------- PACKAGES -------- */
export async function listPackages() {
  const db = await load();
  return db.packages || DEFAULT.packages;
}

export async function getPackage(id) {
  const pkgs = await listPackages();
  return pkgs.find(p => p.id === id) || null;
}

/* -------- PAYMENT METHODS -------- */
export async function listPaymentMethods() {
  const db = await load();
  return db.paymentMethods || [];
}

export async function addPaymentMethod({ name, details, addedBy }) {
  const db = await load();
  const entry = {
    id: `pm_${Date.now()}`,
    name: String(name || '').trim(),
    details: String(details || '').trim(),
    addedBy: Number(addedBy) || 0,
    createdAt: new Date().toISOString(),
  };
  db.paymentMethods = db.paymentMethods || [];
  db.paymentMethods.push(entry);
  await save();
  return entry;
}

export async function deletePaymentMethod(id) {
  const db = await load();
  const before = (db.paymentMethods || []).length;
  db.paymentMethods = (db.paymentMethods || []).filter(p => p.id !== id);
  await save();
  return before - db.paymentMethods.length;
}

/* -------- PAYMENTS (user submit → admin approve) -------- */
export async function submitPayment({ tgId, username, packageId, methodId, proof, txnId }) {
  const db = await load();
  const pkg = (db.packages || []).find(p => p.id === packageId);
  const method = (db.paymentMethods || []).find(m => m.id === methodId);
  const entry = {
    id: `pay_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    tgId: Number(tgId),
    username: username || '',
    packageId,
    packageLabel: pkg ? pkg.label : packageId,
    hours: pkg ? pkg.hours : 1,
    price: pkg ? pkg.price : '',
    methodId,
    methodName: method ? method.name : '',
    proof: proof || '',
    txnId: txnId || '',
    status: 'pending',
    createdAt: new Date().toISOString(),
  };
  db.payments = db.payments || [];
  db.payments.push(entry);
  await save();
  return entry;
}

export async function listPendingPayments() {
  const db = await load();
  return (db.payments || []).filter(p => p.status === 'pending');
}

export async function getPayment(id) {
  const db = await load();
  return (db.payments || []).find(p => p.id === id) || null;
}

export async function approvePayment(id) {
  const db = await load();
  const p = (db.payments || []).find(x => x.id === id);
  if (!p || p.status !== 'pending') return null;
  p.status = 'approved';
  p.approvedAt = new Date().toISOString();
  await save();
  const access = await grantAccess(p.tgId, p.hours || 1, `payment:${p.id}`);
  return { payment: p, access };
}

export async function rejectPayment(id) {
  const db = await load();
  const p = (db.payments || []).find(x => x.id === id);
  if (!p || p.status !== 'pending') return null;
  p.status = 'rejected';
  p.rejectedAt = new Date().toISOString();
  await save();
  return p;
}

/* -------- FORCE JOIN CHANNELS -------- */
export async function listForceChannels() {
  const db = await load();
  return db.forceChannels || [];
}

export async function addForceChannel({ id, title, url }) {
  const db = await load();
  db.forceChannels = db.forceChannels || [];
  const cid = String(id || '').trim();
  if (!cid) return null;
  if (db.forceChannels.some(c => c.id === cid)) return { exists: true };
  const entry = {
    id: cid.startsWith('@') || cid.startsWith('-') ? cid : `@${cid}`,
    title: title || cid,
    url: url || (cid.startsWith('@') ? `https://t.me/${cid.replace('@', '')}` : ''),
  };
  db.forceChannels.push(entry);
  await save();
  return entry;
}

export async function removeForceChannel(id) {
  const db = await load();
  const before = (db.forceChannels || []).length;
  db.forceChannels = (db.forceChannels || []).filter(c => c.id !== id && c.id !== `@${id}`);
  await save();
  return before - db.forceChannels.length;
}

/* -------- REFERRALS -------- */
export async function getOrCreateReferral(tgId) {
  const db = await load();
  db.referrals = db.referrals || {};
  const key = String(tgId);
  if (!db.referrals[key]) {
    db.referrals[key] = {
      code: `UKL${tgId}${Math.floor(Math.random() * 9000 + 1000)}`,
      referred: [],
      count: 0,
    };
    await save();
  }
  return db.referrals[key];
}

export async function applyReferral(referrerId, newUserId) {
  if (Number(referrerId) === Number(newUserId)) return { success: false, reason: 'self' };
  const db = await load();
  db.referredBy = db.referredBy || {};
  if (db.referredBy[String(newUserId)]) return { success: false, reason: 'already' };
  const ref = await getOrCreateReferral(referrerId);
  if (ref.referred.includes(Number(newUserId))) return { success: false, reason: 'dup' };
  ref.referred.push(Number(newUserId));
  ref.count = ref.referred.length;
  db.referredBy[String(newUserId)] = Number(referrerId);
  await save();
  // grant 1 hour to referrer per successful refer
  const access = await grantAccess(referrerId, 1, `refer:${newUserId}`);
  return { success: true, access, count: ref.count };
}

export async function getReferralStats(tgId) {
  const r = await getOrCreateReferral(tgId);
  return r;
}

/** Admin-generated Firebase pool unlock: need at least 1 successful referral */
export async function canUseAdminPool(tgId, isAdminUser = false) {
  if (isAdminUser) return true;
  const r = await getOrCreateReferral(tgId);
  return (r.count || 0) >= 1;
}

export async function getReferralCount(tgId) {
  const r = await getOrCreateReferral(tgId);
  return r.count || 0;
}

/* -------- FIREBASE -------- */
export async function addFirebase({ projectId, apiKey, authDomain, databaseURL, storageBucket, messagingSenderId, appId, addedBy, isAdmin = false, note = '', url = '' }) {
  const db = await load();
  const entry = {
    id: `fb_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    projectId: projectId || '',
    apiKey: apiKey || '',
    authDomain: authDomain || '',
    databaseURL: databaseURL || url || '',
    storageBucket: storageBucket || '',
    messagingSenderId: messagingSenderId || '',
    appId: appId || '',
    url: url || databaseURL || '',
    addedBy: Number(addedBy),
    isAdmin: !!isAdmin,
    note: note || '',
    createdAt: new Date().toISOString(),
    status: isAdmin ? 'active' : 'pending',
  };
  if (isAdmin) db.firebases.push(entry);
  else db.pendingFirebases.push(entry);
  await save();
  return entry;
}

export async function listFirebases(filter = {}) {
  const db = await load();
  let rows = db.firebases || [];
  if (filter.addedBy) rows = rows.filter(f => f.addedBy === Number(filter.addedBy));
  return rows;
}

export async function listPendingFirebases() {
  const db = await load();
  return db.pendingFirebases || [];
}

export async function countUserFirebases(tgId) {
  const db = await load();
  const pending = (db.pendingFirebases || []).filter(f => f.addedBy === Number(tgId)).length;
  const active = (db.firebases || []).filter(f => f.addedBy === Number(tgId)).length;
  return pending + active;
}

export async function approvePendingFirebase(id) {
  const db = await load();
  const idx = (db.pendingFirebases || []).findIndex(f => f.id === id);
  if (idx === -1) return null;
  const entry = db.pendingFirebases.splice(idx, 1)[0];
  entry.status = 'active';
  entry.approvedAt = new Date().toISOString();
  db.firebases.push(entry);
  await save();
  return entry;
}

export async function rejectPendingFirebase(id) {
  const db = await load();
  const idx = (db.pendingFirebases || []).findIndex(f => f.id === id);
  if (idx === -1) return false;
  db.pendingFirebases.splice(idx, 1);
  await save();
  return true;
}

export async function deleteFirebase(id) {
  const db = await load();
  const before = db.firebases.length;
  db.firebases = db.firebases.filter(f => f.id !== id);
  await save();
  return before - db.firebases.length;
}

export async function deleteUserFirebase(id, tgId) {
  const db = await load();
  let removed = 0;
  db.pendingFirebases = (db.pendingFirebases || []).filter(f => {
    if (f.id === id && f.addedBy === Number(tgId)) { removed++; return false; }
    return true;
  });
  db.firebases = (db.firebases || []).filter(f => {
    if (f.id === id && f.addedBy === Number(tgId)) { removed++; return false; }
    return true;
  });
  if (removed) await save();
  return removed;
}

export async function getFirebaseById(id) {
  const db = await load();
  return (db.firebases || []).find(f => f.id === id)
    || (db.pendingFirebases || []).find(f => f.id === id)
    || null;
}

export async function connectDb() {
  await load();
  console.log('[db] file storage ready');
}
