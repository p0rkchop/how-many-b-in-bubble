import { asc, eq, gte, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { metricHistory } from "@/lib/schema";

export interface HistoryRow {
  metricKey: string;
  period: string;
  value: number;
  source: string;
}

export interface HistoryPoint {
  period: string;
  value: number;
}

const BATCH_SIZE = 200;
const HISTORY_YEARS = 3;

let tableReady: Promise<unknown> | null = null;

/**
 * Creates metric_history if it doesn't exist yet, so production picks up the table
 * without a manual `db:push`. Mirrors the definition in schema.ts.
 */
export function ensureHistoryTable(): Promise<unknown> {
  tableReady ??= db
    .run(
      sql`CREATE TABLE IF NOT EXISTS metric_history (
        metric_key text NOT NULL,
        period text NOT NULL,
        value real NOT NULL,
        source text,
        recorded_at text NOT NULL,
        PRIMARY KEY(metric_key, period)
      )`
    )
    .catch((err) => {
      tableReady = null;
      throw err;
    });
  return tableReady;
}

export async function recordHistory(rows: HistoryRow[], recordedAt: string): Promise<void> {
  await ensureHistoryTable();
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const batch = rows.slice(i, i + BATCH_SIZE).map((r) => ({ ...r, recordedAt }));
    await db
      .insert(metricHistory)
      .values(batch)
      .onConflictDoUpdate({
        target: [metricHistory.metricKey, metricHistory.period],
        set: {
          value: sql`excluded.value`,
          source: sql`excluded.source`,
          recordedAt: sql`excluded.recorded_at`,
        },
      });
  }
}

function cutoff(now: Date): string {
  const d = new Date(now);
  d.setUTCFullYear(d.getUTCFullYear() - HISTORY_YEARS);
  return d.toISOString().slice(0, 10);
}

/** Recent history for every metric, oldest first, keyed by metric. */
export async function getAllHistory(
  pointsPerMetric = 40,
  now: Date = new Date()
): Promise<Record<string, HistoryPoint[]>> {
  try {
    const rows = await db
      .select({ metricKey: metricHistory.metricKey, period: metricHistory.period, value: metricHistory.value })
      .from(metricHistory)
      .where(gte(metricHistory.period, cutoff(now)))
      .orderBy(asc(metricHistory.period));
    const out: Record<string, HistoryPoint[]> = {};
    for (const r of rows) (out[r.metricKey] ??= []).push({ period: r.period, value: r.value });
    for (const key of Object.keys(out)) out[key] = out[key].slice(-pointsPerMetric);
    return out;
  } catch (err) {
    console.error("[history] could not load metric history:", err);
    return {};
  }
}

export async function getHistory(metricKey: string, limit = 120): Promise<HistoryPoint[]> {
  const rows = await db
    .select({ period: metricHistory.period, value: metricHistory.value })
    .from(metricHistory)
    .where(eq(metricHistory.metricKey, metricKey))
    .orderBy(asc(metricHistory.period));
  return rows.slice(-limit);
}
