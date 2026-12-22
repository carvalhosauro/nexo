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
