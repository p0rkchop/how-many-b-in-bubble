import { describe, it, expect } from "vitest";
import { METRIC_MAP, type MetricDefinition } from "@/config/metric-definitions";
import { formatMetricValue, formatPeriod } from "@/lib/format";
import { nextUpdateDate, nextUpdateHint } from "@/lib/metrics/schedule";

const NOW = new Date("2026-12-23T12:00:00Z");
const iso = (d: Date | null) => d?.toISOString().slice(0, 10);
const def = (overrides: Partial<MetricDefinition>): MetricDefinition => ({
  ...METRIC_MAP["nvda_dc_revenue"],
  ...overrides,
});

describe("nextUpdateDate", () => {
  it("quarterly: next quarter end plus publication lag", () => {
    expect(iso(nextUpdateDate(def({ cadence: "quarterly", publishLagDays: 40 }), "2026-09-30"))).toBe("2027-02-08");
  });

  it("monthly: end of next month plus lag", () => {
    expect(iso(nextUpdateDate(def({ cadence: "monthly", publishLagDays: 10 }), "2026-11-30"))).toBe("2027-01-10");
  });

  it("biweekly: two weeks plus lag", () => {
    expect(iso(nextUpdateDate(def({ cadence: "biweekly", publishLagDays: 18 }), "2026-11-29"))).toBe("2026-12-31");
  });

  it("daily metrics have no date", () => {
    expect(nextUpdateDate(def({ cadence: "daily" }), "2026-12-23")).toBeNull();
  });
});

describe("nextUpdateHint", () => {
  it("shows the expected date", () => {
    expect(nextUpdateHint(def({ cadence: "quarterly", publishLagDays: 40 }), "2026-09-30", NOW)).toBe("Next ~Feb 8");
  });

  it("flags overdue data", () => {
    expect(nextUpdateHint(def({ cadence: "quarterly", publishLagDays: 40 }), "2026-06-30", NOW)).toBe("Next update due");
  });

  it("describes daily metrics", () => {
    expect(nextUpdateHint(def({ cadence: "daily" }), "2026-12-23", NOW)).toBe("Updates daily");
  });

  it("is empty for manual metrics", () => {
    expect(nextUpdateHint(METRIC_MAP["softbank_ai_commitment"], "2026", NOW)).toBeNull();
  });
});

describe("every metric definition", () => {
  it("declares a cadence and a source link", () => {
    for (const d of Object.values(METRIC_MAP)) {
      expect(d.cadence, d.key).toBeDefined();
      expect(d.sourceUrl, d.key).toMatch(/^https:\/\//);
    }
  });
});

describe("formatting", () => {
  it.each([
    [2.549, "USD_per_hour", "$2.55/hr"],
    [107.61, "USD_billions", "$107.6B"],
    [-43.2, "USD_billions", "-$43.2B"],
    [120, "months", "120+ mo"],
    [3.3, "months", "3.3 mo"],
    [1262, "bps", "1,262 bp"],
    [64, "days", "64 days"],
    [8.2, "multiple", "8.2×"],
  ])("formatMetricValue(%s, %s) = %s", (v, unit, expected) => {
    expect(formatMetricValue(v, unit)).toBe(expected);
  });

  it("formats ISO dates and leaves other labels alone", () => {
    expect(formatPeriod("2026-09-30")).toBe("Sep 30, 2026");
    expect(formatPeriod("2026-Q2")).toBe("2026-Q2");
  });
});
