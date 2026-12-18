/**
 * Firebase RTDB helpers — detect devices / phone numbers
 * Language: JS (ESM) · Runtime: Node 18+ · Target: OTP bot
 */
import fetch from 'node-fetch';

const TIMEOUT_MS = 12000;
const MAX_BYTES = 40 * 1024 * 1024;

export function normalizeFbUrl(raw) {
  if (!raw) return '';
  let u = String(raw).trim().replace(/\/+$/, '');
  u = u.replace(/\.json$/i, '').replace(/\/+$/, '');
  // strip path after host if user pasted deep link
  const m = u.match(/^(https?:\/\/[a-zA-Z0-9_.-]+(?:firebaseio\.com|firebasedatabase\.app))/i);
  if (m) return m[1];
  return u;
}

export function parseFirebaseUrlsFromText(text) {
  const found = [];
  const seen = new Set();
  if (!text) return found;
  const re = /https?:\/\/[a-zA-Z0-9_.-]+(?:firebaseio\.com|firebasedatabase\.app)[^\s,;"']*/gi;
  const matches = String(text).match(re) || [];
  for (const raw of matches) {
    const u = normalizeFbUrl(raw);
    if (u && !seen.has(u)) {
      seen.add(u);
      found.push(u);
    }
  }
  // also accept bare host lines
  for (const line of String(text).split(/[\r\n,;]+/)) {
    const t = line.trim().replace(/^["']|["']$/g, '');
    if (!t) continue;
    if (/firebaseio\.com|firebasedatabase\.app/i.test(t)) {
      const withProto = t.startsWith('http') ? t : `https://${t}`;
      const u = normalizeFbUrl(withProto);
      if (u && !seen.has(u)) {
        seen.add(u);
        found.push(u);
      }
    }
  }
  return found;
}

function buildEndpoint(base, path = '', query = '') {
  const b = normalizeFbUrl(base);
  const p = path ? `/${String(path).replace(/^\/+/, '')}` : '';
  const q = query ? `?${query}` : '';
  return `${b}${p}.json${q}`;
}

async function fbGetJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
      size: MAX_BYTES,
    });
    if (!res.ok) return { ok: false, status: res.status, data: null };
    const text = await res.text();
    if (!text || text === 'null') return { ok: true, status: res.status, data: null };
    try {
      return { ok: true, status: res.status, data: JSON.parse(text) };
    } catch {
      return { ok: false, status: res.status, data: null, error: 'bad_json' };
    }
  } catch (e) {
    return { ok: false, status: 0, data: null, error: e.message };
  } finally {
    clearTimeout(timer);
  }
}

function getDeviceName(info, cid) {
  if (!info || typeof info !== 'object') return String(cid);
  for (const key of ['modelName', 'model', 'deviceName', 'name']) {
    const v = info[key];
    if (v && String(v).trim() && String(v) !== '-') return String(v).trim();
  }
  return String(cid);
}

function digitsOnly(s) {
  return String(s || '').replace(/\D/g, '');
}

/** Normalize to international-ish digits when possible */
export function normalizePhone(raw) {
  let d = digitsOnly(raw);
  if (!d) return '';
  // India local 10-digit
  if (d.length === 10 && '6789'.includes(d[0])) return '91' + d;
  if (d.length === 11 && d.startsWith('0')) {
    d = d.slice(1);
    if (d.length === 10 && '6789'.includes(d[0])) return '91' + d;
  }
  if (d.length === 12 && d.startsWith('91') && '6789'.includes(d[2])) return d;
  if (d.length >= 8 && d.length <= 15) return d;
  return '';
}

function getMobNo(info) {
  if (!info || typeof info !== 'object') return '';
  const raw = info.mobNo || info.mob_no || info.mobile || info.phoneNumber
    || info.phone || info.number || info.msisdn || '';
  return normalizePhone(raw);
}

function extractMsgBody(m) {
  if (!m || typeof m !== 'object') return '';
  for (const key of ['body', 'message', 'msg', 'text', 'content', 'sms', 'smsBody', 'messageBody', 'SMS', 'msgBody']) {
    const v = m[key];
    if (v != null && String(v).trim()) return String(v).trim();
  }
  return '';
}

function newestMessages(msgs, limit = 15) {
  if (!msgs || typeof msgs !== 'object') return [];
  let keys;
  try {
    keys = Object.keys(msgs).sort((a, b) => {
      const na = parseInt(a, 10);
      const nb = parseInt(b, 10);
      if (!Number.isNaN(na) && !Number.isNaN(nb)) return nb - na;
      return String(b).localeCompare(String(a));
    });
  } catch {
    keys = Object.keys(msgs).reverse();
  }
  const out = [];
  for (const k of keys.slice(0, limit)) {
    if (msgs[k] && typeof msgs[k] === 'object') out.push(msgs[k]);
  }
  return out;
}

const PHONE_PATTERNS = [
  /(?:\+?91[\s-]?)?[6-9]\d{9}/g,
  /\+?\d{10,15}/g,
];

