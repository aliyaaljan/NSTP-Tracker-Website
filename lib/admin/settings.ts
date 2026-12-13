/**
 * Settings — shared contract for the admin settings page.
 *
 * Backend devs: implement data fetching in `getSettingsData()` and mutations in
 * `lib/admin/settings-actions.ts`. The UI reads `SettingsPageData` only.
 *
 * Database mapping:
 *
 * Academic configuration → `term` (active row where is_active = true)
 *   term_id              → AcademicConfig.termId
 *   school_year          → AcademicConfig.schoolYear
 *   semester             → AcademicConfig.semester  ('first' | 'second' | 'midyear')
 *   start_date           → AcademicConfig.schoolYearStartDate  (ISO date YYYY-MM-DD)
 *   end_date             → AcademicConfig.schoolYearEndDate
 *   required_hour_total  → AcademicConfig.requiredNstpHours (suggested: `system_settings` or section default)
 *
 * Holidays → suggested new table `holiday`:
 *   holiday_id           → HolidayRow.holidayId
 *   term_id              → HolidayRow.termId (FK to active term)
 *   name                 → HolidayRow.name
 *   holiday_date         → HolidayRow.date  (ISO date YYYY-MM-DD)
 *   description          → HolidayRow.description
 *
 * GPS sites are managed on the Site List page — see `lib/admin/site-list.ts`.
 */

export type TermSemesterCode = "first" | "second" | "midyear"

export interface AcademicConfig {
  /** `term.term_id` for the active academic period */
  termId: string
  /** `term.school_year` e.g. "2025-2026" */
  schoolYear: string
  /** `term.semester` */
  semester: TermSemesterCode
  /** `term.start_date` — ISO date (YYYY-MM-DD) */
  schoolYearStartDate: string
  /** `term.end_date` — ISO date (YYYY-MM-DD) */
  schoolYearEndDate: string
  /**
   * Default NSTP render hours for new sections.
   * TODO(backend): persist in `system_settings` or update section defaults.
   */
  requiredNstpHours: number
}

export interface SchoolYearOption {
  /** `term.term_id` */
  termId: string
  /** Display label e.g. "2025-2026" */
  label: string
  schoolYear: string
  semester: TermSemesterCode
  isActive: boolean
}

export interface SemesterOption {
  value: TermSemesterCode
  label: string
}

export interface HolidayRow {
  /** `holiday.holiday_id` */
  holidayId: string
  /** `holiday.term_id` */
  termId: string
  /** `holiday.name` */
  name: string
  /** `holiday.holiday_date` — ISO date (YYYY-MM-DD) */
  date: string
  /** `holiday.description` */
  description: string | null
  /** Preview row — not persisted */
  isSample?: boolean
}

export interface CalendarEventRow {
  /** `calendar_event.event_id` */
  eventId: string
  /** `calendar_event.term_id` */
  termId: string
  /** `calendar_event.title` e.g. "Basic First Aid Training" */
  title: string
  /** `calendar_event.event_date` — ISO date (YYYY-MM-DD) */
  date: string
  /** `calendar_event.start_time` — "HH:MM" (24h) or null for all-day */
  startTime: string | null
  /** `calendar_event.end_time` — "HH:MM" (24h) or null */
  endTime: string | null
  /** `calendar_event.location` */
  location: string | null
  /** `calendar_event.description` */
  description: string | null
}

/** "08:00" → "8:00 AM". Accepts "HH:MM" or "HH:MM:SS". */
export function formatEventTime(time: string): string {
  const [h, m] = time.split(":").map(Number)
  const period = h >= 12 ? "PM" : "AM"
  const hour12 = h % 12 === 0 ? 12 : h % 12
  return `${hour12}:${String(m).padStart(2, "0")} ${period}`
}

