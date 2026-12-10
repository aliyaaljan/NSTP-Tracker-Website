"use server"

import "server-only"
import { createSupabaseServerClient } from "@/lib/supabase/server-client"
import { createSupabaseServiceClient } from "@/lib/supabase/service-client"
import { resolveActiveStudentEnrollment } from "@/lib/student/enrollment"
import { manilaDateKey, manilaClock, formatDate } from "@/lib/student/leader/scan-history"
import { STUDENT_VISIBLE_FLAG_CODES } from "@/lib/attendance/flag-reasons"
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

    const rows: AttendanceHistoryRow[] = details
      .map(toStudentView)
      .map((s) => ({
        ...s,
        // Until Concern 1 Step 8, students only get the student-visible codes.
        flag_reasons: s.flag_reasons.filter((f) =>
          STUDENT_VISIBLE_FLAG_CODES.has(f.code)
        ),
      }))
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
// student can request a restore) and surfaces each session's status + off-site
// flag.
export type RequestSessionOption = {
  sessionId: string
  dateKey: string // YYYY-MM-DD (Manila) — feeds the correction date
  dateLabel: string // readable
  timeIn: string // HH:MM 24h (Manila) for input pre-fill; "" if none
  timeOut: string // HH:MM 24h (Manila); "" if none
  timeInLabel: string // 12h display
  timeOutLabel: string // 12h display
  statusCode: string
  isFlagged: boolean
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
      .map((s: any) => ({
        sessionId: s.attendance_session_id,
        dateKey: manilaDateKey(s.started_at),
        dateLabel: formatDate(manilaDateKey(s.started_at)),
        timeIn: manilaTime24(s.started_at),
        timeOut: manilaTime24(s.ended_at),
        timeInLabel: manilaClock(s.started_at),
        timeOutLabel: manilaClock(s.ended_at),
        statusCode: s.attendance_session_status?.code ?? "",
        // student-visible codes only (STUDENT_VISIBLE_FLAG_CODES) — the rest are facilitator-only
        isFlagged: ((s.flag_reasons ?? []) as { code?: string }[]).some((r) =>
          STUDENT_VISIBLE_FLAG_CODES.has(r.code ?? "")
        ),
      }))
      // in-progress ('open') sessions aren't correctable via a request
      .filter((r) => r.statusCode && r.statusCode !== "open")

    return { ok: true, data: rows }
  } catch (err) {
    console.error("[getMySessionsForRequest] failed", err)
    return {
      ok: false,
      error: "Failed to load your sessions. Please try again.",
    }
  }
}
