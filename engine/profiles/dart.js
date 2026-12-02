import { sample } from '../lib/rng.js';

const PICKS = 5;

export default {
  id: 'dart',
  name: 'The Dart-Throwing Monkey',
  short: 'Random Darts',
  tagline: 'Throws darts at a list of S&P 500 companies and buys whatever it hits.',
  strategy: [
    `Every deposit, picks ${PICKS} random S&P 500 companies and splits the money equally.`,
    'No research, no charts, no opinions. Holds everything forever.',
    'The picks use a seeded random number generator, so every throw can be reproduced.',
  ],
  lesson: 'Burton Malkiel claimed a blindfolded monkey could do as well as the experts. If the monkey keeps up with the "smart" bots, that says something about skill vs. luck.',
  watchlist: [],

  async run(ctx) {
    const { pf } = ctx;
    if (!ctx.market.isOpen || pf.cash < 50 || !ctx.once('throw')) return;
    const seed = `dart:${ctx.et.date}`;
    const rng = ctx.rng(seed);
    const pool = sample(rng, ctx.sp500, PICKS * 3);
    await ctx.load(pool.map((c) => c.symbol));
    const hits = pool.filter((c) => ctx.price(c.symbol)).slice(0, PICKS);
    const each = pf.cash / hits.length;
    for (const c of hits) {
      pf.buy(c.symbol, each, ctx.price(c.symbol), `Dart landed on ${c.name} (${c.sector}). Seed "${seed}". No further questions.`);
    }
  },
};
