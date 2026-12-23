/**
 * Latest trade price from Yahoo Finance's public chart endpoint.
 * Requests without a browser-like User-Agent are rate limited (HTTP 429).
 */
export async function fetchLatestPrice(symbol: string): Promise<number> {
  const res = await fetch(
    `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=1d`,
    {
      headers: { "User-Agent": "Mozilla/5.0 (compatible; how-many-b-in-bubble/1.0)" },
      cache: "no-store",
    }
  );
  if (!res.ok) throw new Error(`Yahoo price ${symbol}: HTTP ${res.status}`);
  const data = await res.json();
  const price = data?.chart?.result?.[0]?.meta?.regularMarketPrice;
  if (typeof price !== "number" || !(price > 0)) {
    throw new Error(`Yahoo price ${symbol}: missing price`);
  }
  return price;
}
