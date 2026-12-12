"use server"

import { getAppUserRole } from "@/lib/auth-actions"
import { createSupabaseServiceClient } from "@/lib/supabase/service-client"
import { adminStudentSessions, type AdminStudentSessionsResult } from "@/lib/admin/student-sessions"

/** Admin, read-only: one enrollment's sessions for the "View sessions" pop-up. */
export async function getStudentSessionsForAdmin(
  enrollmentId: string
): Promise<AdminStudentSessionsResult> {
  return adminStudentSessions(await getAppUserRole(), createSupabaseServiceClient(), enrollmentId)
}
