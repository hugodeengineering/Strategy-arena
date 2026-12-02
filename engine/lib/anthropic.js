// Calls Claude (Anthropic Messages API) with web search, and makes it finish by calling
// a `submit_decisions` tool so the answer is structured JSON the engine can validate.
import { fetchWithRetry } from './http.js';

const URL = (process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com') + '/v1/messages';

export const DECISION_TOOL = {
  name: 'submit_decisions',
  description: "Submit today's final investment decisions. Call this exactly once, at the end of your research.",
  input_schema: {
    type: 'object',
    properties: {
      market_view: { type: 'string', description: '2-4 sentences: your read on the market today and why.' },
      trades: {
        type: 'array',
        description: 'Trades to make now. Empty array if you want to do nothing today.',
        items: {
          type: 'object',
          properties: {
            action: { type: 'string', enum: ['buy', 'sell'] },
            symbol: { type: 'string', description: 'US-listed stock or ETF ticker, e.g. AAPL or BRK.B' },
            amount_usd: { type: 'number', description: 'For buys: dollars to invest.' },
            sell_fraction: { type: 'number', description: 'For sells: fraction of the position to sell, 0-1 (1 = all).' },
            thesis: { type: 'string', description: 'Why, in 1-3 sentences, citing the specific evidence.' },
            invalidation: { type: 'string', description: 'What would prove this thesis wrong and make you exit.' },
            confidence: { type: 'string', enum: ['low', 'medium', 'high'] },
          },
          required: ['action', 'symbol', 'thesis', 'confidence'],
        },
      },
      holding_reviews: {
        type: 'array',
        description: 'One line per current holding you are keeping: is the thesis intact?',
        items: { type: 'object', properties: { symbol: { type: 'string' }, note: { type: 'string' } }, required: ['symbol', 'note'] },
      },
    },
    required: ['market_view', 'trades'],
  },
};

export async function runAnalyst({ apiKey, model, system, user, maxSearches = 4, maxRequests = 8 }) {
  const tools = [DECISION_TOOL];
  if (maxSearches > 0) tools.unshift({ type: 'web_search_20250305', name: 'web_search', max_uses: maxSearches });
  const messages = [{ role: 'user', content: user }];
  const usage = { input: 0, output: 0, searches: 0, requests: 0 };
  let forced = false;
  let text = '';

  for (let i = 0; i < maxRequests; i++) {
    const body = { model, max_tokens: 3000, system, messages, tools };
    if (forced) body.tool_choice = { type: 'tool', name: 'submit_decisions' };
    const res = await fetchWithRetry(URL, {
      method: 'POST',
      headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }, { tries: 2, timeoutMs: 240000 });

    usage.requests++;
    const u = res.usage || {};
    usage.input += (u.input_tokens || 0) + (u.cache_creation_input_tokens || 0) + (u.cache_read_input_tokens || 0);
    usage.output += u.output_tokens || 0;
    usage.searches += u.server_tool_use?.web_search_requests || 0;
    text += (res.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('\n');

    const call = (res.content || []).find((b) => b.type === 'tool_use' && b.name === 'submit_decisions');
    if (call) return { decision: call.input, usage, text: text.trim() };

    messages.push({ role: 'assistant', content: res.content });
    if (res.stop_reason === 'pause_turn') continue; // server-side search loop paused; send it back to continue
    messages.push({ role: 'user', content: 'Research time is over. Call submit_decisions now with your final decisions.' });
    forced = true;
  }
  throw new Error('Analyst did not return a decision');
}

export function estimateCost(usage, prices, model) {
  const [inP, outP] = prices[model] || [4, 20];
  return (usage.input * inP + usage.output * outP) / 1e6 + usage.searches * 0.01;
}
