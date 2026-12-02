const TECH = ['AAPL', 'MSFT', 'NVDA', 'GOOGL', 'META', 'AMZN', 'AVGO', 'AMD', 'ORCL', 'CRM', 'ADBE', 'NFLX',
  'TSLA', 'PLTR', 'NOW', 'INTC', 'QCOM', 'MU', 'ANET', 'PANW', 'CRWD', 'SHOP'];
const TOP_N = 5;
const MAX_WEIGHT = 0.25;
const TRIM_TO = 0.20;

export default {
  id: 'tech',
  name: 'The Tech Maximalist',
  short: 'Tech Only',
  tagline: 'Only invests in tech. "Software is eating the world."',
  strategy: [
    `Universe: ${TECH.length} big tech and semiconductor names. Nothing else, ever.`,
    `Each deposit buys the ${TOP_N} tech stocks with the strongest 3-month momentum, split equally.`,
    `If any one stock grows past ${MAX_WEIGHT * 100}% of the portfolio, trims it back to ${TRIM_TO * 100}%.`,
    'Otherwise holds forever.',
  ],
  lesson: 'Concentrating in one sector can beat the market for years and then give it all back. Compare its swings to the Index Fund.',
  watchlist: TECH,

  async run(ctx) {
    const { pf } = ctx;
    if (!ctx.market.isOpen || !ctx.once('invest')) return;
    const total = pf.value(ctx.price);

    for (const s of pf.symbols()) {
      const w = pf.positionValue(s, ctx.price(s)) / total;
      if (w > MAX_WEIGHT) {
        pf.sellDollars(s, (w - TRIM_TO) * total, ctx.price(s),
          `${s} grew to ${(w * 100).toFixed(0)}% of the portfolio. Trimming back to ${TRIM_TO * 100}% so one stock can't sink everything.`);
      }
    }

    if (pf.cash < 20) return;
    const ranked = TECH
      .map((s) => ({ s, r: ctx.ret(s, 63), p: ctx.price(s) }))
      .filter((x) => x.r !== null && x.p)
      .sort((a, b) => b.r - a.r)
      .slice(0, TOP_N);
    const each = pf.cash / ranked.length;
    for (const x of ranked) {
      pf.buy(x.s, each, x.p, `Top-${TOP_N} tech momentum: ${x.s} is ${x.r >= 0 ? 'up' : 'down'} ${(Math.abs(x.r) * 100).toFixed(1)}% over 3 months.`);
    }
  },
};
