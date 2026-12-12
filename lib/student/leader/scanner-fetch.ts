"use server"

import { createSupabaseServerClient } from "@/lib/supabase/server-client"
import { createSupabaseServiceClient } from "@/lib/supabase/service-client"
import { lookupId } from "@/lib/lookups"
import type { ScanRecord } from "@/lib/student/leader/scan-history"
import { scanSessionView } from "@/lib/student/leader/scan-history"
import { manilaClock, manilaDateKey } from "@/lib/time/manila"

export async function fetchLeaderScanHistory(): Promise<ScanRecord[]> {
  const supabase = await createSupabaseServerClient()
  const service = createSupabaseServiceClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return []

  const qrScanSourceId = await lookupId("attendance_event_source", "qr_scan")

  const { data: records, error } = await service
    .from("attendance_event")
    .select(
      `
      attendance_event_id,
      effective_at,
      generated_at,
      attendance_session:attendance_session_id (
        ended_at,
        duration_minute,
        attendance_session_status:attendance_session_status_id ( code )
      ),
      enrollment!inner (
        student_user_id,
        app_user!inner (
          full_name
        )
      )
    `
    )
    .eq("recorded_by_user_id", user.id)
    .eq("attendance_event_source_id", qrScanSourceId)
    .order("effective_at", { ascending: false })

  if (error || !records) return []

  return records.map((row: any) => {
    const enrollmentRaw = row.enrollment
    const enrollment = Array.isArray(enrollmentRaw)
      ? enrollmentRaw[0]
      : enrollmentRaw
    const appUserRaw = enrollment?.app_user
    const appUser = Array.isArray(appUserRaw) ? appUserRaw[0] : appUserRaw
    const fullName: string = appUser?.full_name ?? "Unknown Student"

    const sessionRaw = row.attendance_session
    const session = Array.isArray(sessionRaw) ? sessionRaw[0] : sessionRaw
    const statusRaw = session?.attendance_session_status
    const statusRow = Array.isArray(statusRaw) ? statusRaw[0] : statusRaw

    return {
      id: row.attendance_event_id,
      name: fullName,
      date: manilaDateKey(row.effective_at),
      generatedTime: manilaClock(row.generated_at),
      scannedTime: manilaClock(row.effective_at),
      ...scanSessionView(
        session
          ? {
              code: statusRow?.code ?? null,
              ended_at: session.ended_at ?? null,
              duration_minute: session.duration_minute ?? null,
            }
          : null
      ),
    }
  })
}
