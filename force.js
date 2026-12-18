import { listForceChannels } from './db.js';

export async function isMember(ctx, id) {
  try {
    const m = await ctx.telegram.getChatMember(id, ctx.from.id);
    return ['creator', 'administrator', 'member', 'restricted'].includes(m.status);
  } catch {
    return false;
  }
}

export async function allJoined(ctx) {
  const channels = await listForceChannels();
  if (!channels.length) return true;
  for (const c of channels) {
    if (!(await isMember(ctx, c.id))) return false;
  }
  return true;
}

export async function joinKeyboard() {
  const channels = await listForceChannels();
  const rows = channels.map(c => [{ text: `📢 ${c.title || c.id}`, url: c.url || `https://t.me/${String(c.id).replace('@', '')}` }]);
  rows.push([{ text: '✅ I Joined — Verify', callback_data: 'verify' }]);
  return { inline_keyboard: rows };
}