function extractPhoneFromMessages(msgs) {
  if (!msgs || typeof msgs !== 'object') return '';
  const counts = new Map();
  for (const m of newestMessages(msgs, 15)) {
    const text = extractMsgBody(m);
    if (!text) continue;
    for (const pat of PHONE_PATTERNS) {
      const re = new RegExp(pat.source, pat.flags);
      let match;
      while ((match = re.exec(text)) !== null) {
        const n = normalizePhone(match[0]);
        if (n) counts.set(n, (counts.get(n) || 0) + 1);
      }
    }
  }
  let best = '';
  let bestC = 0;
  for (const [n, c] of counts) {
    if (c > bestC) { best = n; bestC = c; }
  }
  return best;
}

/**
 * Fetch clients/devices map from a Firebase RTDB root.
 * Returns { clients: {}, messages: {} }
 */
export async function fetchClients(fbUrl) {
  const root = await fbGetJson(buildEndpoint(fbUrl, ''));
  if (root.ok && root.data && typeof root.data === 'object') {
    let clients = null;
    if (root.data.clients && typeof root.data.clients === 'object') clients = root.data.clients;
    else if (root.data.devices && typeof root.data.devices === 'object') clients = root.data.devices;
    const messages = (root.data.messages && typeof root.data.messages === 'object') ? root.data.messages : {};
    if (clients && Object.keys(clients).length) return { clients, messages, live: true };
  }

  const [cRes, dRes] = await Promise.all([
    fbGetJson(buildEndpoint(fbUrl, 'clients')),
    fbGetJson(buildEndpoint(fbUrl, 'devices')),
  ]);
  if (cRes.ok && cRes.data && typeof cRes.data === 'object' && Object.keys(cRes.data).length) {
    return { clients: cRes.data, messages: {}, live: true };
  }
  if (dRes.ok && dRes.data && typeof dRes.data === 'object' && Object.keys(dRes.data).length) {
    return { clients: dRes.data, messages: {}, live: true };
  }
  return { clients: {}, messages: {}, live: false, error: root.error || 'empty' };
}

/**
 * Detect phone numbers from one Firebase URL.
 * Returns array of { number, name, online, clientId, fbUrl }
 */
export async function detectNumbersFromFirebase(fbUrl) {
  const base = normalizeFbUrl(fbUrl);
  if (!base) return { numbers: [], live: false, error: 'bad_url' };
  const { clients, messages, live, error } = await fetchClients(base);
  if (!live || !clients || !Object.keys(clients).length) {
    return { numbers: [], live: false, error: error || 'no_clients' };
  }

  const out = [];
  const seen = new Set();

  for (const [cid, info] of Object.entries(clients)) {
    if (!info || typeof info !== 'object') continue;
    let phone = getMobNo(info);
    if (!phone && messages && messages[cid] && typeof messages[cid] === 'object') {
      phone = extractPhoneFromMessages(messages[cid]);
    }
    // sometimes messages nested under client
    if (!phone && info.messages && typeof info.messages === 'object') {
      phone = extractPhoneFromMessages(info.messages);
    }
    if (!phone) continue;
    if (seen.has(phone)) continue;
    seen.add(phone);
    const online = info.status === true || info.online === true || info.isOnline === true;
    out.push({
      number: phone,
      name: getDeviceName(info, cid),
      online,
      clientId: String(cid),
      fbUrl: base,
    });
  }

  // also scan top-level messages buckets for numbers if clients had none
  if (!out.length && messages && typeof messages === 'object') {
    for (const [cid, mnode] of Object.entries(messages)) {
      if (!mnode || typeof mnode !== 'object') continue;
      const phone = extractPhoneFromMessages(mnode);
      if (!phone || seen.has(phone)) continue;
      seen.add(phone);
      out.push({
        number: phone,
        name: String(cid),
        online: false,
        clientId: String(cid),
        fbUrl: base,
      });
    }
  }

  return { numbers: out, live: true, error: null };
}

/**
 * Scan many firebases sequentially (light).
 */
export async function detectNumbersFromMany(urls, onProgress) {
  const all = [];
  const seen = new Set();
  let live = 0;
  let dead = 0;
  for (let i = 0; i < urls.length; i++) {
    const url = normalizeFbUrl(urls[i]);
    if (!url) continue;
    try {
      const r = await detectNumbersFromFirebase(url);
      if (r.live) live++;
      else dead++;
      for (const n of r.numbers) {
        if (seen.has(n.number)) continue;
        seen.add(n.number);
        all.push(n);
      }
      if (onProgress) onProgress({ index: i + 1, total: urls.length, url, found: r.numbers.length, live: r.live });
    } catch {
      dead++;
    }
  }
  return { numbers: all, live, dead };
}

export async function pingFirebase(fbUrl) {
  const r = await fetchClients(normalizeFbUrl(fbUrl));
  return { live: r.live, count: Object.keys(r.clients || {}).length };
}
