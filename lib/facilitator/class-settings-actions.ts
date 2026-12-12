"use server"

// The facilitator's own class settings: the daily cutoff (editable) and the
// required hours (read-only). Concern 2 Step 3.

import { revalidatePath } from "next/cache"
import { createSupabaseServerClient } from "@/lib/supabase/server-client"
import { createSupabaseServiceClient } from "@/lib/supabase/service-client"
import { lookupId } from "@/lib/lookups"
import { formatClassLabel } from "@/lib/shared/class-label"
import { formatSectionCutoffTime, isValidCutoff } from "@/lib/shared/cutoff-time"

export interface ClassSettings {
  sectionId: string
  label: string
  /** "HH:MM" */
  dailyCutoffTime: string
  requiredHourTotal: number
}

export type ClassSettingsResult = { ok: true; data: ClassSettings | null } | { ok: false; error: string }

export type SaveCutoffResult =
  | { ok: true; voided: number; cutoff: string }
  | { ok: false; error: string }

const TIME_ERROR = "Enter a time from 12:00 AM to 11:59 PM."

export async function getMyClassSettings(): Promise<ClassSettingsResult> {
  try {
    const supabase = await createSupabaseServerClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return { ok: false, error: "Not authenticated" }

    const service = createSupabaseServiceClient()
    const activeStatusId = await lookupId("section_status", "active")
    const { data, error } = await service
      .from("section")
      .select(
        "section_id, course_code, daily_cutoff_time, required_hour_total, term:term_id!inner(is_active), adviser:adviser_user_id(full_name)"
      )
      .eq("adviser_user_id", user.id)
      .eq("section_status_id", activeStatusId)
      .eq("term.is_active", true)
      .maybeSingle()
    if (error) throw error
    if (!data) return { ok: true, data: null }

    const row = data as any
    return {
      ok: true,
      data: {
        sectionId: row.section_id,
        label: formatClassLabel({ courseCode: row.course_code, facilitatorName: row.adviser?.full_name }),
        dailyCutoffTime: formatSectionCutoffTime(row.daily_cutoff_time),
        requiredHourTotal: row.required_hour_total,
      },
    }
  } catch (err: any) {
    console.error("[getMyClassSettings]", err?.message ?? err)
    return { ok: false, error: "Class settings couldn't be loaded." }
  }
}

export async function saveDailyCutoff(sectionId: string, hm: string): Promise<SaveCutoffResult> {
  try {
    if (!isValidCutoff(hm)) return { ok: false, error: TIME_ERROR }
    // User-context client, never the service client: auth.uid() inside the RPC is
    // both the permission check and the audit log's actor.
    const supabase = await createSupabaseServerClient()
    const { data, error } = await supabase.rpc("set_section_daily_cutoff", {
      p_section_id: sectionId,
      p_cutoff: hm,
    })
    if (error) {
      const m = error.message
      if (m.includes("not authorized")) return { ok: false, error: "You can only change your own class's cutoff." }
      if (m.includes("class is not active"))
        return { ok: false, error: "This class isn't active, so its cutoff can't be changed." }
      if (m.includes("invalid daily cutoff")) return { ok: false, error: TIME_ERROR }
      if (m.includes("class not found")) return { ok: false, error: "That class couldn't be found." }
      throw error
    }
    revalidatePath("/facilitator/my-students")
    return { ok: true, voided: Number(data ?? 0), cutoff: hm }
  } catch (err: any) {
    console.error("[saveDailyCutoff]", err?.message ?? err)
    return { ok: false, error: "The cutoff couldn't be saved. Try again." }
  }
}
