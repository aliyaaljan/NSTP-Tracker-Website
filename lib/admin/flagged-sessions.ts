// Admin → Flagged Sessions (Concern 1, Step 14; Charles 2026-12-12): the row
// shapes, the colored flag chips, the summary cards, filters, sorting and
// paging. Pure and client-safe; the server read is flagged-sessions-data.ts.
//
// A chip is one flag type on a session, colored by where the student's
// explanation of it stands (lib/attendance/flag-tones.ts; the same colors as
// the Daily Time Record's ⚑ counts). Cleared flags are grey.

import { flagLabel, type FlagReason } from "@/lib/attendance/flag-reasons"
import type { FlagTone } from "@/lib/attendance/flag-tones"
import { sessionExplainSummary, statusTone, type ExplainRequest } from "@/lib/student/flag-explain"
import { matchesClassDimensionFilters, type ActiveFilters } from "@/lib/admin/filter-utils"
import { addDaysToKey, manilaDayStart, manilaTodayKey } from "@/lib/time/manila"

export type FlagChip = {
  code: string
  label: string
  count: number // stored flags with this code on the session (shown as "×2")
  tone: FlagTone
}

/** What every row has: the student, the class and the session. */
export type FlaggedRowBase = {
  sessionId: string
  enrollmentId: string
  studentName: string
  email: string
  studentNumber: string | null
  avatarUrl: string | null
  classLabel: string
  courseCode: string
  adviserUserId: string | null
  adviserName: string
  schoolYear: string | null
  startedAt: string | null
  // The Daily Time Record's text (staff-session.ts dtrDate / dtrTime), so a
  // row reads like the row it opens.
  date: string // "Dec 10, 2026"; "" with no start
  timeIn: string | null // "12:20 PM"
  timeOut: string | null
  status: string // open / closed / voided / corrected
}

/** A session with active flags (Flagged tab). */
export type FlaggedSessionRow = FlaggedRowBase & { flags: FlagChip[] }

/** One clear of a session's flags (Cleared tab; attendance_flag_clearance). */
export type ClearedFlagRow = FlaggedRowBase & {
  clearanceId: string
  clearedAt: string
  clearedDate: string
  clearedTime: string | null
  clearedBy: string
  clearedByRole: string | null // role code: adviser / admin
  viaRequest: boolean // cleared by approving a request (else cleared directly)
  note: string | null
  flags: FlagChip[] // the flags it cleared (grey)
  stillFlagged: number // active flags left on the session now
}

// ── Chips ─────────────────────────────────────────────────────────────

/** Hover / screen-reader text and the legend, staff wording (as the DTR's ⚑ tooltip). */
export const CHIP_STATUS_LABELS: Record<FlagTone, string> = {
  flagged: "Not explained yet",
  pending: "Explanation pending",
  declined: "Explanation declined",
  kept: "Kept after review",
  cleared: "Cleared",
}

/** The legend's order: the Daily Time Record ⚑ marker's (what needs acting on first). */
export const LEGEND_TONES: FlagTone[] = ["flagged", "declined", "kept", "pending"]

function chipsOf(flags: FlagReason[], toneOf: (code: string) => FlagTone): FlagChip[] {
  const chips = new Map<string, FlagChip>()
  for (const f of flags) {
    const code = String(f.code)
    const chip = chips.get(code)
    if (chip) chip.count += 1
    else chips.set(code, { code, label: flagLabel(code), count: 1, tone: toneOf(code) })
  }
  return [...chips.values()]
}

/** A flagged session's chips, each colored by its explanation status. */
export function flagChips(flags: FlagReason[], requests: ExplainRequest[]): FlagChip[] {
  const tones = new Map(
    sessionExplainSummary(flags, requests).flags.map((e) => [e.code, statusTone(e.status)])
  )
  return chipsOf(flags, (code) => tones.get(code) ?? "flagged")
}

/** The flags a clear removed (grey). */
export function clearedChips(flags: FlagReason[]): FlagChip[] {
  return chipsOf(flags, () => "cleared")
}

// ── Summary cards ─────────────────────────────────────────────────────

export type ExplainBucket = "not_explained" | "pending" | "reviewed"

export const EXPLAIN_OPTIONS: { value: ExplainBucket; label: string }[] = [
  { value: "not_explained", label: "Not explained yet" },
  { value: "pending", label: "Explanation pending" },
  { value: "reviewed", label: "Reviewed, still flagged" },
]

function bucketOf(tone: FlagTone): ExplainBucket {
  if (tone === "pending") return "pending"
  if (tone === "declined" || tone === "kept") return "reviewed"
  return "not_explained"
}

/** Every bucket one of the session's flags is in (a session can be in two). */
export function explainBuckets(row: { flags: FlagChip[] }): ExplainBucket[] {
  const set = new Set(row.flags.map((f) => bucketOf(f.tone)))
  return EXPLAIN_OPTIONS.map((o) => o.value).filter((b) => set.has(b))
}

export type FlaggedSummary = {
  total: number
  students: number
  notExplained: number
  pending: number
  reviewed: number
}

export function flaggedSummary(rows: FlaggedSessionRow[]): FlaggedSummary {
  const count = (b: ExplainBucket) => rows.filter((r) => explainBuckets(r).includes(b)).length
  return {
    total: rows.length,
    students: new Set(rows.map((r) => r.enrollmentId)).size,
    notExplained: count("not_explained"),
    pending: count("pending"),
    reviewed: count("reviewed"),
  }
}

export type ClearedVia = "direct" | "request"

