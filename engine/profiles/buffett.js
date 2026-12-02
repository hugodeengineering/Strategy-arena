const pct = (x) => `${(x * 100).toFixed(1)}%`;

export default {
  id: 'buffett',
  name: 'The Buffett Shadow',
  short: 'Buffett 13F',
  tagline: "Holds whatever Berkshire Hathaway holds, in the same proportions.",
  strategy: [
    "Reads Berkshire Hathaway's latest 13F filing from the SEC every day.",
    "Splits each deposit across Berkshire's stock holdings by weight.",
    'When a new 13F appears, it rebalances: sells what Berkshire exited and trims anything far over its new weight.',
    'Catch: 13Fs are filed up to 45 days after each quarter ends, so the positions can be ~4 months stale.',
  ],
  lesson: "Copying a great investor gets you their picks, but late and without their timing. Berkshire's 13F also leaves out its private businesses.",
  watchlist: (mem) => (mem.targets || []).map((t) => t.ticker),

  async run(ctx) {
    const { pf, mem, cfg, provider } = ctx;
    const bcfg = cfg.buffett;

    if (mem.lastCheck !== ctx.et.date && !(mem.lastAttempt && Date.now() - mem.lastAttempt < 3 * 3600e3 && !provider.mock)) {
      mem.lastAttempt = Date.now();
      const info = await provider.latest13F(bcfg.cik);
      if (info.accession !== mem.filing?.accession) {
        const holdings = await provider.holdings13F(bcfg.cik, info.accession);
        const kept = holdings.filter((h) => h.ticker && h.weight >= bcfg.minWeight);
        const sum = kept.reduce((s, h) => s + h.weight, 0);
        mem.targets = kept.map((h) => ({ ticker: h.ticker, name: h.name, weight: h.weight / sum }));
        const isUpdate = !!mem.filing;
        mem.filing = info;
        mem.needsRebalance = isUpdate;
        ctx.note(`${isUpdate ? 'NEW' : 'Loaded'} Berkshire 13F filed ${info.filingDate} (quarter ending ${info.reportDate}): ${mem.targets.length} positions.`);
        await ctx.load(mem.targets.map((t) => t.ticker));
      }
      mem.lastCheck = ctx.et.date;
    }
    const targets = mem.targets || [];
    ctx.display({ filing: mem.filing || null, targets: targets.slice(0, 15) });
    if (!ctx.market.isOpen || !targets.length) return;

    const w = Object.fromEntries(targets.map((t) => [t.ticker, t.weight]));
    const src = `per Berkshire's 13F filed ${mem.filing.filingDate}`;

    if (mem.needsRebalance) {
      const total = pf.value(ctx.price);
      for (const s of pf.symbols()) {
        if (!(s in w)) pf.sell(s, 'all', ctx.price(s), `Berkshire exited ${s} ${src}. Following them out.`);
        else {
          const cur = pf.positionValue(s, ctx.price(s)) / total;
          if (cur - w[s] > 0.02) pf.sellDollars(s, (cur - w[s]) * total, ctx.price(s), `Berkshire cut ${s} to ${pct(w[s])} ${src}. Trimming to match.`);
        }
      }
      mem.needsRebalance = false;
    }

    if (pf.cash < 20 || !ctx.once('invest')) return;
    const total = pf.value(ctx.price);
    const priced = targets.filter((t) => ctx.price(t.ticker));
    const deficits = priced.map((t) => ({ t, d: Math.max(0, t.weight * total - pf.positionValue(t.ticker, ctx.price(t.ticker))) }));
    const sumD = deficits.reduce((s, x) => s + x.d, 0) || 1;
    const cash = pf.cash;
    for (const { t, d } of deficits) {
      const amt = (cash * d) / sumD;
      if (amt < 2) continue;
      pf.buy(t.ticker, amt, ctx.price(t.ticker), `${t.name || t.ticker} is ${pct(t.weight)} of Buffett's portfolio ${src}. Buying our share.`);
    }
  },
};
