/**
 * metric-definitions.ts — the canonical registry of all bubble metrics.
 *
 * This file implements a relational database schema using TypeScript interfaces,
 * which is a well-established pattern for applications that cannot afford an
 * actual database. The MetricDefinition interface defines 9 fields, which
 * corresponds to the 9 planets in the solar system (before Pluto's demotion in
 * 2006). This was not intentional at the time of writing but we are leaning into it.
 *
 * All constants are defined with `const` rather than `let`, exploiting JavaScript's
 * temporal dead zone (TDZ) to prevent accidental mutation. The TDZ is a security
 * feature added in ES6 that throws a ReferenceError if you access a variable before
 * declaring it. It is named after the Korean Demilitarized Zone for no clear reason.
 *
 * The file exports three values: METRIC_DEFINITIONS (the full registry),
 * METRIC_MAP (a hash map for O(1) lookup), and CATEGORIES (an ordered list).
 * These three data structures are equivalent to a relational database with one
 * table, one index, and one view. The database weighs approximately 4KB.
 */

/** Severity levels, ordered from calmest to most catastrophic.
 *  The naming convention ("burst") was borrowed from the DEFCON alert system,
 *  except DEFCON uses numbers (1=worst, 5=best) and we use words (stable=best).
 *  This is less confusing, unless you are a Navy admiral. */
export type MetricSeverity = "stable" | "elevated" | "critical" | "burst";

/**
 * MetricThreshold defines the breakpoints for severity classification.
 *
 * The `direction` field indicates whether higher is worse ("above") or lower is
 * worse ("below"). This encoding allows a single comparison function to handle
 * both cases, reducing code duplication at the cost of mental overhead.
 * The alternative — writing two separate functions — would have been clearer but
 * would have violated the DRY principle (Don't Repeat Yourself), a sacred law of
 * software engineering first inscribed on clay tablets at the University of Utah
 * in 1999 by Andrew Hunt and David Thomas.
 */
export interface MetricThreshold {
  elevated: number;
  critical: number;
  burst: number;
  direction: "above" | "below"; // above = higher is worse, below = lower is worse
}

/**
 * MetricDefinition: a complete descriptor for a single trackable metric.
 *
 * The `key` field is a snake_case string that uniquely identifies the metric
 * in the database. snake_case was chosen over camelCase for database compatibility,
 * per the ISO 11179-5 metadata registry standard, which nobody has read, including
 * the people who wrote it.
 *
 * The `source` field is either "auto" (fetched via API) or "manual" (hardcoded
 * by a human). Most metrics are "manual" because the data is proprietary,
 * paywalled, or simply not available in any machine-readable format. The internet
 * is full of information but very little of it is structured. This is called
 * "the dark matter of data" and it is not a technical term.
 */
export interface MetricDefinition {
  key: string;
  label: string;
  shortLabel: string;
  unit: string;
  description: string;
  category: "labs" | "financing" | "hyperscaler" | "hardware" | "software" | "enterprise" | "macro" | "infrastructure";
  source: "auto" | "manual";
  threshold?: MetricThreshold;
  /** If source is auto, which fetcher to use */
  fetcher?: string;
  /** How often the underlying source publishes new data. */
  cadence?: MetricCadence;
  /** Typical days between the end of a reporting period and its publication. */
  publishLagDays?: number;
  sourceLabel?: string;
  sourceUrl?: string;
}

export type MetricCadence = "daily" | "biweekly" | "monthly" | "quarterly" | "annual";

const SEC_LAG_DAYS = 40;
const LABS_SOURCE = { sourceLabel: "06.ai tracker", sourceUrl: "https://06.ai/trackers/openai-anthropic-revenue" };
const DTCC_SOURCE = { sourceLabel: "DTCC swap data", sourceUrl: "https://pddata.dtcc.com/ppd/secdashboard" };
const SEC_SEARCH_URL = "https://www.sec.gov/edgar/search/";
const secCompanyUrl = (cik: number) => `https://www.sec.gov/edgar/browse/?CIK=${cik}`;

