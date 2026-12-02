const UNIVERSE = ['SPY', 'QQQ', 'AAPL', 'MSFT', 'NVDA', 'TSLA', 'AMD', 'META', 'AMZN', 'GOOGL', 'NFLX',
  'PLTR', 'COIN', 'MSTR', 'HOOD', 'SOFI', 'SMCI', 'AVGO', 'MU', 'INTC'];
const MAX_POSITIONS = 3;
const STOP_LOSS = -0.015;
const TAKE_PROFIT = 0.03;

const fmt = (x) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2)}%`;

export default {
  id: 'daytrader',
  name: 'Day Trader Dan',
  short: 'Day Trader',
  tagline: 'Glued to the screen. In and out of momentum stocks every day, never holds overnight.',
  strategy: [
    'Checks the market every ~15 minutes while it is open.',
    `Buys up to ${MAX_POSITIONS} stocks that are rising today, trading above VWAP, and still climbing since the last check.`,
    `Sells at ${fmt(TAKE_PROFIT)} (take profit), ${fmt(STOP_LOSS)} (stop loss), or if the price falls back below VWAP.`,
    'Closes everything before the bell: never holds overnight.',
  ],
  lesson: 'Every trade pays a small cost (spread + slippage). Lots of trades means lots of small costs. Most retail day traders lose money over time.',
  watchlist: UNIVERSE,

  async run(ctx) {
    const { pf, mem, market } = ctx;
    if (mem.day?.date !== ctx.et.date) {
      mem.day = { date: ctx.et.date, trades: 0, wins: 0, losses: 0, pl: 0, stopped: [] };
      mem.lastPrices = {};
    }
    if (!market.isOpen) return;

    const day = mem.day;
    const record = (t) => {
      if (!t) return;
      day.trades++;
      if (t.side === 'SELL') {
        day.pl += t.pl;
        t.pl >= 0 ? day.wins++ : day.losses++;
        mem.totals = mem.totals || { wins: 0, losses: 0 };
        t.pl >= 0 ? mem.totals.wins++ : mem.totals.losses++;
      }
    };

    // ---- exits ----
    for (const s of pf.symbols()) {
      const price = ctx.price(s);
      const snap = ctx.snap(s);
      if (!price) continue;
      const pos = ctx.position(s);
      const entry = pos.cost / pos.shares;
      const change = price / entry - 1;
      let why = null;
      if (ctx.etDateOf(pos.openedAt) !== ctx.et.date) why = 'Held overnight by accident (missed the closing check). Dumping it at the open.';
      else if (market.minutesToClose <= 30) why = `Closing bell soon. Day traders go home flat (${fmt(change)}).`;
      else if (change <= STOP_LOSS) { why = `Stop loss hit (${fmt(change)}). Cut losers fast.`; day.stopped.push(s); }
      else if (change >= TAKE_PROFIT) why = `Take profit hit (${fmt(change)}). Ring the register.`;
      else if (snap?.vwap && price < snap.vwap * 0.998) why = `Lost VWAP. Momentum fading (${fmt(change)}).`;
      if (why) record(pf.sell(s, 'all', price, why));
    }

    // ---- entries ----
    const slots = MAX_POSITIONS - pf.symbols().length;
    if (slots > 0 && market.minutesSinceOpen >= 15 && market.minutesToClose > 60) {
      const picks = UNIVERSE
        .filter((s) => !pf.shares(s) && !day.stopped.includes(s))
        .map((s) => ({ s, snap: ctx.snap(s), last: mem.lastPrices[s] }))
        .filter((x) => x.snap?.open && x.snap?.price)
        .map((x) => ({ ...x, move: x.snap.price / x.snap.open - 1 }))
        .filter((x) => x.move >= 0.004 && x.move <= 0.05
          && (!x.snap.vwap || x.snap.price > x.snap.vwap)
          && (!x.last || x.snap.price > x.last)
          && (!x.snap.prevClose || x.snap.price > x.snap.prevClose))
        .sort((a, b) => b.move - a.move)
        .slice(0, slots);
      let n = slots;
      for (const x of picks) {
        record(pf.buy(x.s, pf.cash / n, x.snap.price,
          `Momentum: ${x.s} ${fmt(x.move)} since the open, above VWAP and still rising. Going in.`));
        n--;
      }
      if (!picks.length && ctx.once('no-setups-' + Math.floor(ctx.et.minutesOfDay / 60))) {
        ctx.note('No clean momentum setups right now. Sitting on hands.');
      }
    }

    for (const s of UNIVERSE) if (ctx.price(s)) mem.lastPrices[s] = ctx.price(s);
    ctx.display({
      today: { trades: day.trades, wins: day.wins, losses: day.losses, pl: Math.round(day.pl * 100) / 100 },
      winRate: mem.totals ? mem.totals.wins / Math.max(1, mem.totals.wins + mem.totals.losses) : null,
      totals: mem.totals || { wins: 0, losses: 0 },
    });
  },
};
