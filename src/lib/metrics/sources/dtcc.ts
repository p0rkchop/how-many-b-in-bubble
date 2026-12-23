/**
 * Single-name CDS spreads from DTCC's public dissemination of security-based
 * swaps (SEC Regulation SBSR). https://pddata.dtcc.com/ppd/secdashboard
 *
 * Most trades are quoted as a standard coupon (100 or 500 bp) plus an upfront
 * payment, so spreads are recovered with a flat-hazard approximation of the
 * ISDA standard model. Trades whose notional is capped in the public data
 * ("5,000,000+") can't be converted and are skipped unless they state a spread.
 */
import { strFromU8, unzipSync } from "fflate";

const DAY_MS = 86_400_000;
const RISK_FREE = 0.04;
const RECOVERY = 0.4;

export interface CdsTrade {
  id: string;
  name: string;
  product: string;
  action: string;
  executed: string;
  maturity: string;
  notional: number | null;
  coupon: number | null;
  quotedSpread: number | null;
  upfront: number | null;
}

/** Minimal RFC 4180 CSV parser (quoted fields, escaped quotes, embedded commas/newlines). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += ch;
  }
  if (field !== "" || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

const num = (s: string | undefined) => {
  if (!s || s.includes("+") || s.includes(";")) return null;
  const v = parseFloat(s.replace(/,/g, ""));
  return Number.isFinite(v) ? v : null;
};

export function parseCdsTrades(csv: string): CdsTrade[] {
  const [header, ...rows] = parseCsv(csv);
  if (!header) return [];
  const col = (name: string) => header.indexOf(name);
  const c = {
    id: col("Dissemination Identifier"),
    action: col("Action type"),
    executed: col("Execution Timestamp"),
    maturity: col("Expiration Date"),
    notional: col("Notional amount-Leg 1"),
    coupon: col("Fixed rate-Leg 1"),
    spread: col("Spread-Leg 1"),
    upfront: col("Other payment amount"),
    upfrontType: col("Other payment type"),
    name: col("Underlying Asset Name"),
    product: col("UPI FISN"),
  };
  if (c.name < 0 || c.product < 0) throw new Error("DTCC: unexpected column layout");
  return rows
    .filter((r) => r.length > c.name)
    .map((r) => ({
      id: r[c.id],
      name: r[c.name],
      product: r[c.product],
      action: r[c.action],
      executed: r[c.executed]?.slice(0, 10),
      maturity: r[c.maturity],
      notional: num(r[c.notional]),
      coupon: num(r[c.coupon]),
      quotedSpread: num(r[c.spread]),
      upfront: r[c.upfrontType] === "UFRO" ? num(r[c.upfront]) : null,
    }));
}

/** Present value of 1/yr paid quarterly until default or maturity, flat hazard. */
function riskyAnnuity(spread: number, years: number): number {
  const hazard = spread / (1 - RECOVERY);
  let pv = 0;
  for (let t = 0.25; t <= years + 1e-9; t += 0.25) pv += 0.25 * Math.exp(-(RISK_FREE + hazard) * t);
  return pv;
}

/** Par spread implied by an upfront payment (fraction of notional) on a fixed-coupon CDS. */
export function spreadFromUpfront(upfrontFraction: number, coupon: number, years: number): number {
  let spread = coupon + upfrontFraction / Math.max(years, 0.25);
  for (let i = 0; i < 20; i++) spread = coupon + upfrontFraction / riskyAnnuity(spread, years);
  return spread;
}

/** Implied par spread (decimal) for one trade, or null if it can't be determined. */
export function tradeSpread(t: CdsTrade): number | null {
  const years = (Date.parse(t.maturity) - Date.parse(t.executed)) / (365.25 * DAY_MS);
  if (!(years > 0)) return null;
  const plausible = (s: number) => s > 0.002 && s < 0.6;
  if (t.quotedSpread !== null && plausible(t.quotedSpread)) return t.quotedSpread;
  if (t.upfront === null || t.notional === null || t.coupon === null || t.notional <= 0) return null;
  const s = spreadFromUpfront(t.upfront / t.notional, t.coupon, years);
  return plausible(s) ? s : null;
}

/** Whether a trade is on the standard 5-year contract (matures ~4.75–5.75 years out). */
export function isFiveYear(t: CdsTrade): boolean {
  const years = (Date.parse(t.maturity) - Date.parse(t.executed)) / (365.25 * DAY_MS);
  return years >= 4.75 && years <= 5.75;
}

export interface DailySpread {
  date: string;
  bps: number;
  trades: number;
}

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

/**
 * 5-year spread (basis points) per execution day for senior single-name CDS on
 * reference entities matching `name`, from new trades only. Days need at least
 * `minTrades` usable trades; each day's value is the median of the last
 * `smoothDays` daily medians, so a single mispriced print can't swing it.
 */
export function dailyFiveYearSpreads(
  trades: CdsTrade[],
  name: RegExp,
  { minTrades = 2, smoothDays = 3 } = {}
): DailySpread[] {
  const seen = new Set<string>();
  const byDay = new Map<string, number[]>();
  for (const t of trades) {
    if (t.action !== "NEWT" || seen.has(t.id)) continue;
    if (!t.product.startsWith("NA/CDS Corp SN Sr") || !name.test(t.name) || !isFiveYear(t)) continue;
    seen.add(t.id);
    const s = tradeSpread(t);
    if (s === null) continue;
    byDay.set(t.executed, [...(byDay.get(t.executed) ?? []), s]);
  }
  const days = [...byDay.entries()]
    .filter(([, spreads]) => spreads.length >= minTrades)
    .map(([date, spreads]) => ({ date, raw: median(spreads), trades: spreads.length }))
    .sort((a, b) => a.date.localeCompare(b.date));
  return days.map((d, i) => ({
    date: d.date,
    bps: median(days.slice(Math.max(0, i - smoothDays + 1), i + 1).map((x) => x.raw)) * 10_000,
    trades: d.trades,
  }));
}

/** One day's cumulative credit SBSR file; [] if DTCC hasn't published it. */
export async function fetchDtccCreditDay(date: string): Promise<CdsTrade[]> {
  const stamp = date.replace(/-/g, "_");
  const res = await fetch(
    `https://pddata.dtcc.com/ppd/api/report/cumulative/sec/SEC_CUMULATIVE_CREDITS_${stamp}.zip`,
    { headers: { "User-Agent": "Mozilla/5.0 (compatible; how-many-b-in-bubble/1.0)" }, cache: "no-store" }
  );
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`DTCC ${date}: HTTP ${res.status}`);
  const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
  const csv = Object.entries(files).find(([n]) => n.endsWith(".csv"))?.[1];
  return csv ? parseCdsTrades(strFromU8(csv)) : [];
}

/** Weekdays from `days` ago through `today`, oldest first. */
export function recentWeekdays(today: string, days: number): string[] {
  const out: string[] = [];
  for (let i = days; i >= 0; i--) {
    const d = new Date(Date.parse(today) - i * DAY_MS);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) out.push(d.toISOString().slice(0, 10));
  }
  return out;
}
