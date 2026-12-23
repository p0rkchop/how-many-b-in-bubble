/**
 * api/cron/metrics/route.ts — the GET /api/cron/metrics cron job handler.
 *
 * This Route Handler is invoked by Vercel's built-in cron job system, configured
 * in vercel.json. Vercel sends a GET request with an Authorization header containing
 * the CRON_SECRET environment variable. This is a shared-secret authentication scheme
 * — bearer token style — equivalent to HTTP Basic Auth but without the Base64 encoding.
 * It is not OAuth, not JWT, not mTLS. It is a password in a header. This is fine for a
 * cron job that ingests public data.
 *
 * The function does two things:
 * 1. Reads manually-curated metric data from a JSON file and writes it to the database
 * 2. Fetches auto-computed metrics from external APIs and writes those too
 *
 * This is called an "ETL pipeline" (Extract, Transform, Load), a term used by data
 * engineers to describe processes that move data from one place to another. The
 * "Transform" step is minimal here — we mostly pass values straight through. In a
 * real ETL pipeline, the Transform step would normalise currencies, adjust for
 * seasonality, and apply outlier detection. We don't do any of that. It's fine.
 */
import { revalidatePath } from "next/cache";
import { NextRequest, NextResponse } from "next/server";
import { METRIC_MAP } from "@/config/metric-definitions";
import { db } from "@/lib/db";
import { fetchAutoMetrics } from "@/lib/metrics/fetchers";
import { periodEnd } from "@/lib/metrics/period";
import { recordHistory, type HistoryRow } from "@/lib/metrics/history";
import { getManualMetrics } from "@/lib/metrics/manual";
import { recordBubbleScore } from "@/lib/record-score";
import { manualMetrics, metricSnapshots } from "@/lib/schema";

export const maxDuration = 120;

function isAuthorized(req: NextRequest): boolean {
  const auth = req.headers.get("authorization");
  const secret = process.env.CRON_SECRET;
  if (!secret) return true; // allow in dev if not set
  return auth === `Bearer ${secret}`;
}

export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const now = new Date().toISOString();
  const stored: string[] = [];

  try {
    // 1. Ingest manual metrics. Auto metrics are skipped so a stale JSON seed
    //    never overwrites a fetched value.
    const manuals = getManualMetrics().filter(
      (m) => METRIC_MAP[m.metric_key]?.source !== "auto"
    );
    for (const m of manuals) {
      await db
        .insert(manualMetrics)
        .values({
          metricKey: m.metric_key,
          value: m.value,
          label: m.label,
          unit: m.unit,
          updatedAt: m.updated_at,
        })
        .onConflictDoUpdate({
          target: manualMetrics.metricKey,
          set: {
            value: m.value,
            label: m.label,
            unit: m.unit,
            updatedAt: m.updated_at,
          },
        });

      await db.insert(metricSnapshots).values({
        metricKey: m.metric_key,
        value: m.value,
        unit: m.unit,
        source: "manual",
        capturedAt: now,
      });

      stored.push(m.metric_key);
    }

    // 2. Ingest auto-fetched metrics
    const { metrics: autoMetrics, failures } = await fetchAutoMetrics();
    for (const m of autoMetrics) {
      const label = METRIC_MAP[m.metric_key]?.label ?? m.metric_key;
      await db
        .insert(manualMetrics)
        .values({
          metricKey: m.metric_key,
          value: m.value,
          label,
          unit: m.unit,
          updatedAt: m.as_of,
        })
        .onConflictDoUpdate({
          target: manualMetrics.metricKey,
          set: { value: m.value, label, unit: m.unit, updatedAt: m.as_of },
        });

      await db.insert(metricSnapshots).values({
        metricKey: m.metric_key,
        value: m.value,
        unit: m.unit,
        source: m.source,
        capturedAt: now,
      });

      stored.push(`${m.metric_key} (auto)`);
    }
    if (failures.length > 0) {
      console.error("[cron/metrics] auto-fetch failures:", failures);
    }

    // 3. Record per-period history (backfilled from sources where available)
    const history: HistoryRow[] = [
      ...manuals.flatMap((m) => {
        const end = periodEnd(m.updated_at);
        return end
          ? [{ metricKey: m.metric_key, period: end.toISOString().slice(0, 10), value: m.value, source: "manual" }]
          : [];
      }),
      ...autoMetrics.flatMap((m) =>
        (m.history ?? [{ period: m.as_of, value: m.value }]).map((p) => ({
          metricKey: m.metric_key,
          period: p.period,
          value: p.value,
          source: m.source,
        }))
      ),
    ];
    let historyError: string | undefined;
    try {
      await recordHistory(history, now);
    } catch (err) {
      historyError = String(err);
      console.error("[cron/metrics] could not record history (run `npm run db:push`?):", err);
    }

    // 4. Score from the freshly stored values, then rebuild the dashboard
    const score = await recordBubbleScore();
    revalidatePath("/");

    return NextResponse.json({
      ok: failures.length === 0,
      stored,
      failures,
      historyPoints: history.length,
      historyError,
      score: { score: score.score, level: score.level },
      timestamp: now,
    });
  } catch (err) {
    console.error("[cron/metrics] error:", err);
    return NextResponse.json(
      { error: "Internal server error", details: String(err) },
      { status: 500 }
    );
  }
}
