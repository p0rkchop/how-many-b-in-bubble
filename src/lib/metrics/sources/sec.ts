/**
 * SEC EDGAR client and period math.
 *
 * Two data sources are used:
 *  - XBRL "company facts" (one JSON per company, consolidated figures only)
 *  - XBRL instance documents of recent 10-Q/10-K filings, which also carry
 *    dimensional facts such as segment revenue (e.g. NVIDIA Data Center).
 *
 * Docs: https://www.sec.gov/search-filings/edgar-application-programming-interfaces
 * SEC requires a descriptive User-Agent with contact info and allows 10 req/s.
 */

export interface XbrlFact {
  start?: string;
  end: string;
  val: number;
  form?: string;
  filed?: string;
}

export interface CompanyFacts {
  facts: Record<string, Record<string, { units: Record<string, XbrlFact[]> }>>;
}

export interface PeriodValue {
  value: number;
  end: string;
}

const DAY_MS = 86_400_000;
const SEC_MIN_INTERVAL_MS = 125;

function secUserAgent(): string {
  return (
    process.env.SEC_USER_AGENT ??
    "how-many-b-in-bubble https://the-ai-bubble-index.vercel.app"
  );
}

let nextSlot = 0;
async function secFetch(url: string): Promise<Response> {
  const now = Date.now();
  const wait = Math.max(0, nextSlot - now);
  nextSlot = Math.max(now, nextSlot) + SEC_MIN_INTERVAL_MS;
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  const res = await fetch(url, { headers: { "User-Agent": secUserAgent() }, cache: "no-store" });
  if (!res.ok) throw new Error(`SEC ${url}: HTTP ${res.status}`);
  return res;
}

const padCik = (cik: number) => String(cik).padStart(10, "0");

export async function fetchCompanyFacts(cik: number): Promise<CompanyFacts> {
  const res = await secFetch(`https://data.sec.gov/api/xbrl/companyfacts/CIK${padCik(cik)}.json`);
  return (await res.json()) as CompanyFacts;
}

// ── Period math ───────────────────────────────────────────────────────────────

function durationDays(f: XbrlFact): number {
  return (Date.parse(f.end) - Date.parse(f.start!)) / DAY_MS;
}

const isAnnual = (f: XbrlFact) => {
  const d = durationDays(f);
  return d >= 350 && d <= 380;
};

const isQuarter = (f: XbrlFact) => {
  const d = durationDays(f);
  return d >= 80 && d <= 100;
};

function daysApart(a: string | number, b: string | number): number {
  const ta = typeof a === "number" ? a : Date.parse(a);
  const tb = typeof b === "number" ? b : Date.parse(b);
  return Math.abs(ta - tb) / DAY_MS;
}

/** The same period is restated in many filings; keep the most recently filed value. */
function dedupe(facts: XbrlFact[]): XbrlFact[] {
  const byPeriod = new Map<string, XbrlFact>();
  for (const f of facts) {
    const key = `${f.start ?? ""}|${f.end}`;
    const prev = byPeriod.get(key);
    if (!prev || (f.filed ?? "") > (prev.filed ?? "")) byPeriod.set(key, f);
  }
  return [...byPeriod.values()];
}

function durationFacts(facts: XbrlFact[]): XbrlFact[] {
  return dedupe(facts.filter((f) => f.start && Number.isFinite(f.val)));
}

const distinctEnds = (facts: XbrlFact[]) => [...new Set(facts.map((f) => f.end))].sort();

const last = <T,>(arr: T[]): T | null => (arr.length ? arr[arr.length - 1] : null);

/**
 * Returns the us-gaap facts for whichever candidate tag has the most recent data.
 * Companies switch tags over time (e.g. Revenues → RevenueFromContractWith...).
 */
export function pickFacts(cf: CompanyFacts, tags: string[], unit: string): XbrlFact[] {
  let best: XbrlFact[] = [];
  let bestEnd = "";
  for (const tag of tags) {
    const facts = cf.facts["us-gaap"]?.[tag]?.units?.[unit];
    if (!facts?.length) continue;
    const end = facts.reduce((m, f) => (f.end > m ? f.end : m), "");
    if (end > bestEnd) {
      best = facts;
      bestEnd = end;
    }
  }
  return best;
}

/**
 * Trailing-twelve-month sums of a flow value (revenue, capex, EPS, …) for every
 * period end where one can be computed, oldest first.
 *
 * Filings report quarters and/or year-to-date periods, so TTM is computed as
 * last fiscal year + current YTD − prior-year YTD.
 */
