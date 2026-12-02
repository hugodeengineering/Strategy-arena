export default {
  id: 'index',
  name: 'The Index Fund',
  short: 'Index Fund',
  tagline: 'Buys the entire S&P 500 with every paycheck and never touches it.',
  strategy: [
    'Every $1,000 deposit goes straight into SPY, an ETF that owns all ~500 S&P 500 companies.',
    'Never sells. Ignores news, crashes and hype. Dividends get reinvested.',
    'This is the baseline every other bot is trying to beat.',
  ],
  lesson: "Over 10+ year periods, most professionally managed large-cap funds trail this simple approach after fees (see S&P's SPIVA scorecards).",
  watchlist: ['SPY'],

  async run(ctx) {
    if (!ctx.market.isOpen || ctx.pf.cash < 5) return;
    const label = ctx.pf.cash >= 900 ? 'New deposit' : 'Dividend cash';
    ctx.pf.buy('SPY', ctx.pf.cash, ctx.price('SPY'), `${label} → buy the whole S&P 500 (SPY). No thinking required.`);
  },
};
