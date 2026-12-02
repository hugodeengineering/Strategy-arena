// Berkshire Hathaway's quarterly 13F-HR holdings, straight from SEC EDGAR (free, no key).
// CUSIPs are mapped to tickers with OpenFIGI (free, no key) plus a small built-in table.
import { fetchWithRetry } from './http.js';
import { sleep } from './time.js';

const KNOWN = {
  '037833100': 'AAPL', '025816109': 'AXP', '060505104': 'BAC', '191216100': 'KO',
  '166764100': 'CVX', '674599105': 'OXY', '615369105': 'MCO', '500754106': 'KHC',
  '023135106': 'AMZN', '92826C839': 'V', '57636Q104': 'MA', 'H1467J104': 'CB',
  '23918K108': 'DVA', '501044101': 'KR', '92343E102': 'VRSN',
};

function ua() {
  return process.env.SEC_USER_AGENT || 'StrategyArena educational simulator (set SEC_USER_AGENT to your name + email)';
}

const tag = (block, name) => block.match(new RegExp(`<(?:\\w+:)?${name}>([^<]*)<`, 'i'))?.[1]?.trim();

export function parseInfoTable(xml) {
  const rows = new Map();
  const re = /<(?:\w+:)?infoTable>([\s\S]*?)<\/(?:\w+:)?infoTable>/gi;
  let m;
  while ((m = re.exec(xml))) {
    const b = m[1];
    if (tag(b, 'putCall')) continue; // skip options
    const cusip = tag(b, 'cusip')?.toUpperCase();
    const value = Number(tag(b, 'value') || 0);
    if (!cusip || !(value > 0)) continue;
    const row = rows.get(cusip) || { cusip, name: tag(b, 'nameOfIssuer'), value: 0 };
    row.value += value;
    rows.set(cusip, row);
  }
  return [...rows.values()];
}

async function mapCusips(cusips) {
  const out = {};
  const todo = [];
  for (const c of cusips) (KNOWN[c] ? (out[c] = KNOWN[c]) : todo.push(c));
  for (let i = 0; i < todo.length; i += 10) {
    const jobs = todo.slice(i, i + 10).map((c) => ({ idType: 'ID_CUSIP', idValue: c, exchCode: 'US' }));
    try {
      const res = await fetchWithRetry('https://api.openfigi.com/v3/mapping', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(jobs),
      });
      res.forEach((r, j) => {
        const t = r?.data?.[0]?.ticker;
        if (t) out[jobs[j].idValue] = t.replace('/', '.').toUpperCase();
      });
    } catch (e) {
      console.warn('OpenFIGI mapping failed:', e.message);
    }
    await sleep(2600); // stay under the keyless rate limit
  }
  return out;
}

/** Returns the latest 13F-HR accession info (cheap call, used to detect new filings). */
export async function getLatestFilingInfo(cik) {
  const padded = cik.padStart(10, '0');
  const sub = await fetchWithRetry(`https://data.sec.gov/submissions/CIK${padded}.json`, { headers: { 'User-Agent': ua() } });
  const r = sub.filings.recent;
  const i = r.form.findIndex((f) => f === '13F-HR');
  if (i < 0) throw new Error('No 13F-HR found');
  return { accession: r.accessionNumber[i], filingDate: r.filingDate[i], reportDate: r.reportDate[i] };
}

/** Full holdings for a filing, with tickers and portfolio weights. */
export async function getHoldings(cik, accession) {
  const cikNum = String(Number(cik));
  const folder = `https://www.sec.gov/Archives/edgar/data/${cikNum}/${accession.replace(/-/g, '')}`;
  const idx = await fetchWithRetry(`${folder}/index.json`, { headers: { 'User-Agent': ua() } });
  const xmlFiles = idx.directory.item.map((x) => x.name).filter((n) => /\.xml$/i.test(n) && !/primary_doc/i.test(n));
  let rows = [];
  for (const f of xmlFiles) {
    const xml = await fetchWithRetry(`${folder}/${f}`, { headers: { 'User-Agent': ua() } }, { as: 'text' });
    rows = parseInfoTable(xml);
    if (rows.length) break;
  }
  if (!rows.length) throw new Error('Could not parse 13F information table');
  const tickers = await mapCusips(rows.map((r) => r.cusip));
  const total = rows.reduce((s, r) => s + r.value, 0);
  return rows
    .map((r) => ({ ...r, ticker: tickers[r.cusip] || null, weight: r.value / total }))
    .sort((a, b) => b.value - a.value);
}
