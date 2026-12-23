import { describe, it, expect, vi, afterEach } from "vitest";
import {
  dailyFiveYearSpreads,
  isFiveYear,
  parseCdsTrades,
  parseCsv,
  recentWeekdays,
  spreadFromUpfront,
  tradeSpread,
  type CdsTrade,
} from "@/lib/metrics/sources/dtcc";
import { parseLabRunRates } from "@/lib/metrics/sources/labs";
import { drawdownSeries, fetchWeeklyCloses } from "@/lib/metrics/sources/yahoo";
import { growthSeries, valueAsOf, alignSeries } from "@/lib/metrics/sources/sec";

afterEach(() => vi.unstubAllGlobals());

const trade = (o: Partial<CdsTrade>): CdsTrade => ({
  id: "1",
  name: "ORACLE CORPORATION",
  product: "NA/CDS Corp SN Sr",
  action: "NEWT",
  executed: "2026-12-21",
  maturity: "2031-12-20",
  notional: 3_000_000,
  coupon: 0.01,
  quotedSpread: null,
  upfront: null,
  ...o,
});

describe("parseCsv", () => {
  it("handles quoted commas, escaped quotes, and CRLF", () => {
    expect(parseCsv('a,b\r\n"5,000,000+","say ""hi"""\r\n1,2')).toEqual([
      ["a", "b"],
      ["5,000,000+", 'say "hi"'],
      ["1", "2"],
    ]);
  });
});

describe("parseCdsTrades", () => {
  const header =
    '"Dissemination Identifier","Action type","Execution Timestamp","Expiration Date","Notional amount-Leg 1","Fixed rate-Leg 1","Spread-Leg 1","Other payment amount","Other payment type","Underlying Asset Name","UPI FISN"';

  it("reads the fields needed to price a trade", () => {
    const csv = `${header}\n"9","NEWT","2026-12-21T16:05:32Z","2031-12-20","3,000,000","0.01","","286037.44","UFRO","ORACLE CORPORATION","NA/CDS Corp SN Sr"`;
    expect(parseCdsTrades(csv)).toEqual([
      trade({ id: "9", upfront: 286037.44 }),
    ]);
  });

  it("treats capped notionals and multi-value payments as unknown", () => {
    const csv = `${header}\n"9","NEWT","2026-12-21T16:05:32Z","2031-12-20","5,000,000+","0.05","","1;2","UFRO;UWIN","COREWEAVE;INC.","NA/CDS Corp SN Sr"`;
    const [t] = parseCdsTrades(csv);
    expect(t.notional).toBeNull();
    expect(t.upfront).toBeNull();
  });

  it("rejects an unexpected layout", () => {
    expect(() => parseCdsTrades("a,b\n1,2")).toThrow(/column layout/);
  });
});

describe("CDS pricing", () => {
  // Oracle's 5-year CDS was reported at 345–349bp on Dec 21, 2026.
  const nearMarket = (bps: number) => {
    expect(bps).toBeGreaterThan(330);
    expect(bps).toBeLessThan(370);
  };

  it("converts an Oracle upfront quote to within ~25bp of the reported spread", () => {
    nearMarket(spreadFromUpfront(286037.44 / 3_000_000, 0.01, 4.99) * 10_000);
  });

  it("an upfront of zero means the spread equals the coupon", () => {
    expect(spreadFromUpfront(0, 0.05, 5)).toBeCloseTo(0.05, 10);
  });

  it("prefers a quoted spread", () => {
    expect(tradeSpread(trade({ quotedSpread: 0.0375 }))).toBe(0.0375);
  });

  it("ignores implausible quoted spreads and falls back to the upfront", () => {
    nearMarket(tradeSpread(trade({ quotedSpread: 0.0002, upfront: 286037.44 }))! * 10_000);
  });

  it("can't price a capped-notional upfront trade", () => {
    expect(tradeSpread(trade({ notional: null, upfront: 579004 }))).toBeNull();
  });

  it("identifies the 5-year contract", () => {
    expect(isFiveYear(trade({}))).toBe(true);
    expect(isFiveYear(trade({ maturity: "2027-12-20" }))).toBe(false);
  });
});

