const DAY = 86_400_000;

/** Same time of day, n working days later. Holidays count as working days. */
export function addBusinessDays(date: Date, n: number, timeZone: string): Date {
  const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone });
  let at = date;
  for (let left = n; left > 0; ) {
    at = new Date(at.getTime() + DAY);
    if (!['Sat', 'Sun'].includes(weekday.format(at))) left -= 1;
  }
  return at;
}

/** The calendar day of a moment, as YYYY-MM-DD, for people in that time zone. */
export const dayOf = (date: Date, timeZone: string) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);

/** The same day n months earlier, or the last one of that month when it is shorter. */
export function monthsBefore(day: string, n: number): string {
  const [year = 0, month = 1, date = 1] = day.split('-').map(Number);
  const last = new Date(Date.UTC(year, month - n, 0)).getUTCDate();
  const at = new Date(Date.UTC(year, month - 1 - n, Math.min(date, last)));
  return at.toISOString().slice(0, 10);
}
