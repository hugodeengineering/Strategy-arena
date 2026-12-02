const HYPE = ['TSLA', 'NVDA', 'PLTR', 'AMD', 'COIN', 'MSTR', 'SMCI', 'HOOD', 'RIVN', 'SOFI', 'META', 'ARM', 'GME', 'NFLX', 'AAPL', 'AMZN'];
const f = (x) => `${(x * 100).toFixed(1)}%`;

export default {
  id: 'emotional',
  name: 'Emotional Emma',
  short: 'Emotional',
  tagline: 'Checks her portfolio constantly. Buys hype, panics on dips, sells winners too early.',
  strategy: [
    'FOMO: buys the 2 hottest stocks from social media (biggest gains this week).',
    'Sells winners at +10% ("lock it in!") but holds losers until -15% ("it\'ll come back").',
    'PANIC: if the market drops 3% in a week or 1.5% in a day, sells everything and sits in cash.',
    'Only buys back in after the market has already recovered: buying higher than she sold.',
  ],
  lesson: 'Behavioral finance in action: chasing performance, the disposition effect, and panic selling. These habits are a big reason the average investor trails the funds they invest in.',
  watchlist: ['SPY', ...HYPE],

  async run(ctx) {
    const { pf, mem } = ctx;
    mem.mood ||= 'calm';
    mem.panics ||= 0;
    const show = () => ctx.display({ mood: mem.mood, panics: mem.panics, panicLevel: mem.panicLevel || null });
    if (!ctx.market.isOpen) return show();

    const spy = ctx.price('SPY');
    const spyWeek = ctx.ret('SPY', 5);
    const spyDay = ctx.snap('SPY')?.prevClose ? spy / ctx.snap('SPY').prevClose - 1 : 0;

    // Panic
    if (mem.mood !== 'panicked' && ((spyWeek !== null && spyWeek <= -0.03) || spyDay <= -0.015)) {
      const why = spyDay <= -0.015 ? `market down ${f(-spyDay)} TODAY` : `market down ${f(-spyWeek)} this week`;
      for (const s of pf.symbols()) pf.sell(s, 'all', ctx.price(s), `PANIC: ${why}! Selling everything before it goes to zero.`);
      mem.mood = 'panicked';
      mem.panicLevel = spy;
      mem.panicDate = ctx.et.date;
      mem.panics++;
      return show();
    }

    // Recovery FOMO
    if (mem.mood === 'panicked') {
      const recovered = spy >= mem.panicLevel * 1.03 || spy >= ctx.high('SPY', 20);
      if (!recovered) {
        if (ctx.once('scared')) ctx.note(`Still scared. Holding $${pf.cash.toFixed(0)} in cash. SPY needs to get back above $${(mem.panicLevel * 1.03).toFixed(2)} before I trust it.`);
        return show();
      }
      mem.mood = 'greedy';
      ctx.note(`FOMO: the market bounced ${f(spy / mem.panicLevel - 1)} since I panic-sold. Getting back in.`);
    }

    // Disposition effect
    for (const s of pf.symbols()) {
      const g = pf.gainPct(s, ctx.price(s));
      if (g >= 0.10) pf.sell(s, 'all', ctx.price(s), `${s} is up ${f(g)}! Locking in gains before they disappear.`);
      else if (g <= -0.15) pf.sell(s, 'all', ctx.price(s), `${s} is down ${f(g)}. I can't look at it anymore. Capitulating.`);
    }

    // Chase the hype
    if (pf.cash >= 25 && ctx.once('buy')) {
      const hot = HYPE
        .map((s) => ({ s, r: ctx.ret(s, 5), p: ctx.price(s) }))
        .filter((x) => x.r !== null && x.r > 0 && x.p)
        .sort((a, b) => b.r - a.r)
        .slice(0, 2);
      if (!hot.length) ctx.note('Nothing is exciting this week. Cash sits.');
      const each = pf.cash / Math.max(1, hot.length);
      for (const x of hot) pf.buy(x.s, each, x.p, `Everyone online is talking about ${x.s} (up ${f(x.r)} this week). Buying before I miss out!`);
      mem.mood = hot[0]?.r > 0.1 ? 'greedy' : 'calm';
    }
    show();
  },
};
