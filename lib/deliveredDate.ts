// Delivered dates are stored as timestamps (materials_delivered_at, delivered_at) but picked and shown as a plain date.
// Everything is worked out in Melbourne time so the day never shifts (Vercel renders in UTC).

const TZ = "Australia/Melbourne";

/** Today's date in Melbourne, as YYYY-MM-DD. */
export function todayYmd(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date());
}

/** Stored timestamp -> YYYY-MM-DD (Melbourne), for a date input. */
export function deliveredYmd(ts: string | null | undefined): string {
  if (!ts) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(ts)) return ts;
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(ts));
}

/** YYYY-MM-DD -> timestamp to store (02:00 UTC = midday-ish in Melbourne, so the day never shifts). */
export function ymdToDelivered(ymd: string): string {
  return `${ymd}T02:00:00.000Z`;
}

/** Short label for the date delivered, e.g. "3/12" (adds the year if it isn't this year). */
export function deliveredLabel(ts: string | null | undefined): string {
  const ymd = deliveredYmd(ts);
  if (!ymd) return "";
  const [y, m, d] = ymd.split("-").map(Number);
  return y === Number(todayYmd().slice(0, 4)) ? `${d}/${m}` : `${d}/${m}/${y}`;
}
