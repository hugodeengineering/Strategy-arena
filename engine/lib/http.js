import { sleep } from './time.js';

/** fetch JSON/text with retries on rate limits and server errors. */
export async function fetchWithRetry(url, opts = {}, { tries = 4, as = 'json', timeoutMs = 30000 } = {}) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(timeoutMs) });
      if (res.status === 429 || res.status >= 500) {
        lastErr = new Error(`HTTP ${res.status} for ${redact(url)}`);
        await sleep(1500 * 2 ** i);
        continue;
      }
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        const err = new Error(`HTTP ${res.status} for ${redact(url)}: ${body.slice(0, 200)}`);
        err.status = res.status;
        throw err;
      }
      return as === 'text' ? await res.text() : await res.json();
    } catch (e) {
      if (e.status && e.status < 500 && e.status !== 429) throw e;
      lastErr = e;
      await sleep(1000 * 2 ** i);
    }
  }
  throw lastErr;
}

function redact(url) {
  return String(url).replace(/(token|apikey|api_key)=[^&]+/gi, '$1=***');
}
