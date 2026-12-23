import { describe, it, expect, vi } from "vitest";
import { METRIC_DEFINITIONS } from "@/config/metric-definitions";
import {
  AUTO_FETCHERS,
  doublingTimeMonths,
  fetchAiCapexPctGdp,
  fetchAiExpectationsMet,
  fetchAiMegacapPe,
  fetchAiLabRevenueGrowth,
  fetchAiSdkDoublingTime,
  fetchAiStockDrawdown,
  fetchAnthropicArr,
  fetchCapexToCashFlow,
  fetchCoreweaveCds,
  fetchCoreweaveFcf,
  fetchHyperscalerDebtGrowth,
  fetchNvdaCashConversion,
  fetchNvdaCustomerFinancing,
  fetchNvdaDso,
  fetchOracleCds,
  fetchOracleFcf,
  fetchOracleRpoRatio,
  fetchArmPe,
  fetchAutoMetrics,
  fetchCapexCloudRevenueRatio,
  fetchCensusAiUseRate,
  fetchCloudRevenueGrowth,
  fetchCoreweaveDebtToRevenue,
  fetchH100Price,
  fetchHyCreditSpread,
  fetchHyperscalerCapexSalesRatio,
  fetchHyperscalerCapexTotal,
  fetchNvdaDcRevenue,
  fetchNvdaGrossMargin,
  fetchPalantirPe,
  fetchRampAdoption,
  fetchTsmcRevenueGrowth,
  monthEnd,
  type FetchContext,
  type Ticker,
} from "@/lib/metrics/fetchers";
import type { BtosData } from "@/lib/metrics/sources/census";
import type { Observation } from "@/lib/metrics/sources/fred";
import type { CompanyFacts, DimensionalFact } from "@/lib/metrics/sources/sec";
import type { CdsTrade } from "@/lib/metrics/sources/dtcc";

vi.mock("@/lib/metrics/sources/market", () => ({
  fetchTsmcMonthlyRevenue: vi.fn(async () => ({ month: "2026-11", yoyPct: 63.528 })),
  fetchH100RentalPrice: vi.fn(async () => ({ median: 2.549, offers: 30 })),
  fetchRampAiIndex: vi.fn(async () => ({ month: "2026-11", pct: 57.8 })),
  // Twice as many downloads per day in 2026 as in 2025 → doubling time of 12 months.
  fetchNpmDailyDownloads: vi.fn(async (_pkg: string, start: string, end: string) => {
    const out = new Map<string, number>();
    for (let t = Date.parse(start); t <= Date.parse(end); t += 86_400_000) {
      const day = new Date(t).toISOString().slice(0, 10);
      out.set(day, day >= "2026-01-01" ? 200 : 100);
    }
    return out;
  }),
}));

const FY = { start: "2025-10-01", end: "2026-09-30" };
const Q = { start: "2026-07-01", end: "2026-09-30" };
const B = 1e9;

function company(o: {
  revenue: number;
  capex: number;
  eps: number;
  shares: number;
  revenueQ?: number;
  grossQ?: number;
  debt?: number;
  ocf?: number;
  netIncome?: number;
  receivables?: number;
  stakes?: number;
  guarantee?: number;
  rpo?: number;
  longTermDebt?: [number, number];
}): CompanyFacts {
  const revenue = [{ ...FY, val: o.revenue }];
  if (o.revenueQ !== undefined) revenue.push({ ...Q, val: o.revenueQ });
  const instant = (tag: string, val: number | undefined, end = FY.end) =>
    val === undefined ? {} : { [tag]: { units: { USD: [{ end, val }] } } };
  const duration = (tag: string, val: number | undefined) =>
    val === undefined ? {} : { [tag]: { units: { USD: [{ ...FY, val }] } } };
  return {
    facts: {
      "us-gaap": {
        ...duration("NetCashProvidedByUsedInOperatingActivities", o.ocf),
        ...duration("NetIncomeLoss", o.netIncome),
        ...instant("AccountsReceivableNetCurrent", o.receivables),
        ...instant("EquitySecuritiesWithoutReadilyDeterminableFairValueAmount", o.stakes),
        ...instant("GuaranteeObligationsMaximumExposure", o.guarantee, "2026-06-28"),
        ...instant("RevenueRemainingPerformanceObligation", o.rpo),
        ...(o.longTermDebt
          ? { LongTermDebt: { units: { USD: [{ end: "2025-09-30", val: o.longTermDebt[0] }, { end: FY.end, val: o.longTermDebt[1] }] } } }
          : {}),
        Revenues: { units: { USD: revenue } },
        PaymentsToAcquirePropertyPlantAndEquipment: { units: { USD: [{ ...FY, val: o.capex }] } },
        EarningsPerShareDiluted: { units: { "USD/shares": [{ ...FY, val: o.eps }] } },
        WeightedAverageNumberOfDilutedSharesOutstanding: { units: { shares: [{ ...Q, val: o.shares }] } },
        ...(o.grossQ !== undefined ? { GrossProfit: { units: { USD: [{ ...Q, val: o.grossQ }] } } } : {}),
        ...(o.debt !== undefined
          ? { DebtInstrumentCarryingAmount: { units: { USD: [{ end: FY.end, val: o.debt }] } } }
          : {}),
      },
    },
  };
}

