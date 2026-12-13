/**
 * Audit Log — shared contract for the admin audit log page.
 *
 * Backend devs: implement data fetching in `getAuditLogData()` inside
 * `lib/admin/audit-log-actions.ts`. The UI reads `AuditLogPageData` only.
 * Query `audit_log_readable` (not raw `audit_log`) for human-readable summaries.
 * Replace `filterAuditLogRows()` with SQL filters when the list grows large.
 *
 * Dates and times are Manila time (lib/time/manila.ts): this also runs on the
 * server (audit page, admin dashboard, export route), whose clock zone is UTC.
 */

import {
  addDaysToKey,
  dateKeyLabel,
  manilaDate,
  manilaDateTime,
  manilaDayStart,
  manilaTime,
  manilaTodayKey,
  manilaYmd,
} from "@/lib/time/manila"
import { formatSectionCutoffDisplay } from "@/lib/shared/cutoff-time"
import { flagLabel } from "@/lib/attendance/flag-reasons"

export type AuditLogAction = "INSERT" | "UPDATE" | "DELETE"
export type AuditLogDateRange = "7d" | "30d" | "90d" | "all"
export const AUDIT_LOG_ALL_ACTIONS = "all"

export interface AuditLogRow {
  auditLogId: string
  createdAt: string
  actorUserId: string | null
  actorName: string
  tableName: string
  tableLabel: string
  recordId: string
  action: AuditLogAction
  summary: string
  title: string
  subtitle: string
  oldData: Record<string, unknown> | null
  newData: Record<string, unknown> | null
  changedFields: string[] | null
  isSample?: boolean
}

export interface AuditLogMeta {
  academicYear: string
  semester: string
}

export interface AdminCurrentUser {
  name: string
  role: string
  avatarUrl?: string
}

export interface AuditLogQuery {
  search: string
  action: AuditLogAction | typeof AUDIT_LOG_ALL_ACTIONS
  dateRange: AuditLogDateRange
  page: number
}

/** Matches the admin dashboard `SectionProgressPanel` page size. */
export const AUDIT_LOG_PAGE_SIZE = 10

/** Payload returned by `getAuditLogData()` — the only shape the UI needs. */
export interface AuditLogPageData {
  entries: AuditLogRow[]
  totalCount: number
  meta: AuditLogMeta
  currentUser: AdminCurrentUser
  query: AuditLogQuery
}

/**
 * Supabase select for the audit log list.
 * View: audit_log_readable (security_invoker — admin RLS applies)
 */
export const AUDIT_LOG_SELECT = `
  audit_log_id,
  created_at,
  app_user_id,
  actor_name,
  table_name,
  table_label,
  record_id,
  action,
  summary,
  old_data,
  new_data,
  changed_fields
` as const

/** Raw row shape returned by `AUDIT_LOG_SELECT`. */
export interface AuditLogDbRow {
  audit_log_id: string
  created_at: string
  app_user_id: string | null
  actor_name: string
  table_name: string
  table_label: string
  record_id: string
  action: string
  summary: string | null
  old_data: Record<string, unknown> | null
  new_data: Record<string, unknown> | null
  changed_fields: string[] | null
}

export const AUDIT_ACTION_FILTER_OPTIONS: ReadonlyArray<{
  value: AuditLogAction | typeof AUDIT_LOG_ALL_ACTIONS
  label: string
}> = [
  { value: AUDIT_LOG_ALL_ACTIONS, label: "All Actions" },
  { value: "INSERT", label: "Created" },
  { value: "UPDATE", label: "Updated" },
  { value: "DELETE", label: "Deleted" },
]

export const AUDIT_DATE_RANGE_OPTIONS: ReadonlyArray<{
  value: AuditLogDateRange
  label: string
}> = [
  { value: "7d", label: "Last 7 Days" },
  { value: "30d", label: "Last 30 Days" },
  { value: "90d", label: "Last 90 Days" },
  { value: "all", label: "All Time" },
]

