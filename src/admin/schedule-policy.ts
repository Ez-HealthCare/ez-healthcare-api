/** Endpoints use the hospital's fixed UTC+07 business time, independent of host timezone. */
export function isPastAdminShift(day: string | Date, type: string, now = new Date()): boolean {
  const date = day instanceof Date ? day.toISOString().slice(0, 10) : day.slice(0, 10);
  const end = type === 'MORNING' ? '11:30' : type === 'AFTERNOON' ? '17:00' : undefined;
  if (!end) return true;
  const endAt = Date.parse(date + 'T' + end + ':00+07:00');
  return !Number.isFinite(endAt) || now.getTime() >= endAt;
}