const HYPERSCALER_DEBT: [number, number] = [100 * B, 150 * B];

const COMPANIES: Record<Ticker, CompanyFacts> = {
  AMZN: company({ revenue: 400 * B, capex: 100 * B, ocf: 200 * B, eps: 5, shares: 10, longTermDebt: HYPERSCALER_DEBT }),
  GOOGL: company({ revenue: 300 * B, capex: 80 * B, ocf: 160 * B, eps: 10, shares: 5, longTermDebt: HYPERSCALER_DEBT }),
  MSFT: company({ revenue: 200 * B, capex: 60 * B, ocf: 120 * B, eps: 10, shares: 5, longTermDebt: HYPERSCALER_DEBT }),
  META: company({ revenue: 100 * B, capex: 60 * B, ocf: 120 * B, eps: 25, shares: 2, longTermDebt: HYPERSCALER_DEBT }),
  NVDA: company({
    revenue: 360 * B, capex: 1 * B, eps: 4, shares: 10, revenueQ: 100 * B, grossQ: 75 * B,
    ocf: 270 * B, netIncome: 300 * B, receivables: 66 * B, stakes: 30 * B, guarantee: 6 * B,
  }),
  ORCL: company({ revenue: 50 * B, capex: 50 * B, ocf: 25 * B, eps: 5, shares: 3, rpo: 400 * B }),
  AVGO: company({ revenue: 100 * B, capex: 1 * B, eps: 2, shares: 10 }),
  PLTR: company({ revenue: 5 * B, capex: 0, eps: 1.5, shares: 2 }),
  ARM: company({ revenue: 4 * B, capex: 0, eps: -0.5, shares: 1 }),
  AMD: company({ revenue: 30 * B, capex: 1 * B, eps: 1, shares: 1 }),
  INTC: company({ revenue: 50 * B, capex: 1 * B, eps: 1, shares: 1 }),
  CRWV: company({ revenue: 10 * B, capex: 12 * B, ocf: 2 * B, eps: 1, shares: 1, debt: 40 * B }),
};

const QUARTERS: [string, string][] = [
  ["2024-10-01", "2024-12-31"],
  ["2025-01-01", "2025-03-31"],
  ["2025-04-01", "2025-06-30"],
  ["2025-07-01", "2025-09-30"],
  ["2025-10-01", "2025-12-31"],
  ["2026-01-01", "2026-03-31"],
  ["2026-04-01", "2026-06-30"],
  ["2026-07-01", "2026-09-30"],
];

/** Quarterly segment revenue: 10 per quarter through 2025, 15 per quarter in 2026 ($B). */
function segment(members: string[]): DimensionalFact[] {
  return QUARTERS.map(([start, end]) => ({
    tag: "Revenues",
    members,
    start,
    end,
    val: (end >= "2026" ? 15 : 10) * B,
    filed: "2026-11-01",
  }));
}

const FILINGS: Partial<Record<Ticker, DimensionalFact[]>> = {
  AMZN: segment(["amzn:AmazonWebServicesSegmentMember"]),
  GOOGL: segment(["goog:GoogleCloudMember"]),
  MSFT: segment(["msft:MicrosoftCloudMember"]),
  NVDA: [
    ...segment(["nvda:DataCenterMember"]),
    { tag: "Revenues", members: ["nvda:DataCenterMember", "country:US"], ...Q, val: 1 * B },
  ],
  AMD: segment(["us-gaap:OperatingSegmentsMember", "amd:DataCenterMember"]),
};