const VALID_ACTIONS: Array<AuditLogAction | typeof AUDIT_LOG_ALL_ACTIONS> = [
  AUDIT_LOG_ALL_ACTIONS,
  "INSERT",
  "UPDATE",
  "DELETE",
]

const VALID_DATE_RANGES: AuditLogDateRange[] = ["7d", "30d", "90d", "all"]

export function parseAuditLogQuery(params: {
  q?: string
  action?: string
  range?: string
  page?: string
}): AuditLogQuery {
  const pageNum = Math.max(1, parseInt(params.page ?? "1", 10) || 1)

  return {
    search: params.q ?? "",
    action: VALID_ACTIONS.includes(
      params.action as AuditLogAction | typeof AUDIT_LOG_ALL_ACTIONS
    )
      ? (params.action as AuditLogAction | typeof AUDIT_LOG_ALL_ACTIONS)
      : AUDIT_LOG_ALL_ACTIONS,
    dateRange: VALID_DATE_RANGES.includes(params.range as AuditLogDateRange)
      ? (params.range as AuditLogDateRange)
      : "7d",
    page: pageNum,
  }
}

/** Returns ISO timestamp for the start of the date-range window, or null for "all". */
export function auditLogRangeStart(range: AuditLogDateRange): string | null {
  if (range === "all") return null
  const days = range === "7d" ? 7 : range === "30d" ? 30 : 90
  // midnight Manila, `days` days before today in Manila
  return manilaDayStart(addDaysToKey(manilaTodayKey(), -days))
}

function actionVerb(action: AuditLogAction): string {
  switch (action) {
    case "INSERT":
      return "Created"
    case "UPDATE":
      return "Updated"
    case "DELETE":
      return "Deleted"
    default:
      return "Modified"
  }
}

export function buildAuditLogTitle(
  action: AuditLogAction,
  tableLabel: string,
  summary: string | null
): string {
  if (summary && summary.length > 0) {
    return summary
  }
  return `${actionVerb(action)} ${tableLabel.toLowerCase()} record`
}

export function buildAuditLogSubtitle(
  actorName: string,
  tableLabel: string,
  action: AuditLogAction
): string {
  if (actorName === "System") {
    return `System | ${tableLabel}`
  }
  return `${actorName} | ${tableLabel} · ${actionVerb(action)}`
}

