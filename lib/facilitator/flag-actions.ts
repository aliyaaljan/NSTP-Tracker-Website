"use server"

// A facilitator clearing a session's flags directly, without a request
// (Concern 1, Step 11a; locked Decision 7: a note is required, and the student
// sees it in their History). Admins can't clear flags directly (Decision 8), so
// only the class's own facilitator passes. No email or push: the student finds
// the clear in their History.

import { revalidatePath } from "next/cache"
import { createSupabaseServerClient } from "@/lib/supabase/server-client"
import { createSupabaseServiceClient } from "@/lib/supabase/service-client"
import { validateClearInput } from "@/lib/attendance/flag-clear"

export type ClearFlagsResult = { ok: true } | { ok: false; error: string }

/** Clears the flags with these codes from one session, recording why. */
export async function clearSessionFlags(
  sessionId: string,
  codes: string[],
  note: string
): Promise<ClearFlagsResult> {
  try {
    const input = validateClearInput(codes, note)
    if (!input.ok) return input
    if (typeof sessionId !== "string" || !sessionId) {
      return { ok: false, error: "That session couldn't be found." }
    }

    const supabase = await createSupabaseServerClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return { ok: false, error: "Not authenticated" }

    const service = createSupabaseServiceClient(user.id)
    const { data: session, error: readError } = await service
      .from("attendance_session")
      .select("attendance_session_id, enrollment:enrollment_id (section:section_id (adviser_user_id))")
      .eq("attendance_session_id", sessionId)
      .maybeSingle()
    if (readError) throw readError
    if (!session) return { ok: false, error: "That session couldn't be found." }

    // The class's own facilitator only (not admins: Decision 8).
    const adviserId = (session as any).enrollment?.section?.adviser_user_id ?? null
    if (adviserId !== user.id) return { ok: false, error: "Permission denied" }

    const { data: clearanceId, error } = await service.rpc("clear_session_flag_codes", {
      p_session_id: sessionId,
      p_cleared_by: user.id,
      p_codes: input.codes,
      p_note: input.note,
      p_appeal_id: null,
    })
    if (error) throw error
    if (!clearanceId) return { ok: false, error: "Those flags were already cleared." }

    revalidatePath("/facilitator/my-students")
    return { ok: true }
  } catch (err: any) {
    console.error("[clearSessionFlags]", err?.message ?? err)
    return { ok: false, error: "The flags couldn't be cleared. Try again." }
  }
}
