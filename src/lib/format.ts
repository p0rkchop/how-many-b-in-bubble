export function formatMetricValue(value: number, unit: string): string {
  if (unit === "USD_billions") return `$${value.toFixed(1)}B`;
  if (unit === "USD") return `$${value.toLocaleString()}`;
  if (unit === "USD_per_hour") return `$${value.toFixed(2)}/hr`;
  if (unit === "percent") return `${value.toFixed(1)}%`;
  if (unit === "ratio") return value.toFixed(2);
  if (unit === "weeks") return `${value} wks`;
  if (unit === "months") return value >= 120 ? "120+ mo" : `${value} mo`;
  return String(value);
}

/** "2026-09-30" → "Sep 30, 2026"; anything else is returned unchanged. */
export function formatPeriod(label: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(label)) return label;
  return new Date(`${label}T00:00:00Z`).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}
