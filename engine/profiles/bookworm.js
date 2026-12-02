// "Read every investing book" — a blend of the most widely-agreed lessons:
// Bogle (low-cost index core), Graham (margin of safety), Buffett (wonderful businesses,
// be greedy when others are fearful), Lynch/Malkiel (diversify, stay the course, low turnover).

const CORE = { VTI: 0.55, VXUS: 0.20, BND: 0.05 };
const PICKS_TARGET = 0.20;
const MAX_PER_PICK = 0.04;
const MIN_DISCOUNT = 0.12;
const QUALITY = ['MSFT', 'GOOGL', 'BRK.B', 'V', 'MA', 'JNJ', 'PG', 'KO', 'COST', 'JPM', 'HD', 'PEP', 'MCD',
  'UNH', 'LLY', 'AVGO', 'TXN', 'ADP', 'SPGI', 'MCO', 'AAPL', 'AMZN', 'ACN', 'LIN'];

const pct = (x) => `${(x * 100).toFixed(0)}%`;

export default {
  id: 'bookworm',
  name: 'The Bookworm',
  short: 'Bookworm',
  tagline: 'Has read every classic investing book and follows the advice they agree on.',
  strategy: [
    'Core (Bogle): 55% US total market (VTI), 20% international (VXUS), 5% bonds (BND).',
    `Satellite (Graham + Buffett): 20% in "wonderful companies", bought only when at least ${pct(MIN_DISCOUNT)} below their 52-week high: a margin of safety.`,
    `Diversified: no single company above ${pct(MAX_PER_PICK)} of the portfolio.`,
    'Rebalances with new money only (sends deposits to whatever is underweight), so it almost never sells. Low turnover, low taxes, no panic.',
  ],
  lesson: 'The books mostly agree: keep costs low, diversify, buy quality when it is cheap, and do not react to the news.',
  watchlist: [...Object.keys(CORE), ...QUALITY],

  async run(ctx) {
    const { pf } = ctx;
    if (!ctx.market.isOpen || pf.cash < 20 || !ctx.once('invest')) return;

    const total = pf.value(ctx.price);
    const pickSyms = pf.symbols().filter((s) => !(s in CORE));
    const current = {
      ...Object.fromEntries(Object.keys(CORE).map((s) => [s, pf.positionValue(s, ctx.price(s))])),
      PICKS: pickSyms.reduce((sum, s) => sum + pf.positionValue(s, ctx.price(s)), 0),
    };
    const targets = { ...CORE, PICKS: PICKS_TARGET };
    const deficits = Object.fromEntries(Object.entries(targets).map(([k, w]) => [k, Math.max(0, w * total - current[k])]));
    const totalDef = Object.values(deficits).reduce((a, b) => a + b, 0);
    const cash = pf.cash;
    const alloc = Object.fromEntries(Object.keys(targets).map((k) => [k, totalDef > 0 ? (cash * deficits[k]) / totalDef : cash * targets[k]]));

    // Satellite: wonderful companies on sale
    let leftover = 0;
    if (alloc.PICKS >= 10) {
      const candidates = QUALITY
        .map((s) => ({ s, price: ctx.price(s), high: ctx.high(s, 252) }))
        .filter((x) => x.price && x.high)
        .map((x) => ({ ...x, discount: 1 - x.price / x.high, room: MAX_PER_PICK * total - pf.positionValue(x.s, x.price) }))
        .filter((x) => x.discount >= MIN_DISCOUNT && x.room > 10)
        .sort((a, b) => b.discount - a.discount)
        .slice(0, 3);
      let budget = alloc.PICKS;
      if (!candidates.length) {
        ctx.note(`No quality company is ${pct(MIN_DISCOUNT)}+ below its 52-week high. Being patient; this slice goes to the index for now.`);
      }
      for (const c of candidates) {
        const amt = Math.min(budget / (candidates.length - candidates.indexOf(c)), c.room);
        if (amt < 5) continue;
        const t = pf.buy(c.s, amt, c.price,
          `Margin of safety: ${c.s} is ${pct(c.discount)} below its 52-week high. Graham & Buffett: buy wonderful businesses when they're on sale.`);
        if (t) budget -= t.amount;
      }
      leftover = budget;
    }

    for (const sym of Object.keys(CORE)) {
      const amt = alloc[sym] + (sym === 'VTI' ? leftover : 0);
      if (amt < 5) continue;
      const why = {
        VTI: 'Core holding (Bogle): own the whole US market at near-zero cost.',
        VXUS: "Core holding: international diversification. Don't bet everything on one country.",
        BND: 'Small bond slice for stability and to have dry powder in crashes.',
      }[sym];
      pf.buy(sym, amt, ctx.price(sym), `${why} Topping up because it's below its ${pct(CORE[sym])} target.`);
    }
  },
};
