// Every date and time the app shows is Manila time (Charles 2026-12-11).
//
// The deployed servers (Vercel) and the database run in UTC, and a browser can be
// in any zone, so nothing may rely on the machine's own clock zone: a timestamp
// shown with plain toLocaleString() on the server is 8 hours behind, and
// "today" from new Date().toISOString() is yesterday until 8 AM in Manila.
// Asia/Manila is a fixed UTC+8 (no daylight saving), so "+08:00" is always right.
//
// - Timestamps (ISO strings, epoch ms or Dates) → Manila text: the fixed shapes
//   below, or manilaDate / manilaTime / manilaDateTime, which take the same
//   (locale, options) as Date#toLocaleDateString / toLocaleTimeString /
//   toLocaleString, so a call site keeps its look and only gains the zone.
// - Calendar-only values ("YYYY-MM-DD": due dates, term dates, holidays, picked
//   session dates) are plain dates. Do date-key math with addDaysToKey /
//   daysBetweenKeys, never by shifting them through a timezone.
// - "Today" is manilaTodayKey() ("YYYY-MM-DD") or manilaToday() (a local Date
//   for calendar code that reads getFullYear / getMonth / getDate).
//
// Client-safe and pure.

export const MANILA_TIME_ZONE = "Asia/Manila"

export type DateInput = string | number | Date | null | undefined

function toDate(value: DateInput): Date | null {
  if (value === null || value === undefined || value === "") return null
  const d = value instanceof Date ? value : new Date(value)
  return Number.isFinite(d.getTime()) ? d : null
}

const ymdFormat = new Intl.DateTimeFormat("en-CA", {
  timeZone: MANILA_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
})

const hmFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: MANILA_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
})

const clockFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: MANILA_TIME_ZONE,
  hour: "numeric",
  minute: "2-digit",
  hour12: true,
})

const shortDayFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: MANILA_TIME_ZONE,
  month: "short",
  day: "numeric",
})

const longDayFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: MANILA_TIME_ZONE,
  month: "short",
  day: "numeric",
  year: "numeric",
})

function formatWith(format: Intl.DateTimeFormat, value: DateInput, empty: string): string {
  const d = toDate(value)
  return d ? format.format(d) : empty
}

// ── Fixed shapes ─────────────────────────────────────────────────────────────

/** "2026-12-11" (what a date input wants); "" when missing or invalid. */
export function manilaYmd(value: DateInput): string {
  return formatWith(ymdFormat, value, "")
}

/** "2026-12-11"; "—" when missing or invalid (for display and grouping). */
export function manilaDateKey(value: DateInput): string {
  return formatWith(ymdFormat, value, "—")
}

/** "14:05" (what a time input wants); "" when missing or invalid. */
export function manilaHm(value: DateInput): string {
  return formatWith(hmFormat, value, "")
}

/** "2:05 PM"; "—" when missing or invalid. */
export function manilaClock(value: DateInput): string {
  return formatWith(clockFormat, value, "—")
}

/** "Dec 11"; "" when missing or invalid. */
export function manilaShortDay(value: DateInput): string {
  return formatWith(shortDayFormat, value, "")
}

/** "Dec 11, 2026"; "" when missing or invalid. */
export function manilaLongDay(value: DateInput): string {
  return formatWith(longDayFormat, value, "")
}

/** A calendar date "2026-12-14" → "Dec 14, 2026" (no zone shift); "" when invalid. */
export function dateKeyLabel(key: string | null | undefined): string {
  if (!key || !/^\d{4}-\d{2}-\d{2}$/.test(key)) return ""
  return manilaLongDay(new Date(`${key}T00:00:00+08:00`))
}

/** A Manila date ("YYYY-MM-DD") + "HH:MM" → ISO instant; null when incomplete or invalid. */
export function manilaIso(date: string, hm: string): string | null {
  if (!date || !hm) return null
  const d = new Date(`${date}T${hm}:00+08:00`)
  return Number.isFinite(d.getTime()) ? d.toISOString() : null
}

// ── toLocale*String mirrors (same locale + options, always Manila) ──────────

/** Date#toLocaleDateString in Manila; "" when missing or invalid. */
export function manilaDate(value: DateInput, locale?: string, options?: Intl.DateTimeFormatOptions): string {
  const d = toDate(value)
  return d ? d.toLocaleDateString(locale, { ...options, timeZone: MANILA_TIME_ZONE }) : ""
}

/** Date#toLocaleTimeString in Manila; "" when missing or invalid. */
export function manilaTime(value: DateInput, locale?: string, options?: Intl.DateTimeFormatOptions): string {
  const d = toDate(value)
  return d ? d.toLocaleTimeString(locale, { ...options, timeZone: MANILA_TIME_ZONE }) : ""
}

/** Date#toLocaleString in Manila; "" when missing or invalid. */
export function manilaDateTime(value: DateInput, locale?: string, options?: Intl.DateTimeFormatOptions): string {
  const d = toDate(value)
  return d ? d.toLocaleString(locale, { ...options, timeZone: MANILA_TIME_ZONE }) : ""
}

// ── Today and calendar date keys ─────────────────────────────────────────────

function keyParts(key: string): [number, number, number] {
  const [y, m, d] = key.split("-").map(Number)
  return [y, m, d]
}

function utcKey(t: Date): string {
  const y = t.getUTCFullYear()
  const m = String(t.getUTCMonth() + 1).padStart(2, "0")
  const d = String(t.getUTCDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

/** Today's date in Manila, "YYYY-MM-DD". */
export function manilaTodayKey(now: Date = new Date()): string {
  return ymdFormat.format(now)
}

/**
 * Today in Manila as a local-midnight Date, so calendar code reading
 * getFullYear / getMonth / getDate gets Manila's date in any browser zone.
 */
export function manilaToday(now: Date = new Date()): Date {
  const [y, m, d] = keyParts(manilaTodayKey(now))
  return new Date(y, m - 1, d)
}

/** "2026-12-31" + 1 → "2027-01-01". */
export function addDaysToKey(key: string, days: number): string {
  const [y, m, d] = keyParts(key)
  return utcKey(new Date(Date.UTC(y, m - 1, d + days)))
}

/** Calendar days from one date key to another (negative when `to` is earlier). */
export function daysBetweenKeys(from: string, to: string): number {
  const [fy, fm, fd] = keyParts(from)
  const [ty, tm, td] = keyParts(to)
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000)
}

/** 00:00 Manila on a date key, as an ISO instant (for "since" filters). */
export function manilaDayStart(key: string): string {
  return new Date(`${key}T00:00:00+08:00`).toISOString()
}

/** Monday 00:00 Manila of the current week, as an ISO instant. */
export function manilaWeekStart(now: Date = new Date()): string {
  const key = manilaTodayKey(now)
  const [y, m, d] = keyParts(key)
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay() // 0 = Sunday
  const sinceMonday = weekday === 0 ? 6 : weekday - 1
  return manilaDayStart(addDaysToKey(key, -sinceMonday))
}
