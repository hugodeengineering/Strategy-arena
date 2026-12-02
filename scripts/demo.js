// Preview the dashboard locally with FAKE market data (no API keys needed).
// Usage: npm run demo   → then open http://localhost:8080
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEMO = path.join(ROOT, 'demo');
const days = process.argv[2] || '45';

fs.mkdirSync(path.join(DEMO, 'data'), { recursive: true });
for (const f of ['index.html', 'app.js', 'styles.css']) fs.copyFileSync(path.join(ROOT, 'docs', f), path.join(DEMO, f));
console.log(`Simulating ${days} days of fake market data...`);
execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'simulate.js'), days, path.join(DEMO, 'data', 'state.json')], { stdio: 'ignore' });

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };
http.createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  const file = path.join(DEMO, url === '/' ? 'index.html' : url);
  if (!file.startsWith(DEMO) || !fs.existsSync(file)) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}).listen(8080, () => console.log('Demo dashboard (fake data): http://localhost:8080  (Ctrl+C to stop)'));
