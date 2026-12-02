// One interface over real data sources (default) or the offline mock (MOCK=1).
import * as alpaca from './alpaca.js';
import * as congress from './congress.js';
import * as sec from './sec13f.js';
import * as mock from './mock.js';
import { runAnalyst } from './anthropic.js';

export function makeProvider(now) {
  if (process.env.MOCK) {
    return {
      mock: true,
      getClock: async () => mock.getClock(now),
      getDailyBars: async (syms, start) => mock.getDailyBars(syms, start, now),
      getSnapshots: async (syms) => mock.getSnapshots(syms, now),
      getCorporateActions: async (syms, s, e) => mock.getCorporateActions(syms, s, e),
      congressTrades: async () => mock.congressTrades(now),
      congressMemberTrades: async (name) => mock.congressTrades(now).filter((t) => t.member.toLowerCase().includes(name.toLowerCase())),
      congressTopMembers: async (n) => mock.topMembers(n),
      latest13F: async () => mock.latestFiling(now),
      holdings13F: async (_cik, acc) => mock.holdings(acc),
      news: async (opts) => mock.news(now, opts),
      analyst: async (req) => mock.analyst(now, req),
    };
  }
  return {
    mock: false,
    getClock: alpaca.getClock,
    getDailyBars: alpaca.getDailyBars,
    getSnapshots: alpaca.getSnapshots,
    getCorporateActions: alpaca.getCorporateActions,
    congressTrades: () => congress.getRecentTrades({ limit: process.env.BARGO_API_KEY ? 250 : 100 }),
    congressMemberTrades: (name) => congress.getRecentTrades({ member: name, limit: 100 }),
    congressTopMembers: congress.getTopMembers,
    latest13F: sec.getLatestFilingInfo,
    holdings13F: sec.getHoldings,
    news: alpaca.getNews,
    analyst: runAnalyst,
  };
}
