import "server-only"

import type { createSupabaseServerClient } from "@/lib/supabase/server-client"
import type { AuditLogDbRow } from "@/lib/admin/audit-log"

/** Adds class-status names, and the facilitators named in class rows, to an audit UUID map. */
export async function addSectionAuditNames(
  supabase: Awaited<ReturnType<typeof createSupabaseServerClient>>,
  rows: Array<Pick<AuditLogDbRow, "table_name" | "old_data" | "new_data">>,
  map: Record<string, string>
): Promise<void> {
  const ids = new Set<string>()
  for (const r of rows) {
    if (r.table_name !== "section") continue
    for (const d of [r.old_data, r.new_data]) {
      const id = d?.adviser_user_id
      if (typeof id === "string") ids.add(id)
    }
  }
  const [statuses, users] = await Promise.all([
    supabase.from("section_status").select("section_status_id, name"),
    ids.size
      ? supabase.from("app_user").select("app_user_id, full_name").in("app_user_id", [...ids])
      : Promise.resolve({ data: [] as { app_user_id: string; full_name: string | null }[] }),
  ])
  statuses.data?.forEach((s) => {
    map[s.section_status_id] = s.name
  })
  users.data?.forEach((u) => {
    if (u.full_name) map[u.app_user_id] = u.full_name
  })
}
