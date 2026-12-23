/**
 * FRED series observations. Uses the official API when FRED_API_KEY is set,
 * otherwise the public CSV download (no key required).
 */
export interface Observation {
  date: string;
  value: number;
}

/** All numeric observations on or after `since` (YYYY-MM-DD), oldest first. */
export async function fetchSeries(seriesId: string, since = "1900-01-01"): Promise<Observation[]> {
  const key = process.env.FRED_API_KEY;
  let rows: { date: string; raw: string }[];
  if (key) {
    const res = await fetch(
      `https://api.stlouisfed.org/fred/series/observations?series_id=${seriesId}&api_key=${key}&file_type=json&observation_start=${since}`,
      { cache: "no-store" }
    );
    if (!res.ok) throw new Error(`FRED ${seriesId}: HTTP ${res.status}`);
    const data = await res.json();
    rows = ((data?.observations ?? []) as { date: string; value: string }[]).map((o) => ({
      date: o.date,
      raw: o.value,
    }));
  } else {
    const res = await fetch(
      `https://fred.stlouisfed.org/graph/fredgraph.csv?id=${seriesId}&cosd=${since}`,
      { cache: "no-store" }
    );
    if (!res.ok) throw new Error(`FRED ${seriesId}: HTTP ${res.status}`);
    rows = (await res.text())
      .trim()
      .split("\n")
      .slice(1)
      .map((line) => {
        const [date, raw] = line.split(",");
        return { date, raw };
      });
  }
  const out = rows
    .map((r) => ({ date: r.date, value: parseFloat(r.raw) }))
    .filter((o) => o.date >= since && Number.isFinite(o.value));
  if (out.length === 0) throw new Error(`FRED ${seriesId}: no observations`);
  return out;
}

export async function fetchLatestObservation(seriesId: string): Promise<Observation> {
  const series = await fetchSeries(seriesId);
  return series[series.length - 1];
}
