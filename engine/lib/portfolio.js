// Paper portfolio with fractional shares and a small slippage cost on every fill.
// Every trade is recorded with the reason the bot gave for making it.

const r6 = (x) => Math.round(x * 1e6) / 1e6;
const r2 = (x) => Math.round(x * 100) / 100;

export class Portfolio {
  constructor(state, { slippageBps, market, now, maxTrades }) {
    this.s = state;
    this.slip = slippageBps / 10000;
    this.market = market;
    this.now = now;
    this.maxTrades = maxTrades;
  }

  get cash() { return this.s.cash; }

  shares(sym) { return this.s.positions[sym]?.shares || 0; }

  symbols() {
    return Object.keys(this.s.positions).filter((k) => this.s.positions[k].shares > 1e-9);
  }

  positionValue(sym, price) {
    const p = this.s.positions[sym];
    if (!p) return 0;
    return p.shares * (price ?? p.lastPrice ?? 0);
  }

  value(priceOf) {
    let v = this.s.cash;
    for (const sym of this.symbols()) v += this.positionValue(sym, priceOf(sym));
    return v;
  }

  #record(t) {
    this.s.slippagePaid = Math.round(((this.s.slippagePaid || 0) + t.amount * this.slip) * 100) / 100;
    this.s.tradeCount = (this.s.tradeCount || 0) + 1;
    this.s.trades.unshift({ id: this.s.tradeCount, ts: this.now.toISOString(), ...t });
    if (this.s.trades.length > this.maxTrades) this.s.trades.length = this.maxTrades;
  }

  /** Spend up to `dollars` buying `sym` at `price`. Returns the trade or null. */
  buy(sym, dollars, price, reason) {
    if (!this.market.isOpen || !(price > 0)) return null;
    dollars = Math.min(dollars, this.s.cash);
    if (dollars < 1) return null;
    const fill = price * (1 + this.slip);
    const shares = r6(dollars / fill);
    if (shares <= 0) return null;
    const pos = (this.s.positions[sym] ||= { shares: 0, cost: 0, openedAt: this.now.toISOString() });
    pos.shares = r6(pos.shares + shares);
    pos.cost += dollars;
    pos.lastPrice = price;
    this.s.cash = r2(this.s.cash - dollars);
    const t = { side: 'BUY', symbol: sym, shares, price: r2(fill), amount: r2(dollars), reason };
    this.#record(t);
    return t;
  }

  /** Sell `shares` (or 'all') of `sym` at `price`. Returns the trade or null. */
  sell(sym, shares, price, reason) {
    const pos = this.s.positions[sym];
    if (!this.market.isOpen || !pos || !(price > 0)) return null;
    if (shares === 'all' || shares >= pos.shares - 1e-9) shares = pos.shares;
    if (shares <= 1e-9) return null;
    const fill = price * (1 - this.slip);
    const proceeds = shares * fill;
    const costPortion = pos.cost * (shares / pos.shares);
    const pl = proceeds - costPortion;
    pos.shares = r6(pos.shares - shares);
    pos.cost -= costPortion;
    pos.lastPrice = price;
    this.s.cash = r2(this.s.cash + proceeds);
    this.s.realizedPL = r2((this.s.realizedPL || 0) + pl);
    if (pos.shares <= 1e-6) delete this.s.positions[sym];
    const t = { side: 'SELL', symbol: sym, shares: r6(shares), price: r2(fill), amount: r2(proceeds), pl: r2(pl), reason };
    this.#record(t);
    return t;
  }

  sellDollars(sym, dollars, price, reason) {
    if (!(price > 0)) return null;
    return this.sell(sym, dollars / (price * (1 - this.slip)), price, reason);
  }

  /** Unrealized P/L percent for a holding at `price`. */
  gainPct(sym, price) {
    const p = this.s.positions[sym];
    if (!p || p.cost <= 0) return 0;
    return (p.shares * price) / p.cost - 1;
  }
}
