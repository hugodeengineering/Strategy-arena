// Offline test: fast-forwards the engine through simulated days using the mock market.
// Usage: node scripts/simulate.js [days=60] [outFile=/tmp/arena-sim/state.json]
// Writes a full state file you can point the dashboard at to preview it.
import fs from 'node:fs';
import path from 'node:path';

const days = Number(process.argv[2] || 60);
const out = path.resolve(process.argv[3] || '/tmp/arena-sim/state.json');
process.env.MOCK = '1';
process.env.STATE_FILE = out;
fs.rmSync(out, { force: true });
const { runOnce } = await import('../engine/run.js');
const { addDays, etParts } = await import('../engine/lib/time.js');

// Convert an ET wall-clock time to a Date (handles EST/EDT by probing).
function etDate(date, h, m) {
  for (const off of [5, 4]) {
    const d = new Date(`${date}T${String(h + off).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`);
    const p = etParts(d);
    if (p.date === date && p.hour === h && p.minute === m) return d;
  }
  throw new Error('bad time');
}

let date = process.env.SIM_START || '2026-12-01';
let runs = 0;
const t0 = Date.now();
for (let i = 0; i < days; i++, date = addDays(date, 1)) {
  const times = [];
  for (let mins = 9 * 60 + 30; mins <= 16 * 60; mins += 15) times.push([Math.floor(mins / 60), mins % 60]);
  times.push([16, 15], [18, 30]);
  for (const [h, m] of times) {
    await runOnce(etDate(date, h, m));
    runs++;
  }
}
const state = JSON.parse(fs.readFileSync(out, 'utf8'));
console.log(`\n${runs} runs in ${((Date.now() - t0) / 1000).toFixed(1)}s → ${out} (${(fs.statSync(out).size / 1024).toFixed(0)} KB)`);
