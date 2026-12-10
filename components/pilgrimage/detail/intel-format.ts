// Display formatting for local-intel data.

const EN_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

/** Short month name in the app language ("Oct", "10月", "oct.", "окт."). */
export function formatMonthLabel(month: number, language: string): string {
  const m = Math.min(12, Math.max(1, Math.round(month)));
  try {
    return new Intl.DateTimeFormat(language, { month: 'short', timeZone: 'UTC' }).format(
      new Date(Date.UTC(2000, m - 1, 15))
    );
  } catch {
    return EN_MONTHS[m - 1];
  }
}
