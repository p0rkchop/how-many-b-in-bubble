import { describe, it, expect, vi, beforeEach } from "vitest";
import { METRIC_DEFINITIONS, METRIC_MAP } from "@/config/metric-definitions";
import { getManualMetrics } from "@/lib/metrics/manual";

const select = vi.fn();
vi.mock("@/lib/db", () => ({ db: { select: (...args: unknown[]) => select(...args) } }));

import { getCurrentMetrics, isStale, periodEnd } from "@/lib/metrics/current";

function mockDb(
  rows: { metricKey: string; value: number; updatedAt: string }[],
  fetches: { metricKey: string; fetchedAt: string }[]
) {
  select
    .mockImplementationOnce(() => ({ from: async () => rows }))
    .mockImplementationOnce(() => ({
      from: () => ({ where: () => ({ groupBy: async () => fetches }) }),
    }));
}

const NOW = new Date("2026-12-23T12:00:00Z");

beforeEach(() => {
  select.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("periodEnd", () => {
  it.each([
    ["2026", "2026-12-31"],
    ["2026-Q1", "2026-03-31"],
    ["2026-Q2", "2026-06-30"],
    ["2026-Q4", "2026-12-31"],
    ["2026-02", "2026-02-28"],
    ["2026-09-30", "2026-09-30"],
  ])("%s → %s", (label, expected) => {
    expect(periodEnd(label)?.toISOString().slice(0, 10)).toBe(expected);
  });

  it("returns null for unrecognised labels", () => {
    expect(periodEnd("last spring")).toBeNull();
  });
});

describe("isStale", () => {
  const auto = METRIC_MAP["palantir_pe_ratio"];
  const manual = METRIC_MAP["softbank_ai_commitment"];

  it("auto metric is fresh within 2 days of the last fetch", () => {
    expect(isStale(auto, { updated_at: "2026-12-22", fetched_at: "2026-12-22T08:00:00Z" }, NOW)).toBe(false);
  });

  it("auto metric is stale after 2 days without a fetch", () => {
    expect(isStale(auto, { updated_at: "2026-12-20", fetched_at: "2026-12-20T08:00:00Z" }, NOW)).toBe(true);
  });

  it("auto metric that has never been fetched is stale", () => {
    expect(isStale(auto, { updated_at: "2026-12-23" }, NOW)).toBe(true);
  });

  it("manual metric is fresh within 120 days of its period end", () => {
    expect(isStale(manual, { updated_at: "2026-Q3" }, NOW)).toBe(false);
  });

  it("manual metric is stale more than 120 days after its period end", () => {
    expect(isStale(manual, { updated_at: "2026-Q2" }, NOW)).toBe(true);
  });

  it("manual metric with an unparseable date is stale", () => {
    expect(isStale(manual, { updated_at: "unknown" }, NOW)).toBe(true);
  });
});

describe("getCurrentMetrics", () => {
  it("has a seed entry for every metric definition", () => {
    const seeded = new Set(getManualMetrics().map((m) => m.metric_key));
    for (const def of METRIC_DEFINITIONS) expect(seeded).toContain(def.key);
  });

  it("falls back to bundled values when the database is unavailable", async () => {
    select.mockImplementation(() => {
      throw new Error("TURSO_DATABASE_URL environment variable is required");
    });
    const metrics = await getCurrentMetrics(NOW);
    const seeds = getManualMetrics();
    expect(metrics.map((m) => m.value)).toEqual(seeds.map((m) => m.value));
    expect(metrics.find((m) => m.metric_key === "palantir_pe_ratio")?.stale).toBe(true);
  });

  it("uses fetched database values for auto metrics", async () => {
    mockDb(
      [{ metricKey: "palantir_pe_ratio", value: 99.5, updatedAt: "2026-12-23" }],
      [{ metricKey: "palantir_pe_ratio", fetchedAt: "2026-12-23T08:00:00Z" }]
    );
    const pltr = (await getCurrentMetrics(NOW)).find((m) => m.metric_key === "palantir_pe_ratio");
    expect(pltr).toMatchObject({
      value: 99.5,
      updated_at: "2026-12-23",
      fetched_at: "2026-12-23T08:00:00Z",
      stale: false,
    });
  });

  it("ignores database rows for auto metrics that were never auto-fetched", async () => {
    mockDb([{ metricKey: "palantir_pe_ratio", value: 1, updatedAt: "2026-07" }], []);
    const pltr = (await getCurrentMetrics(NOW)).find((m) => m.metric_key === "palantir_pe_ratio");
    const seed = getManualMetrics().find((m) => m.metric_key === "palantir_pe_ratio");
    expect(pltr?.value).toBe(seed?.value);
  });

  it("keeps manual metrics from the bundled JSON", async () => {
    mockDb(
      [{ metricKey: "softbank_ai_commitment", value: 1, updatedAt: "2026-12-23" }],
      [{ metricKey: "softbank_ai_commitment", fetchedAt: "2026-12-23T08:00:00Z" }]
    );
    const sb = (await getCurrentMetrics(NOW)).find((m) => m.metric_key === "softbank_ai_commitment");
    const seed = getManualMetrics().find((m) => m.metric_key === "softbank_ai_commitment");
    expect(sb?.value).toBe(seed?.value);
    expect(sb?.fetched_at).toBeUndefined();
  });
});
