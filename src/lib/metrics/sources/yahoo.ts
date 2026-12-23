const HEADERS = { "User-Agent": "Mozilla/5.0 (compatible; how-many-b-in-bubble/1.0)" };

/**
 * Latest trade price from Yahoo Finance's public chart endpoint.
 * Requests without a browser-like User-Agent are rate limited (HTTP 429).
 */
export async function fetchLatestPrice(symbol: string): Promise<number> {
  const res = await fetch(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=1d`,
    { headers: HEADERS, cache: "no-store" }
  );
  if (!res.ok) throw new Error(`Yahoo price ${symbol}: HTTP ${res.status}`);
  const data = await res.json();
  const price = data?.chart?.result?.[0]?.meta?.regularMarketPrice;
  if (typeof price !== "number" || !(price > 0)) {
    throw new Error(`Yahoo price ${symbol}: missing price`);
  }
  return price;
}

export interface PricePoint {
  date: string;
  close: number;
}

/** Weekly closes for the last two years plus the latest price as the final point. */
export async function fetchWeeklyCloses(symbol: string): Promise<PricePoint[]> {
  const res = await fetch(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1wk&range=2y`,
    { headers: HEADERS, cache: "no-store" }
  );
  if (!res.ok) throw new Error(`Yahoo history ${symbol}: HTTP ${res.status}`);
  const result = (await res.json())?.chart?.result?.[0];
  const stamps: number[] = result?.timestamp ?? [];
  const closes: (number | null)[] = result?.indicators?.quote?.[0]?.close ?? [];
  const points = stamps
    .map((t, i) => ({ date: new Date(t * 1000).toISOString().slice(0, 10), close: closes[i] }))
    .filter((p): p is PricePoint => typeof p.close === "number" && p.close > 0);
  const price = result?.meta?.regularMarketPrice;
  const time = result?.meta?.regularMarketTime;
  if (typeof price === "number" && price > 0 && typeof time === "number") {
    const date = new Date(time * 1000).toISOString().slice(0, 10);
    if (points.length && points[points.length - 1].date >= date) points[points.length - 1] = { date, close: price };
    else points.push({ date, close: price });
  }
  if (points.length < 10) throw new Error(`Yahoo history ${symbol}: not enough data`);
  return points;
}

/** % below the highest close of the preceding 52 weeks, for each point that has a full year behind it. */
export function drawdownSeries(points: PricePoint[]): { date: string; pct: number }[] {
  const out: { date: string; pct: number }[] = [];
  const yearMs = 365 * 86_400_000;
  for (const p of points) {
    const t = Date.parse(p.date);
    const window = points.filter((q) => Date.parse(q.date) <= t && Date.parse(q.date) > t - yearMs);
    if (Date.parse(points[0].date) > t - yearMs + 14 * 86_400_000) continue;
    const high = Math.max(...window.map((q) => q.close));
    out.push({ date: p.date, pct: (p.close / high - 1) * 100 });
  }
  return out;
}