/** What a created/deleted row was: its title/name/time, not just its table. */
function recordDetail(
  tableName: string,
  data: Record<string, unknown> | null,
  uuidMap: Record<string, string>
): string {
  if (!data) return ""
  const text = (key: string) => auditValueText(data[key])
  const named = (key: string) => (text(key) ? `: ${text(key)}` : "")
  switch (tableName) {
    case "app_user":
      return named("full_name")
    case "appeal":
    case "form":
    case "form_requirement":
      return named("title")
    case "section":
      return named("course_code")
    case "form_submission":
      return named("file_name")
    case "enrollment": {
      const status = uuidMap[text("enrollment_status_id")]
      return status ? ` (${status.toLowerCase()})` : ""
    }
    case "attendance_session": {
      const started = text("started_at")
      const at = started
        ? manilaDateTime(started, "en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
        : ""
      return at ? ` · time-in ${at}` : ""
    }
    default:
      return ""
  }
}

/** "Created attendance session · time-in Dec 13, 9:05 AM", "Deleted user account: Juan Dela Cruz". */
export function describeCreatedOrDeleted(
  action: "INSERT" | "DELETE",
  tableName: string,
  tableLabel: string,
  data: Record<string, unknown> | null,
  uuidMap: Record<string, string>
): string {
  const verb = action === "INSERT" ? "Created" : "Deleted"
  return `${verb} ${tableLabel.toLowerCase()}${recordDetail(tableName, data, uuidMap)}`
}

export function mapAuditLogDbRow(
  row: AuditLogDbRow,
  uuidDictionary: Record<string, string>
): AuditLogRow | null {
  const action = row.action as AuditLogAction
  if (!["INSERT", "UPDATE", "DELETE"].includes(action)) return null

  const cleanSummary =
    action === "UPDATE"
      ? sanitizeLogSummary({
          summary: row.summary,
          changed_fields: row.changed_fields,
          old_data: row.old_data,
          new_data: row.new_data,
          tableLabel: row.table_label,
          tableName: row.table_name,
          uuidMap: uuidDictionary,
        })
      : describeCreatedOrDeleted(
          action,
          row.table_name,
          row.table_label,
          action === "INSERT" ? row.new_data : row.old_data,
          uuidDictionary
        )

  return {
    auditLogId: row.audit_log_id,
    createdAt: row.created_at,
    actorUserId: row.app_user_id,
    actorName: row.actor_name || "System",
    tableName: row.table_name,
    tableLabel: row.table_label,
    recordId: row.record_id,
    action,
    summary: cleanSummary,
    title: cleanSummary,
    subtitle: buildAuditLogSubtitle(
      row.actor_name || "System",
      row.table_label,
      action
    ),
    oldData: row.old_data,
    newData: row.new_data,
    changedFields: row.changed_fields,
  }
}

/**
 * Client/server-safe row filtering.
 * Backend can delete this and push equivalent logic into the SQL query.
 */
export function filterAuditLogRows(
  rows: AuditLogRow[],
  query: AuditLogQuery
): AuditLogRow[] {
  const q = (query?.search || "").trim().toLowerCase()
  const rangeStart = query?.dateRange
    ? auditLogRangeStart(query.dateRange)
    : null

  return rows.filter((entry) => {
    if (query.action !== AUDIT_LOG_ALL_ACTIONS && entry.action !== query.action)
      return false
    if (rangeStart && new Date(entry.createdAt) < new Date(rangeStart))
      return false
    if (!q) return true

    return (
      (entry.title || "").toLowerCase().includes(q) ||
      (entry.summary || "").toLowerCase().includes(q) ||
      (entry.actorName || "").toLowerCase().includes(q) ||
      (entry.tableLabel || "").toLowerCase().includes(q) ||
      (entry.tableName || "").toLowerCase().includes(q) ||
      (entry.subtitle || "").toLowerCase().includes(q)
    )
  })
}

/**
 * Client/server-safe pagination.
 * Backend can delete this and push equivalent logic into the SQL query.
 */
export function paginateAuditLogRows(
  rows: AuditLogRow[],
  page: number,
  pageSize: number = AUDIT_LOG_PAGE_SIZE
): { rows: AuditLogRow[]; totalPages: number; totalCount: number } {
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

/** Formats a timestamp for the audit log list (e.g. "Today at 2:34 PM"). */
export function formatAuditLogTimestamp(iso: string): string {
  const day = manilaYmd(iso)
  if (!day) return "—"
  const today = manilaTodayKey()

  const time = manilaTime(iso, undefined, {
    hour: "numeric",
    minute: "2-digit",
  })

  if (day === today) return `Today at ${time}`
  if (day === addDaysToKey(today, -1)) return `Yesterday at ${time}`

  return (
    manilaDate(iso, undefined, {
      month: "long",
      day: "numeric",
      year: "numeric",
    }) + ` · ${time}`
  )
}

export function auditLogActionIcon(action: AuditLogAction): string {
  switch (action) {
    case "INSERT":
      return "ti-plus"
    case "UPDATE":
      return "ti-pencil"
    case "DELETE":
      return "ti-trash"
    default:
      return "ti-file-text"
  }
}

interface SanitizePayload {
  summary: string | null
  changedFields?: string[] | null
  changed_fields?: string[] | null
  oldData?: Record<string, unknown> | null
  old_data?: Record<string, unknown> | null
  newData?: Record<string, unknown> | null
  new_data?: Record<string, unknown> | null
  tableLabel: string
  tableName?: string
  uuidMap: Record<string, string>
}

/** A `time` column value ("23:59:00"), which is not a timestamp. */
const TIME_OF_DAY = /^\d{1,2}:\d{2}(:\d{2})?$/

/** A `date` column value ("2026-12-14"): no time, no zone. */
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/

/** Columns whose derived field label would read badly. */
const FIELD_LABELS: Record<string, string> = {
  "section.daily_cutoff_time": "daily cutoff",
  "section.required_hour_total": "required hours",
  "section.course_code": "course code",
  "section.adviser_user_id": "facilitator",
  "section.section_status_id": "status",
  "attendance_session.started_at": "time-in",
  "attendance_session.ended_at": "time-out",
  "attendance_session.duration_minute": "duration",
  "enrollment.leader_role_expires_at": "leader role valid until",
  "appeal.leader_role_expires_at": "valid until",
}

/** A stored value as text: yes/no for booleans; lists and objects never print "[object Object]". */
function auditValueText(value: unknown): string {
  if (value === null || value === undefined) return ""
  if (typeof value === "boolean") return value ? "yes" : "no"
  if (typeof value !== "object") return String(value).trim()
  if (Array.isArray(value) && value.every((v) => v === null || typeof v !== "object")) {
    return value.join(", ")
  }
  // No other audited column holds objects today; never dump a long blob.
  const json = JSON.stringify(value)
  return json.length > 80 ? `${json.slice(0, 79)}…` : json
}

/** attendance_session.flag_reasons as code → the stored reason (JSON), in order. */
function flagReasonsByCode(value: unknown): Map<string, string> {
  const byCode = new Map<string, string>()
  if (!Array.isArray(value)) return byCode
  for (const reason of value) {
    const code = (reason as { code?: unknown } | null)?.code
    if (typeof code === "string") byCode.set(code, JSON.stringify(reason))
  }
  return byCode
}

const flagNames = (codes: string[]) => codes.map((code) => `'${flagLabel(code)}'`).join(", ")

/** Only what changed in a session's flags: added, cleared, or same flag with new details. */
function describeFlagChanges(oldValue: unknown, newValue: unknown): string[] {
  const before = flagReasonsByCode(oldValue)
  const after = flagReasonsByCode(newValue)
  const added = [...after.keys()].filter((code) => !before.has(code))
  const cleared = [...before.keys()].filter((code) => !after.has(code))
  const updated = [...after.keys()].filter(
    (code) => before.has(code) && before.get(code) !== after.get(code)
  )
  const line = (codes: string[], verb: string) =>
    `${codes.length === 1 ? "flag" : "flags"} ${verb}: ${flagNames(codes)}`
  return [
    ...(added.length ? [line(added, "added")] : []),
    ...(cleared.length ? [line(cleared, "cleared")] : []),
    ...(updated.length ? [line(updated, "updated")] : []),
  ]
}

/** appeal.flag_codes: null means the request explains all of the session's flags. */
function flagCodesText(value: unknown): string {
  if (!Array.isArray(value)) return "all flags"
  return value.length > 0 ? value.map((code) => flagLabel(String(code))).join(", ") : "none"
}

/**
 * strips formatting, converts snake_case fields, and replaces
 * structural database IDs with human-readable text
 */
export function sanitizeLogSummary(payload: SanitizePayload): string {
  const { uuidMap } = payload
  const fields = payload.changedFields ?? payload.changed_fields ?? null
  const oldRaw = payload.oldData ?? payload.old_data ?? null
  const newRaw = payload.newData ?? payload.new_data ?? null

  if (fields && oldRaw && newRaw) {
    const changes = fields
      .map((field) => {
        // ignore list, for better readability
        const ignoredFields = [
          "updated_at",
          "created_at",
          "resolution_time",
          "resolved_at",
        ]
        if (ignoredFields.some((ignored) => field.includes(ignored)))
          return null

        const key = `${payload.tableName ?? ""}.${field}`

        // Flag lists: name the flags and say what changed.
        if (key === "attendance_session.flag_reasons") {
          const parts = describeFlagChanges(oldRaw[field], newRaw[field])
          return parts.length > 0 ? parts.join(", ") : null
        }
        if (key === "appeal.flag_codes") {
          const before = flagCodesText(oldRaw[field])
          const after = flagCodesText(newRaw[field])
          return before === after ? null : `flags explained: '${before}' → '${after}'`
        }

        const rawOld = auditValueText(oldRaw[field])
        const rawNew = auditValueText(newRaw[field])

        if (rawOld === rawNew || (!rawOld && !rawNew)) return null

        let oldVal =
          uuidMap[rawOld] || uuidMap[rawOld.toLowerCase()] || rawOld || "none"
        let newVal =
          uuidMap[rawNew] || uuidMap[rawNew.toLowerCase()] || rawNew || "none"

        // times of day ("daily cutoff"), then timestamps
        if (TIME_OF_DAY.test(rawOld) || TIME_OF_DAY.test(rawNew)) {
          if (rawOld) oldVal = formatSectionCutoffDisplay(rawOld)
          if (rawNew) newVal = formatSectionCutoffDisplay(rawNew)
        } else if (DATE_ONLY.test(rawOld) || DATE_ONLY.test(rawNew)) {
          // calendar dates (leader Valid Until, form due dates)
          if (rawOld) oldVal = dateKeyLabel(rawOld) || rawOld
          if (rawNew) newVal = dateKeyLabel(rawNew) || rawNew
        } else if (
          field.endsWith("_at") ||
          field.includes("time") ||
          field.includes("date")
        ) {
          const formatTimeStr = (iso: string) =>
            manilaDateTime(iso, "en-US", {
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
            }) || iso
          if (rawOld) oldVal = formatTimeStr(rawOld)
          if (rawNew) newVal = formatTimeStr(rawNew)
        }

        // format minutes
        if (field === "duration_minute") {
          const formatMinutes = (minutesStr: string) => {
            const minutes = parseInt(minutesStr, 10)
            if (isNaN(minutes)) return minutesStr
            const hours = Math.floor(minutes / 60)
            const remainingMins = minutes % 60
            return hours > 0
              ? `${hours}h ${remainingMins}m`
              : `${remainingMins}m`
          }
          if (rawOld) oldVal = formatMinutes(rawOld)
          if (rawNew) newVal = formatMinutes(rawNew)
        }

        // hide identically formatted strings
        if (oldVal === newVal) return null

        const fieldLabel = FIELD_LABELS[key] ?? field
          .replace(/^is_/, "")
          .replace(/_id$/, "")
          .replace(/_/g, " ")
          .replace("attendance ", "")
          .replace("session ", "")
          .replace("appeal ", "")

        return `${fieldLabel}: '${oldVal}' → '${newVal}'`
      })
      .filter((c): c is string => c !== null)

    if (changes.length > 0) {
      return `${payload.tableLabel} updated (${changes.join(", ")})`
    } else {
      return `Background parameters synced for ${payload.tableLabel.toLowerCase()}`
    }
  }

  let summaryText = payload.summary || ""
  Object.entries(uuidMap).forEach(([uuid, label]) => {
    const regex = new RegExp(uuid, "gi")
    summaryText = summaryText.replace(regex, `'${label}'`)
  })

  summaryText = summaryText
    .replace(/Changed resolution time from "[^"]+" to "[^"]+",?\s*/gi, "")
    .replace(/Changed resolved at from "[^"]+" to "[^"]+",?\s*/gi, "")
    .replace(/^,\s*|,\s*$/, "")
    .trim()

  if (!summaryText || summaryText.toLowerCase() === "for appeal") {
    return `Modified parameters for ${payload.tableLabel.toLowerCase()}`
  }

  return summaryText
}
