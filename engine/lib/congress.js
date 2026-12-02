// Congressional stock trades (STOCK Act disclosures) from the free Bargo API.
// https://www.bargo.ai/free-apis/congress  — keyless works, a free key raises the limits.
import { fetchWithRetry } from './http.js';

const BASE = 'https://www.bargo.ai/free-apis/congress/v1';

function headers() {
  const h = { Accept: 'application/json' };
  if (process.env.BARGO_API_KEY) h['X-Api-Key'] = process.env.BARGO_API_KEY;
  return h;
}

function findArray(res, ...keys) {
  if (Array.isArray(res)) return res;
  for (const k of keys) if (Array.isArray(res?.[k])) return res[k];
  return [];
}

function parseAmount(text = '') {
  const nums = String(text).replace(/,/g, '').match(/\d+/g)?.map(Number) || [];
  return { min: nums[0] || 0, max: nums[1] || nums[0] || 0 };
}

function normalize(t) {
  const type = String(t.type || t.transaction_type || '').toLowerCase();
  const side = type.includes('purchase') || type === 'buy' ? 'buy' : type.includes('sale') || type === 'sell' ? 'sell' : 'other';
  const ticker = (t.ticker || '').toUpperCase().replace('/', '.').trim() || null;
  const amountText = t.amount_range || t.amount || '';
  const parsed = parseAmount(amountText);
  const min = Number(t.amount_low) || parsed.min;
  const max = Number(t.amount_high) || parsed.max;
  const member = t.member || t.name || 'Unknown';
  return {
    key: [t.member_slug || member, ticker, t.transaction_date, side, amountText].join('|'),
    member,
    memberSlug: t.member_slug || member.toLowerCase().replace(/[^a-z]+/g, '-'),
    chamber: t.chamber || '',
    ticker,
    asset: t.asset || '',
    side,
    amountText,
    amountMin: min,
    amountMax: max,
    transactionDate: t.transaction_date || null,
    disclosureDate: t.disclosure_date || null,
  };
}

export async function getRecentTrades({ member, limit = 250 } = {}) {
  const qs = new URLSearchParams({ limit: String(limit) });
  if (member) qs.set('member', member);
  const res = await fetchWithRetry(`${BASE}/trades?${qs}`, { headers: headers() });
  return findArray(res, 'trades', 'data').map(normalize);
}

export async function getTopMembers(n = 5) {
  const res = await fetchWithRetry(`${BASE}/members`, { headers: headers() });
  return findArray(res, 'members', 'data')
    .slice(0, n)
    .map((m) => ({ name: m.member || m.name, slug: m.member_slug || m.slug, trades: m.trades ?? m.trade_count ?? null }));
}