describe("dailyFiveYearSpreads", () => {
  const oracle = /^oracle\s+(corporation|corp\.?|cop)\b/i;

  it("takes the median of new, senior, 5-year trades on the matching entity", () => {
    const trades = [
      trade({ id: "1", quotedSpread: 0.03 }),
      trade({ id: "2", quotedSpread: 0.04 }),
      trade({ id: "3", quotedSpread: 0.05 }),
      trade({ id: "3", quotedSpread: 0.05 }),
      trade({ id: "4", quotedSpread: 0.5, action: "TERM" }),
      trade({ id: "5", quotedSpread: 0.5, product: "NA/CDS Corp SN" }),
      trade({ id: "6", quotedSpread: 0.5, name: "ORACLE SYSTEMS CORP" }),
      trade({ id: "7", quotedSpread: 0.5, maturity: "2027-12-20" }),
    ];
    expect(dailyFiveYearSpreads(trades, oracle)).toEqual([{ date: "2026-12-21", bps: 400, trades: 3 }]);
  });

  it("skips days with too few trades and smooths over recent days", () => {
    const trades = [
      trade({ id: "1", executed: "2026-12-15", maturity: "2031-12-20", quotedSpread: 0.03 }),
      trade({ id: "2", executed: "2026-12-15", maturity: "2031-12-20", quotedSpread: 0.03 }),
      trade({ id: "3", executed: "2026-12-16", maturity: "2031-12-20", quotedSpread: 0.035 }),
      trade({ id: "4", executed: "2026-12-16", maturity: "2031-12-20", quotedSpread: 0.035 }),
      trade({ id: "5", executed: "2026-12-17", maturity: "2031-12-20", quotedSpread: 0.015 }),
      trade({ id: "6", executed: "2026-12-17", maturity: "2031-12-20", quotedSpread: 0.015 }),
      trade({ id: "7", executed: "2026-12-18", maturity: "2031-12-20", quotedSpread: 0.09 }),
    ];
    expect(dailyFiveYearSpreads(trades, oracle).map((d) => [d.date, Math.round(d.bps)])).toEqual([
      ["2026-12-15", 300],
      ["2026-12-16", 325],
      ["2026-12-17", 300],
    ]);
  });
});

describe("recentWeekdays", () => {
  it("skips weekends", () => {
    expect(recentWeekdays("2026-12-21", 3)).toEqual(["2026-12-18", "2026-12-21"]);
  });
});

describe("parseLabRunRates", () => {
  const csv = `date,lab,type,run_rate_usd_b,low_80,high_80
2026-12-14,Anthropic,estimate,103.3,,
2026-12-14,OpenAI,estimate,51.6,,
2026-12-21,OpenAI,estimate,51.8,,
2026-12-21,Anthropic,estimate,107.7,,
2026-12-31,OpenAI,forecast,53,47,61
2027-01-31,Anthropic,estimate,125,,`;

  it("keeps estimates up to today, sorted", () => {
    expect(parseLabRunRates(csv, "2026-12-23")).toEqual({
      OpenAI: [{ date: "2026-12-14", usdBillions: 51.6 }, { date: "2026-12-21", usdBillions: 51.8 }],
      Anthropic: [{ date: "2026-12-14", usdBillions: 103.3 }, { date: "2026-12-21", usdBillions: 107.7 }],
    });
  });

  it("fails when a lab is missing", () => {
    expect(() => parseLabRunRates("date,lab,type,run_rate_usd_b\n2026-12-14,OpenAI,estimate,51", "2026-12-23")).toThrow(/Anthropic/);
  });
});

describe("Yahoo weekly closes and drawdown", () => {
  it("appends the latest price as the final point", async () => {
    const stamps = Array.from({ length: 12 }, (_, i) => Date.UTC(2026, 9, 5 + i * 7) / 1000);
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => ({
        chart: {
          result: [{
            timestamp: stamps,
            indicators: { quote: [{ close: stamps.map((_, i) => (i === 3 ? null : 100 + i)) }] },
            meta: { regularMarketPrice: 90, regularMarketTime: Date.UTC(2026, 11, 23) / 1000 },
          }],
        },
      }),
    }) as Response));
    const points = await fetchWeeklyCloses("CRWV");
    expect(points).toHaveLength(12);
    expect(points.at(-1)).toEqual({ date: "2026-12-23", close: 90 });
  });

  it("measures each point against the prior 52-week closing high", () => {
    const points = Array.from({ length: 60 }, (_, i) => ({
      date: new Date(Date.UTC(2025, 9, 27) + i * 7 * 86_400_000).toISOString().slice(0, 10),
      close: i < 55 ? 100 : 60,
    }));
    const dd = drawdownSeries(points);
    expect(dd[0].date > points[0].date).toBe(true);
    expect(dd.at(-1)!.pct).toBeCloseTo(-40, 5);
  });
});

describe("series helpers", () => {
  const p = (end: string, value: number) => ({ end, value });

  it("growthSeries compares with the nearest point the given days earlier", () => {
    expect(growthSeries([p("2026-09-21", 100), p("2026-09-28", 110), p("2026-12-21", 150)], 91, 5)).toEqual([
      p("2026-12-21", 50),
    ]);
  });

  it("valueAsOf returns the latest point within the allowed lag", () => {
    const s = [p("2026-05-31", 1), p("2026-08-31", 2), p("2026-11-30", 3)];
    expect(valueAsOf(s, "2026-09-30", 100)).toEqual(p("2026-08-31", 2));
    expect(valueAsOf(s, "2026-01-31", 30)).toBeUndefined();
  });

  it("alignSeries pairs each point with the nearest match", () => {
    const weekly = [p("2026-12-14", 1), p("2026-12-21", 2), p("2026-12-22", 3)];
    expect(alignSeries([weekly, weekly], ([a, b]) => a + b).map((x) => x.end)).toEqual([
      "2026-12-14",
      "2026-12-21",
      "2026-12-22",
    ]);
  });
});