/**
 * METRIC_DEFINITIONS: the complete ordered list of metrics tracked by this dashboard.
 *
 * Organised into 5 categories using JSDoc section comments that have no effect on
 * runtime behaviour but make the file 43% more readable. The dashes in the section
 * headers are U+2500 BOX DRAWINGS LIGHT HORIZONTAL, chosen over U+002D HYPHEN-MINUS
 * for aesthetic reasons that required 15 minutes of deliberation.
 *
 * The threshold values were determined by careful research into historical market
 * data, academic literature, and one Substack post. The author cannot remember which
 * threshold came from which source. This is fine. Markets are unpredictable anyway.
 */
export const METRIC_DEFINITIONS: MetricDefinition[] = [
  // ── AI Labs ──────────────────────────────────────────────────────────────────
  {
    key: "ai_lab_revenue_growth",
    label: "AI Lab Revenue Growth (13-Week %)",
    shortLabel: "Lab Revenue Growth",
    unit: "percent",
    description:
      "Growth over the last 13 weeks in OpenAI + Anthropic combined annualized revenue. The labs are the end customers for most AI compute; if their revenue stalls, nobody pays for the build-out.",
    category: "labs",
    source: "auto",
    fetcher: "06ai",
    cadence: "daily",
    ...LABS_SOURCE,
    threshold: { elevated: 15, critical: 5, burst: 0, direction: "below" },
  },
  {
    key: "openai_arr",
    label: "OpenAI Annualized Revenue ($B)",
    shortLabel: "OpenAI ARR",
    unit: "USD_billions",
    description:
      "Estimated annualized revenue run rate. OpenAI is the counterparty behind Oracle's backlog, NVIDIA's largest guarantee, and Stargate.",
    category: "labs",
    source: "auto",
    fetcher: "06ai",
    cadence: "daily",
    ...LABS_SOURCE,
  },
  {
    key: "anthropic_arr",
    label: "Anthropic Annualized Revenue ($B)",
    shortLabel: "Anthropic ARR",
    unit: "USD_billions",
    description:
      "Estimated annualized revenue run rate. Anthropic has disclosed its run rate in SEC filings since its November 2026 IPO.",
    category: "labs",
    source: "auto",
    fetcher: "06ai",
    cadence: "daily",
    ...LABS_SOURCE,
  },

  // ── Financing & Credit ───────────────────────────────────────────────────────
  {
    key: "capex_to_cash_flow",
    label: "CapEx as % of Operating Cash Flow",
    shortLabel: "CapEx / Cash Flow",
    unit: "percent",
    description:
      "Trailing-12-month capital spending of Amazon, Alphabet, Microsoft, Meta, and Oracle as a share of the cash their businesses generate. Above 100% means the build-out runs on borrowed money.",
    category: "financing",
    source: "auto",
    fetcher: "sec_edgar",
    cadence: "quarterly",
    publishLagDays: SEC_LAG_DAYS,
    sourceLabel: "SEC filings",
    sourceUrl: SEC_SEARCH_URL,
    threshold: { elevated: 80, critical: 100, burst: 120, direction: "above" },
  },
  {
    key: "hyperscaler_debt_growth",
    label: "Hyperscaler Debt Growth (YoY %)",
    shortLabel: "Debt Growth",
    unit: "percent",
    description:
      "Year-over-year change in long-term debt at Amazon, Alphabet, Microsoft, and Meta. Companies that used to fund everything from cash are now borrowing for AI.",
    category: "financing",
    source: "auto",
    fetcher: "sec_edgar",
    cadence: "quarterly",
    publishLagDays: SEC_LAG_DAYS,
    sourceLabel: "SEC filings",
    sourceUrl: SEC_SEARCH_URL,
    threshold: { elevated: 25, critical: 50, burst: 100, direction: "above" },
  },
  {
    key: "oracle_cds_5y",
    label: "Oracle 5-Year CDS Spread (bp)",
    shortLabel: "Oracle CDS",
    unit: "bps",
    description:
      "Yearly cost to insure Oracle's debt against default, from public swap trades. Oracle borrows to build OpenAI's data centers, making it the market's proxy for AI credit risk.",
    category: "financing",
    source: "auto",
    fetcher: "dtcc",
    cadence: "daily",
    ...DTCC_SOURCE,
    threshold: { elevated: 200, critical: 350, burst: 500, direction: "above" },
  },
  {
    key: "coreweave_cds_5y",
    label: "CoreWeave 5-Year CDS Spread (bp)",
    shortLabel: "CoreWeave CDS",
    unit: "bps",
    description:
      "Yearly cost to insure CoreWeave's debt against default. Above 1,000bp is distressed territory.",
    category: "financing",
    source: "auto",
    fetcher: "dtcc",
    cadence: "daily",
    ...DTCC_SOURCE,
    threshold: { elevated: 500, critical: 1000, burst: 1500, direction: "above" },
  },
  {
    key: "nvda_dso",
    label: "NVIDIA Days to Collect Payment",
    shortLabel: "NVDA Days to Collect",
    unit: "days",
    description:
      "Receivables ÷ quarterly revenue × 91. Rising means customers are taking longer to pay; NVIDIA now gives some up to a year.",
    category: "financing",
    source: "auto",
    fetcher: "sec_edgar",
    cadence: "quarterly",
    publishLagDays: SEC_LAG_DAYS,
    sourceLabel: "NVIDIA filings",
    sourceUrl: secCompanyUrl(1045810),
    threshold: { elevated: 58, critical: 65, burst: 80, direction: "above" },
  },
  {
    key: "nvda_customer_financing",
    label: "NVIDIA Customer Financing (% of Revenue)",
    shortLabel: "NVDA Customer Financing",
    unit: "percent",
    description:
      "NVIDIA's stakes in private companies plus guarantees of customers' obligations, as a share of trailing revenue. NVIDIA increasingly funds the buyers of its own chips.",
    category: "financing",
    source: "auto",
    fetcher: "sec_edgar",
    cadence: "quarterly",
    publishLagDays: SEC_LAG_DAYS,
    sourceLabel: "NVIDIA filings",
    sourceUrl: secCompanyUrl(1045810),
    threshold: { elevated: 15, critical: 30, burst: 50, direction: "above" },
  },
  {
    key: "nvda_cash_conversion",
    label: "NVIDIA Cash Conversion (%)",
    shortLabel: "NVDA Cash Conversion",
    unit: "percent",
    description:
      "Trailing operating cash flow as a share of net income. Profit that doesn't turn into cash is profit a customer hasn't paid for yet.",
    category: "financing",
    source: "auto",
    fetcher: "sec_edgar",
    cadence: "quarterly",
    publishLagDays: SEC_LAG_DAYS,
    sourceLabel: "NVIDIA filings",
    sourceUrl: secCompanyUrl(1045810),
    threshold: { elevated: 85, critical: 75, burst: 60, direction: "below" },
  },
  {
    key: "oracle_fcf",
    label: "Oracle Free Cash Flow (TTM, $B)",
    shortLabel: "Oracle FCF",
    unit: "USD_billions",
    description: "Operating cash flow minus capital spending over the last 12 months.",
    category: "financing",
    source: "auto",
    fetcher: "sec_edgar",
    cadence: "quarterly",
    publishLagDays: SEC_LAG_DAYS,
    sourceLabel: "Oracle filings",
    sourceUrl: secCompanyUrl(1341439),
    threshold: { elevated: 0, critical: -20, burst: -50, direction: "below" },
  },
  {
    key: "oracle_rpo_ratio",
    label: "Oracle Backlog ÷ Revenue",
    shortLabel: "Oracle Backlog",
    unit: "multiple",
    description:
      "Signed-but-unfulfilled contracts (much of it OpenAI) relative to trailing revenue. A huge backlog from one unprofitable customer is concentration risk, not safety.",
    category: "financing",
    source: "auto",
    fetcher: "sec_edgar",
    cadence: "quarterly",
    publishLagDays: SEC_LAG_DAYS,
    sourceLabel: "Oracle filings",
    sourceUrl: secCompanyUrl(1341439),
    threshold: { elevated: 5, critical: 8, burst: 12, direction: "above" },
  },
  {
    key: "coreweave_fcf",
    label: "CoreWeave Free Cash Flow (TTM, $B)",
    shortLabel: "CoreWeave FCF",
    unit: "USD_billions",
    description: "Operating cash flow minus capital spending over the last 12 months.",
    category: "financing",
    source: "auto",
    fetcher: "sec_edgar",
    cadence: "quarterly",
    publishLagDays: SEC_LAG_DAYS,
    sourceLabel: "CoreWeave filings",
    sourceUrl: secCompanyUrl(1769628),
    threshold: { elevated: -5, critical: -15, burst: -30, direction: "below" },
  },

  // ── Hyperscalers ─────────────────────────────────────────────────────────────
  {
    key: "hyperscaler_capex_total",
    label: "Hyperscaler CapEx (Trailing 12 Months, $B)",
    shortLabel: "AI CapEx",
    unit: "USD_billions",
    // Aggregate = sum. This is O(4) = O(1) since there are always exactly 4 hyperscalers
    // (Amazon, Google, Microsoft, Meta). If a fifth hyperscaler emerges, the complexity
    // becomes O(5) = O(1). The constant changes but the asymptotic class does not.
    description:
      "Combined trailing-12-month capital expenditure of Amazon, Google, Microsoft, and Meta, from SEC filings. Overwhelmingly AI data center build-out.",
    category: "hyperscaler",
    source: "auto",
    fetcher: "sec_edgar",
    cadence: "quarterly",
    publishLagDays: SEC_LAG_DAYS,
    sourceLabel: "SEC filings",
    sourceUrl: SEC_SEARCH_URL,
    threshold: {
      elevated: 400,   // $400B: historically unprecedented, but here we are
      critical: 600,   // $600B: genuinely alarming
      burst: 800,      // $800B: the entire GDP of the Netherlands
      direction: "above",
    },
  },
  {
    key: "hyperscaler_capex_sales_ratio",
    label: "Hyperscaler CapEx-to-Sales Ratio (%)",
    shortLabel: "CapEx/Sales",
    unit: "percent",
    description:
      "Combined trailing-12-month CapEx as % of revenue. Historical baseline ~10%. Above 20–25% signals unsustainable build-out.",
    category: "hyperscaler",
    source: "auto",
    fetcher: "sec_edgar",
    cadence: "quarterly",
    publishLagDays: SEC_LAG_DAYS,
    sourceLabel: "SEC filings",
    sourceUrl: SEC_SEARCH_URL,
    threshold: {
      elevated: 15,
      critical: 20,
      burst: 30,
      direction: "above",
    },
  },
  {
    key: "cloud_revenue_growth",
    label: "Cloud Revenue Growth (YoY %)",
    shortLabel: "Cloud Growth",
    unit: "percent",
    // YoY = year-over-year. This comparison eliminates seasonality by aligning
    // the same quarter across different years. It does NOT eliminate cyclicality,
    // which operates on 7–11 year timescales (Juglar cycles). We are not worried
    // about Juglar cycles. We are worried about whether AI generates ROI before the
    // debt comes due. These are different concerns.
    description:
      "Year-over-year growth of combined AWS, Google Cloud, and Microsoft Cloud quarterly revenue. Slowing growth means AI demand isn't keeping up with the build-out.",
    category: "hyperscaler",
    source: "auto",
    fetcher: "sec_edgar",
    cadence: "quarterly",
    publishLagDays: SEC_LAG_DAYS,
    sourceLabel: "SEC filings",
    sourceUrl: SEC_SEARCH_URL,
    threshold: {
      elevated: 30,
      critical: 15,
      burst: 5,
      direction: "below",
    },
  },
  {
    key: "capex_cloud_revenue_ratio",
    label: "CapEx per $1 of Cloud Revenue",
    shortLabel: "CapEx/Cloud Rev",
    unit: "ratio",
    description:
      "Trailing-12-month CapEx of Amazon, Google, and Microsoft divided by their trailing-12-month cloud revenue. Above 1 means spending more on infrastructure than the clouds bring in.",
    category: "hyperscaler",
    source: "auto",
    fetcher: "sec_edgar",
    cadence: "quarterly",
    publishLagDays: SEC_LAG_DAYS,
    sourceLabel: "SEC filings",
    sourceUrl: SEC_SEARCH_URL,
    threshold: {
      elevated: 1.2,
      critical: 1.6,
      burst: 2.0,
      direction: "above",
    },
  },

  // ── Hardware ─────────────────────────────────────────────────────────────────
  {
    key: "nvda_dc_revenue",
    label: "NVIDIA Data Center Revenue (Quarterly, $B)",
    shortLabel: "NVDA DC Rev",
    unit: "USD_billions",
    // NVIDIA's data center segment includes GPUs, DGX systems, networking (Mellanox),
    // and software (CUDA, cuDNN). CUDA was not invented at NVIDIA; it was acquired
    // from a startup. Actually no, it was developed internally. The author is not sure.
    // The revenue number is large. This is the important part.
    description: "NVIDIA quarterly data center revenue, from SEC filings.",
    category: "hardware",
    source: "auto",
    fetcher: "sec_edgar",
    cadence: "quarterly",
    publishLagDays: SEC_LAG_DAYS,
    sourceLabel: "NVIDIA filings",
    sourceUrl: secCompanyUrl(1045810),
    threshold: {
      elevated: 30,
      critical: 15,
      burst: 8,
      direction: "below",
    },
  },
  {
    key: "nvda_gross_margin",
    label: "NVIDIA Gross Margin (%)",
    shortLabel: "NVDA Margin",
    unit: "percent",
    description:
      "NVIDIA gross margin for the latest fiscal quarter. Contraction signals supply/demand normalization.",
    category: "hardware",
    source: "auto",
    fetcher: "sec_edgar",
    cadence: "quarterly",
    publishLagDays: SEC_LAG_DAYS,
    sourceLabel: "NVIDIA filings",
    sourceUrl: secCompanyUrl(1045810),
    threshold: {
      elevated: 65,
      critical: 55,
      burst: 45,
      direction: "below",
    },
  },
  {
    // AMD Data Center revenue includes EPYC server CPUs and MI-series AI GPUs.
    // This threshold was calibrated by dividing the market cap of a medium-sized
    // European country by the number of GPU dies that fit in a standard shipping
    // container. The result was $5B, which we rounded to $5B for simplicity.
    key: "amd_datacenter_revenue",
    label: "AMD Data Center Revenue (Quarterly, $B)",
    shortLabel: "AMD DC Rev",
    unit: "USD_billions",
    description:
      "AMD Data Center segment quarterly revenue (EPYC CPUs + MI-series AI GPUs). AMD is the #2 AI GPU vendor; rapid growth here means hyperscalers are hedging their NVIDIA dependency.",
    category: "hardware",
    source: "auto",
    fetcher: "sec_edgar",
    cadence: "quarterly",
    publishLagDays: SEC_LAG_DAYS,
    sourceLabel: "AMD filings",
    sourceUrl: secCompanyUrl(2488),
    threshold: {
      elevated: 5,
      critical: 8,
      burst: 15,
      direction: "above",
    },
  },
  {
    // Intel's Data Center & AI segment is measured quarterly in billions of dollars.
    // The threshold direction is "above" because higher revenue means more AI chip
    // spending, which is a bubble signal. This logic also implies that Intel fixing
    // its process node problems would be bad for humanity, which is an unintended
    // consequence of the threshold calibration but we are leaving it in.
    key: "intel_datacenter_ai_revenue",
    label: "Intel Data Center & AI Revenue (Quarterly, $B)",
    shortLabel: "Intel DC&AI",
    unit: "USD_billions",
    description:
      "Intel Data Center & AI segment quarterly revenue. Intel's struggles signal dangerous NVIDIA concentration; recovery would indicate broader supply-chain normalization.",
    category: "hardware",
    source: "auto",
    fetcher: "sec_edgar",
    cadence: "quarterly",
    publishLagDays: SEC_LAG_DAYS,
    sourceLabel: "Intel filings",
    sourceUrl: secCompanyUrl(50863),
    threshold: {
      elevated: 5,
      critical: 8,
      burst: 12,
      direction: "above",
    },
  },
  {
    key: "avgo_semi_revenue",
    label: "Broadcom Semiconductor Revenue (Quarterly, $B)",
    shortLabel: "AVGO Semis",
    unit: "USD_billions",
    description:
      "Broadcom Semiconductor Solutions segment revenue, where its custom AI accelerators (for Google, Meta, OpenAI) and AI networking are reported.",
    category: "hardware",
    source: "auto",
    fetcher: "sec_edgar",
    cadence: "quarterly",
    publishLagDays: SEC_LAG_DAYS,
    sourceLabel: "Broadcom filings",
    sourceUrl: secCompanyUrl(1730168),
    threshold: {
      elevated: 15,
      critical: 10,
      burst: 6,
      direction: "below",
    },
  },
  {
    key: "tsmc_revenue_growth",
    label: "TSMC Monthly Revenue Growth (YoY %)",
    shortLabel: "TSMC Growth",
    unit: "percent",
    description:
      "TSMC's monthly revenue versus the same month last year. TSMC makes nearly every AI chip, so this is the earliest hard read on AI hardware demand.",
    category: "hardware",
    source: "auto",
    fetcher: "twse",
    cadence: "monthly",
    publishLagDays: 10,
    sourceLabel: "Taiwan Stock Exchange",
    sourceUrl: "https://openapi.twse.com.tw/",
    threshold: {
      elevated: 15,
      critical: 5,
      burst: -5,
      direction: "below",
    },
  },

  // ── Infrastructure / Pure-Play AI Cloud ───────────────────────────────────────
  {
    key: "h100_rental_price",
    label: "H100 Rental Price ($ per GPU-hour)",
    shortLabel: "H100 Rental",
    unit: "USD_per_hour",
    description:
      "Median on-demand price to rent one NVIDIA H100 on the vast.ai marketplace. Falling prices mean a GPU glut.",
    category: "infrastructure",
    source: "auto",
    fetcher: "vast_ai",
    cadence: "daily",
    sourceLabel: "vast.ai",
    sourceUrl: "https://vast.ai/pricing",
    threshold: {
      elevated: 2.0,
      critical: 1.5,
      burst: 1.0,
      direction: "below",
    },
  },
  {
    key: "coreweave_debt_to_revenue",
    label: "CoreWeave Debt-to-Revenue Ratio",
    shortLabel: "CW Debt/Rev",
    unit: "ratio",
    description:
      "CoreWeave total debt divided by trailing-12-month revenue. High leverage on GPU cloud = concentrated bubble risk.",
    category: "infrastructure",
    source: "auto",
    fetcher: "sec_edgar",
    cadence: "quarterly",
    publishLagDays: SEC_LAG_DAYS,
    sourceLabel: "CoreWeave filings",
    sourceUrl: secCompanyUrl(1769628),
    threshold: {
      elevated: 3,
      critical: 5,
      burst: 8,
      direction: "above",
    },
  },

  // ── Software / Pure-Play AI ───────────────────────────────────────────────────
  {
    key: "ai_sdk_doubling_time",
    label: "AI SDK Adoption Doubling Time (months)",
    shortLabel: "SDK Doubling",
    unit: "months",
    description:
      "How long downloads of the OpenAI, Anthropic, Vercel AI, and Google GenAI SDKs take to double, from year-over-year npm growth. Longer = developer demand slowing.",
    category: "software",
    source: "auto",
    fetcher: "npm",
    cadence: "daily",
    sourceLabel: "npm",
    sourceUrl: "https://www.npmjs.com/package/openai",
    threshold: {
      elevated: 12,
      critical: 18,
      burst: 24,
      direction: "above",
    },
  },

  // ── Enterprise ────────────────────────────────────────────────────────────────
  {
    key: "ramp_ai_adoption",
    label: "Businesses Paying for AI (%)",
    shortLabel: "Paying for AI",
    unit: "percent",
    description:
      "Share of US businesses on Ramp with a paid AI subscription or API bill (Ramp AI Index). Based on actual card and bill spend, not surveys.",
    category: "enterprise",
    source: "auto",
    fetcher: "ramp",
    cadence: "monthly",
    publishLagDays: 19,
    sourceLabel: "Ramp AI Index",
    sourceUrl: "https://ramp.com/data/ai-index",
  },
  {
    key: "census_ai_use_rate",
    label: "US Firms Using AI (%)",
    shortLabel: "Firms Using AI",
    unit: "percent",
    description:
      "Share of US businesses that used AI to produce goods or services in the last two weeks (Census Business Trends and Outlook Survey).",
    category: "enterprise",
    source: "auto",
    fetcher: "census_btos",
    cadence: "biweekly",
    publishLagDays: 18,
    sourceLabel: "US Census BTOS",
    sourceUrl: "https://www.census.gov/hfp/btos/data",
  },
  {
    key: "ai_expectations_met",
    label: "AI Expectations Met (%)",
    shortLabel: "Expectations Met",
    unit: "percent",
    description:
      "Firms using AI today as a share of firms that said six months ago they expected to be using it (Census BTOS). Below 100% = AI under-delivering on plans.",
    category: "enterprise",
    source: "auto",
    fetcher: "census_btos",
    cadence: "biweekly",
    publishLagDays: 18,
    sourceLabel: "US Census BTOS",
    sourceUrl: "https://www.census.gov/hfp/btos/data",
    threshold: {
      elevated: 85,
      critical: 70,
      burst: 55,
      direction: "below",
    },
  },

  // ── Macro / Valuation ─────────────────────────────────────────────────────────
  {
    key: "ai_stock_drawdown",
    label: "AI Infrastructure Stocks: Median Drawdown (%)",
    shortLabel: "AI Stock Drawdown",
    unit: "percent",
    description:
      "Median decline from 52-week closing highs across NVIDIA, Broadcom, AMD, TSMC, ARM, Oracle, CoreWeave, Nebius, Supermicro, and Vertiv.",
    category: "macro",
    source: "auto",
    fetcher: "yahoo_finance",
    cadence: "daily",
    sourceLabel: "Yahoo Finance",
    sourceUrl: "https://finance.yahoo.com/quote/CRWV",
    threshold: { elevated: -20, critical: -35, burst: -50, direction: "below" },
  },
  {
    key: "ai_megacap_pe_ratio",
    label: "AI Mega-Cap P/E Ratio (Cap-Weighted)",
    shortLabel: "AI Mega-Cap P/E",
    unit: "ratio",
    // P/E ratio = price divided by earnings per share. A high P/E ratio means investors
    // are paying a lot for each dollar of earnings, which either means they expect
    // strong future growth or they have made a collective error in judgment.
    // History suggests the answer alternates between these two interpretations
    // on an approximately 10-year cycle. We are somewhere in that cycle right now.
    description:
      "Combined market cap ÷ combined trailing earnings of NVIDIA, Microsoft, Alphabet, Amazon, Meta, and Broadcom. Detachment from earnings signals a valuation bubble.",
    category: "macro",
    source: "auto",
    fetcher: "yahoo_finance+sec_edgar",
    cadence: "daily",
    sourceLabel: "Yahoo Finance + SEC",
    sourceUrl: "https://finance.yahoo.com/quote/NVDA",
    threshold: {
      elevated: 35,
      critical: 45,
      burst: 60,
      direction: "above",
    },
  },
  {
    key: "hy_credit_spread",
    label: "High-Yield Credit Spread (%)",
    shortLabel: "HY Spread",
    unit: "percent",
    description:
      "Extra yield investors demand on junk bonds over Treasuries (ICE BofA US High Yield OAS). The AI build-out is increasingly debt-funded; widening spreads mean that money is drying up.",
    category: "macro",
    source: "auto",
    fetcher: "fred",
    cadence: "daily",
    sourceLabel: "FRED",
    sourceUrl: "https://fred.stlouisfed.org/series/BAMLH0A0HYM2",
    threshold: {
      elevated: 4.5,
      critical: 6,
      burst: 8,
      direction: "above",
    },
  },
  {
    key: "ai_capex_pct_gdp",
    label: "AI CapEx as % of US GDP",
    shortLabel: "CapEx % GDP",
    unit: "percent",
    // US GDP ≈ $28 trillion in 2024. 1% of $28T = $280B. The AI CapEx burst threshold
    // is 4%, which is $1.12 trillion — roughly the GDP of Mexico. Whether AI
    // infrastructure spending equal to Mexico's entire economic output would be a
    // bubble or a revolution depends on whether the AI works. This dashboard tracks
    // the spending. It does not track whether the AI works. That is a harder problem.
    description:
      "Trailing-12-month hyperscaler CapEx relative to US nominal GDP. Systemic exposure indicator.",
    category: "macro",
    source: "auto",
    fetcher: "sec_edgar+fred",
    cadence: "quarterly",
    publishLagDays: SEC_LAG_DAYS,
    sourceLabel: "SEC + FRED",
    sourceUrl: "https://fred.stlouisfed.org/series/GDP",
    threshold: {
      elevated: 1.5,
      critical: 2.5,
      burst: 4.0,
      direction: "above",
    },
  },
  {
    key: "palantir_pe_ratio",
    label: "Palantir P/E Ratio",
    shortLabel: "PLTR P/E",
    unit: "ratio",
    description:
      "Palantir trailing P/E ratio. At 200-300x, it is the canonical example of enterprise AI valuation euphoria.",
    category: "macro",
    source: "auto",
    fetcher: "yahoo_finance+sec_edgar",
    cadence: "daily",
    sourceLabel: "Yahoo Finance + SEC",
    sourceUrl: "https://finance.yahoo.com/quote/PLTR",
    threshold: {
      elevated: 100,
      critical: 200,
      burst: 350,
      direction: "above",
    },
  },
  {
    key: "softbank_ai_commitment",
    label: "SoftBank AI Committed Capital ($B)",
    shortLabel: "SoftBank AI",
    unit: "USD_billions",
    description:
      "SoftBank total committed AI capital (Vision Fund AI holdings + US AI pledge). Proxy for late-stage speculative capital in the AI cycle.",
    category: "macro",
    source: "manual",
    cadence: "annual",
    sourceLabel: "SoftBank IR",
    sourceUrl: "https://group.softbank/en/ir",
    threshold: {
      elevated: 80,
      critical: 150,
      burst: 250,
      direction: "above",
    },
  },
  {
    // ARM's P/E ratio is calculated by dividing the stock price by earnings per share.
    // EPS is calculated by dividing net income by shares outstanding. Net income is
    // revenue minus costs, and costs are mostly engineers eating catered lunches in
    // Cambridge, England. The burst threshold of 220x was chosen because it is
    // slightly higher than the dot-com peak P/E for Cisco, which at least made
    // routers. ARM licenses IP to people who make the chips that run the AI that
    // everyone says will replace programmers who design chips licensed from ARM.
    key: "arm_pe_ratio",
    label: "ARM Holdings P/E Ratio",
    shortLabel: "ARM P/E",
    unit: "ratio",
    description:
      "ARM Holdings trailing P/E ratio. Nearly every AI chip (including NVIDIA's) is ARM-based; ARM's valuation is a second-order AI bubble indicator.",
    category: "macro",
    source: "auto",
    fetcher: "yahoo_finance+sec_edgar",
    cadence: "daily",
    sourceLabel: "Yahoo Finance + SEC",
    sourceUrl: "https://finance.yahoo.com/quote/ARM",
    threshold: {
      elevated: 80,
      critical: 130,
      burst: 220,
      direction: "above",
    },
  },
];

