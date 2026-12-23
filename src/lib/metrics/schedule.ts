import type { MetricDefinition } from "@/config/metric-definitions";
import { periodEnd } from "./period";

const DAY_MS = 86_400_000;

function addMonthsToMonthEnd(d: Date, months: number): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months + 1, 0));
}

/** Estimated date the next data point is published, based on the metric's cadence. */
export function nextUpdateDate(def: MetricDefinition, asOf: string): Date | null {
  const end = periodEnd(asOf);
  if (!end || !def.cadence || def.cadence === "daily") return null;
  const lag = (def.publishLagDays ?? 0) * DAY_MS;
  switch (def.cadence) {
    case "biweekly":
      return new Date(end.getTime() + 14 * DAY_MS + lag);
    case "monthly":
      return new Date(addMonthsToMonthEnd(end, 1).getTime() + lag);
    case "quarterly":
      return new Date(end.getTime() + 91 * DAY_MS + lag);
    case "annual":
      return new Date(addMonthsToMonthEnd(end, 12).getTime() + lag);
  }
}

/** Short label for a metric card, e.g. "Updates daily" or "Next ~Feb 8". */
export function nextUpdateHint(
  def: MetricDefinition,
  asOf: string,
  now: Date = new Date()
): string | null {
  if (def.source !== "auto") return null;
  if (def.cadence === "daily") return "Updates daily";
  const next = nextUpdateDate(def, asOf);
  if (!next) return null;
  if (next.getTime() <= now.getTime()) return "Next update due";
  return `Next ~${next.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}`;
}
