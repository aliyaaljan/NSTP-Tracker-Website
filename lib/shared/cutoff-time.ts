/**
 * Daily cutoff (`section.daily_cutoff_time`): the column is NOT NULL and
 * 00:00–23:59, enforced in the DB. Client-safe.
 */

/** "HH:MM", 00:00–23:59. Postgres would also take "24:00" (next-day midnight). */
export function isValidCutoff(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value)
}

/** Normalize Postgres `time` to HH:MM for form inputs. */
export function formatSectionCutoffTime(raw: string): string {
  const match = raw.match(/^(\d{1,2}):(\d{2})/)
  if (!match) return raw
  return `${match[1].padStart(2, "0")}:${match[2]}`
}

/** Display cutoff time (12-hour format). */
export function formatSectionCutoffDisplay(time24: string): string {
  const match = time24.match(/^(\d{1,2}):(\d{2})/)
  if (!match) return time24
  const hours = parseInt(match[1], 10)
  const minutes = match[2]
  const period = hours >= 12 ? "PM" : "AM"
  const displayHour = hours % 12 || 12
  return `${displayHour}:${minutes} ${period}`
}
