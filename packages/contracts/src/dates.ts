export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (!year || !month || !day) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export function utcDateOnly(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) {
    throw new Error('Invalid timestamp');
  }
  return date.toISOString().slice(0, 10);
}

/** Whole UTC calendar days from the receipt date to the deadline. Negative means past. */
export function daysAfterReceipt(receivedAt: string, deadline: string): number {
  const start = Date.parse(`${utcDateOnly(receivedAt)}T00:00:00.000Z`);
  const end = Date.parse(`${deadline}T00:00:00.000Z`);
  return Math.round((end - start) / 86_400_000);
}
