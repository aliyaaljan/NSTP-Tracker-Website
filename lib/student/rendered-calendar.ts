// Client-safe helpers for the student dashboard calendar and History's ?date=.
// Rendered days are keyed by "YYYY-MM" (not month index alone), so the same
// month of different years never shares green days.

import { manilaDateKey } from "@/lib/student/leader/scan-history"

export type RenderedCalendar = {
  /** "YYYY-MM" → sorted day numbers that have counted sessions */
  daysByYearMonth: Record<string, number[]>
  /** "YYYY-MM" → day → total rendered time, e.g. "1h 5m" */
  timeByYearMonth: Record<string, Record<number, string>>
}

const MONTHS_SHORT = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
]

/** (2026, 10) → "2026-11". monthIndex is 0-11, like Date#getMonth(). */
export function yearMonthKey(year: number, monthIndex: number): string {
  return `${year}-${String(monthIndex + 1).padStart(2, "0")}`
}

/** Strict "YYYY-MM-DD" that is also a real calendar date. */
export function isDateKey(value: string | null | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [y, m, d] = value.split("-").map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  )
}

/** "2026-11-28" → "Nov 28, 2026", built from the parts (no timezone shift). */
export function formatDateKeyLong(dateKey: string): string {
  if (!isDateKey(dateKey)) return dateKey
  const [y, m, d] = dateKey.split("-").map(Number)
  return `${MONTHS_SHORT[m - 1]} ${d}, ${y}`
}

export function formatMinutes(totalMin: number): string {
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  return `${h}h ${m}m`
}

export function buildRenderedCalendar(
  sessions: { started_at: string; duration_minute: number | null }[]
): RenderedCalendar {
  const minutesByKeyDay: Record<string, Record<number, number>> = {}

  for (const s of sessions) {
    const dateKey = manilaDateKey(s.started_at)
    if (!isDateKey(dateKey)) continue
    const ym = dateKey.slice(0, 7)
    const day = Number(dateKey.slice(8))
    const byDay = (minutesByKeyDay[ym] ??= {})
    byDay[day] = (byDay[day] ?? 0) + (s.duration_minute ?? 0)
  }

  const daysByYearMonth: Record<string, number[]> = {}
  const timeByYearMonth: Record<string, Record<number, string>> = {}
  for (const [ym, byDay] of Object.entries(minutesByKeyDay)) {
    daysByYearMonth[ym] = Object.keys(byDay)
      .map(Number)
      .sort((a, b) => a - b)
    timeByYearMonth[ym] = {}
    for (const [d, mins] of Object.entries(byDay)) {
      timeByYearMonth[ym][Number(d)] = formatMinutes(mins)
    }
  }

  return { daysByYearMonth, timeByYearMonth }
}
