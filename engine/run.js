// Strategy Arena engine. Run on a schedule (GitHub Actions) — each run:
//  1. adds any $1,000 deposits that are due
//  2. applies stock splits and dividends
//  3. pulls live prices + daily history
//  4. lets every bot make its decisions (trades only fill while the market is open)
//  5. marks every portfolio to market and writes docs/data/state.json for the dashboard
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { etParts, addDays, daysBetween } from './lib/time.js';
import { makeRng } from './lib/rng.js';
import { Portfolio } from './lib/portfolio.js';
import { makeProvider } from './lib/provider.js';

import indexFund from './profiles/index-fund.js';
import bookworm from './profiles/bookworm.js';
import dayTrader from './profiles/day-trader.js';
import copycat from './profiles/copycat.js';
import tech from './profiles/tech.js';
import buffett from './profiles/buffett.js';
import dart from './profiles/dart.js';
import emotional from './profiles/emotional.js';
import analyst from './profiles/ai-analyst.js';
import mvp from './profiles/mvp.js';

export const PROFILES = [indexFund, bookworm, dayTrader, copycat, tech, buffett, dart, emotional, analyst, mvp];

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
const STATE_FILE = process.env.STATE_FILE || path.join(ROOT, 'docs', 'data', 'state.json');
const HISTORY_DAYS = 400;
const r2 = (x) => Math.round(x * 100) / 100;

function loadSp500() {
  const lines = fs.readFileSync(path.join(ROOT, 'engine', 'data', 'sp500.csv'), 'utf8').trim().split('\n').slice(1);
  return lines.map((l) => {
    const cols = l.match(/("([^"]*)"|[^,]*)(,|$)/g).map((c) => c.replace(/,$/, '').replace(/^"|"$/g, ''));
    return { symbol: cols[0], name: cols[1], sector: cols[2] };
  });
}

// Time-weighted return, max drawdown and annualized volatility from daily {d, v, c} history.
// Deposits are removed from each day's change, so these measure skill, not contributions.
function riskStats(hist) {
  let index = 1, peak = 1, maxDD = 0;
  const rets = [];
  for (let i = 1; i < hist.length; i++) {
    const prev = hist[i - 1], cur = hist[i];
    if (!(prev.v > 0)) continue;
    const r = (cur.v - (cur.c - prev.c)) / prev.v - 1;
    index *= 1 + r;
    peak = Math.max(peak, index);
    maxDD = Math.min(maxDD, index / peak - 1);
    const day = new Date(cur.d + 'T12:00:00Z').getUTCDay();
    if (day !== 0 && day !== 6) rets.push(r);
  }
  const mean = rets.reduce((s, x) => s + x, 0) / (rets.length || 1);
  const sd = Math.sqrt(rets.reduce((s, x) => s + (x - mean) ** 2, 0) / Math.max(1, rets.length - 1));
  return { twr: index - 1, maxDrawdown: maxDD, volatility: rets.length > 5 ? sd * Math.sqrt(252) : null };
}

function holdingsSnapshot(ps, date) {
  const pos = {};
  for (const [s, p] of Object.entries(ps.positions)) pos[s] = { shares: p.shares, value: Math.round(p.shares * (p.lastPrice || 0) * 100) / 100, cost: Math.round(p.cost * 100) / 100 };
  return { d: date, cash: ps.cash, value: ps.stats?.value, pos };
}

function newProfileState(p, startDate) {
  return {
    id: p.id, cash: 0, contributed: 0, positions: {}, realizedPL: 0, dividends: 0,
    trades: [], tradeCount: 0, deposits: [], nextDepositDate: startDate,
    history: [], intraday: { date: null, points: [] }, notes: [], mem: {}, display: {}, errors: [], stats: {},
  };
}

