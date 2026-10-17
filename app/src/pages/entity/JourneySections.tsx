// The journey's shared time format, kept for the transit pages that show tracking times the same way.
// The journey's sections themselves live in ./journey/.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** `Sep 1, 08:13:22 UTC`: a tracking time in UTC (sim time when the producer dated it), labelled. */
export function utc(iso: unknown): string {
  if (typeof iso !== "string" || !iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.toISOString().slice(11, 19)} UTC`;
}
