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

// ── Student view ──────────────────────────────────────────────────────

export type StudentDeviceInfo = Pick<DeviceInfo, "type" | "browser" | "os">

export type StudentEventDetail = Omit<EventDetail, "device" | "scanner"> & {
  device: StudentDeviceInfo | null
}

export type StudentSessionDetail = Omit<
  SessionDetail,
  "flag_reasons" | "time_in" | "time_out"
> & {
  flag_reasons: StudentFlag[]
  time_in: StudentEventDetail | null
  time_out: StudentEventDetail | null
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

// What a student may see of their own session: no scanner GPS or phone, no
// device ids or IPs, no flag meta, and student wording for every flag (which
// never names another student).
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
  }
}