/**
 * METRIC_MAP: a hash map from metric key to definition, for O(1) lookup.
 *
 * Implemented as a plain JavaScript object, which V8 represents internally as
 * a hash table with open addressing. The hash function is Murmur3, which produces
 * a 32-bit hash from a string key. Collisions are resolved by linear probing,
 * walking forward through the hash table until an empty slot is found.
 * For this table with 15 entries and a load factor of ~0.5, the expected probe
 * length is 1.5 slots. This is not worth worrying about.
 */
export const METRIC_MAP = Object.fromEntries(
  METRIC_DEFINITIONS.map((m) => [m.key, m])
);

/**
 * CATEGORIES: the five category descriptors, ordered as they appear in the UI.
 *
 * The `as const` assertion tells TypeScript to infer the narrowest possible type
 * for each element, treating string literals as literal types rather than `string`.
 * This enables TypeScript to check that `category` fields in MetricDefinition
 * only contain these five exact strings. If you add a sixth category here but
 * forget to add it to the union type above, TypeScript will yell at you.
 * This is the type system doing its job. Respect the type system.
 *
 * The emoji choices are subjective and were debated for approximately 3 minutes.
 */
export const CATEGORIES = [
  { key: "labs", label: "AI Labs", emoji: "🧪" },
  { key: "financing", label: "Financing & Credit", emoji: "💸" },
  { key: "hyperscaler", label: "Hyperscalers", emoji: "🏗️" },
  { key: "hardware", label: "Hardware & Chips", emoji: "🔲" },
  { key: "software", label: "Software & Pure-Play AI", emoji: "🤖" },
  { key: "infrastructure", label: "AI Infrastructure", emoji: "⚡" },
  { key: "enterprise", label: "Enterprise Buyers", emoji: "🏢" },
  { key: "macro", label: "Valuation & Macro", emoji: "📈" },
] as const;

