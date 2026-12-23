/**
 * Parses the end of the reporting period an `updated_at` label refers to:
 * "2026" → Dec 31, "2026-Q2" → Jun 30, "2026-07" → Jul 31, "2026-07-15" → that day.
 */
export function periodEnd(label: string): Date | null {
  let m = label.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  m = label.match(/^(\d{4})-Q([1-4])$/);
  if (m) return new Date(Date.UTC(+m[1], +m[2] * 3, 0));
  m = label.match(/^(\d{4})-(\d{2})$/);
  if (m) return new Date(Date.UTC(+m[1], +m[2], 0));
  m = label.match(/^(\d{4})$/);
  if (m) return new Date(Date.UTC(+m[1], 12, 0));
  return null;
}
