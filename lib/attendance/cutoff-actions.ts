"use server"

// Who a new daily cutoff would affect (Concern 2 Step 3). Used by the
// facilitator's Class settings card and the admin Edit Class pop-up.

import { createSupabaseServerClient } from "@/lib/supabase/server-client"
import { createSupabaseServiceClient } from "@/lib/supabase/service-client"
import { lookupId } from "@/lib/lookups"
import { isValidCutoff } from "@/lib/shared/cutoff-time"
import { isOverdueUnder, type TimedInStudent } from "@/lib/attendance/cutoff-preview"

export type CutoffPreviewResult =
  | { ok: true; data: { timedInNow: number; wouldBeVoided: TimedInStudent[] } }
  | { ok: false; error: string }

export async function previewCutoffChange(sectionId: string, hm: string): Promise<CutoffPreviewResult> {
  try {
    if (!isValidCutoff(hm)) return { ok: false, error: "Enter a time from 12:00 AM to 11:59 PM." }
    const supabase = await createSupabaseServerClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return { ok: false, error: "Not authenticated" }
    const { data: advises } = await supabase.rpc("app_advises_section", { p_section_id: sectionId })
    if (!advises) return { ok: false, error: "Permission denied" }

    const service = createSupabaseServiceClient()
    const openId = await lookupId("attendance_session_status", "open")
    const { data, error } = await service
      .from("attendance_session")
      .select("started_at, enrollment:enrollment_id!inner(section_id, student:student_user_id(full_name))")
      .eq("attendance_session_status_id", openId)
      .eq("enrollment.section_id", sectionId)
      .order("started_at", { ascending: true })
    if (error) throw error

    const now = new Date()
    const open: TimedInStudent[] = (data ?? []).map((r: any) => ({
      name: r.enrollment?.student?.full_name || "Unknown student",
      startedAt: r.started_at,
    }))
    return {
      ok: true,
      data: { timedInNow: open.length, wouldBeVoided: open.filter((s) => isOverdueUnder(s.startedAt, hm, now)) },
    }
  } catch (err: any) {
    console.error("[previewCutoffChange]", err?.message ?? err)
    return { ok: false, error: "Couldn't check who is timed in. Try again." }
  }
}
