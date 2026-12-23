import { max, ne } from "drizzle-orm";
import { METRIC_MAP, type MetricDefinition } from "@/config/metric-definitions";
import { db } from "@/lib/db";
import { manualMetrics, metricSnapshots } from "@/lib/schema";
import { getManualMetrics, type ManualMetricEntry } from "./manual";
import { periodEnd } from "./period";

export interface CurrentMetric extends ManualMetricEntry {
  /** ISO timestamp of the last successful automatic fetch, if any. */
  fetched_at?: string;
  stale: boolean;
}

/** Auto metrics are refreshed daily; flag them if a refresh has been missed. */
export const AUTO_STALE_AFTER_DAYS = 2;
/** Manual metrics are flagged once their reporting period ended this long ago. */
export const MANUAL_STALE_AFTER_DAYS = 120;

const DAY_MS = 86_400_000;

export { periodEnd };

export function isStale(
  def: MetricDefinition | undefined,
  entry: Pick<CurrentMetric, "updated_at" | "fetched_at">,
  now: Date = new Date()
): boolean {
  if (def?.source === "auto") {
    if (!entry.fetched_at) return true;
    return now.getTime() - Date.parse(entry.fetched_at) > AUTO_STALE_AFTER_DAYS * DAY_MS;
  }
  const end = periodEnd(entry.updated_at);
  if (!end) return true;
  return now.getTime() - end.getTime() > MANUAL_STALE_AFTER_DAYS * DAY_MS;
}

interface LiveValue {
  value: number;
  updatedAt: string;
  fetchedAt: string;
}

async function loadLiveValues(): Promise<Map<string, LiveValue>> {
  const [rows, fetches] = await Promise.all([
    db.select().from(manualMetrics),
    db
      .select({ metricKey: metricSnapshots.metricKey, fetchedAt: max(metricSnapshots.capturedAt) })
      .from(metricSnapshots)
      .where(ne(metricSnapshots.source, "manual"))
      .groupBy(metricSnapshots.metricKey),
  ]);
  const fetchedAt = new Map(fetches.map((f) => [f.metricKey, f.fetchedAt]));
  const live = new Map<string, LiveValue>();
  for (const row of rows) {
    const at = fetchedAt.get(row.metricKey);
    if (at) live.set(row.metricKey, { value: row.value, updatedAt: row.updatedAt, fetchedAt: at });
  }
  return live;
}

/**
 * Current value of every metric. Auto-fetched metrics come from the database
 * (written by the daily cron); manual metrics and any auto metric that has
 * never been fetched fall back to manual-metrics.json.
 */
export async function getCurrentMetrics(now: Date = new Date()): Promise<CurrentMetric[]> {
  let live = new Map<string, LiveValue>();
  try {
    live = await loadLiveValues();
  } catch (err) {
    console.error("[metrics] could not load live values, using bundled data:", err);
  }

  return getManualMetrics().map((seed) => {
    const def = METRIC_MAP[seed.metric_key];
    const fromDb = def?.source === "auto" ? live.get(seed.metric_key) : undefined;
    const entry: Omit<CurrentMetric, "stale"> = fromDb
      ? { ...seed, value: fromDb.value, updated_at: fromDb.updatedAt, fetched_at: fromDb.fetchedAt }
      : { ...seed };
    return { ...entry, stale: isStale(def, entry, now) };
  });
}