// Monthly archive files (docs/data/archive/YYYY-MM.json): every trade ever made, every AI journal entry
// (with token usage and cost), and each bot's holdings at month end. state.json only keeps recent items.
function writeArchives(state, et) {
  const dir = path.join(path.dirname(STATE_FILE), 'archive');
  fs.mkdirSync(dir, { recursive: true });
  const files = {};
  const open = (month) => {
    if (!files[month]) {
      const f = path.join(dir, `${month}.json`);
      files[month] = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : { month, trades: {}, aiJournal: {}, holdingsMonthEnd: {} };
    }
    return files[month];
  };
  for (const [id, ps] of Object.entries(state.profiles)) {
    const fresh = ps.trades.filter((t) => t.id > (ps.archivedTradeId || 0)).sort((a, b) => a.id - b.id);
    for (const t of fresh) (open(etParts(new Date(t.ts)).date.slice(0, 7)).trades[id] ||= []).push(t);
    if (fresh.length) ps.archivedTradeId = fresh[fresh.length - 1].id;
    const journal = (ps.mem?.journal || []).filter((j) => j.date > (ps.archivedJournalDate || '')).reverse();
    for (const j of journal) (open(j.date.slice(0, 7)).aiJournal[id] ||= []).push(j);
    if (journal.length) ps.archivedJournalDate = journal[journal.length - 1].date;
    open(et.date.slice(0, 7)).holdingsMonthEnd[id] = holdingsSnapshot(ps, et.date);
  }
  for (const [month, data] of Object.entries(files)) fs.writeFileSync(path.join(dir, `${month}.json`), JSON.stringify(data));
}

