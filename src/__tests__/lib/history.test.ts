import { describe, it, expect, vi, beforeEach } from "vitest";

const run = vi.fn();
const values = vi.fn();
vi.mock("@/lib/db", () => ({
  db: {
    run: (...args: unknown[]) => run(...args),
    insert: () => ({ values: (v: unknown) => (values(v), { onConflictDoUpdate: async () => {} }) }),
  },
}));

beforeEach(() => {
  vi.resetModules();
  run.mockReset().mockResolvedValue(undefined);
  values.mockReset();
});

const row = (i: number) => ({ metricKey: "k", period: `2026-01-${i}`, value: i, source: "test" });

describe("recordHistory", () => {
  it("creates the table before inserting, once per process", async () => {
    const { recordHistory } = await import("@/lib/metrics/history");
    await recordHistory([row(1)], "2026-12-23T08:00:00Z");
    await recordHistory([row(2)], "2026-12-23T08:00:00Z");
    expect(run).toHaveBeenCalledTimes(1);
    expect(values).toHaveBeenCalledTimes(2);
  });

  it("inserts in batches of 200", async () => {
    const { recordHistory } = await import("@/lib/metrics/history");
    await recordHistory(Array.from({ length: 450 }, (_, i) => row(i)), "2026-12-23T08:00:00Z");
    expect(values.mock.calls.map(([v]) => (v as unknown[]).length)).toEqual([200, 200, 50]);
  });

  it("retries table creation after a failure", async () => {
    const { recordHistory } = await import("@/lib/metrics/history");
    run.mockRejectedValueOnce(new Error("network"));
    await expect(recordHistory([row(1)], "t")).rejects.toThrow("network");
    await recordHistory([row(1)], "t");
    expect(run).toHaveBeenCalledTimes(2);
    expect(values).toHaveBeenCalledTimes(1);
  });
});
