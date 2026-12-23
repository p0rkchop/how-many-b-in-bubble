const BROWSER_UA = "Mozilla/5.0 (compatible; how-many-b-in-bubble/1.0)";

/**
 * Median on-demand rental price per GPU-hour for H100-class GPUs on the vast.ai
 * marketplace. Falling prices signal a compute glut.
 */
export async function fetchH100RentalPrice(): Promise<{ median: number; offers: number }> {
  const query = {
    gpu_name: { in: ["H100 SXM", "H100 PCIE", "H100 NVL"] },
    rentable: { eq: true },
    type: "on-demand",
    limit: 500,
  };
  const res = await fetch(
    `https://console.vast.ai/api/v0/bundles/?q=${encodeURIComponent(JSON.stringify(query))}`,
    { headers: { "User-Agent": BROWSER_UA }, cache: "no-store" }
  );
  if (!res.ok) throw new Error(`vast.ai: HTTP ${res.status}`);
  const offers = ((await res.json())?.offers ?? []) as { dph_total?: number; num_gpus?: number }[];
  const prices = offers
    .filter((o) => o.dph_total! > 0 && o.num_gpus! > 0)
    .map((o) => o.dph_total! / o.num_gpus!)
    .sort((a, b) => a - b);
  if (prices.length < 5) throw new Error(`vast.ai: only ${prices.length} H100 offers`);
  const mid = Math.floor(prices.length / 2);
  const median = prices.length % 2 ? prices[mid] : (prices[mid - 1] + prices[mid]) / 2;
  return { median, offers: prices.length };
}

/**
 * TSMC monthly revenue from the Taiwan Stock Exchange open data API.
 * Dates are in the ROC calendar ("11511" = 2026-11).
 */
export async function fetchTsmcMonthlyRevenue(): Promise<{ month: string; yoyPct: number }> {
  const res = await fetch("https://openapi.twse.com.tw/v1/opendata/t187ap05_L", {
    headers: { "User-Agent": BROWSER_UA },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`TWSE: HTTP ${res.status}`);
  const rows = (await res.json()) as Record<string, string>[];
  const tsmc = rows.find((r) => r["公司代號"] === "2330");
  if (!tsmc) throw new Error("TWSE: TSMC (2330) not found");
  const roc = tsmc["資料年月"];
  const yoyPct = parseFloat(tsmc["營業收入-去年同月增減(%)"]);
  if (!/^\d{5}$/.test(roc) || !Number.isFinite(yoyPct)) throw new Error("TWSE: unexpected TSMC row");
  const month = `${Number(roc.slice(0, 3)) + 1911}-${roc.slice(3)}`;
  return { month, yoyPct };
}

/** Ramp AI Index: share of US businesses on Ramp paying for AI tools (monthly). */
export async function fetchRampAiIndex(): Promise<{ month: string; pct: number }> {
  const res = await fetch("https://ramp.com/data/ai-index", {
    headers: { "User-Agent": BROWSER_UA },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Ramp: HTTP ${res.status}`);
  const html = await res.text();
  const m = html.match(/In (January|February|March|April|May|June|July|August|September|October|November|December) (\d{4}), ([\d.]+)% of U\.S\. businesses/);
  if (!m) throw new Error("Ramp: AI index figure not found on page");
  const monthIndex = new Date(`${m[1]} 1, 2000`).getMonth() + 1;
  return { month: `${m[2]}-${String(monthIndex).padStart(2, "0")}`, pct: parseFloat(m[3]) };
}

/** Daily npm downloads for a package over an inclusive date range (max 18 months). */
export async function fetchNpmDailyDownloads(
  pkg: string,
  start: string,
  end: string
): Promise<Map<string, number>> {
  const res = await fetch(`https://api.npmjs.org/downloads/range/${start}:${end}/${pkg}`, {
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`npm ${pkg}: HTTP ${res.status}`);
  const data = (await res.json()) as { downloads?: { day: string; downloads: number }[] };
  if (!data.downloads?.length) throw new Error(`npm ${pkg}: no download data`);
  return new Map(data.downloads.map((d) => [d.day, d.downloads]));
}
