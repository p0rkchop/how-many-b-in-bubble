import { describe, it, expect } from "vitest";
import {
  computeBubbleScore,
  type BubbleLevel,
  type ScoreComponents,
} from "@/lib/score";

describe("computeBubbleScore", () => {
  describe("defaults (all safe baselines)", () => {
    it("scores 0 when all metrics are at their safe baselines", () => {
      const result = computeBubbleScore({
        hyperscaler_capex_sales_ratio: 10,
        ai_expectations_met: 95,
        ai_megacap_pe_ratio: 25,
        hy_credit_spread: 3.5,
        capex_cloud_revenue_ratio: 0.8,
      });
      expect(result.score).toBe(0);
      expect(result.level).toBe("stable");
      expect(result.components.industryStrain).toBe(0);
      expect(result.components.enterpriseRoiFailure).toBe(0);
      expect(result.components.valuationDecoupling).toBe(0);
      expect(result.components.fundingQuality).toBe(0);
      expect(result.components.computeEconomics).toBe(0);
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
        hyperscaler_capex_sales_ratio: 12,
        ai_expectations_met: 94,
        ai_megacap_pe_ratio: 26,
        hy_credit_spread: 3.6,
        capex_cloud_revenue_ratio: 0.85,
      });
      expect(result.level).toBe("stable");
      expect(result.score).toBeLessThanOrEqual(30);
    });

    it("returns 'elevated' for score in (30, 55]", () => {
      const result = computeBubbleScore({
        hyperscaler_capex_sales_ratio: 16,
        ai_expectations_met: 83,
        ai_megacap_pe_ratio: 38,
        hy_credit_spread: 4.0,
        capex_cloud_revenue_ratio: 1.0,
      });
      expect(result.level).toBe("elevated");
      expect(result.score).toBeGreaterThan(30);
      expect(result.score).toBeLessThanOrEqual(55);
    });

    it("returns 'critical' for score in (55, 79]", () => {
      const result = computeBubbleScore({
        hyperscaler_capex_sales_ratio: 22,
        ai_expectations_met: 68,
        ai_megacap_pe_ratio: 48,
        hy_credit_spread: 5,
        capex_cloud_revenue_ratio: 1.4,
      });
      expect(result.level).toBe("critical");
      expect(result.score).toBeGreaterThan(55);
      expect(result.score).toBeLessThanOrEqual(79);
    });

    it("returns 'burst' for score > 79", () => {
      const result = computeBubbleScore({
        hyperscaler_capex_sales_ratio: 50,
        ai_expectations_met: 30,
        ai_megacap_pe_ratio: 70,
        hy_credit_spread: 10,
        capex_cloud_revenue_ratio: 3,
      });
      expect(result.level).toBe("burst");
      expect(result.score).toBe(100);
    });
  });

  describe("industryStrain (capex/sales, above=worse)", () => {
    it("is 0 at safe threshold (10%)", () => {
      const { components } = computeBubbleScore({
        hyperscaler_capex_sales_ratio: 10,
      });
      expect(components.industryStrain).toBe(0);
    });

    it("is 8 at elevated threshold (15%)", () => {
      const { components } = computeBubbleScore({
        hyperscaler_capex_sales_ratio: 15,
      });
      expect(components.industryStrain).toBeCloseTo(8, 5);
    });

    it("is 14 at critical threshold (20%)", () => {
      const { components } = computeBubbleScore({
        hyperscaler_capex_sales_ratio: 20,
      });
      expect(components.industryStrain).toBeCloseTo(14, 5);
    });

    it("is 20 at burst threshold (30%)", () => {
      const { components } = computeBubbleScore({
        hyperscaler_capex_sales_ratio: 30,
      });
      expect(components.industryStrain).toBeCloseTo(20, 5);
    });

    it("is 20 above burst threshold", () => {
      const { components } = computeBubbleScore({
        hyperscaler_capex_sales_ratio: 100,
      });
      expect(components.industryStrain).toBe(20);
    });
  });

  describe("enterpriseRoiFailure (AI expectations met, below=worse)", () => {
    it("is 0 at safe threshold (95%)", () => {
      const { components } = computeBubbleScore({ ai_expectations_met: 95 });
      expect(components.enterpriseRoiFailure).toBe(0);
    });

    it("is 8 at elevated threshold (85%)", () => {
      const { components } = computeBubbleScore({ ai_expectations_met: 85 });
      expect(components.enterpriseRoiFailure).toBeCloseTo(8, 5);
    });

    it("is 14 at critical threshold (70%)", () => {
      const { components } = computeBubbleScore({ ai_expectations_met: 70 });
      expect(components.enterpriseRoiFailure).toBeCloseTo(14, 5);
    });

    it("is 20 at burst threshold (55%)", () => {
      const { components } = computeBubbleScore({ ai_expectations_met: 55 });
      expect(components.enterpriseRoiFailure).toBeCloseTo(20, 5);
    });

    it("is 20 below burst threshold", () => {
      const { components } = computeBubbleScore({ ai_expectations_met: 0 });
      expect(components.enterpriseRoiFailure).toBe(20);
    });

    it("is 0 when expectations are exceeded", () => {
      const { components } = computeBubbleScore({ ai_expectations_met: 120 });
      expect(components.enterpriseRoiFailure).toBe(0);
    });
  });

  describe("valuationDecoupling (AI mega-cap P/E, above=worse)", () => {
    it("is 0 at safe threshold (25)", () => {
      const { components } = computeBubbleScore({ ai_megacap_pe_ratio: 25 });
      expect(components.valuationDecoupling).toBe(0);
    });

    it("is 20 beyond burst threshold (60)", () => {
      const { components } = computeBubbleScore({ ai_megacap_pe_ratio: 80 });
      expect(components.valuationDecoupling).toBe(20);
    });
  });

  describe("fundingQuality (high-yield credit spread, above=worse)", () => {
    it("is 0 at safe threshold (3.5%)", () => {
      const { components } = computeBubbleScore({ hy_credit_spread: 3.5 });
      expect(components.fundingQuality).toBe(0);
    });

    it("is 8 at elevated threshold (4.5%)", () => {
      const { components } = computeBubbleScore({ hy_credit_spread: 4.5 });
      expect(components.fundingQuality).toBeCloseTo(8, 5);
    });

    it("is 14 at critical threshold (6%)", () => {
      const { components } = computeBubbleScore({ hy_credit_spread: 6 });
      expect(components.fundingQuality).toBeCloseTo(14, 5);
    });

    it("is 20 beyond burst threshold (8%)", () => {
      const { components } = computeBubbleScore({ hy_credit_spread: 12 });
      expect(components.fundingQuality).toBe(20);
    });
  });

  describe("computeEconomics (capex per $ of cloud revenue, above=worse)", () => {
    it("is 0 at safe threshold (0.8)", () => {
      const { components } = computeBubbleScore({ capex_cloud_revenue_ratio: 0.8 });
      expect(components.computeEconomics).toBe(0);
    });

    it("is 8 at elevated threshold (1.2)", () => {
      const { components } = computeBubbleScore({ capex_cloud_revenue_ratio: 1.2 });
      expect(components.computeEconomics).toBeCloseTo(8, 5);
    });

    it("is 14 at critical threshold (1.6)", () => {
      const { components } = computeBubbleScore({ capex_cloud_revenue_ratio: 1.6 });
      expect(components.computeEconomics).toBeCloseTo(14, 5);
    });

    it("is 20 beyond burst threshold (2.0)", () => {
      const { components } = computeBubbleScore({ capex_cloud_revenue_ratio: 5 });
      expect(components.computeEconomics).toBe(20);
    });
  });

  describe("score composition", () => {
    it("score equals sum of all five components", () => {
      const result = computeBubbleScore({
        hyperscaler_capex_sales_ratio: 18,
        ai_expectations_met: 80,
        ai_megacap_pe_ratio: 40,
        hy_credit_spread: 5,
        capex_cloud_revenue_ratio: 1.3,
      });
      const { industryStrain, enterpriseRoiFailure, valuationDecoupling, fundingQuality, computeEconomics } =
        result.components;
      const expectedSum = parseFloat(
        (industryStrain + enterpriseRoiFailure + valuationDecoupling + fundingQuality + computeEconomics).toFixed(1)
      );
      expect(result.score).toBe(expectedSum);
    });

    it("score is always between 0 and 100", () => {
      const extremes = [
        { hyperscaler_capex_sales_ratio: 0, ai_expectations_met: 200, ai_megacap_pe_ratio: 0, hy_credit_spread: 0, capex_cloud_revenue_ratio: 0 },
        { hyperscaler_capex_sales_ratio: 999, ai_expectations_met: 0, ai_megacap_pe_ratio: 999, hy_credit_spread: 999, capex_cloud_revenue_ratio: 999 },
      ];
      for (const metrics of extremes) {
        const { score } = computeBubbleScore(metrics);
        expect(score).toBeGreaterThanOrEqual(0);
        expect(score).toBeLessThanOrEqual(100);
      }
    });
  });
});