const FRED: Record<string, Observation[]> = {
  GDP: [{ date: "2026-07-01", value: 30_000 }],
  BAMLH0A0HYM2: Array.from({ length: 11 }, (_, i) => ({
    date: `2026-12-${String(10 + i).padStart(2, "0")}`,
    value: 3.5 + i * 0.07,
  })),
};

const BTOS: BtosData = {
  periods: [
    { id: "p1", refEnd: "2026-05-31", published: "2026-06-18" },
    { id: "p2", refEnd: "2026-11-29", published: "2026-12-17" },
  ],
  series: (question: RegExp) =>
    question.test("During the next six months, do you think this business will be using AI?")
      ? new Map([["p1", 30]])
      : new Map([["p1", 20], ["p2", 24]]),
};

const weekly = (start: string, weeks: number, value: (i: number) => number) =>
  Array.from({ length: weeks }, (_, i) => ({
    date: new Date(Date.parse(start) + i * 7 * 86_400_000).toISOString().slice(0, 10),
    usdBillions: value(i),
  }));

/** OpenAI flat at $50B; Anthropic $50B → $100B over 13 weeks: combined +50%. */
const LABS = {
  OpenAI: weekly("2026-09-21", 14, () => 50),
  Anthropic: weekly("2026-09-21", 14, (i) => 50 + (i * 50) / 13),
};

/** 55 weeks at $100, then 5 weeks at $60: a 40% drawdown. */
const CLOSES = weekly("2025-10-27", 60, (i) => (i < 55 ? 100 : 60)).map((p) => ({ date: p.date, close: p.usdBillions }));

const cds = (id: string, name: string, quotedSpread: number): CdsTrade => ({
  id, name, product: "NA/CDS Corp SN Sr", action: "NEWT", executed: "2026-12-21",
  maturity: "2031-12-20", notional: null, coupon: 0.01, quotedSpread, upfront: null,
});
const CDS_TRADES = [cds("1", "ORACLE CORPORATION", 0.03), cds("2", "Oracle Corporation", 0.04), cds("3", "ORACLE SYSTEMS CORP", 0.09)];

const PRICES: Record<string, number> = {
  NVDA: 100, MSFT: 400, GOOGL: 200, AMZN: 200, META: 500, AVGO: 100, PLTR: 150, ARM: 100,
};

function fakeContext(
  companies: Partial<Record<Ticker, CompanyFacts>> = COMPANIES,
  prices: Record<string, number> = PRICES,
  filings: Partial<Record<Ticker, DimensionalFact[]>> = FILINGS
): FetchContext {
  const memo = new Map<string, Promise<unknown>>();
  const fail = (what: string): never => {
    throw new Error(`no ${what}`);
  };
  return {
    once: <T,>(key: string, fn: () => Promise<T>) => {
      if (!memo.has(key)) memo.set(key, fn());
      return memo.get(key) as Promise<T>;
    },
    companyFacts: async (t) => companies[t] ?? fail(`facts for ${t}`),
    filingFacts: async (t) => filings[t] ?? fail(`filings for ${t}`),
    price: async (s) => prices[s] ?? fail(`price for ${s}`),
    fred: async (id) => FRED[id] ?? fail(`FRED ${id}`),
    btos: async () => BTOS,
    labRunRates: async () => LABS,
    weeklyCloses: async () => CLOSES,
    cdsTrades: async () => CDS_TRADES,
    today: () => "2026-12-23",
  };
}

describe("hyperscaler metrics", () => {
  it("sums trailing capex across the four hyperscalers", async () => {
    const m = await fetchHyperscalerCapexTotal(fakeContext());
    expect(m).toMatchObject({
      metric_key: "hyperscaler_capex_total",
      value: 300,
      unit: "USD_billions",
      source: "sec_edgar",
      as_of: "2026-09-30",
      history: [{ period: "2026-09-30", value: 300 }],
    });
  });

  it("computes combined capex / combined revenue", async () => {
    const m = await fetchHyperscalerCapexSalesRatio(fakeContext());
    expect(m.value).toBe(30);
  });

  it("computes capex as a share of GDP", async () => {
    const m = await fetchAiCapexPctGdp(fakeContext());
    expect(m.value).toBe(1);
  });

  it("fails when any hyperscaler is missing", async () => {
    const { META: _omit, ...rest } = COMPANIES;
    await expect(fetchHyperscalerCapexTotal(fakeContext(rest))).rejects.toThrow(/META/);
  });
});

