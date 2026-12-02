// Accounting sanity checks on a state file. Usage: node scripts/check.js [stateFile]
import fs from 'node:fs';

const file = process.argv[2] || 'docs/data/state.json';
const state = JSON.parse(fs.readFileSync(file, 'utf8'));
let failures = 0;
const fail = (msg) => { failures++; console.log('  FAIL', msg); };
const close = (a, b, tol = 0.05) => Math.abs(a - b) <= tol;

for (const id of state.meta.order) {
  const ps = state.profiles[id];
  console.log(`${id.padEnd(10)} value $${ps.stats.value.toFixed(2).padStart(9)}  in $${ps.contributed}  P/L ${(ps.stats.plPct * 100).toFixed(2).padStart(6)}%  ` +
    `2wk $${ps.stats.twoWeekPL.toFixed(2).padStart(8)}  trades ${String(ps.tradeCount).padStart(4)}  cash $${ps.cash.toFixed(2)}  pos ${ps.stats.positions}`);
  const deposits = ps.deposits.reduce((s, d) => s + d.amount, 0);
  if (deposits !== ps.contributed) fail(`${id}: deposits ${deposits} != contributed ${ps.contributed}`);
  if (ps.cash < -0.01) fail(`${id}: negative cash ${ps.cash}`);
  const mv = ps.cash + Object.values(ps.positions).reduce((s, p) => s + p.shares * p.lastPrice, 0);
  if (!close(mv, ps.stats.value, 0.02)) fail(`${id}: value ${ps.stats.value} != cash+positions ${mv}`);
  if (ps.trades.length === ps.tradeCount) {
    const flow = ps.trades.reduce((s, t) => s + (t.side === 'BUY' ? -t.amount : t.amount), 0);
    if (!close(ps.contributed + flow, ps.cash, 0.02 * ps.trades.length + 0.05)) fail(`${id}: cash ${ps.cash} != deposits+flows ${ps.contributed + flow}`);
    const realized = ps.trades.filter((t) => t.side === 'SELL').reduce((s, t) => s + t.pl, 0);
    if (!close(realized, ps.realizedPL, 0.01 * ps.trades.length + 0.05)) fail(`${id}: realized ${ps.realizedPL} vs trades ${realized}`);
  }
  const unreal = Object.values(ps.positions).reduce((s, p) => s + p.shares * p.lastPrice - p.cost, 0);
  const plParts = ps.realizedPL + unreal + (ps.dividends || 0);
  if (!close(plParts, ps.stats.pl, 0.5)) fail(`${id}: P/L ${ps.stats.pl} != realized+unrealized+divs ${plParts.toFixed(2)}`);
  if (ps.errors.length) fail(`${id}: errors ${JSON.stringify(ps.errors.slice(0, 2))}`);
  for (let i = 1; i < ps.history.length; i++) if (ps.history[i].d <= ps.history[i - 1].d) fail(`${id}: history out of order`);
}
if (state.profiles.daytrader && Object.keys(state.profiles.daytrader.positions).length && !state.meta.market.isOpen) {
  fail('daytrader holding positions after the close');
}
console.log(failures ? `\n${failures} check(s) failed` : '\nAll accounting checks passed');
process.exit(failures ? 1 : 0);
