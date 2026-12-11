import "server-only"
import type { SupabaseClient } from "@supabase/supabase-js"
import { fetchSessionDetails } from "@/lib/attendance/session-detail"
import { toStaffSession, type StaffSession } from "@/lib/attendance/staff-session"

// Admin → Student List → "View sessions" (Concern 1, Step 13; Step 14 reuses it):
// every session of one enrollment, read-only, in the facilitator's Daily Time
// Record shape. STAFF data (device ids, IPs, the scanner's phone): admins only.

export type AdminStudentSessionsResult =
  | { ok: true; sessions: StaffSession[] }
  | { ok: false; error: string }

/**
 * `role` is the caller's role code (getAppUserRole); `service` the
 * service-role client (attendance_session_details isn't granted to users).
 * Sessions come oldest first, as the RPC returns them.
 */
export async function adminStudentSessions(
  role: string | null,
  service: SupabaseClient,
  enrollmentId: string
): Promise<AdminStudentSessionsResult> {
  if (role !== "admin") return { ok: false, error: "Unauthorized" }
  if (!enrollmentId) return { ok: false, error: "Enrollment ID is required." }
  try {
    const details = await fetchSessionDetails(service, enrollmentId)
    return { ok: true, sessions: details.map((d) => toStaffSession(d)) }
  } catch (err) {
    console.error("[adminStudentSessions] failed", err)
    return { ok: false, error: "Couldn't load this student's sessions." }
  }
}
