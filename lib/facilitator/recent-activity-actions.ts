"use server"

import { AUDIT_LOG_SELECT, mapAuditLogDbRow, type AuditLogDbRow } from "@/lib/admin/audit-log"
import { addSectionAuditNames, fetchAuditLookupMap } from "@/lib/admin/audit-log-lookups"
import { timeAgo } from "@/lib/shared/time-ago"
import { createSupabaseServerClient } from "@/lib/supabase/server-client"
import { createSupabaseServiceClient } from "@/lib/supabase/service-client"

export type RecentActivityItem = { summary: string; created_at_hours: string }

/** The caller's own changes in the last 7 days, newest first, in the Audit Log's wording. */
export async function getMyRecentActivity(): Promise<RecentActivityItem[]> {
  const supabase = await createSupabaseServerClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return []

  const service = createSupabaseServiceClient()
  const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
  const [lookups, res] = await Promise.all([
    fetchAuditLookupMap(service),
    service
      .from("audit_log_readable")
      .select(AUDIT_LOG_SELECT)
      .eq("app_user_id", user.id)
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(50),
  ])
  if (res.error) {
    console.error("[getMyRecentActivity]", res.error)
    return []
  }
  const rows = (res.data ?? []) as unknown as AuditLogDbRow[]
  await addSectionAuditNames(service, rows, lookups)
  const now = new Date()
  return rows
    .map((r) => mapAuditLogDbRow(r, lookups))
    .filter((e): e is NonNullable<typeof e> => e !== null)
    .map((e) => ({ summary: e.title, created_at_hours: timeAgo(e.createdAt, now) }))
}
