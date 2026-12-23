# how-many-b-in-bubble

> A public dashboard tracking the structural health of the AI industry. One day it'll say it burst.

**Live at**: [the-ai-bubble-index.vercel.app](https://the-ai-bubble-index.vercel.app)

---

## What It Is

`how-many-b-in-bubble` monitors key indicators of the AI industry's speculative cycle:

- **Bubble Burst Score** — a 0–100 composite index (stable → elevated → critical → burst)
- **Key Metrics** — 36 tracked metrics across AI labs, financing & credit, hyperscalers, hardware, infrastructure, enterprise, and valuation, each with a history sparkline
- **Live News Ticker** — RSS-powered, keyword-filtered headlines from Reuters, TechCrunch, CNBC, and others

## Quick Start

```bash
cp .env.local.example .env.local
# fill in TURSO_DATABASE_URL, TURSO_AUTH_TOKEN, CRON_SECRET

npm run dev
```

## Database Setup (Turso)

1. [Create a Turso database](https://turso.tech)
2. Copy credentials to `.env.local`
3. Create or update the tables to match `src/lib/schema.ts`:
   ```bash
   npm run db:push
   ```

## How the Score Works

The Bubble Burst Score follows the chain a bust would travel. Each link scores 0–20 and the
total is rescaled to 0–100:

| Link | Indicator | Safe → Elevated → Critical → Burst |
|---|---|---|
| Labs can't pay | OpenAI + Anthropic annualized revenue, 13-week growth | 25% → 15% → 5% → 0% |
| Cash burn | Amazon, Alphabet, Microsoft, Meta, Oracle CapEx ÷ operating cash flow | 60% → 80% → 100% → 120% |
| Borrowed build-out | Hyperscaler long-term debt, year over year | 10% → 25% → 50% → 100% |
| Lenders balk | Oracle 5-year CDS spread | 100 → 200 → 350 → 500 bp |
| Vendor financing | NVIDIA days to collect payment | 50 → 58 → 65 → 80 days |
| Market verdict | Median drawdown of AI infrastructure stocks from 52-week closing highs | −10% → −20% → −35% → −50% |

CDS spreads are derived from public trade reports: most trades are quoted as a fixed coupon plus
an upfront payment, which is converted to a par spread with a flat-hazard approximation (4% rates,
40% recovery). Days need at least two usable trades, and the reported value is a 3-day median.

## Updating Metrics

All metrics except SoftBank's AI commitment refresh automatically once a day (08:00 UTC)
via the `/api/cron/metrics` job, which also recomputes the Bubble Burst Score and refreshes
the page. No API keys are required.

| Source | Metrics | Publishes |
|---|---|---|
| SEC EDGAR (company facts + 10-Q/10-K segment data) | CapEx ÷ operating cash flow, hyperscaler debt growth, NVIDIA days to collect / customer financing / cash conversion, Oracle and CoreWeave free cash flow, Oracle backlog ÷ revenue, hyperscaler CapEx, CapEx/Sales, cloud revenue growth, CapEx per cloud dollar, NVIDIA/AMD/Intel data center revenue, Broadcom semiconductor revenue, NVIDIA margin, CoreWeave debt/revenue | Quarterly |
| DTCC public swap data (SEC Regulation SBSR) | Oracle and CoreWeave 5-year CDS spreads | Daily |
| 06.ai tracker | OpenAI and Anthropic annualized revenue, combined 13-week growth | Daily (estimates) |
| Yahoo Finance | Median drawdown of 10 AI infrastructure stocks | Daily |
| Taiwan Stock Exchange open API | TSMC monthly revenue growth | Monthly |
| Ramp AI Index | Share of businesses paying for AI | Monthly |
| US Census Business Trends and Outlook Survey | Firms using AI, AI expectations met | Every 2 weeks |
| FRED | High-yield credit spread (daily), US GDP | Daily / quarterly |
| Yahoo Finance + SEC | AI mega-cap, Palantir, and ARM P/E | Daily |
| vast.ai | H100 rental price | Daily |
| npm | AI SDK download doubling time | Daily |

Each fetch also stores the source's own history (e.g. the last ~8 quarters from filings) in
`metric_history`, which drives the card sparklines and the score drill-down charts.

SoftBank's commitment is maintained by hand in `src/config/manual-metrics.json` (which also
holds fallback values for every metric). Include source citations in your commit message.
Cards show a **Stale** badge when a manual value's reporting period is more than 120 days
old, or when an automatic metric hasn't refreshed in 2 days.

## Deployment (Vercel)

1. Push to GitHub, create a release — CI deploys automatically on `release: published`
2. Set environment variables: `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `CRON_SECRET`
   - Optional: `SEC_USER_AGENT` (SEC asks for contact info, e.g. `"how-many-b-in-bubble you@example.com"`), `FRED_API_KEY`
3. The daily cron job (`vercel.json`) runs automatically

## Tech Stack

Next.js 16 · React 19 · Tailwind CSS v4 · Turso · Drizzle ORM · Vercel Crons · Recharts · Vitest

---

See [DEVELOPMENT.md](./DEVELOPMENT.md) for the full technical specification.
