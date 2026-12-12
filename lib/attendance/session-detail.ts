import "server-only"
import type { SupabaseClient } from "@supabase/supabase-js"
import { toStudentFlag, type FlagReason, type StudentFlag } from "@/lib/attendance/flag-reasons"

// One session-details source for every role (Concern 1, Step 4).
//
// The types mirror public.attendance_session_details() exactly (snake_case, as
// the DB builds it — Charles 2026-12-10), so the facilitator (get_my_students'
// timeInDetail / timeOutDetail / sites), student and admin views share them.
//
// SessionDetail is STAFF data: device ids, IPs, the scanner's phone and flag
// meta. Anything sent to a student goes through toStudentView() first.

// site_proximity(): is a GPS point at the student's site, and if not, how far off.
// Every key but site_count is null when the class has no sites (site_count 0).
export type SiteProximity = {
  on_site: boolean | null
  distance_outside_m: number | null
  site_id: string | null
  site_label: string | null
  basis: "assigned" | "class" | null
  at_other_site_label: string | null
  site_count: number
}

export type DeviceInfo = {
  type: string | null
  browser: string | null
  os: string | null
  device_id: string | null
  ip_address: string | null
}

// The scanning phone (QR time-ins only; null for self-recorded events).
export type ScannerInfo = {
  lat: number | null
  lng: number | null
  accuracy_m: number | null
  device: DeviceInfo | null
}

// A time-in or time-out. lat/lng/accuracy_m/proximity/device are the STUDENT'S
// own phone (generated_* for QR time-ins, scan_* for self time-ins/outs).
export type EventDetail = {
  at: string | null // the session's started_at / ended_at (what counts)
  event_at: string | null // when the original event happened (null if none)
  source: string | null // qr_scan / self_leader / self_student / adviser_manual …
  recorded_by: string | null
  lat: number | null
  lng: number | null
  accuracy_m: number | null
  proximity: SiteProximity | null
  device: DeviceInfo | null
  scanner: ScannerInfo | null
}

export type SessionSite = {
  site_id: string
  label: string | null
  lat: number
  lng: number
  radius_m: number
  is_assigned: boolean // the student's own site
}

// A clear of the session's flags (attendance_flag_clearance, Step 8a): the
// flags as they were, who cleared them, when and why. Oldest first.
export type FlagClearance = {
  clearance_id: string
  cleared_at: string
  cleared_by: string | null // name
  cleared_by_role: string | null // role code: adviser / admin
  note: string | null
  appeal_id: string | null // the request that was approved, if any
  reasons: FlagReason[] // staff shape, like flag_reasons
}

// A request (appeal) about the session. Oldest first.
export type SessionRequest = {
  appeal_id: string
  type: string | null // appeal_type code, e.g. "hour adjustment"
  title: string
  status: string // appeal_status code
  status_name: string
  has_requested_times: boolean // false: a flag explanation
  created_at: string
  resolved_at: string | null
  resolution_note: string | null // the facilitator's note to the student
  // Flag explanations: the flag codes it explains; null = all of them (sent
  // before students could pick flags). Absent from data older than Step 11a.
  flag_codes?: string[] | null
}

export type SessionDetail = {
  session_id: string
  date: string | null // Asia/Manila YYYY-MM-DD
  started_at: string | null
  ended_at: string | null
  duration_minute: number | null
  hours: number | null
  status: string // open / closed / voided / corrected
  status_id: string
  is_flagged: boolean
  flag_reasons: FlagReason[]
  void_reason: string | null
  resolution_note: string | null
  time_in: EventDetail | null
  time_out: EventDetail | null
  sites: SessionSite[]
  flag_history: FlagClearance[]
  requests: SessionRequest[]
}

// Every session of one enrollment, oldest first. `service` must be the
// service-role client: attendance_session_details is not granted to
// authenticated users, because it returns staff data.
export async function fetchSessionDetails(
  service: SupabaseClient,
  enrollmentId: string
): Promise<SessionDetail[]> {
  const { data, error } = await service.rpc("attendance_session_details", {
    p_enrollment_id: enrollmentId,
  })
  if (error) throw new Error(`attendance_session_details failed: ${error.message}`)
  return (data ?? []) as SessionDetail[]
}

// Flag history for many sessions at once (request lists), keyed by session id,
// oldest first, in the same FlagClearance shape as attendance_session_details.
// `service` must be the service-role client: a facilitator can't read an
// admin's app_user row through RLS, so the clearer's name would come back null.
// Callers must already have authorized the sessions (e.g. the RLS-filtered
// request list they came from).
const CLEARANCE_CHUNK = 100 // keeps the ?attendance_session_id=in.(…) URL short

type ClearanceDbRow = {
  attendance_flag_clearance_id: string
  attendance_session_id: string
  cleared_at: string
  note: string | null
  appeal_id: string | null
  cleared_flag_reasons: FlagReason[] | null
  cleared_by: { full_name: string | null; role: { code: string } | null } | null
}

