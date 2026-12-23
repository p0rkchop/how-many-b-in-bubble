import { db } from "@/lib/db";
import { getCurrentMetrics } from "@/lib/metrics/current";
import { bubbleScoreSnapshots } from "@/lib/schema";
import { computeBubbleScore, type BubbleScore } from "@/lib/score";

export async function recordBubbleScore(): Promise<BubbleScore> {
  const metrics = await getCurrentMetrics();
  const result = computeBubbleScore(
    Object.fromEntries(metrics.map((m) => [m.metric_key, m.value]))
  );
  await db.insert(bubbleScoreSnapshots).values({
    score: result.score,
    level: result.level,
    componentScores: JSON.stringify(result.components),
    computedAt: new Date().toISOString(),
  });
  return result;
}
