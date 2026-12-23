/**
 * Annualized revenue run rates for OpenAI and Anthropic from the 06.ai tracker,
 * which blends company disclosures, press reports, and OpenRouter usage into
 * weekly estimates. https://06.ai/trackers/openai-anthropic-revenue
 */
import { parseCsv } from "./dtcc";

export type Lab = "OpenAI" | "Anthropic";

export interface RunRatePoint {
  date: string;
  usdBillions: number;
}

export function parseLabRunRates(csv: string, today: string): Record<Lab, RunRatePoint[]> {
  const [header, ...rows] = parseCsv(csv.trim());
  const col = (name: string) => header.indexOf(name);
  const [d, l, t, v] = [col("date"), col("lab"), col("type"), col("run_rate_usd_b")];
  if ([d, l, t, v].some((i) => i < 0)) throw new Error("06.ai: unexpected CSV layout");
  const out: Record<Lab, RunRatePoint[]> = { OpenAI: [], Anthropic: [] };
  for (const r of rows) {
    const lab = r[l] as Lab;
    const value = parseFloat(r[v]);
    if (!(lab in out) || r[t] === "forecast" || r[d] > today || !Number.isFinite(value)) continue;
    out[lab].push({ date: r[d], usdBillions: value });
  }
  for (const lab of Object.keys(out) as Lab[]) {
    out[lab].sort((a, b) => a.date.localeCompare(b.date));
    if (out[lab].length === 0) throw new Error(`06.ai: no ${lab} data`);
  }
  return out;
}

export async function fetchLabRunRates(today: string): Promise<Record<Lab, RunRatePoint[]>> {
  const res = await fetch("https://06.ai/data/openai-anthropic-run-rate.csv", {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; how-many-b-in-bubble/1.0)" },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`06.ai: HTTP ${res.status}`);
  return parseLabRunRates(await res.text(), today);
}
