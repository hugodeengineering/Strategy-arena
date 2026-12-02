// Offline mock market used for testing (MOCK=1). Generates deterministic, realistic-looking
// prices so the whole engine can be exercised without API keys. Never used in production runs.
import { makeRng, hashString } from './rng.js';
import { etParts, addDays, isWeekday } from './time.js';

const EPOCH = '2025-01-02';
const SPLIT = { symbol: 'NVDA', date: '2026-12-15', ratio: 4 };
const DIVS = [{ symbol: 'SPY', date: '2026-12-19', rate: 1.85 }, { symbol: 'KO', date: '2026-12-12', rate: 0.51 }];

const tradingDays = [];
function tradingDayIndex(date) {
  if (!tradingDays.length) {
    for (let d = EPOCH; d <= '2028-12-31'; d = addDays(d, 1)) if (isWeekday(d)) tradingDays.push(d);
  }
  // index of last trading day <= date
  let lo = 0, hi = tradingDays.length - 1, ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (tradingDays[mid] <= date) { ans = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return ans;
}

// Market factor: gentle uptrend with a ~9% correction in mid-January 2027.
let marketPath = null;
function market() {
  if (marketPath) return marketPath;
  tradingDayIndex(EPOCH);
  const rng = makeRng('market');
  marketPath = [0];
  for (let i = 1; i < tradingDays.length; i++) {
    const d = tradingDays[i];
    let shock = (rng() + rng() + rng() - 1.5) * 0.016 + 0.0004;
    if (d >= '2027-01-11' && d <= '2027-01-20') shock -= 0.011;
    if (d >= '2027-01-21' && d <= '2027-02-05') shock += 0.006;
    marketPath.push(marketPath[i - 1] + shock);
  }
  return marketPath;
}

const paths = new Map();
function closes(sym) {
  if (paths.has(sym)) return paths.get(sym);
  const m = market();
  const rng = makeRng('px:' + sym);
  const isIndex = ['SPY', 'VTI', 'VXUS', 'BND', 'QQQ', 'VOO'].includes(sym);
  const beta = sym === 'BND' ? 0.05 : isIndex ? 1 : 0.6 + rng() * 1.2;
  const vol = sym === 'BND' ? 0.002 : isIndex ? 0.002 : 0.008 + rng() * 0.022;
  const drift = isIndex ? 0 : (rng() - 0.45) * 0.0015;
  const base = sym === 'SPY' ? 480 : sym === 'BND' ? 72 : 15 + (hashString(sym) % 400);
  const logp = [Math.log(base)];
  for (let i = 1; i < m.length; i++) {
    const idio = (rng() + rng() + rng() - 1.5) * vol * 2;
    logp.push(logp[i - 1] + beta * (m[i] - m[i - 1]) + drift + idio);
  }
  const arr = logp.map((x) => Math.exp(x));
  paths.set(sym, arr);
  return arr;
}

// Raw (unadjusted) close: after the split date, the real-world price is divided by the ratio.
function rawFactor(sym, date) {
  return sym === SPLIT.symbol && date >= SPLIT.date ? 1 / SPLIT.ratio : 1;
}

function intraday(sym, now) {
  const et = etParts(now);
  const i = tradingDayIndex(et.date);
  const c = closes(sym);
  const today = tradingDays[i];
  const prev = c[i - 1] * rawFactor(sym, today);
  const close = c[i] * rawFactor(sym, today);
  let frac = 1;
  if (today === et.date) frac = Math.min(1, Math.max(0, (et.minutesOfDay - 570) / 390));
  const rng = makeRng(`gap:${sym}:${today}`);
  const open = prev * (1 + (rng() - 0.5) * 0.01);
  // Brownian bridge: noisy random walk from open to close, in 15-minute steps.
  const steps = 26;
  const k = Math.round(frac * steps);
  const w = [0];
  for (let j = 1; j <= steps; j++) w.push(w[j - 1] + (rng() + rng() + rng() - 1.5) * 0.006);
  const bridge = w[k] - (k / steps) * w[steps];
  const price = (open + (close - open) * (k / steps)) * (1 + bridge);
  return { open, prev, price, close, date: today };
}

export function getClock(now) {
  const et = etParts(now);
  const open = isWeekday(et.date) && et.minutesOfDay >= 570 && et.minutesOfDay < 960;
  const closeAt = new Date(now.getTime() + (960 - et.minutesOfDay) * 60000).toISOString();
  return { isOpen: open, timestamp: now.toISOString(), nextClose: closeAt, nextOpen: null };
}

export function getDailyBars(symbols, start, now) {
  const et = etParts(now);
  const out = {};
  for (const sym of symbols) {
    const c = closes(sym);
    const last = tradingDayIndex(et.date);
    const bars = [];
    for (let i = Math.max(1, tradingDayIndex(start)); i <= last; i++) {
      const d = tradingDays[i];
      if (d === et.date && et.minutesOfDay < 960) continue; // today not complete
      const adj = sym === SPLIT.symbol && et.date >= SPLIT.date ? 1 / SPLIT.ratio : 1; // split-adjusted history
      const px = c[i] * adj;
      bars.push({ d, o: c[i - 1] * adj, h: px * 1.01, l: px * 0.99, c: px, v: 1e6 });
    }
    out[sym] = bars;
  }
  return out;
}

export function getSnapshots(symbols, now) {
  const out = {};
  for (const sym of symbols) {
    if (!/^[A-Z]{1,5}(\.[A-Z])?$/.test(sym)) continue;
    const x = intraday(sym, now);
    out[sym] = {
      price: x.price, open: x.open, high: Math.max(x.open, x.price) * 1.003, low: Math.min(x.open, x.price) * 0.997,
      vwap: (x.open * 2 + x.price) / 3, prevClose: x.prev, barDate: x.date, time: now.toISOString(),
    };
  }
  return out;
}

export function getCorporateActions(symbols, start, end) {
  const ev = [];
  if (symbols.includes(SPLIT.symbol) && SPLIT.date >= start && SPLIT.date <= end) ev.push({ type: 'split', ...SPLIT });
  for (const d of DIVS) if (symbols.includes(d.symbol) && d.date >= start && d.date <= end) ev.push({ type: 'dividend', ...d });
  return ev;
}

// ---- Congress ----
const MEMBERS = ['Nancy Pelosi', 'Ro Khanna', 'Josh Gottheimer', 'Marjorie Taylor Greene', 'Tommy Tuberville', 'Dave McCormick'];
const CTICKERS = ['NVDA', 'AAPL', 'MSFT', 'GOOGL', 'AMZN', 'AVGO', 'PANW', 'CRWD', 'LMT', 'RTX', 'JPM', 'XOM', 'TSLA'];
export function congressTrades(now) {
  const today = etParts(now).date;
  const out = [];
  for (let d = addDays(today, -30); d <= today; d = addDays(d, 1)) {
    const rng = makeRng('cg:' + d);
    const n = isWeekday(d) ? Math.floor(rng() * 4) : 0;
    for (let k = 0; k < n; k++) {
      const member = MEMBERS[Math.floor(rng() * MEMBERS.length)];
      const ticker = CTICKERS[Math.floor(rng() * CTICKERS.length)];
      const side = rng() < 0.65 ? 'buy' : 'sell';
      const tiers = [['$1,001 - $15,000', 1001, 15000], ['$15,001 - $50,000', 15001, 50000], ['$250,001 - $500,000', 250001, 500000]];
      const [amountText, amountMin, amountMax] = tiers[Math.floor(rng() * tiers.length)];
      const slug = member.toLowerCase().replace(/[^a-z]+/g, '-');
      out.push({
        key: [slug, ticker, addDays(d, -25), side, amountText, k].join('|'), member, memberSlug: slug, chamber: 'house',
        ticker, asset: ticker, side, amountText, amountMin, amountMax, transactionDate: addDays(d, -25), disclosureDate: d,
      });
    }
  }
  return out.reverse();
}
export function topMembers(n) {
  return MEMBERS.slice(1, 1 + n).map((name) => ({ name, slug: name.toLowerCase().replace(/[^a-z]+/g, '-'), trades: 20 }));
}

// ---- 13F ----
export function latestFiling(now) {
  const d = etParts(now).date;
  return d >= '2027-02-14'
    ? { accession: 'MOCK-2027Q1', filingDate: '2027-02-14', reportDate: '2026-12-31' }
    : { accession: 'MOCK-2026Q4', filingDate: '2026-11-14', reportDate: '2026-09-30' };
}
export function holdings(accession) {
  const a = { AAPL: 22, AXP: 17, BAC: 11, KO: 10, CVX: 7, OXY: 5, MCO: 4, CB: 3.5, KHC: 3, DVA: 1.5, KR: 1.2, V: 1, MA: 0.8, AMZN: 0.6 };
  const b = { ...a, KHC: 0, AAPL: 19, CB: 5, UNH: 2.5 };
  const w = accession === 'MOCK-2027Q1' ? b : a;
  const total = Object.values(w).reduce((s, x) => s + x, 0);
  return Object.entries(w).filter(([, v]) => v > 0).map(([ticker, v]) => ({ cusip: ticker, name: ticker, ticker, value: v, weight: v / total }));
}

// ---- News + a fake analyst (so the AI bot can be tested without an API key) ----
const NEWS_TICKERS = ['NVDA', 'AAPL', 'MSFT', 'AMZN', 'TSLA', 'JPM', 'XOM', 'LLY', 'COST', 'AVGO', 'UNH', 'NFLX'];
export function news(now, { symbols = [] } = {}) {
  const d = etParts(now).date;
  const rng = makeRng('news:' + d + symbols.join());
  const pool = symbols.length ? symbols : NEWS_TICKERS;
  return Array.from({ length: 12 }, (_, i) => {
    const s = pool[Math.floor(rng() * pool.length)];
    const verb = rng() < 0.5 ? 'beats estimates, raises guidance' : 'shares slide after analyst downgrade';
    return { time: `${d}T1${i % 10}:00:00Z`, headline: `${s} ${verb}`, summary: 'Mock headline for offline testing.', symbols: [s], source: 'mock' };
  });
}
export function analyst(now, req) {
  const tickers = [...new Set([...req.user.matchAll(/\(([A-Z.]+)[,)]/g)].map((m) => m[1]))];
  const cash = Number((req.user.match(/Cash \$([\d,]+)/) || [0, '0'])[1].replace(/,/g, ''));
  const rng = makeRng('ai:' + etParts(now).date);
  const picks = tickers.sort(() => rng() - 0.5).slice(0, 2);
  const held = [...req.user.matchAll(/^- ([A-Z.]+): \$[\d,]+ \([\d.]+% of portfolio\), ([+-][\d.]+)%/gm)].map((m) => ({ s: m[1], g: Number(m[2]) }));
  const trades = [
    ...held.filter((h) => h.g < -6).map((h) => ({ action: 'sell', symbol: h.s, sell_fraction: 1, thesis: `${h.s} is down ${h.g}% and the thesis looks broken.`, confidence: 'medium' })),
    ...(cash > 100 ? picks.map((s) => ({ action: 'buy', symbol: s, amount_usd: cash * 0.35, thesis: `Positive news flow on ${s}.`, invalidation: 'Guidance cut', confidence: 'low' })) : []),
  ];
  return { decision: { market_view: 'Mock analyst: markets mixed, staying selective.', trades, holding_reviews: held.map((h) => ({ symbol: h.s, note: 'Thesis intact (mock).' })) },
    usage: { input: 0, output: 0, searches: 0, requests: 1 }, text: '' };
}