export function ttmSeries(facts: XbrlFact[]): PeriodValue[] {
  const dur = durationFacts(facts);
  const out: PeriodValue[] = [];
  for (const end of distinctEnds(dur)) {
    const atEnd = dur.filter((f) => f.end === end);
    const annual = atEnd.find(isAnnual);
    if (annual) {
      out.push({ value: annual.val, end });
      continue;
    }
    const ytd = atEnd
      .filter((f) => durationDays(f) < 350)
      .sort((a, b) => durationDays(b) - durationDays(a))[0];
    if (!ytd) continue;
    const ytdDays = durationDays(ytd);
    const priorEnd = Date.parse(end) - 365 * DAY_MS;
    const priorYtd = dur.find(
      (f) => daysApart(f.end, priorEnd) <= 10 && Math.abs(durationDays(f) - ytdDays) <= 10
    );
    const priorFy = dur.find(
      (f) => isAnnual(f) && daysApart(f.end, Date.parse(ytd.start!) - DAY_MS) <= 10
    );
    if (priorYtd && priorFy) out.push({ value: priorFy.val + ytd.val - priorYtd.val, end });
  }
  return out;
}

/** Latest trailing-twelve-month value; null if the most recent period can't be computed. */
export function trailingTwelveMonths(facts: XbrlFact[]): PeriodValue | null {
  const series = ttmSeries(facts);
  const latest = last(series);
  const latestEnd = last(distinctEnds(durationFacts(facts)));
  return latest && latest.end === latestEnd ? latest : null;
}

/** Single-quarter values for every derivable quarter, oldest first. */
export function quarterlySeries(facts: XbrlFact[]): PeriodValue[] {
  const dur = durationFacts(facts);
  const out: PeriodValue[] = [];
  for (const end of distinctEnds(dur)) {
    const atEnd = dur.filter((f) => f.end === end);
    const quarter = atEnd.find(isQuarter);
    if (quarter) {
      out.push({ value: quarter.val, end });
      continue;
    }
    const longest = atEnd.sort((a, b) => durationDays(b) - durationDays(a))[0];
    if (durationDays(longest) < 100) continue;
    const priorCumulative = dur.find(
      (f) => f.start === longest.start && daysApart(f.end, Date.parse(end) - 91 * DAY_MS) <= 15
    );
    if (priorCumulative) out.push({ value: longest.val - priorCumulative.val, end });
  }
  return out;
}

/** Value for the most recent fiscal quarter; null if it can't be derived. */
export function latestQuarter(facts: XbrlFact[]): PeriodValue | null {
  const latest = last(quarterlySeries(facts));
  const latestEnd = last(distinctEnds(durationFacts(facts)));
  return latest && latest.end === latestEnd ? latest : null;
}

/** Point-in-time (balance sheet) values, oldest first. */
export function instantSeries(facts: XbrlFact[]): PeriodValue[] {
  return dedupe(facts.filter((f) => !f.start && Number.isFinite(f.val)))
    .map((f) => ({ value: f.val, end: f.end }))
    .sort((a, b) => a.end.localeCompare(b.end));
}

/** Most recent value regardless of period length (e.g. weighted share counts). */
export function latestValue(facts: XbrlFact[]): PeriodValue | null {
  const all = dedupe(facts.filter((f) => Number.isFinite(f.val)));
  const end = last(distinctEnds(all));
  if (!end) return null;
  const atEnd = all
    .filter((f) => f.end === end)
    .sort((a, b) => (a.start && b.start ? durationDays(a) - durationDays(b) : 0));
  return { value: atEnd[0].val, end };
}

/** Sums of `window` consecutive quarters (e.g. 4 → TTM), oldest first. */
export function rollingSum(quarters: PeriodValue[], window: number): PeriodValue[] {
  const out: PeriodValue[] = [];
  for (let i = window - 1; i < quarters.length; i++) {
    const slice = quarters.slice(i - window + 1, i + 1);
    const contiguous = slice.every(
      (q, j) => j === 0 || Math.abs(daysApart(q.end, slice[j - 1].end) - 91) <= 15
    );
    if (contiguous) out.push({ value: slice.reduce((s, q) => s + q.value, 0), end: quarters[i].end });
  }
  return out;
}

/** % change versus the value `days` earlier (± `toleranceDays`), for every point that has one. */
export function growthSeries(series: PeriodValue[], days: number, toleranceDays: number): PeriodValue[] {
  const out: PeriodValue[] = [];
  for (const p of series) {
    const target = Date.parse(p.end) - days * DAY_MS;
    const prior = series
      .filter((q) => daysApart(q.end, target) <= toleranceDays)
      .sort((a, b) => daysApart(a.end, target) - daysApart(b.end, target))[0];
    if (prior && prior.value !== 0) {
      out.push({ value: (p.value / prior.value - 1) * 100, end: p.end });
    }
  }
  return out;
}

/** Year-over-year % change for every point that has a value ~1 year earlier. */
export function yoyGrowthSeries(series: PeriodValue[]): PeriodValue[] {
  return growthSeries(series, 365, 15);
}

