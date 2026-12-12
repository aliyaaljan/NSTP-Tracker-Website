"use server"

import { getAppUserRole } from "@/lib/auth-actions"
import { createSupabaseServerClient } from "@/lib/supabase/server-client"
import { createSupabaseServiceClient } from "@/lib/supabase/service-client"
import { getActiveTermMeta } from "@/lib/admin/active-term"
import { loadFlaggedSessions } from "@/lib/admin/flagged-sessions-data"
import type { ClearedFlagRow, FlaggedSessionRow } from "@/lib/admin/flagged-sessions"
import type { AdminCurrentUser } from "@/lib/admin/student-list"

export type FlaggedSessionsPageData = {
  flagged: FlaggedSessionRow[]
  cleared: ClearedFlagRow[]
  truncated: boolean
  error: string | null
  meta: { academicYear: string; semester: string }
  currentUser: AdminCurrentUser
}

/** Everything the admin Flagged Sessions page needs (admins only). */
export async function getFlaggedSessionsPageData(): Promise<FlaggedSessionsPageData> {
  const supabase = await createSupabaseServerClient()
  const [result, meta, { data: auth }] = await Promise.all([
    getAppUserRole().then((role) => loadFlaggedSessions(role, createSupabaseServiceClient())),
    getActiveTermMeta(supabase),
    supabase.auth.getUser(),
  ])
  const currentUser = await resolveCurrentUser(supabase, auth.user?.id)
  if (!result.ok) {
    return { flagged: [], cleared: [], truncated: false, error: result.error, meta, currentUser }
  }
  return { flagged: result.flagged, cleared: result.cleared, truncated: result.truncated, error: null, meta, currentUser }
}

// Same as the other admin list pages (e.g. lib/admin/student-list-actions.ts).
async function resolveCurrentUser(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  userId?: string
): Promise<AdminCurrentUser> {
  if (!userId) return { name: "Admin", role: "NSTP Admin" }
  const { data } = await supabase
    .from("app_user")
    .select("full_name, avatar_url")
    .eq("app_user_id", userId)
    .maybeSingle()
  if (!data?.full_name) return { name: "Admin", role: "NSTP Admin" }
  return { name: data.full_name, role: "NSTP Admin", avatarUrl: data.avatar_url ?? undefined }
}
