import { describe, it, expect, vi, afterEach } from "vitest";
import {
  alignSeries,
  instantSeries,
  latestQuarter,
  latestValue,
  parseInstance,
  pickFacts,
  rollingSum,
  segmentFacts,
  trailingTwelveMonths,
  fetchCompanyFacts,
  yoyGrowthSeries,
  type CompanyFacts,
  type XbrlFact,
} from "@/lib/metrics/sources/sec";
import { fetchLatestPrice } from "@/lib/metrics/sources/yahoo";
import { fetchLatestObservation } from "@/lib/metrics/sources/fred";

const fy2025: XbrlFact = { start: "2025-01-01", end: "2025-12-31", val: 100, filed: "2026-02-01" };
const ytd9m2025: XbrlFact = { start: "2025-01-01", end: "2025-09-30", val: 70, filed: "2025-11-01" };
const ytd9m2026: XbrlFact = { start: "2026-01-01", end: "2026-09-30", val: 90, filed: "2026-11-01" };
const q3_2026: XbrlFact = { start: "2026-07-01", end: "2026-09-30", val: 35, filed: "2026-11-01" };
const fy2026: XbrlFact = { start: "2026-01-01", end: "2026-12-31", val: 130, filed: "2027-02-01" };

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("trailingTwelveMonths", () => {
  it("uses prior fiscal year + current YTD − prior YTD mid-year", () => {
    expect(trailingTwelveMonths([fy2025, ytd9m2025, ytd9m2026, q3_2026])).toEqual({
      value: 120,
      end: "2026-09-30",
    });
  });

  it("uses the annual figure directly when the latest period is a full year", () => {
    expect(trailingTwelveMonths([fy2025, ytd9m2026, fy2026])).toEqual({ value: 130, end: "2026-12-31" });
  });

  it("prefers the most recently filed value for restated periods", () => {
    const restated = { ...fy2025, val: 110, filed: "2027-02-01" };
    expect(trailingTwelveMonths([fy2025, restated, ytd9m2025, ytd9m2026])?.value).toBe(130);
  });

  it("returns null when the prior-year comparison is missing", () => {
    expect(trailingTwelveMonths([fy2025, ytd9m2026])).toBeNull();
  });

  it("returns null for no data", () => {
    expect(trailingTwelveMonths([])).toBeNull();
  });
});

describe("latestQuarter", () => {
  it("returns a directly reported quarter", () => {
    expect(latestQuarter([ytd9m2026, q3_2026])).toEqual({ value: 35, end: "2026-09-30" });
  });

  it("derives Q4 from the annual total minus nine-month YTD", () => {
    expect(latestQuarter([ytd9m2026, fy2026])).toEqual({ value: 40, end: "2026-12-31" });
  });
});

describe("latestValue", () => {
  it("returns the most recent value, preferring the shortest period", () => {
    const facts = [
      { start: "2026-01-01", end: "2026-09-30", val: 11 },
      { start: "2026-07-01", end: "2026-09-30", val: 10 },
      { start: "2026-04-01", end: "2026-06-30", val: 9 },
    ];
    expect(latestValue(facts)).toEqual({ value: 10, end: "2026-09-30" });
  });
});

describe("pickFacts", () => {
  it("chooses the candidate tag with the most recent data", () => {
    const cf: CompanyFacts = {
      facts: {
        "us-gaap": {
          Revenues: { units: { USD: [{ start: "2017-01-01", end: "2017-12-31", val: 1 }] } },
          RevenueFromContractWithCustomerExcludingAssessedTax: { units: { USD: [q3_2026] } },
        },
      },
    };
    expect(pickFacts(cf, ["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax"], "USD")).toEqual([q3_2026]);
  });

  it("returns an empty list when no tag matches", () => {
    expect(pickFacts({ facts: {} }, ["Revenues"], "USD")).toEqual([]);
  });
});

describe("series helpers", () => {
  const q = (end: string, value: number) => ({ end, value });

  it("rollingSum sums contiguous quarters only", () => {
    const quarters = [q("2025-03-31", 1), q("2025-06-30", 2), q("2025-09-30", 3), q("2025-12-31", 4), q("2026-06-30", 5)];
    expect(rollingSum(quarters, 4)).toEqual([q("2025-12-31", 10)]);
  });

  it("yoyGrowthSeries compares with the value one year earlier", () => {
    expect(yoyGrowthSeries([q("2025-09-30", 100), q("2026-06-30", 120), q("2026-09-30", 150)])).toEqual([
      q("2026-09-30", 50),
    ]);
  });

  it("alignSeries combines periods within ±10 days and drops unmatched ones", () => {
    const a = [q("2026-09-30", 1), q("2026-06-30", 1)];
    const b = [q("2026-09-26", 2)];
    expect(alignSeries([a, b], ([x, y]) => x + y)).toEqual([q("2026-09-26", 3)]);
  });

  it("instantSeries returns balance-sheet values oldest first", () => {
    expect(instantSeries([{ end: "2026-09-30", val: 2 }, { end: "2026-06-30", val: 1 }, q3_2026])).toEqual([
      q("2026-06-30", 1),
      q("2026-09-30", 2),
    ]);
  });
});