describe("cloud metrics", () => {
  it("computes year-over-year growth of combined cloud revenue", async () => {
    const m = await fetchCloudRevenueGrowth(fakeContext());
    expect(m.value).toBe(50);
    expect(m.as_of).toBe("2026-09-30");
    expect(m.history?.map((p) => p.period)).toContain("2025-12-31");
  });

  it("divides TTM capex by TTM cloud revenue", async () => {
    // capex 100 + 80 + 60 = 240; cloud TTM 3 × (10 + 15 + 15 + 15) = 165
    const m = await fetchCapexCloudRevenueRatio(fakeContext());
    expect(m.value).toBeCloseTo(240 / 165, 2);
  });
});

describe("segment revenue", () => {
  it("returns the latest quarter and quarterly history, ignoring multi-dimension facts", async () => {
    const m = await fetchNvdaDcRevenue(fakeContext());
    expect(m.value).toBe(15);
    expect(m.history).toHaveLength(8);
  });

  it("explains which segment is missing", async () => {
    await expect(fetchNvdaDcRevenue(fakeContext(COMPANIES, PRICES, {}))).rejects.toThrow(/NVDA/);
  });

  it("computes CoreWeave debt over trailing revenue", async () => {
    const m = await fetchCoreweaveDebtToRevenue(fakeContext());
    expect(m.value).toBe(4);
  });
});

describe("fetchNvdaGrossMargin", () => {
  it("divides latest-quarter gross profit by revenue", async () => {
    const m = await fetchNvdaGrossMargin(fakeContext());
    expect(m).toMatchObject({ metric_key: "nvda_gross_margin", value: 75, as_of: "2026-09-30" });
  });
});

describe("P/E metrics", () => {
  it("computes Palantir P/E from price and trailing EPS", async () => {
    const m = await fetchPalantirPe(fakeContext());
    expect(m).toMatchObject({ metric_key: "palantir_pe_ratio", value: 100, as_of: "2026-12-23" });
  });

  it("rejects non-positive EPS", async () => {
    await expect(fetchArmPe(fakeContext())).rejects.toThrow(/P\/E undefined/);
  });

  it("computes cap-weighted mega-cap P/E as total market cap / total earnings", async () => {
    const m = await fetchAiMegacapPe(fakeContext());
    expect(m.value).toBeCloseTo(8000 / 260, 2);
  });
});

describe("market and survey metrics", () => {
  it("TSMC growth is dated at the end of the reported month", async () => {
    expect(await fetchTsmcRevenueGrowth()).toMatchObject({ value: 63.5, as_of: "2026-11-30" });
  });

  it("H100 price is today's median", async () => {
    expect(await fetchH100Price(fakeContext())).toMatchObject({ value: 2.55, as_of: "2026-12-23" });
  });

  it("Ramp adoption is dated at the end of the reported month", async () => {
    expect(await fetchRampAdoption()).toMatchObject({ value: 57.8, as_of: "2026-11-30" });
  });

  it("SDK doubling time reflects year-over-year download growth", async () => {
    const m = await fetchAiSdkDoublingTime(fakeContext());
    expect(m.value).toBe(12);
    expect(m.history!.length).toBeGreaterThan(10);
  });

  it("Census AI use rate is the latest survey estimate", async () => {
    const m = await fetchCensusAiUseRate(fakeContext());
    expect(m).toMatchObject({ value: 24, as_of: "2026-11-29" });
  });

  it("AI expectations met compares current use to expectations ~6 months earlier", async () => {
    const m = await fetchAiExpectationsMet(fakeContext());
    expect(m).toMatchObject({ value: 80, as_of: "2026-11-29" });
  });

  it("credit spread uses the latest observation and samples history", async () => {
    const m = await fetchHyCreditSpread(fakeContext());
    expect(m.value).toBe(4.2);
    expect(m.history!.at(-1)).toEqual({ period: "2026-12-20", value: 4.2 });
    expect(m.history!.length).toBeLessThan(FRED.BAMLH0A0HYM2.length);
  });
});

