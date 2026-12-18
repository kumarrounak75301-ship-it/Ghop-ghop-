import fetch from 'node-fetch';
import { tg, btn, appEmoji, countryEmoji, flagEmoji, countryName } from './emoji.js';
import { getLastMessage, setLastMessage } from './db.js';

const TG = (token) => `https://api.telegram.org/bot${token}`;
const BOT_LINK = `https://t.me/${process.env.BOT_USERNAME || 'UKNOWN_LOOTERS_bot'}`;

/* Delete previous bot message in chat, then send new rich message */
export async function sendRich(token, chatId, html, extra = {}) {
  // Delete previous
  try {
    const prevId = await getLastMessage(chatId);
    if (prevId) {
      await fetch(`${TG(token)}/deleteMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, message_id: prevId }),
      });
    }
  } catch (e) { /* ignore delete errors */ }

  // Send new
  const res = await fetch(`${TG(token)}/sendRichMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, rich_message: { html }, ...extra }),
  });
  const json = await res.json();

  // Save new message ID for next deletion
  if (json.ok && json.result && json.result.message_id) {
    await setLastMessage(chatId, json.result.message_id);
  }

  return json;
}

/* Send without deleting previous — for OTP notifications */
export async function sendRichNoDelete(token, chatId, html, extra = {}) {
  const res = await fetch(`${TG(token)}/sendRichMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, rich_message: { html }, ...extra }),
  });
  return res.json();
}

function line() {
  return `<p>━━━━━━━━━━━━━━━━━━━━━━━</p>`;
}

export function welcomeHtml(stats = {}) {
  const avail = stats.available ?? 0;
  const total = stats.numbers ?? 0;
  const users = stats.users ?? 0;
  return `
<h1>${tg('rocket')} UNKOWN LOOTERS VIRTUAL NUMBER BOT</h1>
<p>${tg('star')} <b>Premium virtual numbers — instant OTP delivery</b></p>
${line()}
<table bordered striped>
<tr><th>ℹ️ Information</th><th>Details</th></tr>
<tr><td>${tg('crown')} Developed by</td><td>UNKOWN LOOTERS</td></tr>
<tr><td>${tg('gear')} Type</td><td>Virtual Num Bot</td></tr>
<tr><td>${tg('bolt')} Mode</td><td>Premium</td></tr>
<tr><td>${tg('online')} System</td><td>Online</td></tr>
<tr><td>${tg('phone')} Available</td><td><b>${avail}</b> / ${total}</td></tr>
<tr><td>${tg('users')} Users</td><td>${users}</td></tr>
<tr><td>🔥 Firebases</td><td>${stats.firebases ?? 0} active / ${stats.pendingFb ?? 0} pending</td></tr>
</table>
${line()}
<tg-button-row align="center">
<tg-button type="callback_data" data="get_num" style="success">${btn('rocket', 'GET NUMBER')}</tg-button>
<tg-button type="callback_data" data="user_fb_menu" style="primary">${btn('fire', 'ADD FIREBASE')}</tg-button>
</tg-button-row>
<tg-button-row align="center">
<tg-button type="callback_data" data="traffic" style="primary">${btn('chart', 'TRAFFIC')}</tg-button>
<tg-button type="callback_data" data="help" style="primary">${btn('gear', 'HELP')}</tg-button>
</tg-button-row>
<tg-button-row align="center">
<tg-button type="callback_data" data="dev" style="primary">${btn('crown', 'DEVELOPER')}</tg-button>
<tg-button type="callback_data" data="admin" style="danger">${btn('gear', 'ADMIN PANEL')}</tg-button>
</tg-button-row>
`;
}

export function helpHtml() {
  return `
<h1>${tg('gear')} HELP CENTER</h1>
${line()}

<h2>${tg('rocket')} How to Get a Number</h2>
<p><b>1.</b> Tap <b>GET NUMBER</b>.</p>
<p><b>2.</b> Pick your service.</p>
<p><b>3.</b> Choose the country.</p>
<p><b>4.</b> Tap any number from the grid.</p>
<p><b>5.</b> Use <b>Change Number</b> for different ones.</p>
<p><b>6.</b> Send the number to your app.</p>
<p><b>7.</b> OTP arrives in the group and your DM.</p>

${line()}

<h2>🔥 Add Firebase</h2>
<p>1. Tap <b>ADD FIREBASE</b>.</p>
<p>2. Submit Firebase URL/config (max 5).</p>
<p>3. Admin reviews and activates.</p>

<h2>⏱ Access</h2>
<p>• Buy 1/2/3/4 hour packages</p>
<p>• Redeem key from admin</p>
<p>• Refer friends (+1 hr each)</p>
<p>• Time expire → buy / redeem / refer again</p>

${line()}

<h2>${tg('shield')} Force Join</h2>
<p>1. Join the channel.</p>
<p>2. Press <b>I Joined — Verify</b>.</p>

${line()}

<h2>${tg('bolt')} Commands</h2>
<table bordered striped>
<tr><th>Command</th><th>Action</th></tr>
<tr><td>/start</td><td>Open the bot</td></tr>
<tr><td>/help</td><td>This help</td></tr>
</table>

${line()}

<h2>${tg('warning')} Notes</h2>
<p>• Numbers are shared among users.</p>
<p>• Never share OTP with strangers.</p>

${line()}

<h2>${tg('crown')} Developed by</h2>
<p><b>UNKOWN LOOTERS</b></p>
<p>Channel: <a href="https://t.me/UKNOWN_LOOTERS">@UKNOWN_LOOTERS</a></p>

<tg-button-row align="center">
<tg-button type="callback_data" data="back_main" style="success">${btn('back', 'Back to Menu')}</tg-button>
</tg-button-row>
`;
}

export function otpReceivedHtml(row) {
  const app = appEmoji(row.service);
  const flag = countryEmoji(row.iso);
  const now = new Date();
  const timeStr = now.toLocaleTimeString('en-GB', {
    hour: '2-digit', minute: '2-digit', hour12: false,
  });
  const dateStr = now.toLocaleDateString('en-GB', {
    day: '2-digit', month: 'short', year: 'numeric',
  });

  const fullSms = row.sms || row.fullSms || row.text || buildSms(row);

  return `
<h1>${tg('bell')} NEW OTP RECEIVED</h1>
<p>${dateStr} · ${timeStr}</p>
${line()}
<table bordered striped>
<tr><th>Field</th><th>Value</th></tr>
<tr><td>${app} Service</td><td><b>${row.service || 'any'}</b></td></tr>
<tr><td>${flag} Country</td><td>${countryName(row.iso)}</td></tr>
<tr><td>${tg('phone')} Number</td><td><code>${row.number || '??'}</code></td></tr>
<tr><td>${tg('key')} Prefix</td><td><code>${prefix(row.number)}</code></td></tr>
<tr><td>${tg('shield')} OTP</td><td><code><b>${row.otp}</b></code></td></tr>
</table>
${line()}
<blockquote>
${fullSms}
</blockquote>
<tg-button-row align="center">
<tg-button type="callback_data" data="copy_otp:${row.otp}" style="success">${btn('check', 'Copy OTP')}</tg-button>
<tg-button type="url" url="${BOT_LINK}" style="primary">${btn('rocket', 'GET NUMBER')}</tg-button>
</tg-button-row>
`;
}

export function serviceSelectHtml(services) {
  const rows = services.map(s =>
    `<tg-button-row>
<tg-button type="callback_data" data="svc:${s.service}" style="${s.style || 'primary'}">${btn(s.emojiKey || 'bolt', `${s.service}  ·  ${s.count}`)}</tg-button>
</tg-button-row>`
  ).join('');

  return `
<h1>${tg('search')} Choose Service</h1>
<p>Which platform do you need a number for?</p>
${line()}
${rows}
${line()}
<tg-button-row>
<tg-button type="callback_data" data="back_main" style="danger">${btn('cross', 'Cancel')}</tg-button>
</tg-button-row>
`;
}

export function countrySelectHtml(service, countries) {
  const rows = countries.map(c =>
    `<tg-button-row>
<tg-button type="callback_data" data="ctry:${service}:${c.iso}" style="primary">${flagEmoji(c.iso)} ${c.name}  ·  ${c.count}</tg-button>
</tg-button-row>`
  ).join('');

  return `
<h1>${appEmoji(service)} ${service} · Countries</h1>
<p>Pick the country for your number</p>
${line()}
${rows}
${line()}
<tg-button-row>
<tg-button type="callback_data" data="get_num" style="success">${btn('back', 'Back')}</tg-button>
<tg-button type="callback_data" data="back_main" style="danger">${btn('cross', 'Cancel')}</tg-button>
</tg-button-row>
`;
}

export function noNumbersHtml(service, iso) {
  const info = iso
    ? `for ${appEmoji(service)} ${service} in ${flagEmoji(iso)} ${countryName(iso)}`
    : 'at the moment';
  return `
<h1>${tg('warning')} No Numbers Available</h1>
<p>There are currently no numbers ${info}.</p>
${line()}
<tg-button-row>
<tg-button type="callback_data" data="get_num" style="success">${btn('rocket', 'Try Another')}</tg-button>
<tg-button type="callback_data" data="back_main" style="danger">${btn('cross', 'Close')}</tg-button>
</tg-button-row>
`;
}

/* Numbers grid — 4 buttons + action buttons */
export function numbersTableHtml(rows, service, iso, picked = null) {
  if (!rows.length) return noNumbersHtml(service, iso);

  const four = rows.slice(0, 4);

  let gridHtml = '';
  for (let i = 0; i < four.length; i += 2) {
    const a = four[i];
    const b = four[i + 1];
    gridHtml += `<tg-button-row align="center">`;
    gridHtml += `<tg-button type="callback_data" data="pick:${service}:${iso}:${a.number}" style="primary">${a.number}</tg-button>`;
    if (b) {
      gridHtml += `<tg-button type="callback_data" data="pick:${service}:${iso}:${b.number}" style="primary">${b.number}</tg-button>`;
    }
    gridHtml += `</tg-button-row>`;
  }

  const pickedLine = picked
    ? `<p>${tg('check')} Selected: <code>${picked}</code></p>`
    : '';

  return `
<h1>${appEmoji(service)} ${service} ${countryEmoji(iso)} ${countryName(iso)}</h1>
<p>${four.length} of ${rows.length} available</p>
${line()}
${gridHtml}
${pickedLine}
${line()}
<tg-button-row align="center">
<tg-button type="callback_data" data="change:${service}:${iso}" style="success">${btn('refresh', 'Change Number')}</tg-button>
<tg-button type="callback_data" data="copy_all:${service}:${iso}" style="primary">${btn('check', 'Copy All')}</tg-button>
</tg-button-row>
<tg-button-row align="center">
<tg-button type="callback_data" data="add_cc:${service}:${iso}" style="success">${btn('globe', 'Add Country')}</tg-button>
</tg-button-row>
<tg-button-row align="center">
<tg-button type="url" url="https://t.me/${process.env.OTP_GROUP_USERNAME || 'UKNOWN_LOOTERS'}" style="primary">${btn('telegram', 'OTP Group')}</tg-button>
<tg-button type="callback_data" data="svc:${service}" style="primary">${btn('back', 'Back')}</tg-button>
</tg-button-row>
`;
}

export function prefix(n) {
  const s = String(n || '').replace(/\D/g, '');
  return s.slice(0, 6) || s;
}

export function buildSms(row) {
  return `<#> Your ${row.service || 'app'} account is being registered on a new device.\nDo not share this code with anyone.\nYour ${row.service || 'app'} code: <b>${row.otp}</b>`;
}
