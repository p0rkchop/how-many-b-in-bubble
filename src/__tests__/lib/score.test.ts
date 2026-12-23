import { describe, it, expect } from "vitest";
import { computeBubbleScore, type ScoreComponents } from "@/lib/score";

const SAFE = {
  ai_lab_revenue_growth: 25,
  capex_to_cash_flow: 60,
  hyperscaler_debt_growth: 10,
  oracle_cds_5y: 100,
  nvda_dso: 50,
  ai_stock_drawdown: -10,
};

describe("computeBubbleScore", () => {
  describe("defaults (all safe baselines)", () => {
    it("scores 0 when all metrics are at their safe baselines", () => {
      const result = computeBubbleScore(SAFE);
      expect(result.score).toBe(0);
      expect(result.level).toBe("stable");
      expect(Object.values(result.components).every((v) => v === 0)).toBe(true);
    });

    it("falls back to safe defaults when metrics are missing", () => {
      const result = computeBubbleScore({});
      expect(result.score).toBe(0);
      expect(result.level).toBe("stable");
    });
  });

  describe("level thresholds", () => {
    it("returns 'stable' for score <= 30", () => {
      const result = computeBubbleScore({
        ai_lab_revenue_growth: 22,
        capex_to_cash_flow: 65,
        hyperscaler_debt_growth: 15,
        oracle_cds_5y: 120,
        nvda_dso: 52,
        ai_stock_drawdown: -12,
      });
      expect(result.level).toBe("stable");
      expect(result.score).toBeLessThanOrEqual(30);
    });

    it("returns 'elevated' for score in (30, 55]", () => {
      const result = computeBubbleScore({
        ai_lab_revenue_growth: 12,
        capex_to_cash_flow: 85,
        hyperscaler_debt_growth: 30,
        oracle_cds_5y: 230,
        nvda_dso: 60,
        ai_stock_drawdown: -22,
      });
      expect(result.level).toBe("elevated");
      expect(result.score).toBeGreaterThan(30);
      expect(result.score).toBeLessThanOrEqual(55);
    });

    it("returns 'critical' for score in (55, 79]", () => {
      const result = computeBubbleScore({
        ai_lab_revenue_growth: 3,
        capex_to_cash_flow: 105,
        hyperscaler_debt_growth: 60,
        oracle_cds_5y: 380,
        nvda_dso: 68,
        ai_stock_drawdown: -38,
      });
      expect(result.level).toBe("critical");
      expect(result.score).toBeGreaterThan(55);
      expect(result.score).toBeLessThanOrEqual(79);
    });

    it("returns 'burst' with every link past its burst threshold", () => {
      const result = computeBubbleScore({
        ai_lab_revenue_growth: -10,
        capex_to_cash_flow: 150,
        hyperscaler_debt_growth: 200,
        oracle_cds_5y: 900,
        nvda_dso: 120,
        ai_stock_drawdown: -70,
      });
      expect(result.level).toBe("burst");
      expect(result.score).toBe(100);
    });
  });

  describe.each<[keyof ScoreComponents, string, number[]]>([
    // [component, metric, [safe, elevated, critical, burst, beyond]]
    ["labRevenueMomentum", "ai_lab_revenue_growth", [25, 15, 5, 0, -20]],
    ["cashBurn", "capex_to_cash_flow", [60, 80, 100, 120, 200]],
    ["borrowedBuildout", "hyperscaler_debt_growth", [10, 25, 50, 100, 300]],
    ["lenderStress", "oracle_cds_5y", [100, 200, 350, 500, 1000]],
    ["vendorFinancing", "nvda_dso", [50, 58, 65, 80, 120]],
    ["marketVerdict", "ai_stock_drawdown", [-10, -20, -35, -50, -80]],
  ])("%s (%s)", (component, metric, [safe, elevated, critical, burst, beyond]) => {
    const sub = (value: number) => computeBubbleScore({ [metric]: value }).components[component];

    it("is 0 at the safe threshold", () => expect(sub(safe)).toBe(0));
    it("is 8 at the elevated threshold", () => expect(sub(elevated)).toBeCloseTo(8, 5));
    it("is 14 at the critical threshold", () => expect(sub(critical)).toBeCloseTo(14, 5));
    it("is 20 at the burst threshold", () => expect(sub(burst)).toBeCloseTo(20, 5));
    it("is capped at 20 beyond the burst threshold", () => expect(sub(beyond)).toBe(20));
  });

  describe("score composition", () => {
    it("is the component total rescaled from 0–120 to 0–100", () => {
      const result = computeBubbleScore({ ...SAFE, hyperscaler_debt_growth: 100, oracle_cds_5y: 500 });
      expect(result.score).toBe(33.3);
    });

    it("scores the December 2026 readings as critical", () => {
      const result = computeBubbleScore({
        ai_lab_revenue_growth: 36.9,
        capex_to_cash_flow: 95,
        hyperscaler_debt_growth: 184,
        oracle_cds_5y: 375,
        nvda_dso: 64,
        ai_stock_drawdown: -44.5,
      });
      expect(result.score).toBe(65.4);
      expect(result.level).toBe("critical");
    });

    it("score is always between 0 and 100", () => {
      for (const sign of [1, -1]) {
        const metrics = Object.fromEntries(Object.keys(SAFE).map((k) => [k, sign * 1e6]));
        const { score } = computeBubbleScore(metrics);
        expect(score).toBeGreaterThanOrEqual(0);
        expect(score).toBeLessThanOrEqual(100);
      }
    });
  });
});
