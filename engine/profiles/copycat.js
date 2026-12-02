import { addDays, daysBetween } from '../lib/time.js';
import { isValidSymbol } from '../lib/alpaca.js';

const fmtAmt = (t) => t.amountText || 'undisclosed amount';

function sizeFraction(maxAmount) {
  if (maxAmount <= 15000) return 0.15;
  if (maxAmount <= 50000) return 0.25;
  if (maxAmount <= 250000) return 0.35;
  return 0.5;
}

export default {
  id: 'copycat',
  name: 'The Capitol Copycat',
  short: 'Politician Mirror',
  tagline: 'Copies the stock trades members of Congress disclose, Nancy Pelosi first.',
  strategy: [
    'Follows Nancy Pelosi plus the most active congressional traders (refreshed weekly).',
    'When one of them discloses a purchase, it buys the same stock. Bigger disclosed trades get a bigger slice of cash.',
    "When one of them discloses a sale of something it owns, it sells. Cash waits until there's a signal.",
    'Catch: by law trades can be disclosed up to 45 days after they happen, so it is always copying old news.',
  ],
  lesson: 'Copy-trading Congress is popular, but the disclosure delay means you buy weeks after they did. Watch whether that lag costs anything.',
  watchlist: [],

  async run(ctx) {
    const { pf, mem, cfg, provider } = ctx;
    const ccfg = cfg.congress;
    mem.seen ||= [];
    mem.signals ||= [];
    if (!ctx.market.isOpen || mem.lastCheck === ctx.et.date) return this.show(ctx);
    if (mem.lastAttempt && Date.now() - mem.lastAttempt < 2 * 3600e3 && !provider.mock) return this.show(ctx);
    mem.lastAttempt = Date.now();

    // Who to follow
    if (!mem.follow || daysBetween(mem.follow.date, ctx.et.date) >= 7) {
      let top = [];
      try { top = await provider.congressTopMembers(ccfg.alsoFollowTopActive); } catch (e) { ctx.note(`Could not load most-active members: ${e.message}`); }
      mem.follow = { date: ctx.et.date, always: ccfg.alwaysFollow, members: top };
    }
    const followed = (t) =>
      ccfg.alwaysFollow.some((n) => t.member.toLowerCase().includes(n.toLowerCase())) ||
      mem.follow.members.some((m) => m.slug === t.memberSlug || m.name === t.member);

    // Fetch disclosures
    const byKey = new Map();
    for (const t of await provider.congressTrades()) byKey.set(t.key, t);
    for (const name of ccfg.alwaysFollow) {
      try { for (const t of await provider.congressMemberTrades(name)) byKey.set(t.key, t); } catch { /* best effort */ }
    }
    const cutoff = mem.lastCheck ? addDays(mem.lastCheck, -5) : addDays(ctx.et.date, -ccfg.seedLookbackDays);
    const seen = new Set(mem.seen);
    const fresh = [...byKey.values()].filter((t) =>
      !seen.has(t.key) && followed(t) && (t.disclosureDate || t.transactionDate || '') >= cutoff && (t.side === 'buy' || t.side === 'sell'));
    mem.lastCheck = ctx.et.date;

    const logSignal = (t, action) => {
      mem.signals.unshift({ date: ctx.et.date, member: t.member, ticker: t.ticker || t.asset?.slice(0, 30), side: t.side,
        amount: t.amountText, traded: t.transactionDate, disclosed: t.disclosureDate, action });
      mem.signals.length = Math.min(mem.signals.length, 60);
    };
    const lag = (t) => (t.transactionDate && t.disclosureDate ? ` (${daysBetween(t.transactionDate, t.disclosureDate)}-day disclosure lag)` : '');

    const usable = fresh.filter((t) => isValidSymbol(t.ticker));
    fresh.filter((t) => !isValidSymbol(t.ticker)).forEach((t) => logSignal(t, 'Skipped: not a plain stock ticker'));
    await ctx.load(usable.map((t) => t.ticker));

    for (const t of usable.filter((x) => x.side === 'sell')) {
      if (!pf.shares(t.ticker)) { logSignal(t, "Ignored: we don't own it"); continue; }
      const tr = pf.sell(t.ticker, 'all', ctx.price(t.ticker),
        `Mirror: ${t.member} disclosed a SALE of ${t.ticker} (${fmtAmt(t)}), traded ${t.transactionDate}${lag(t)}.`);
      logSignal(t, tr ? 'Sold' : 'Could not sell (no price)');
    }
    for (const t of usable.filter((x) => x.side === 'buy').sort((a, b) => b.amountMax - a.amountMax)) {
      const price = ctx.price(t.ticker);
      if (!price) { logSignal(t, 'Skipped: no price data'); continue; }
      const total = pf.value(ctx.price);
      const room = 0.2 * total - pf.positionValue(t.ticker, price);
      const amt = Math.min(pf.cash * sizeFraction(t.amountMax), room);
      if (amt < 25) { logSignal(t, pf.cash < 25 ? 'Skipped: out of cash' : 'Skipped: position already at 20% cap'); continue; }
      const tr = pf.buy(t.ticker, amt, price,
        `Mirror: ${t.member} disclosed a PURCHASE of ${t.ticker} (${fmtAmt(t)}), traded ${t.transactionDate}${lag(t)}.`);
      logSignal(t, tr ? `Bought $${tr.amount.toFixed(0)}` : 'Skipped');
    }
    if (!fresh.length) ctx.note('No new disclosures from followed members today. Cash waits.');

    mem.seen = [...fresh.map((t) => t.key), ...mem.seen].slice(0, 4000);
    this.show(ctx);
  },

  show(ctx) {
    const { mem } = ctx;
    ctx.display({
      following: [...(ctx.cfg.congress.alwaysFollow || []), ...(mem.follow?.members || []).map((m) => m.name)]
        .filter((v, i, a) => a.indexOf(v) === i),
      signals: (mem.signals || []).slice(0, 25),
      credit: { text: 'Congressional trade data: Bargo', url: 'https://www.bargo.ai/free-apis/congress' },
    });
  },
};
