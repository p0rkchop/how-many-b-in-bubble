import { describe, it, expect, vi, afterEach } from "vitest";
import { strToU8, zipSync } from "fflate";
import { parseBtosWorkbook } from "@/lib/metrics/sources/census";
import {
  fetchH100RentalPrice,
  fetchNpmDailyDownloads,
  fetchRampAiIndex,
  fetchTsmcMonthlyRevenue,
} from "@/lib/metrics/sources/market";

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubFetch(body: unknown, ok = true) {
  const fn = vi.fn(async () => ({
    ok,
    status: ok ? 200 : 503,
    json: async () => body,
    text: async () => String(body),
  }) as Response);
  vi.stubGlobal("fetch", fn);
  return fn;
}

describe("fetchH100RentalPrice", () => {
  it("returns the median per-GPU price", async () => {
    stubFetch({
      offers: [
        { dph_total: 2, num_gpus: 1 },
        { dph_total: 6, num_gpus: 2 },
        { dph_total: 16, num_gpus: 8 },
        { dph_total: 2.5, num_gpus: 1 },
        { dph_total: 40, num_gpus: 8 },
        { dph_total: 0, num_gpus: 1 },
      ],
    });
    // per-GPU prices: 2, 3, 2, 2.5, 5 → median 2.5
    await expect(fetchH100RentalPrice()).resolves.toEqual({ median: 2.5, offers: 5 });
  });

  it("refuses to compute from too few offers", async () => {
    stubFetch({ offers: [{ dph_total: 2, num_gpus: 1 }] });
    await expect(fetchH100RentalPrice()).rejects.toThrow(/only 1/);
  });
});

describe("fetchTsmcMonthlyRevenue", () => {
  it("finds TSMC and converts the ROC date", async () => {
    stubFetch([
      { 公司代號: "2317", 資料年月: "11511", "營業收入-去年同月增減(%)": "1" },
      { 公司代號: "2330", 資料年月: "11511", "營業收入-去年同月增減(%)": "63.528" },
    ]);
    await expect(fetchTsmcMonthlyRevenue()).resolves.toEqual({ month: "2026-11", yoyPct: 63.528 });
  });

  it("throws when TSMC is missing", async () => {
    stubFetch([]);
    await expect(fetchTsmcMonthlyRevenue()).rejects.toThrow(/2330/);
  });
});

describe("fetchRampAiIndex", () => {
  it("parses the headline figure", async () => {
    stubFetch(
      '<meta name="description" content="In November 2026, 57.8% of U.S. businesses on Ramp paid for AI, up 1.0 points from October."/>'
    );
    await expect(fetchRampAiIndex()).resolves.toEqual({ month: "2026-11", pct: 57.8 });
  });

  it("throws when the page layout changes", async () => {
    stubFetch("<html>redesigned</html>");
    await expect(fetchRampAiIndex()).rejects.toThrow(/not found/);
  });
});

describe("fetchNpmDailyDownloads", () => {
  it("returns downloads by day", async () => {
    const fetchMock = stubFetch({ downloads: [{ day: "2026-12-01", downloads: 5 }] });
    const result = await fetchNpmDailyDownloads("@anthropic-ai/sdk", "2026-12-01", "2026-12-01");
    expect(result.get("2026-12-01")).toBe(5);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toBe(
      "https://api.npmjs.org/downloads/range/2026-12-01:2026-12-01/@anthropic-ai/sdk"
    );
  });
});

describe("parseBtosWorkbook", () => {
  const cell = (ref: string, v: string | number) =>
    typeof v === "number"
      ? `<c r="${ref}" t="n"><v>${v}</v></c>`
      : `<c r="${ref}" t="inlineStr"><is><t>${v}</t></is></c>`;
  const row = (n: number, cells: [string, string | number][]) =>
    `<row r="${n}">${cells.map(([col, v]) => cell(`${col}${n}`, v)).join("")}</row>`;
  const sheet = (rows: string[]) => `<worksheet><sheetData>${rows.join("")}</sheetData></worksheet>`;

  function workbook(): Uint8Array {
    return zipSync({
      "xl/workbook.xml": strToU8(
        '<workbook><sheets><sheet name="Response Estimates" sheetId="1" r:id="rId1"/><sheet name="Collection and Reference Dates" sheetId="5" r:id="rId5"/></sheets></workbook>'
      ),
      "xl/_rels/workbook.xml.rels": strToU8(
        '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId5" Target="/xl/worksheets/sheet5.xml"/></Relationships>'
      ),
      "xl/worksheets/sheet1.xml": strToU8(
        sheet([
          row(1, [["A", "Question ID"], ["B", "Question"], ["D", "Answer"], ["E", "202625"], ["F", "202624"]]),
          row(2, [["A", 7], ["B", "In the last two weeks, did this business use AI?"], ["D", "Yes"], ["E", "24.7%"], ["F", "."]]),
          row(3, [["A", 7], ["B", "In the last two weeks, did this business use AI?"], ["D", "No"], ["E", "60.8%"], ["F", "61.5%"]]),
        ])
      ),
      "xl/worksheets/sheet5.xml": strToU8(
        sheet([
          row(1, [["D", "Smpdt"], ["H", "Ref End"], ["I", "Publication Date"]]),
          row(2, [["D", "202625"], ["H", 46355], ["I", 46373]]),
          row(3, [["D", "202624"], ["H", 46341], ["I", 46359]]),
        ])
      ),
    });
  }

  it("reads periods with their reference dates, oldest first", () => {
    expect(parseBtosWorkbook(workbook()).periods).toEqual([
      { id: "202624", refEnd: "2026-11-15", published: "2026-12-03" },
      { id: "202625", refEnd: "2026-11-29", published: "2026-12-17" },
    ]);
  });

  it("returns estimates for a question/answer, skipping missing values", () => {
    const series = parseBtosWorkbook(workbook()).series(/^In the last two weeks, did this business use\b/, "Yes");
    expect([...series]).toEqual([["202625", 24.7]]);
  });

  it("returns an empty series for unknown questions", () => {
    expect(parseBtosWorkbook(workbook()).series(/nope/, "Yes").size).toBe(0);
  });
});
