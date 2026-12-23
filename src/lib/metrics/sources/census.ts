/**
 * US Census Bureau Business Trends and Outlook Survey (BTOS): biweekly national
 * estimates, published as an .xlsx workbook.
 * https://www.census.gov/hfp/btos/data_downloads
 */
import { strFromU8, unzipSync } from "fflate";

const BTOS_URL = "https://www.census.gov/hfp/btos/downloads/National.xlsx";
const DAY_MS = 86_400_000;

export interface BtosPeriod {
  id: string;
  refEnd: string;
  published: string;
}

export interface BtosData {
  /** Survey periods, oldest first. */
  periods: BtosPeriod[];
  /** Estimate (%) per period id for the first question matching `question` and the exact `answer`. */
  series(question: RegExp, answer: string): Map<string, number>;
}

type Row = Map<string, string>;

function excelSerialToIso(serial: string): string {
  return new Date(Date.UTC(1899, 11, 30) + Number(serial) * DAY_MS).toISOString().slice(0, 10);
}

function decodeXml(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function parseSheet(xml: string, shared: string[]): Row[] {
  const rows: Row[] = [];
  for (const r of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const row: Row = new Map();
    for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const col = c[1].match(/r="([A-Z]+)\d+"/)?.[1];
      const body = c[2] ?? "";
      if (!col) continue;
      let value: string;
      if (/t="s"/.test(c[1])) value = shared[Number(body.match(/<v>([^<]*)</)?.[1])] ?? "";
      else value = body.match(/<t[^>]*>([\s\S]*?)<\/t>/)?.[1] ?? body.match(/<v>([^<]*)</)?.[1] ?? "";
      row.set(col, decodeXml(value));
    }
    rows.push(row);
  }
  return rows;
}

export function parseBtosWorkbook(bytes: Uint8Array): BtosData {
  const files = unzipSync(bytes);
  const read = (path: string) => (files[path] ? strFromU8(files[path]) : "");

  const shared = [...read("xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) =>
    decodeXml(m[1].replace(/<[^>]+>/g, ""))
  );
  const rels = new Map(
    [...read("xl/_rels/workbook.xml.rels").matchAll(/<Relationship\b[^>]*>/g)].map((m) => [
      m[0].match(/Id="([^"]+)"/)?.[1],
      m[0].match(/Target="([^"]+)"/)?.[1]?.replace(/^\/?(xl\/)?/, "xl/"),
    ])
  );
  const sheet = (name: string): Row[] => {
    const tag = [...read("xl/workbook.xml").matchAll(/<sheet\b[^>]*>/g)]
      .map((m) => m[0])
      .find((t) => t.includes(`name="${name}"`));
    const path = tag && rels.get(tag.match(/r:id="([^"]+)"/)?.[1]);
    if (!path || !files[path]) throw new Error(`BTOS: sheet "${name}" not found`);
    return parseSheet(read(path), shared);
  };

  const estimates = sheet("Response Estimates");
  const dates = sheet("Collection and Reference Dates");

  const dateHeader = dates[0];
  const colOf = (label: string) => [...dateHeader].find(([, v]) => v.trim() === label)?.[0];
  const idCol = colOf("Smpdt");
  const refEndCol = colOf("Ref End");
  const pubCol = colOf("Publication Date");
  if (!idCol || !refEndCol || !pubCol) throw new Error("BTOS: unexpected dates sheet layout");
  const periods = dates
    .slice(1)
    .filter((r) => r.get(idCol) && r.get(refEndCol))
    .map((r) => ({
      id: r.get(idCol)!,
      refEnd: excelSerialToIso(r.get(refEndCol)!),
      published: r.get(pubCol) ? excelSerialToIso(r.get(pubCol)!) : "",
    }))
    .sort((a, b) => a.refEnd.localeCompare(b.refEnd));

  const header = estimates[0];
  const periodCols = [...header].filter(([, v]) => /^\d{6}$/.test(v));

  return {
    periods,
    series(question, answer) {
      const row = estimates.find((r) => question.test(r.get("B") ?? "") && r.get("D") === answer);
      const out = new Map<string, number>();
      if (!row) return out;
      for (const [col, id] of periodCols) {
        const v = parseFloat((row.get(col) ?? "").replace("%", ""));
        if (Number.isFinite(v)) out.set(id, v);
      }
      return out;
    },
  };
}

export async function fetchBtos(): Promise<BtosData> {
  const res = await fetch(BTOS_URL, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; how-many-b-in-bubble/1.0)" },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Census BTOS: HTTP ${res.status}`);
  return parseBtosWorkbook(new Uint8Array(await res.arrayBuffer()));
}