describe("burst-chain metrics", () => {
  it("combined lab revenue growth over 13 weeks", async () => {
    expect(await fetchAiLabRevenueGrowth(fakeContext())).toMatchObject({ value: 50, as_of: "2026-12-21" });
  });

  it("lab run rates come straight from the tracker", async () => {
    expect((await fetchAnthropicArr(fakeContext())).value).toBe(100);
  });

  it("CapEx / operating cash flow includes Oracle", async () => {
    // (300 + 50) / (600 + 25)
    expect((await fetchCapexToCashFlow(fakeContext())).value).toBe(56);
  });

  it("hyperscaler debt growth year over year", async () => {
    expect(await fetchHyperscalerDebtGrowth(fakeContext())).toMatchObject({ value: 50, as_of: "2026-09-30" });
  });

  it("NVIDIA days to collect: receivables ÷ quarterly revenue × 91", async () => {
    expect((await fetchNvdaDso(fakeContext())).value).toBe(60);
  });

  it("NVIDIA customer financing carries the last reported guarantee forward", async () => {
    // (30 stakes + 6 guarantees) / 360 revenue
    expect((await fetchNvdaCustomerFinancing(fakeContext())).value).toBe(10);
  });

  it("NVIDIA cash conversion: operating cash flow ÷ net income", async () => {
    expect((await fetchNvdaCashConversion(fakeContext())).value).toBe(90);
  });

  it("free cash flow and backlog ratios", async () => {
    expect((await fetchOracleFcf(fakeContext())).value).toBe(-25);
    expect((await fetchCoreweaveFcf(fakeContext())).value).toBe(-10);
    expect((await fetchOracleRpoRatio(fakeContext())).value).toBe(8);
  });

  it("Oracle CDS uses only Oracle Corporation trades", async () => {
    expect(await fetchOracleCds(fakeContext())).toMatchObject({ value: 350, unit: "bps", as_of: "2026-12-21" });
  });

  it("CDS fails clearly when there are no usable trades", async () => {
    await expect(fetchCoreweaveCds(fakeContext())).rejects.toThrow(/no usable CoreWeave/);
  });

  it("AI stock drawdown is the basket median, dated today", async () => {
    expect(await fetchAiStockDrawdown(fakeContext())).toMatchObject({ value: -40, as_of: "2026-12-23" });
  });
});

describe("helpers", () => {
  it.each([
    [200, 100, 12],
    [400, 100, 6],
    [100, 100, 120],
    [50, 100, 120],
  ])("doublingTimeMonths(%d, %d) = %d", (current, prior, expected) => {
    expect(doublingTimeMonths(current, prior)).toBeCloseTo(expected, 5);
  });

  it("doublingTimeMonths is undefined without year-ago data", () => {
    expect(doublingTimeMonths(100, 0)).toBeNull();
  });

  it("monthEnd handles month lengths", () => {
    expect(monthEnd("2026-02")).toBe("2026-02-28");
    expect(monthEnd("2026-12")).toBe("2026-12-31");
  });
});

describe("fetchAutoMetrics", () => {
  it("collects successes and reports failures without throwing", async () => {
    const { metrics, failures } = await fetchAutoMetrics(fakeContext());
    expect(failures.map((f) => f.metric_key).sort()).toEqual([
      "arm_pe_ratio",
      "avgo_semi_revenue",
      "coreweave_cds_5y",
      "intel_datacenter_ai_revenue",
    ]);
    expect(metrics).toHaveLength(Object.keys(AUTO_FETCHERS).length - 4);
  });

  it("returns only failures when every company source is down", async () => {
    const { failures } = await fetchAutoMetrics(fakeContext({}, {}, {}));
    expect(failures.length).toBeGreaterThan(10);
  });
});

describe("AUTO_FETCHERS registry", () => {
  it("has a fetcher for exactly the metrics marked source: auto", () => {
    const autoKeys = METRIC_DEFINITIONS.filter((d) => d.source === "auto").map((d) => d.key);
    expect(Object.keys(AUTO_FETCHERS).sort()).toEqual(autoKeys.sort());
  });

  it("each fetcher returns the unit its definition declares", async () => {
    const { metrics } = await fetchAutoMetrics(fakeContext());
    for (const m of metrics) {
      const def = METRIC_DEFINITIONS.find((d) => d.key === m.metric_key)!;
      expect(m.unit, m.metric_key).toBe(def.unit);
    }
  });
});