export async function fetchFlagClearances(
  service: SupabaseClient,
  sessionIds: string[]
): Promise<Record<string, FlagClearance[]>> {
  const ids = [...new Set(sessionIds.filter(Boolean))]
  if (ids.length === 0) return {}

  const chunks: string[][] = []
  for (let i = 0; i < ids.length; i += CLEARANCE_CHUNK) chunks.push(ids.slice(i, i + CLEARANCE_CHUNK))

  const results = await Promise.all(
    chunks.map((chunk) =>
      service
        .from("attendance_flag_clearance")
        .select(
          `attendance_flag_clearance_id, attendance_session_id, cleared_at, note, appeal_id,
           cleared_flag_reasons,
           cleared_by:cleared_by_user_id (full_name, role:role_id (code))`
        )
        .in("attendance_session_id", chunk)
        .order("cleared_at", { ascending: true })
    )
  )

  const out: Record<string, FlagClearance[]> = {}
  for (const { data, error } of results) {
    if (error) throw new Error(`attendance_flag_clearance read failed: ${error.message}`)
    for (const row of (data ?? []) as unknown as ClearanceDbRow[]) {
      ;(out[row.attendance_session_id] ??= []).push({
        clearance_id: row.attendance_flag_clearance_id,
        cleared_at: row.cleared_at,
        cleared_by: row.cleared_by?.full_name ?? null,
        cleared_by_role: row.cleared_by?.role?.code ?? null,
        note: row.note,
        appeal_id: row.appeal_id,
        reasons: row.cleared_flag_reasons ?? [],
      })
    }
  }
  return out
}

// ── Student view ──────────────────────────────────────────────────────

export type StudentDeviceInfo = Pick<DeviceInfo, "type" | "browser" | "os">

export type StudentEventDetail = Omit<EventDetail, "device" | "scanner"> & {
  device: StudentDeviceInfo | null
}

// A cleared flag as the student sees it: student wording, and the clearer's
// role only (no name).
export type StudentFlagClearance = Omit<FlagClearance, "cleared_by" | "reasons"> & {
  reasons: StudentFlag[]
}

export type StudentSessionDetail = Omit<
  SessionDetail,
  "flag_reasons" | "time_in" | "time_out" | "flag_history"
> & {
  flag_reasons: StudentFlag[]
  time_in: StudentEventDetail | null
  time_out: StudentEventDetail | null
  flag_history: StudentFlagClearance[]
}

// Fields are listed one by one (no spreads), so a field added to
// attendance_session_details later stays staff-only until it's added here.
function toStudentEvent(e: EventDetail | null): StudentEventDetail | null {
  if (!e) return null
  // No scanner block (the scanner's GPS + phone); no device id or IP.
  return {
    at: e.at,
    event_at: e.event_at,
    source: e.source,
    recorded_by: e.recorded_by,
    lat: e.lat,
    lng: e.lng,
    accuracy_m: e.accuracy_m,
    proximity: e.proximity,
    device: e.device
      ? { type: e.device.type, browser: e.device.browser, os: e.device.os }
      : null,
  }
}

function toStudentClearance(c: FlagClearance): StudentFlagClearance {
  return {
    clearance_id: c.clearance_id,
    cleared_at: c.cleared_at,
    cleared_by_role: c.cleared_by_role,
    note: c.note,
    appeal_id: c.appeal_id,
    reasons: (c.reasons ?? []).map(toStudentFlag),
  }
}

// The student's own requests, with their facilitator's note to them.
function toStudentRequest(r: SessionRequest): SessionRequest {
  return {
    appeal_id: r.appeal_id,
    type: r.type,
    title: r.title,
    status: r.status,
    status_name: r.status_name,
    has_requested_times: r.has_requested_times,
    created_at: r.created_at,
    resolved_at: r.resolved_at,
    resolution_note: r.resolution_note,
    flag_codes: r.flag_codes ?? null,
  }
}

// What a student may see of their own session: no scanner GPS or phone, no
// device ids or IPs, no flag meta, student wording for every flag (which
// never names another student), and no name for whoever cleared a flag.
export function toStudentView(s: SessionDetail): StudentSessionDetail {
  return {
    session_id: s.session_id,
    date: s.date,
    started_at: s.started_at,
    ended_at: s.ended_at,
    duration_minute: s.duration_minute,
    hours: s.hours,
    status: s.status,
    status_id: s.status_id,
    is_flagged: s.is_flagged,
    flag_reasons: (s.flag_reasons ?? []).map(toStudentFlag),
    void_reason: s.void_reason,
    resolution_note: s.resolution_note,
    time_in: toStudentEvent(s.time_in),
    time_out: toStudentEvent(s.time_out),
    sites: s.sites,
    flag_history: (s.flag_history ?? []).map(toStudentClearance),
    requests: (s.requests ?? []).map(toStudentRequest),
  }
}
