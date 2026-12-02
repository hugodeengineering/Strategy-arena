// Checks that your API keys and data sources work, without trading or writing anything.
// Usage: put keys in a .env file (see .env.example), then: npm run test-keys
import * as alpaca from '../engine/lib/alpaca.js';
import * as congress from '../engine/lib/congress.js';
import * as sec from '../engine/lib/sec13f.js';

const ok = (m) => console.log('  ✔', m);
const bad = (m) => console.log('  ✘', m);
let failed = 0;

console.log('Alpaca (required)');
try {
  const c = await alpaca.getClock();
  ok(`Connected. Market is ${c.isOpen ? 'OPEN' : 'closed'}; next open ${c.nextOpen}`);
  const s = await alpaca.getSnapshots(['SPY', 'AAPL']);
  ok(`Latest prices: SPY $${s.SPY?.price}, AAPL $${s.AAPL?.price}`);
  const start = new Date(Date.now() - 20 * 86400000).toISOString().slice(0, 10);
  const b = await alpaca.getDailyBars(['SPY'], start);
  ok(`Daily history: ${b.SPY?.length || 0} SPY bars since ${start}`);
} catch (e) { failed++; bad(e.message); }

console.log(`Congress trades via Bargo (${process.env.BARGO_API_KEY ? 'with key' : 'keyless'})`);
try {
  const t = await congress.getRecentTrades({ limit: 5 });
  ok(`${t.length} recent disclosures, e.g. ${t[0] ? `${t[0].member}: ${t[0].side} ${t[0].ticker} (${t[0].disclosureDate})` : 'none'}`);
  const p = await congress.getRecentTrades({ member: 'Pelosi', limit: 5 });
  ok(`${p.length} recent Pelosi disclosures (she trades only a few times a year, so 0 is normal)`);
} catch (e) { failed++; bad(e.message); }

console.log('SEC EDGAR (Berkshire 13F)');
try {
  const f = await sec.getLatestFilingInfo('0001067983');
  ok(`Latest 13F-HR filed ${f.filingDate} for quarter ending ${f.reportDate}`);
  const h = await sec.getHoldings('0001067983', f.accession);
  ok(`${h.length} holdings; top 5: ${h.slice(0, 5).map((x) => `${x.ticker || '?'} ${(x.weight * 100).toFixed(1)}%`).join(', ')}`);
  const unmapped = h.filter((x) => !x.ticker);
  if (unmapped.length) console.log(`    (${unmapped.length} holdings without a ticker will be skipped: ${unmapped.map((x) => x.name).slice(0, 4).join(', ')})`);
} catch (e) { failed++; bad(e.message); }

console.log(failed ? `\n${failed} source(s) failed. See README → Troubleshooting.` : '\nAll data sources working.');
process.exit(failed ? 1 : 0);