/** "8:00 AM – 12:00 PM", "8:00 AM", or "" for all-day events. */
export function formatEventTimeRange(startTime: string | null, endTime: string | null): string {
  if (!startTime) return ""
  return endTime
    ? `${formatEventTime(startTime)} – ${formatEventTime(endTime)}`
    : formatEventTime(startTime)
}

export interface SettingsMeta {
  academicYear: string
  semester: string
}

export interface AdminCurrentUser {
  name: string
  role: string
  avatarUrl?: string
}

export interface SettingsPageData {
  academic: AcademicConfig
  schoolYearOptions: SchoolYearOption[]
  semesterOptions: SemesterOption[]
  holidays: HolidayRow[]
  events: CalendarEventRow[]
  meta: SettingsMeta
  currentUser: AdminCurrentUser
}

/** Active-enrollment close-out counts for the term(s) being switched away from. */
export interface TermCloseoutSummary {
  total: number
  meetHours: number
  belowHours: number
}

/** Rows per page for holidays list. */
export const SETTINGS_LIST_PAGE_SIZE = 5

export const SEMESTER_OPTIONS: SemesterOption[] = [
  { value: "first", label: "1st Semester" },
  { value: "second", label: "2nd Semester" },
  { value: "midyear", label: "Midyear" },
]

export const SEMESTER_LABELS: Record<TermSemesterCode, string> = {
  first: "1st Semester",
  second: "2nd Semester",
  midyear: "Midyear",
}

export interface TermDbRow {
  term_id: string
  name: string
  school_year: string
  semester: string
  start_date: string | null
  end_date: string | null
  is_active: boolean
}

export function formatSchoolYearOption(term: {
  term_id: string
  school_year: string
  semester: string
  is_active: boolean
}): SchoolYearOption {
  const sem = isTermSemesterCode(term.semester) ? term.semester : "first"
  return {
    termId: term.term_id,
    label: term.school_year,
    schoolYear: term.school_year,
    semester: sem,
    isActive: term.is_active,
  }
}

export function buildUniqueSchoolYearOptions(options: SchoolYearOption[]): SchoolYearOption[] {
  const seen = new Set<string>()
  return options.filter((option) => {
    if (seen.has(option.schoolYear)) return false
    seen.add(option.schoolYear)
    return true
  })
}

export function resolveTermOption(
  options: SchoolYearOption[],
  schoolYear: string,
  semester: TermSemesterCode
): SchoolYearOption | undefined {
  return (
    options.find((option) => option.schoolYear === schoolYear && option.semester === semester) ??
    options.find((option) => option.schoolYear === schoolYear)
  )
}

function isTermSemesterCode(value: string): value is TermSemesterCode {
  return value === "first" || value === "second" || value === "midyear"
}

/** True once Manila's today is after the term's last day (calendar keys compare as strings). */
export function isTermPastEnd(endDateKey: string | null | undefined, todayKey: string): boolean {
  return !!endDateKey && /^\d{4}-\d{2}-\d{2}$/.test(endDateKey) && todayKey > endDateKey
}

export function mapTermToAcademicConfig(
  term: TermDbRow,
  requiredNstpHours: number = 60
): AcademicConfig {
  const semester = isTermSemesterCode(term.semester) ? term.semester : "first"
  return {
    termId: term.term_id,
    schoolYear: term.school_year,
    semester,
    schoolYearStartDate: term.start_date ?? "",
    schoolYearEndDate: term.end_date ?? "",
    requiredNstpHours,
  }
}

export function paginateSettingsList<T>(
  rows: T[],
  page: number,
  pageSize: number = SETTINGS_LIST_PAGE_SIZE
): { rows: T[]; totalPages: number; totalCount: number } {
  const totalCount = rows.length
  const totalPages = Math.max(1, Math.ceil(totalCount / pageSize))
  const safePage = Math.min(Math.max(1, page), totalPages)
  const start = (safePage - 1) * pageSize

  return {
    rows: rows.slice(start, start + pageSize),
    totalPages,
    totalCount,
  }
}
