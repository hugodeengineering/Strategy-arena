// Real market data from Alpaca's free "Basic" plan.
// - Latest prices: IEX feed (real-time, free)
// - Daily history: full-market SIP bars (free when older than 15 minutes)
import { fetchWithRetry } from './http.js';

const DATA = 'https://data.alpaca.markets';
const PAPER = 'https://paper-api.alpaca.markets';

function headers() {
  const id = process.env.APCA_API_KEY_ID;
  const secret = process.env.APCA_API_SECRET_KEY;
  if (!id || !secret) {
    throw new Error('Missing APCA_API_KEY_ID / APCA_API_SECRET_KEY. Add them as GitHub repository secrets (see README).');
  }
  return { 'APCA-API-KEY-ID': id, 'APCA-API-SECRET-KEY': secret, Accept: 'application/json' };
}

const VALID = /^[A-Z]{1,5}(\.[A-Z]{1,2})?$/;
export const isValidSymbol = (s) => typeof s === 'string' && VALID.test(s);

function chunk(arr, n) {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out;
}

export async function getClock() {
  const c = await fetchWithRetry(`${PAPER}/v2/clock`, { headers: headers() });
  return {
    isOpen: !!c.is_open,
    timestamp: c.timestamp,
    nextOpen: c.next_open,
    nextClose: c.next_close,
  };
}

/** Daily bars from `start` (YYYY-MM-DD) until ~20 minutes ago. Returns { SYM: [{d,o,h,l,c,v}] } */
export async function getDailyBars(symbols, start) {
  const out = {};
  const end = new Date(Date.now() - 20 * 60 * 1000).toISOString();
  for (const group of chunk(symbols.filter(isValidSymbol), 100)) {
    let feed = 'sip';
    let token = null;
    do {
      const qs = new URLSearchParams({
        symbols: group.join(','), timeframe: '1Day', start, end,
        limit: '10000', adjustment: 'split', feed,
      });
      if (token) qs.set('page_token', token);
      let res;
      try {
        res = await fetchWithRetry(`${DATA}/v2/stocks/bars?${qs}`, { headers: headers() });
      } catch (e) {
        if (feed === 'sip' && (e.status === 403 || e.status === 422)) { feed = 'iex'; token = null; continue; }
        throw e;
      }
      for (const [sym, bars] of Object.entries(res.bars || {})) {
        (out[sym] ||= []).push(...bars.map((b) => ({ d: b.t.slice(0, 10), o: b.o, h: b.h, l: b.l, c: b.c, v: b.v })));
      }
      token = res.next_page_token;
    } while (token);
  }
  return out;
}

/** Latest price snapshot for each symbol. Returns { SYM: {price, open, high, low, vwap, prevClose, time} } */
export async function getSnapshots(symbols) {
  const out = {};
  for (const group of chunk(symbols.filter(isValidSymbol), 100)) {
    const qs = new URLSearchParams({ symbols: group.join(','), feed: 'iex' });
    const res = await fetchWithRetry(`${DATA}/v2/stocks/snapshots?${qs}`, { headers: headers() });
    const map = res.snapshots || res;
    for (const [sym, s] of Object.entries(map)) {
      if (!s) continue;
      const price = s.latestTrade?.p ?? s.minuteBar?.c ?? s.dailyBar?.c;
      if (!(price > 0)) continue;
      out[sym] = {
        price,
        open: s.dailyBar?.o ?? null,
        high: s.dailyBar?.h ?? null,
        low: s.dailyBar?.l ?? null,
        vwap: s.dailyBar?.vw ?? null,
        prevClose: s.prevDailyBar?.c ?? null,
        barDate: s.dailyBar?.t?.slice(0, 10) ?? null,
        time: s.latestTrade?.t ?? s.minuteBar?.t ?? null,
      };
    }
  }
  return out;
}

/** Splits and cash dividends for the given symbols between two dates (inclusive). */
export async function getCorporateActions(symbols, start, end) {
  const events = [];
  for (const group of chunk(symbols.filter(isValidSymbol), 50)) {
    let token = null;
    do {
      const qs = new URLSearchParams({
        symbols: group.join(','), types: 'forward_split,reverse_split,cash_dividend',
        start, end, limit: '1000',
      });
      if (token) qs.set('page_token', token);
      const res = await fetchWithRetry(`${DATA}/v1/corporate-actions?${qs}`, { headers: headers() });
      for (const [kind, list] of Object.entries(res.corporate_actions || {})) {
        for (const a of list || []) {
          if (/split/.test(kind) && a.new_rate && a.old_rate) {
            events.push({ type: 'split', symbol: a.symbol, date: a.ex_date, ratio: a.new_rate / a.old_rate });
          } else if (/cash_dividend/.test(kind) && a.rate > 0) {
            events.push({ type: 'dividend', symbol: a.symbol, date: a.ex_date, rate: a.rate });
          }
        }
      }
      token = res.next_page_token;
    } while (token);
  }
  return events;
}

/** Recent news headlines (Benzinga via Alpaca). symbols optional. */
export async function getNews({ symbols = [], start, limit = 50 } = {}) {
  const qs = new URLSearchParams({ limit: String(Math.min(50, limit)), sort: 'desc' });
  if (start) qs.set('start', start);
  const syms = symbols.filter(isValidSymbol);
  if (syms.length) qs.set('symbols', syms.join(','));
  const res = await fetchWithRetry(`${DATA}/v1beta1/news?${qs}`, { headers: headers() });
  return (res.news || []).map((n) => ({
    time: n.created_at, headline: n.headline, summary: (n.summary || '').slice(0, 240),
    symbols: n.symbols || [], source: n.source || '',
  }));
}
