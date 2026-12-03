# Strategy Arena

An educational simulator where **ten investing personalities** each get **$1,000 every two weeks** and trade on **real market data**. They all start on the same day with $0, so the comparison is fair. Past price history is used only to help them decide what to do today.

It runs by itself on GitHub's servers (free). You open a dashboard on your phone or laptop whenever you want to see how they're doing.

| Bot | Personality | What it teaches |
|---|---|---|
| **The Index Fund** | Buys SPY (the whole S&P 500) with every deposit. Never sells. | The benchmark. Everyone else is trying to beat this. |
| **The Bookworm** | "Read every investing book": 80% low-cost index core (Bogle) + 20% quality companies bought only at a 12%+ discount (Graham/Buffett). Rebalances with new money, almost never sells. | What the classic books agree on. |
| **Day Trader Dan** | Checks every ~15 min. Buys intraday momentum with a +3% take-profit and −1.5% stop-loss. Never holds overnight. | Trading costs and churn. |
| **The Capitol Copycat** | Mirrors disclosed trades by Nancy Pelosi + the most active congressional traders. | Copy-trading with a 45-day disclosure lag. |
| **The Tech Maximalist** | Only tech. Buys the top 5 by 3-month momentum. | Concentration risk. |
| **The Buffett Shadow** | Copies Berkshire Hathaway's latest 13F filing weights. | Copying a great investor, months late. |
| **The Dart-Throwing Monkey** | 5 random S&P 500 stocks per deposit. | Skill vs. luck. |
| **Emotional Emma** | Chases hype, sells winners early, panic-sells dips, buys back higher. | Behavioral finance mistakes. |
| **The AI Analyst** | Once a day, Claude reads the headlines, runs a few web searches, reviews each holding against the thesis it wrote when it bought it, and submits trades with a written thesis and invalidation. | Can reasoning about public news beat the index, after its API costs? |
| **The MVP** | Best of all worlds: 60% low-cost index core (VTI/VXUS) + 40% satellite run by Claude, which sees every signal the other bots use (news, web search, congressional trades, Berkshire's 13F, momentum, quality discounts, 200-day trend). Discipline rules: max 10 positions, 10% per stock, no selling within 7 days unless down 15%. | Does combining everything beat the plain index? |

The dashboard shows, for each bot: portfolio value, all-time and last-2-weeks winnings or losses, today's change, cash, every holding, every trade with the bot's reason for it, and its "notes" (what it's thinking). It refreshes itself every minute.

---

## Setup (about 15 minutes, all free)

### 1. Get your Alpaca API keys (required, free)
Alpaca provides the stock prices. You don't need to fund anything; a paper-trading account is enough.

1. Go to **https://alpaca.markets** → **Sign Up** (email + password).
2. In the dashboard, make sure you're on your **Paper** account (top-left account switcher).
3. On the right side of the Home page, find **API Keys** → **Generate New Keys**.
4. Copy the **Key** and the **Secret**. *The secret is only shown once*, so save it somewhere safe.

The free "Basic" market-data plan is what this project uses: real-time prices from the IEX exchange plus full price history.

### 2. Get a Bargo API key (optional, recommended, free)
Bargo provides congressional trade disclosures. It works without a key, but keyless access is limited **per IP address**, and GitHub's servers share IPs with many other users. A free key avoids that.

1. Go to **https://www.bargo.ai/free-apis/dash** and sign up.
2. Copy your API key.

### 2b. Get an Anthropic API key (for the AI Analyst, paid but cheap)
The AI Analyst calls Claude through the Anthropic API, which is pay-as-you-go (separate from a Claude.ai subscription).

1. Go to **https://console.anthropic.com** and sign up.
2. **Settings → Billing**: add a small amount of credit (e.g. $10).
3. **Settings → API Keys → Create Key**, and copy it.
4. Optional but smart: set a monthly spend limit in the console as a second safety net.

The AI Analyst and the MVP each call Claude once per trading day. Defaults are tuned for about **$5/month for both combined**: `claude-sonnet-5-5`, 2 web searches/day, short answers, and a hard cap of $2.50/month per bot (`analyst.monthlyBudgetUsd`, `mvp.monthlyBudgetUsd`). If a bot spends faster than the month's pace, it skips web searches that day; if it hits the cap, it holds until next month. For a smarter but pricier setup, set `model` to `claude-opus-5-5` (about 2x the cost); for pennies, `claude-haiku-5-5`. Without a key, the Analyst holds its deposits in cash and the MVP runs only its index core.

### 3. Put the project on GitHub
1. Create a GitHub account if you don't have one: https://github.com/signup
2. Create a **new public repository** (e.g. `strategy-arena`). Public is needed for free GitHub Pages and unlimited free Actions minutes. Your keys stay private (they're stored as secrets, never in the code).
3. Upload this folder's contents. Easiest from VS Code:
   ```bash
   cd strategy-arena
   git init && git add . && git commit -m "Strategy Arena"
   git branch -M main
   git remote add origin https://github.com/YOUR-USERNAME/strategy-arena.git
   git push -u origin main
   ```

### 4. Add your keys as secrets
In your repo: **Settings → Secrets and variables → Actions → New repository secret**. Add:

| Name | Value |
|---|---|
| `APCA_API_KEY_ID` | your Alpaca key |
| `APCA_API_SECRET_KEY` | your Alpaca secret |
| `BARGO_API_KEY` | your Bargo key (optional) |
| `ANTHROPIC_API_KEY` | your Anthropic key (for the AI Analyst) |
| `SEC_USER_AGENT` | `Strategy Arena your-email@example.com` (the SEC asks automated tools to identify themselves) |

### 5. Turn on the dashboard
**Settings → Pages → Build and deployment**: Source = **Deploy from a branch**, Branch = **main**, folder = **/docs** → Save.
Your dashboard will be at `https://YOUR-USERNAME.github.io/strategy-arena/`.

### 6. Start it
**Actions** tab → if prompted, click **"I understand my workflows, go ahead and enable them"** → choose **Trade** → **Run workflow**.
The first run creates the bots, gives each its first $1,000, and sets today as Day 1. From then on it runs on its own:

- every 15 minutes while the US market is open (Mon–Fri), and
- once every evening (handles weekend deposits and end-of-day snapshots).

Each run saves results to `docs/data/state.json`, which the dashboard reads. Bots only *trade* while the market is open (9:30–4:00 ET); outside those hours they just wait.

### 7. Make the timing reliable (recommended)
GitHub's built-in scheduler is "best effort": on brand-new repos it can be hours late or not fire at all. A free outside timer that pokes GitHub every 15 minutes fixes this. The built-in schedule stays on as a backup.

1. **Create a token:** GitHub → your profile picture → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**. Name it `arena-timer`, pick the longest expiration offered, set **Repository access: Only select repositories → Strategy-arena**, and under **Repository permissions** set **Actions: Read and write**. Copy the token.
2. **Create the timer:** sign up at **https://cron-job.org** (free) → **Create cronjob**:
   - URL: `https://api.github.com/repos/YOUR-USERNAME/Strategy-arena/actions/workflows/trade.yml/dispatches`
   - Schedule: **every 15 minutes**
   - Advanced → Request method: **POST**; Headers: `Authorization: Bearer YOUR_TOKEN`, `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2022-11-28`; Request body: `{"ref":"main"}`
3. Click **Test run**. A new "Trade" run should appear in your Actions tab within a few seconds (cron-job.org shows status 204, which means success).

Off-hours runs finish in seconds without changing anything, so running every 15 minutes around the clock is fine.

---

## Working on it in VS Code

Requires Node.js 20.6 or newer. No `npm install` needed: there are no dependencies.

```bash
npm run demo        # preview the dashboard with FAKE data at http://localhost:8080 (no keys needed)
npm run simulate    # fast-forward 90 fake days and run accounting checks
npm run test-keys   # check your real keys work (copy .env.example to .env first)
npm run serve       # view the real dashboard data locally
```

### Project layout
```
config.json               deposit amount/schedule, slippage, who the Copycat follows
engine/run.js             one "tick": deposits → splits/dividends → prices → bots decide → save
engine/profiles/*.js      one file per bot; each has a run(ctx) function with its rules
engine/lib/               portfolio accounting, Alpaca / Bargo / SEC clients, mock market
docs/                     the dashboard (static HTML/JS/CSS served by GitHub Pages)
.github/workflows/        the schedule that runs everything
scripts/                  demo, simulator, accounting checks, key tester
```

### Adding your own bot
Copy `engine/profiles/index-fund.js`, change the `id`, name, and `run(ctx)` logic, then add it to the `PROFILES` list in `engine/run.js`. Useful things inside `run(ctx)`:
`ctx.price(sym)`, `ctx.snap(sym)` (open/high/low/VWAP/prev close), `ctx.ret(sym, days)`, `ctx.high(sym, days)`, `ctx.pf.buy(sym, dollars, price, reason)`, `ctx.pf.sell(sym, shares | 'all', price, reason)`, `ctx.once(key)` (true once per day), `ctx.note(text)`, `ctx.mem` (the bot's saved memory).
A bot added mid-race receives all the deposits it missed at once, as cash, so reset the race (below) if you want a perfectly fair comparison.

### Data for reviews
- `docs/data/state.json`: current portfolios, daily value history, risk stats (time-weighted return, max drawdown, volatility, trading costs), 45 days of daily holdings, SPY's daily close, recent trades and AI journals.
- `docs/data/archive/YYYY-MM.json`: the permanent record for each month: every trade with its reason, every AI journal entry (market view, decisions, skipped trades, tokens and cost), and each bot's holdings at month end.

### Resetting the race
Delete `docs/data/state.json` and push. The next run starts a new Day 1.

---

## How "fair" is it? Honest limitations

- **Real prices, simulated fills.** Trades fill at the latest real price plus a 0.05% slippage cost. Real orders can fill worse, especially for the day trader.
- **Fractional shares** are allowed (like most modern brokers), so $1,000 always fully invests.
- **Splits and dividends** are applied from Alpaca's corporate-actions data. Dividends are credited as cash on the ex-date.
- **Taxes are ignored.** In reality the Day Trader and Emotional Emma would also owe short-term capital gains tax on profitable trades, and the buy-and-hold bots would owe almost nothing.
- **The Day Trader checks every ~15 minutes**, and GitHub's schedule can be delayed a few minutes under load. Real day traders react in seconds. It also ignores the pattern-day-trader rule.
- **Congress data** comes from STOCK Act filings, which can be up to 45 days late. Nancy Pelosi only trades a few times a year, so the Copycat also follows the most active traders. Rows without a plain stock ticker (options, funds, bonds) are skipped.
- **The AI Analyst** can only use information available today (its training data ends before the race, and it gets live news and search results), so there's no look-ahead. Its daily API cost is shown on its tab but isn't deducted from its portfolio. Headlines and web pages are treated as untrusted text, and the engine enforces every rule no matter what the model says.
- **The 13F** shows Berkshire's US stock holdings only, as of the end of the previous quarter.
- **Results over weeks are mostly noise.** It takes years before differences between strategies become meaningful. That's a lesson too.

## Troubleshooting
- **Dashboard says "No data yet"**: run the **Trade** workflow once from the Actions tab, then wait ~1 minute for Pages to update.
- **A bot shows a "Last error" banner**: the other bots keep working; the failed one retries on later runs. Check the Actions log for details.
- **Workflow fails with "Missing APCA_API_KEY_ID"**: the secret names must match exactly.
- **Scheduled runs stopped**: GitHub pauses schedules in repos with no activity for 60 days. The bot's own commits count as activity, but if it was paused, re-enable it under Actions.

## Data credits
Prices, splits & dividends: [Alpaca](https://alpaca.markets). Congressional trades: [Bargo](https://www.bargo.ai/free-apis/congress) (credit link required on the dashboard; raw records are not redistributed). 13F filings: [SEC EDGAR](https://www.sec.gov/edgar). CUSIP→ticker: [OpenFIGI](https://www.openfigi.com). S&P 500 list: [datasets/s-and-p-500-companies](https://github.com/datasets/s-and-p-500-companies).

*Educational project. Not investment advice.*