export const CLEARED_VIA_OPTIONS: { value: ClearedVia; label: string }[] = [
  { value: "direct", label: "Cleared directly" },
  { value: "request", label: "By approving a request" },
]

export type ClearedSummary = { total: number; sessions: number; direct: number; viaRequest: number }

export function clearedSummary(rows: ClearedFlagRow[]): ClearedSummary {
  const viaRequest = rows.filter((r) => r.viaRequest).length
  return {
    total: rows.length,
    sessions: new Set(rows.map((r) => r.sessionId)).size,
    direct: rows.length - viaRequest,
    viaRequest,
  }
}

// ── Filters ───────────────────────────────────────────────────────────

/** Same choices and windows as the Audit Log's Date Range (lib/admin/audit-log.ts). */
export const DATE_RANGE_OPTIONS: { value: string; label: string }[] = [
  { value: "7d", label: "Last 7 Days" },
  { value: "30d", label: "Last 30 Days" },
  { value: "90d", label: "Last 90 Days" },
  { value: "all", label: "All Time" },
]

const RANGE_DAYS: Record<string, number> = { "7d": 7, "30d": 30, "90d": 90 }

/** Midnight in Manila `days` days before today, as ISO; null = no limit. */
export function rangeStart(range: string | undefined, now: Date = new Date()): string | null {
  const days = range ? RANGE_DAYS[range] : undefined
  if (!days) return null
  return manilaDayStart(addDaysToKey(manilaTodayKey(now), -days))
}

/** The Flag Type options: each type in the rows once, by label. */
export function flagTypeOptions(rows: { flags: FlagChip[] }[]): { value: string; label: string }[] {
  const labels = new Map<string, string>()
  for (const r of rows) for (const f of r.flags) labels.set(f.code, f.label)
  return [...labels]
    .map(([value, label]) => ({ value, label }))
    .sort((a, b) => a.label.localeCompare(b.label))
}

function matchesSearch(row: FlaggedRowBase & { flags: FlagChip[] }, q: string, extra: string[] = []): boolean {
  if (!q) return true
  return [
    row.studentName,
    row.email,
    row.studentNumber ?? "",
    row.classLabel,
    row.adviserName,
    ...row.flags.map((f) => f.label),
    ...extra,
  ]
    .join(" ")
    .toLowerCase()
    .includes(q)
}

// Flag type (any ticked type), date range (on `dateIso`) and class dimensions.
function matchesShared(
  row: FlaggedRowBase & { flags: FlagChip[] },
  filters: ActiveFilters,
  dateIso: string | null,
  now: Date
): boolean {
  const codes = filters.flagCode
  if (codes?.length && !row.flags.some((f) => codes.includes(f.code))) return false
  const start = rangeStart(filters.dateRange?.[0], now)
  if (start && (!dateIso || Date.parse(dateIso) < Date.parse(start))) return false
  return matchesClassDimensionFilters(
    { courseCode: row.courseCode, adviserUserId: row.adviserUserId, schoolYear: row.schoolYear },
    filters
  )
}

export function filterFlaggedRows(
  rows: FlaggedSessionRow[],
  search: string,
  filters: ActiveFilters,
  now: Date = new Date()
): FlaggedSessionRow[] {
  const q = search.trim().toLowerCase()
  const explain = filters.explain?.[0] as ExplainBucket | undefined
  return rows.filter(
    (r) =>
      matchesSearch(r, q) &&
      (!explain || explainBuckets(r).includes(explain)) &&
      matchesShared(r, filters, r.startedAt, now)
  )
}

export function filterClearedRows(
  rows: ClearedFlagRow[],
  search: string,
  filters: ActiveFilters,
  now: Date = new Date()
): ClearedFlagRow[] {
  const q = search.trim().toLowerCase()
  const via = filters.via?.[0] as ClearedVia | undefined
  return rows.filter(
    (r) =>
      matchesSearch(r, q, [r.clearedBy, r.note ?? ""]) &&
      (!via || (via === "request") === r.viaRequest) &&
      matchesShared(r, filters, r.clearedAt, now)
  )
}

// ── Sort + page ───────────────────────────────────────────────────────

export type FlaggedSortKey = "student" | "class" | "session" | "cleared"
export type SortDir = "asc" | "desc"

function ms(iso: string | null | undefined): number {
  const t = iso ? Date.parse(iso) : NaN
  return Number.isFinite(t) ? t : 0
}

/** Ties: newest session first, then by session id (a stable order). */
export function sortFlaggedRows<T extends FlaggedRowBase & { clearedAt?: string }>(
  rows: T[],
  key: FlaggedSortKey,
  dir: SortDir
): T[] {
  const sign = dir === "asc" ? 1 : -1
  const byKey = (a: T, b: T): number => {
    switch (key) {
      case "student":
        return a.studentName.localeCompare(b.studentName)
      case "class":
        return a.classLabel.localeCompare(b.classLabel)
      case "cleared":
        return ms(a.clearedAt) - ms(b.clearedAt)
      default:
        return ms(a.startedAt) - ms(b.startedAt)
    }
  }
  return [...rows].sort(
    (a, b) => sign * byKey(a, b) || ms(b.startedAt) - ms(a.startedAt) || a.sessionId.localeCompare(b.sessionId)
  )
}

export function pageOf<T>(rows: T[], page: number, size: number): { rows: T[]; page: number; totalPages: number } {
  const totalPages = Math.max(1, Math.ceil(rows.length / size))
  const p = Math.min(Math.max(1, page), totalPages)
  return { rows: rows.slice((p - 1) * size, p * size), page: p, totalPages }
}