/** The latest point at or before `end` (allowing `maxLagDays` of staleness). */
export function valueAsOf(series: PeriodValue[], end: string, maxLagDays: number): PeriodValue | undefined {
  const t = Date.parse(end);
  return series
    .filter((p) => Date.parse(p.end) <= t + DAY_MS && t - Date.parse(p.end) <= maxLagDays * DAY_MS)
    .at(-1);
}

/**
 * Combines several companies' series period by period (ends within ±10 days are
 * treated as the same period). Only periods present for every series are kept.
 */
export function alignSeries(
  seriesList: PeriodValue[][],
  combine: (values: number[]) => number
): PeriodValue[] {
  if (seriesList.length === 0) return [];
  const out: PeriodValue[] = [];
  for (const anchor of seriesList[0]) {
    const t = Date.parse(anchor.end);
    const matches = seriesList.map((s) =>
      s
        .filter((p) => daysApart(p.end, t) <= 10)
        .sort((a, b) => daysApart(a.end, t) - daysApart(b.end, t))[0]
    );
    if (matches.every(Boolean)) {
      const ends = matches.map((m) => m!.end).sort();
      out.push({ value: combine(matches.map((m) => m!.value)), end: ends[0] });
    }
  }
  return out;
}

// ── Filing instance documents (dimensional facts) ─────────────────────────────

export interface Filing {
  accession: string;
  primaryDocument: string;
  form: string;
  filed: string;
}

export interface DimensionalFact extends XbrlFact {
  tag: string;
  members: string[];
}

export async function fetchRecentFilings(
  cik: number,
  forms: string[] = ["10-Q", "10-K"],
  count = 4
): Promise<Filing[]> {
  const res = await secFetch(`https://data.sec.gov/submissions/CIK${padCik(cik)}.json`);
  const recent = (await res.json())?.filings?.recent;
  if (!recent) throw new Error(`SEC submissions CIK${padCik(cik)}: no filings`);
  const out: Filing[] = [];
  for (let i = 0; i < recent.form.length && out.length < count; i++) {
    if (!forms.includes(recent.form[i])) continue;
    out.push({
      accession: recent.accessionNumber[i],
      primaryDocument: recent.primaryDocument[i],
      form: recent.form[i],
      filed: recent.filingDate[i],
    });
  }
  return out;
}

/** Extracts facts for the given tags from an XBRL instance, with their dimension members. */
export function parseInstance(xml: string, tags: string[], filed?: string): DimensionalFact[] {
  const contexts = new Map<string, { start?: string; end: string; members: string[] }>();
  for (const m of xml.matchAll(/<(?:xbrli:)?context\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/(?:xbrli:)?context>/g)) {
    const body = m[2];
    const members = [...body.matchAll(/<xbrldi:explicitMember\b[^>]*>([^<]+)</g)].map((d) => d[1].trim());
    if (/typedMember/.test(body)) members.push("<typed>");
    const start = body.match(/startDate>\s*([^<\s]+)/)?.[1];
    const end = body.match(/endDate>\s*([^<\s]+)/)?.[1] ?? body.match(/instant>\s*([^<\s]+)/)?.[1];
    if (end) contexts.set(m[1], { start, end, members });
  }

  const tagPattern = tags.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const factRe = new RegExp(`<us-gaap:(${tagPattern})\\b([^>]*)>([^<]*)<`, "g");
  const out: DimensionalFact[] = [];
  for (const m of xml.matchAll(factRe)) {
    const ref = m[2].match(/contextRef="([^"]+)"/)?.[1];
    const ctx = ref ? contexts.get(ref) : undefined;
    const val = parseFloat(m[3].trim());
    if (!ctx || !Number.isFinite(val)) continue;
    out.push({ tag: m[1], members: ctx.members, start: ctx.start, end: ctx.end, val, filed });
  }
  return out;
}

export async function fetchFilingFacts(cik: number, filing: Filing, tags: string[]): Promise<DimensionalFact[]> {
  const folder = filing.accession.replace(/-/g, "");
  const doc = filing.primaryDocument.replace(/\.htm$/, "_htm.xml");
  const res = await secFetch(`https://www.sec.gov/Archives/edgar/data/${cik}/${folder}/${doc}`);
  return parseInstance(await res.text(), tags, filing.filed);
}

const CONSOLIDATION_MEMBERS = new Set(["us-gaap:operatingsegmentsmember"]);

/**
 * Facts reported for exactly one segment/product member (ignoring the operating-segments
 * marker). Matching is case-insensitive: companies are inconsistent between filings
 * (e.g. AMD's amd:DataCenterMember vs amd:DatacenterMember).
 */
export function segmentFacts(facts: DimensionalFact[], member: string): XbrlFact[] {
  const target = member.toLowerCase();
  return facts.filter((f) => {
    const members = f.members.map((m) => m.toLowerCase());
    return members.includes(target) && members.every((m) => m === target || CONSOLIDATION_MEMBERS.has(m));
  });
}
