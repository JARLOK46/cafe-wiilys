export type Shift = {
  id: string;
  user_id: string;
  started_at: string;
  ended_at: string | null;
  auto_closed: boolean;
  hourly_rate: number;
};

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const OFFSET = 5 * HOUR; // Bogotá: UTC−5, sin cambios estacionales.

export function periods(now: number) {
  const local = new Date(now - OFFSET);
  const month = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) + OFFSET;
  const today = month + (local.getUTCDate() - 1) * DAY;
  const monday = today - ((local.getUTCDay() + 6) % 7) * DAY;
  return [today, monday, month];
}

export function total(shifts: Shift[], now: number, since = 0) {
  let ms = 0;
  let pay = 0;
  for (const shift of shifts) {
    const start = Math.max(since, Date.parse(shift.started_at));
    const end = shift.ended_at ? Math.min(now, Date.parse(shift.ended_at)) : now;
    const elapsed = Math.max(0, end - start);
    ms += elapsed;
    pay += (elapsed / HOUR) * Number(shift.hourly_rate);
  }
  return { ms, pay };
}

export function duration(ms: number) {
  const minutes = Math.floor(ms / 60_000);
  return Math.floor(minutes / 60) + " h " + String(minutes % 60).padStart(2,"0") + " min";
}
