import "server-only"
import type { SupabaseClient } from "@supabase/supabase-js"
import type { FlagReason } from "@/lib/attendance/flag-reasons"
import { dtrDate, dtrTime } from "@/lib/attendance/staff-session"
import { formatClassLabel } from "@/lib/shared/class-label"
import { EXPLAIN_APPEAL_SELECT, toExplainRequests, type EmbeddedExplainAppeal } from "@/lib/student/flag-explain"
import {
  clearedChips,
  flagChips,
  type ClearedFlagRow,
  type FlaggedRowBase,
  type FlaggedSessionRow,
} from "@/lib/admin/flagged-sessions"

// Admin → Flagged Sessions (Concern 1, Step 14): one read of every current
// student's flagged session and every clear of a session's flags, across all
// classes. "Current" = an active enrollment, the Student List's Active view
// (Charles 2026-12-12). Staff data: admins only.

/** Supabase returns at most 1,000 rows per read. */
export const FLAGGED_ROW_LIMIT = 1000
export const FLAGGED_LOAD_ERROR = "Couldn't load flagged sessions."

// enrollment and enrollment_status are !inner so the flagged-session read can
// filter on the status (the same nested-filter form as lib/facilitator/appeal-actions.ts).
const ENROLLMENT_SELECT = `enrollment!inner (
    enrollment_id,
    enrollment_status!inner ( code ),
    student:student_user_id ( full_name, email, student_number, avatar_url ),
    section:section_id (
      course_code, adviser_user_id,
      adviser:adviser_user_id ( full_name ),
      term:term_id ( school_year )
    )
  )`

const SESSION_FIELDS = `attendance_session_id, started_at, ended_at, flag_reasons,
  attendance_session_status:attendance_session_status_id ( code ),
  ${ENROLLMENT_SELECT}`

const FLAGGED_SELECT = `${SESSION_FIELDS},
  ${EXPLAIN_APPEAL_SELECT}`

const CLEARED_SELECT = `attendance_flag_clearance_id, cleared_at, note, appeal_id, cleared_flag_reasons,
  cleared_by:cleared_by_user_id ( full_name, role:role_id ( code ) ),
  session:attendance_session_id ( ${SESSION_FIELDS} )`

type EnrollmentDb = {
  enrollment_id: string
  enrollment_status: { code: string } | null
  student: {
    full_name: string | null
    email: string | null
    student_number: string | null
    avatar_url: string | null
  } | null
  section: {
    course_code: string | null
    adviser_user_id: string | null
    adviser: { full_name: string | null } | null
    term: { school_year: string | null } | null
  } | null
}

type SessionDb = {
  attendance_session_id: string
  started_at: string | null
  ended_at: string | null
  flag_reasons: FlagReason[] | null
  attendance_session_status: { code: string } | null
  enrollment: EnrollmentDb | null
}

type FlaggedDb = SessionDb & { appeal: EmbeddedExplainAppeal[] | null }

type ClearedDb = {
  attendance_flag_clearance_id: string
  cleared_at: string
  note: string | null
  appeal_id: string | null
  cleared_flag_reasons: FlagReason[] | null
  cleared_by: { full_name: string | null; role: { code: string } | null } | null
  session: SessionDb | null
}

export type FlaggedSessionsResult =
  | { ok: true; flagged: FlaggedSessionRow[]; cleared: ClearedFlagRow[]; truncated: boolean }
  | { ok: false; error: string }

function isCurrent(e: EnrollmentDb | null | undefined): e is EnrollmentDb {
  return e?.enrollment_status?.code === "active"
}

function baseRow(s: SessionDb, e: EnrollmentDb): FlaggedRowBase {
  const section = e.section
  return {
    sessionId: s.attendance_session_id,
    enrollmentId: e.enrollment_id,
    studentName: e.student?.full_name || "Unknown student",
    email: e.student?.email ?? "",
    studentNumber: e.student?.student_number ?? null,
    avatarUrl: e.student?.avatar_url ?? null,
    classLabel: formatClassLabel({
      courseCode: section?.course_code,
      facilitatorName: section?.adviser?.full_name,
      schoolYear: section?.term?.school_year,
    }),
    courseCode: section?.course_code ?? "",
    adviserUserId: section?.adviser_user_id ?? null,
    adviserName: section?.adviser?.full_name || "Unassigned",
    schoolYear: section?.term?.school_year ?? null,
    startedAt: s.started_at,
    date: dtrDate(s.started_at),
    timeIn: dtrTime(s.started_at),
    timeOut: dtrTime(s.ended_at),
    status: s.attendance_session_status?.code ?? "",
  }
}

/**
 * `role` is the caller's role code (getAppUserRole); `service` the
 * service-role client. Both lists come newest first.
 */
export async function loadFlaggedSessions(
  role: string | null,
  service: SupabaseClient
): Promise<FlaggedSessionsResult> {
  if (role !== "admin") return { ok: false, error: "Unauthorized" }

  try {
    const [flaggedRes, clearedRes] = await Promise.all([
      service
        .from("attendance_session")
        .select(FLAGGED_SELECT)
        .eq("is_flagged", true)
        .eq("enrollment.enrollment_status.code", "active")
        .order("started_at", { ascending: false })
        .limit(FLAGGED_ROW_LIMIT),
      service
        .from("attendance_flag_clearance")
        .select(CLEARED_SELECT)
        .order("cleared_at", { ascending: false })
        .limit(FLAGGED_ROW_LIMIT),
    ])
    const error = flaggedRes.error ?? clearedRes.error
    if (error) throw new Error(error.message)

    const flaggedDb = (flaggedRes.data ?? []) as unknown as FlaggedDb[]
    // The read already keeps current students; checked again here so a
    // changed filter can never list a dropped student.
    const flagged: FlaggedSessionRow[] = flaggedDb.flatMap((s) => {
      const flags = s.flag_reasons ?? []
      if (!isCurrent(s.enrollment) || flags.length === 0) return []
      return [{ ...baseRow(s, s.enrollment), flags: flagChips(flags, toExplainRequests(s.appeal)) }]
    })

    const cleared: ClearedFlagRow[] = ((clearedRes.data ?? []) as unknown as ClearedDb[]).flatMap((c) => {
      const s = c.session
      if (!s || !isCurrent(s.enrollment)) return []
      return [
        {
          ...baseRow(s, s.enrollment),
          clearanceId: c.attendance_flag_clearance_id,
          clearedAt: c.cleared_at,
          clearedDate: dtrDate(c.cleared_at),
          clearedTime: dtrTime(c.cleared_at),
          clearedBy: c.cleared_by?.full_name || "Unknown",
          clearedByRole: c.cleared_by?.role?.code ?? null,
          viaRequest: c.appeal_id != null,
          note: c.note,
          flags: clearedChips(c.cleared_flag_reasons ?? []),
          stillFlagged: (s.flag_reasons ?? []).length,
        },
      ]
    })

    return { ok: true, flagged, cleared, truncated: flaggedDb.length >= FLAGGED_ROW_LIMIT }
  } catch (err) {
    console.error("[loadFlaggedSessions] read failed", err)
    return { ok: false, error: FLAGGED_LOAD_ERROR }
  }
}
