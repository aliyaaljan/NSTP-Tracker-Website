"use server"

import "server-only"
import { createSupabaseServerClient } from "@/lib/supabase/server-client"
import { createSupabaseServiceClient } from "@/lib/supabase/service-client"
import { resolveActiveStudentEnrollment } from "@/lib/student/enrollment"
import { manilaDateKey, manilaClock, formatDate } from "@/lib/student/leader/scan-history"
import { toStudentFlag, type FlagReason, type StudentFlag } from "@/lib/attendance/flag-reasons"
import { statusInfo } from "@/lib/attendance/session-format"
import { explainState, needsExplanation } from "@/lib/student/flag-explain"
import {
  fetchSessionDetails,
  toStudentView,
  type StudentSessionDetail,
} from "@/lib/attendance/session-detail"

// One row per session of the student's current enrollment, any status (open,
// closed, voided, corrected), newest first: History + Profile (Concern 1 Step 7).
// Student view only (toStudentView): no scanner GPS/phone, device ids or IPs.
export type AttendanceHistoryRow = StudentSessionDetail

type ActionResult =
  | { ok: true; data: AttendanceHistoryRow[] }
  | { ok: false; error: string }

export async function getMyAttendanceHistory(): Promise<ActionResult> {
  try {
    const supabase = await createSupabaseServerClient()
    const service = createSupabaseServiceClient()

    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return { ok: false, error: "Not authenticated" }

    const primary = await resolveActiveStudentEnrollment(service, user.id)
    if (!primary) return { ok: true, data: [] }

    const details = await fetchSessionDetails(service, primary.enrollmentId)

    // Every flag, in student wording (toStudentView → toStudentFlag).
    const rows: AttendanceHistoryRow[] = details
      .map(toStudentView)
      .reverse() // the RPC returns oldest first

    return { ok: true, data: rows }
  } catch (err) {
    console.error("[getMyAttendanceHistory] failed", err)
    return {
      ok: false,
      error: "Failed to load attendance history. Please try again.",
    }
  }
}

// Session options for the "Submit Request" time-correction picker. Unlike
// the dashboard (closed + corrected only), this includes voided sessions (so a
// student can request a restore) and in-progress ones (a flag can be explained
// before time-out; only the flag scenario lists them), with each session's status
// and flags in student wording.
export type RequestSessionOption = {
  sessionId: string
  dateKey: string // YYYY-MM-DD (Manila) — feeds the correction date
  dateLabel: string // readable
  timeIn: string // HH:MM 24h (Manila) for input pre-fill; "" if none
  timeOut: string // HH:MM 24h (Manila); "" if none
  timeInLabel: string // 12h display
  timeOutLabel: string // 12h display
  statusCode: string
  statusLabel: string // student wording, e.g. "Completed", "In progress"
  isFlagged: boolean // has any active flag
  flags: StudentFlag[]
}

function manilaTime24(iso: string | null | undefined): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return ""
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Manila",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d)
}

export async function getMySessionsForRequest(): Promise<
  | { ok: true; data: RequestSessionOption[] }
  | { ok: false; error: string }
> {
  try {
    const supabase = await createSupabaseServerClient()
    const service = createSupabaseServiceClient()

    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return { ok: false, error: "Not authenticated" }

    const primary = await resolveActiveStudentEnrollment(service, user.id)
    if (!primary) return { ok: true, data: [] }

    const { data: sessions, error } = await service
      .from("attendance_session")
      .select(
        "attendance_session_id, started_at, ended_at, is_flagged, flag_reasons, attendance_session_status:attendance_session_status_id ( code )"
      )
      .eq("enrollment_id", primary.enrollmentId)
      .order("started_at", { ascending: false })

    if (error) {
      console.error("[getMySessionsForRequest] query failed", error)
      return { ok: false, error: "Failed to load your sessions." }
    }

    const rows: RequestSessionOption[] = (sessions ?? [])
      .map((s: any) => {
        const statusCode: string = s.attendance_session_status?.code ?? ""
        const flags = ((s.flag_reasons ?? []) as FlagReason[]).map(toStudentFlag)
        return {
          sessionId: s.attendance_session_id,
          dateKey: manilaDateKey(s.started_at),
          dateLabel: formatDate(manilaDateKey(s.started_at)),
          timeIn: manilaTime24(s.started_at),
          timeOut: manilaTime24(s.ended_at),
          timeInLabel: manilaClock(s.started_at),
          timeOutLabel: manilaClock(s.ended_at),
          statusCode,
          statusLabel: statusCode ? statusInfo(statusCode).label : "",
          isFlagged: flags.length > 0,
          flags,
        }
      })
      // which scenario may pick which status is sessionsForScenario's job
      .filter((r) => r.statusCode)

    return { ok: true, data: rows }
  } catch (err) {
    console.error("[getMySessionsForRequest] failed", err)
    return {
      ok: false,
      error: "Failed to load your sessions. Please try again.",
    }
  }
}

// Dashboard notice (Concern 1 Step 8b): how many flagged sessions still need the
// student's explanation (none sent, withdrawn, declined, or a newer flag since).
export async function getMyFlagSummary(): Promise<
  | { ok: true; data: { needExplanation: number } }
  | { ok: false; error: string }
> {
  try {
    const supabase = await createSupabaseServerClient()
    const service = createSupabaseServiceClient()

    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return { ok: false, error: "Not authenticated" }

    const primary = await resolveActiveStudentEnrollment(service, user.id)
    if (!primary) return { ok: true, data: { needExplanation: 0 } }

    const { data, error } = await service
      .from("attendance_session")
      .select(
        `attendance_session_id, flag_reasons,
         appeal ( appeal_id, created_at, resolved_at, resolution_note, requested_time_in, requested_time_out,
                  appeal_status:appeal_status_id ( code ) )`
      )
      .eq("enrollment_id", primary.enrollmentId)
      .eq("is_flagged", true)

    if (error) {
      console.error("[getMyFlagSummary] query failed", error)
      return { ok: false, error: "Failed to load your flagged sessions." }
    }

    type Row = {
      flag_reasons: FlagReason[] | null
      appeal: {
        appeal_id: string
        created_at: string
        resolved_at: string | null
        resolution_note: string | null
        requested_time_in: string | null
        requested_time_out: string | null
        appeal_status: { code: string } | null
      }[] | null
    }

    const needExplanation = ((data ?? []) as unknown as Row[]).filter((s) => {
      const { state } = explainState(
        s.flag_reasons ?? [],
        (s.appeal ?? []).map((a) => ({
          appeal_id: a.appeal_id,
          status: a.appeal_status?.code ?? "",
          has_requested_times: !!(a.requested_time_in || a.requested_time_out),
          created_at: a.created_at,
          resolved_at: a.resolved_at,
          resolution_note: a.resolution_note,
        }))
      )
      return needsExplanation(state)
    }).length

    return { ok: true, data: { needExplanation } }
  } catch (err) {
    console.error("[getMyFlagSummary] failed", err)
    return { ok: false, error: "Failed to load your flagged sessions." }
  }
}