export async function runOnce(now = new Date()) {
  const et = etParts(now);
  const provider = makeProvider(now);
  let state = fs.existsSync(STATE_FILE) ? JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) : null;
  if (!state || !state.meta) {
    state = { meta: { startDate: et.date, createdAt: now.toISOString(), runCount: 0, corpCheckedThrough: addDays(et.date, -1), appliedActions: [] }, profiles: {} };
  }
  const meta = state.meta;
  meta.title = cfg.title;
  for (const p of PROFILES) state.profiles[p.id] ||= newProfileState(p, meta.startDate);

  const clock = await provider.getClock();
  const closeMs = clock.nextClose ? new Date(clock.nextClose) - now : null;
  const market = {
    isOpen: clock.isOpen,
    minutesToClose: clock.isOpen && closeMs !== null ? Math.round(closeMs / 60000) : null,
    minutesSinceOpen: clock.isOpen ? et.minutesOfDay - 570 : null,
  };

  // 1. Deposits
  let changed = false;
  for (const p of PROFILES) {
    const ps = state.profiles[p.id];
    while (ps.nextDepositDate <= et.date) {
      ps.cash = r2(ps.cash + cfg.depositAmount);
      ps.contributed += cfg.depositAmount;
      ps.deposits.push({ date: ps.nextDepositDate, amount: cfg.depositAmount });
      ps.nextDepositDate = addDays(ps.nextDepositDate, cfg.depositEveryDays);
      changed = true;
    }
  }

  const allHeld = () => [...new Set(PROFILES.flatMap((p) => Object.keys(state.profiles[p.id].positions)))];
  const corpDue = meta.corpCheckedThrough < et.date;
  if (!market.isOpen && !changed && !corpDue && meta.closedMarkDate === et.date && !process.env.FORCE) {
    console.log(`[${now.toISOString()}] Market closed and nothing to do. Skipping.`);
    return { skipped: true, state };
  }

  // 2. Splits & dividends
  if (corpDue && allHeld().length) {
    try {
      const events = await provider.getCorporateActions(allHeld(), addDays(meta.corpCheckedThrough, 1), et.date);
      for (const ev of events) {
        const key = `${ev.type}:${ev.symbol}:${ev.date}`;
        if (meta.appliedActions.includes(key)) continue;
        for (const p of PROFILES) {
          const ps = state.profiles[p.id];
          const pos = ps.positions[ev.symbol];
          if (!pos) continue;
          if (ev.type === 'split') {
            pos.shares = Math.round(pos.shares * ev.ratio * 1e6) / 1e6;
            if (pos.lastPrice) pos.lastPrice /= ev.ratio;
            ps.notes.unshift({ ts: now.toISOString(), text: `${ev.symbol} split ${ev.ratio}-for-1. Now holding ${pos.shares.toFixed(4)} shares (value unchanged).` });
          } else {
            const amt = r2(pos.shares * ev.rate);
            if (amt <= 0) continue;
            ps.cash = r2(ps.cash + amt);
            ps.dividends = r2((ps.dividends || 0) + amt);
            ps.tradeCount = (ps.tradeCount || 0) + 1;
            ps.trades.unshift({ id: ps.tradeCount, ts: now.toISOString(), side: 'DIV', symbol: ev.symbol, shares: pos.shares, price: ev.rate, amount: amt, reason: `Dividend: $${ev.rate} per share` });
          }
        }
        meta.appliedActions.unshift(key);
        changed = true;
      }
      meta.appliedActions = meta.appliedActions.slice(0, 500);
    } catch (e) {
      console.warn('Corporate actions check failed:', e.message);
    }
  }
  meta.corpCheckedThrough = et.date;

  // 3. Market data
  const sp500 = loadSp500();
  const snaps = {};
  const bars = {};
  const barStart = addDays(et.date, -HISTORY_DAYS);
  async function load(symbols) {
    const need = [...new Set(symbols)].filter((s) => s && !(s in snaps));
    if (!need.length) return;
    need.forEach((s) => (snaps[s] = null));
    Object.assign(snaps, await provider.getSnapshots(need));
    Object.assign(bars, await provider.getDailyBars(need, barStart));
  }
  const watch = PROFILES.flatMap((p) => {
    const w = typeof p.watchlist === 'function' ? p.watchlist(state.profiles[p.id].mem) : p.watchlist;
    return [...w, ...Object.keys(state.profiles[p.id].positions)];
  });
  await load(['SPY', ...watch]);

  const price = (s) => {
    if (snaps[s]?.price) return snaps[s].price;
    return null;
  };
  const closes = (s) => (bars[s] || []).filter((b) => b.d < et.date).map((b) => b.c);
  const ret = (s, n) => {
    const c = closes(s);
    const p = price(s);
    if (!p || c.length < n) return null;
    return p / c[c.length - n] - 1;
  };
  const high = (s, n) => {
    const c = closes(s).slice(-n);
    const p = price(s);
    if (!c.length) return null;
    return Math.max(...c, p || 0);
  };

  // 4. Bots
  for (const p of PROFILES) {
    const ps = state.profiles[p.id];
    const pf = new Portfolio(ps, { slippageBps: cfg.slippageBps, market, now, maxTrades: cfg.maxTradesKeptPerProfile });
    const before = ps.tradeCount;
    ps.onceKeys ||= {};
    const ctx = {
      now, et, market, cfg, provider, pf, mem: ps.mem, sp500, state: ps, peers: state.profiles,
      price, snap: (s) => snaps[s] || null, closes, ret, high, load,
      position: (s) => ps.positions[s],
      etDateOf: (iso) => etParts(new Date(iso)).date,
      rng: (seed) => makeRng(seed),
      once: (key) => {
        if (ps.onceKeys[key] === et.date) return false;
        ps.onceKeys[key] = et.date;
        return true;
      },
      note: (text) => {
        if (ps.notes[0]?.text === text) return;
        ps.notes.unshift({ ts: now.toISOString(), text });
        ps.notes.length = Math.min(ps.notes.length, 40);
      },
      display: (obj) => { ps.display = obj; },
    };
    try {
      await p.run(ctx);
    } catch (e) {
      console.error(`[${p.id}]`, e);
      ps.errors.unshift({ ts: now.toISOString(), message: String(e.message || e).slice(0, 300) });
      ps.errors.length = Math.min(ps.errors.length, 10);
    }
    if (ps.tradeCount !== before) changed = true;
  }

  // 5. Mark to market + stats
  for (const p of PROFILES) {
    const ps = state.profiles[p.id];
    for (const [s, pos] of Object.entries(ps.positions)) if (price(s)) pos.lastPrice = price(s);
    const value = r2(ps.cash + Object.values(ps.positions).reduce((sum, pos) => sum + pos.shares * (pos.lastPrice || 0), 0));
    const c = ps.contributed;

    const hist = ps.history;
    if (hist.length && hist[hist.length - 1].d === et.date) hist[hist.length - 1] = { d: et.date, v: value, c };
    else hist.push({ d: et.date, v: value, c });

    if (ps.intraday.date !== et.date) ps.intraday = { date: et.date, points: [] };
    if (market.isOpen || !ps.intraday.points.length) ps.intraday.points.push({ t: et.hhmm, v: value });

    const ref = (daysBack) => {
      const target = addDays(et.date, -daysBack);
      const pt = [...hist].reverse().find((h) => h.d <= target);
      return pt || { v: 0, c: 0 };
    };
    const prev = hist.length > 1 ? hist[hist.length - 2] : { v: 0, c: 0 };
    const two = ref(14);
    const plOf = (h) => h.v - h.c;
    const unrealized = Object.values(ps.positions).reduce((s, pos) => s + pos.shares * (pos.lastPrice || 0) - pos.cost, 0);
    ps.stats = {
      value, contributed: c, cash: ps.cash,
      pl: r2(value - c), plPct: c ? (value - c) / c : 0,
      twoWeekPL: r2(plOf({ v: value, c }) - plOf(two)),
      twoWeekPct: two.v + (c - two.c) > 0 ? (plOf({ v: value, c }) - plOf(two)) / (two.v + (c - two.c)) : 0,
      todayPL: r2(plOf({ v: value, c }) - plOf(prev)),
      realizedPL: r2(ps.realizedPL || 0), unrealizedPL: r2(unrealized), dividends: r2(ps.dividends || 0),
      positions: Object.keys(ps.positions).length,
      ...riskStats(hist),
      slippagePaid: r2(ps.slippagePaid || 0),
      daysRunning: daysBetween(meta.startDate, et.date) + 1,
    };
    ps.holdingsDaily ||= [];
    const snap = holdingsSnapshot(ps, et.date);
    if (ps.holdingsDaily[0]?.d === et.date) ps.holdingsDaily[0] = snap; else ps.holdingsDaily.unshift(snap);
    ps.holdingsDaily.length = Math.min(ps.holdingsDaily.length, 45);
    ps.info = {
      name: p.name, short: p.short, tagline: p.tagline, strategy: p.strategy, lesson: p.lesson,
    };
  }

  meta.lastRun = now.toISOString();
  meta.lastRunET = `${et.date} ${et.hhmm} ET`;
  meta.runCount = (meta.runCount || 0) + 1;
  meta.market = { isOpen: market.isOpen, nextOpen: clock.nextOpen || null, nextClose: clock.nextClose || null };
  meta.nextDepositDate = state.profiles[PROFILES[0].id].nextDepositDate;
  meta.depositAmount = cfg.depositAmount;
  meta.depositEveryDays = cfg.depositEveryDays;
  meta.order = PROFILES.map((p) => p.id);
  meta.mock = provider.mock;
  if (!market.isOpen) meta.closedMarkDate = et.date;

  if (price('SPY')) {
    meta.spyHistory ||= [];
    const last = meta.spyHistory[meta.spyHistory.length - 1];
    if (last?.d === et.date) last.c = price('SPY'); else meta.spyHistory.push({ d: et.date, c: price('SPY') });
  }

  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  writeArchives(state, et, now);
  fs.writeFileSync(STATE_FILE, JSON.stringify(state));
  const board = PROFILES.map((p) => state.profiles[p.id]).sort((a, b) => b.stats.plPct - a.stats.plPct);
  console.log(`[${meta.lastRunET}] market ${market.isOpen ? 'OPEN' : 'closed'} · ` +
    board.map((ps) => `${ps.id} $${ps.stats.value.toFixed(0)} (${(ps.stats.plPct * 100).toFixed(2)}%)`).join(' · '));
  return { skipped: false, state, changed };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const now = process.env.SIM_NOW ? new Date(process.env.SIM_NOW) : new Date();
  runOnce(now).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