describe("parseInstance", () => {
  const xml = `
    <xbrli:context id="c1"><xbrli:entity><xbrli:segment>
      <xbrldi:explicitMember dimension="srt:ProductOrServiceAxis">nvda:DataCenterMember</xbrldi:explicitMember>
    </xbrli:segment></xbrli:entity><xbrli:period><xbrli:startDate>2026-07-27</xbrli:startDate><xbrli:endDate>2026-10-25</xbrli:endDate></xbrli:period></xbrli:context>
    <xbrli:context id="c2"><xbrli:entity></xbrli:entity><xbrli:period><xbrli:startDate>2026-07-27</xbrli:startDate><xbrli:endDate>2026-10-25</xbrli:endDate></xbrli:period></xbrli:context>
    <us-gaap:Revenues contextRef="c1" unitRef="usd" decimals="-6">107611000000</us-gaap:Revenues>
    <us-gaap:Revenues decimals="-6" contextRef="c2" unitRef="usd">115844000000</us-gaap:Revenues>
    <us-gaap:CostOfRevenue contextRef="c2" unitRef="usd">1</us-gaap:CostOfRevenue>
    <us-gaap:Revenues contextRef="c2" xsi:nil="true"/>`;

  it("extracts requested facts with their dimension members", () => {
    expect(parseInstance(xml, ["Revenues"], "2026-11-19")).toEqual([
      { tag: "Revenues", members: ["nvda:DataCenterMember"], start: "2026-07-27", end: "2026-10-25", val: 107611000000, filed: "2026-11-19" },
      { tag: "Revenues", members: [], start: "2026-07-27", end: "2026-10-25", val: 115844000000, filed: "2026-11-19" },
    ]);
  });

  it("segmentFacts matches members case-insensitively and ignores the operating-segment marker", () => {
    const facts = [
      { tag: "Revenues", members: ["amd:DatacenterMember"], end: "2025-12-27", val: 1 },
      { tag: "Revenues", members: ["us-gaap:OperatingSegmentsMember", "amd:DataCenterMember"], end: "2026-09-26", val: 2 },
      { tag: "Revenues", members: ["amd:DataCenterMember", "country:US"], end: "2026-09-26", val: 3 },
    ];
    expect(segmentFacts(facts, "amd:DataCenterMember").map((f) => f.val)).toEqual([1, 2]);
  });
});

describe("fetchCompanyFacts", () => {
  it("requests the zero-padded CIK with a User-Agent", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ facts: {} }) }) as Response);
    vi.stubGlobal("fetch", fetchMock);
    await fetchCompanyFacts(1045810);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://data.sec.gov/api/xbrl/companyfacts/CIK0001045810.json");
    expect((init.headers as Record<string, string>)["User-Agent"]).toBeTruthy();
  });

  it("throws on HTTP errors", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 403 }) as Response));
    await expect(fetchCompanyFacts(1)).rejects.toThrow(/403/);
  });
});

describe("fetchLatestPrice", () => {
  it("returns regularMarketPrice", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      json: async () => ({ chart: { result: [{ meta: { regularMarketPrice: 123.4 } }] } }),
    }) as Response));
    await expect(fetchLatestPrice("NVDA")).resolves.toBe(123.4);
  });

  it("throws when the price is missing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ chart: null }) }) as Response));
    await expect(fetchLatestPrice("NVDA")).rejects.toThrow(/missing price/);
  });
});

describe("fetchLatestObservation", () => {
  it("parses the last numeric row of the public CSV", async () => {
    vi.stubEnv("FRED_API_KEY", "");
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      text: async () => "observation_date,GDP\n2026-04-01,32563.030\n2026-07-01,33067.806\n2026-10-01,.\n",
    }) as Response));
    await expect(fetchLatestObservation("GDP")).resolves.toEqual({ date: "2026-07-01", value: 33067.806 });
  });

  it("uses the JSON API when FRED_API_KEY is set", async () => {
    vi.stubEnv("FRED_API_KEY", "abc");
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ observations: [{ date: "2026-10-01", value: "." }, { date: "2026-07-01", value: "33067.8" }] }),
    }) as Response);
    vi.stubGlobal("fetch", fetchMock);
    await expect(fetchLatestObservation("GDP")).resolves.toEqual({ date: "2026-07-01", value: 33067.8 });
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toContain("api_key=abc");
  });
});
