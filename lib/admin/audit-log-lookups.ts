import "server-only"

import type { SupabaseClient } from "@supabase/supabase-js"
import type { AuditLogDbRow } from "@/lib/admin/audit-log"

/** UUID → label for audit summaries: appeal/enrollment/session statuses and roles. */
export async function fetchAuditLookupMap(client: SupabaseClient): Promise<Record<string, string>> {
  const [
    { data: appealStatus },
    { data: enrollmentStatus },
    { data: roles },
    { data: attendanceStatus },
  ] = await Promise.all([
    client.from("appeal_status").select("appeal_status_id, name"),
    client.from("enrollment_status").select("enrollment_status_id, name"),
    client.from("role").select("role_id, code"),
    client.from("attendance_session_status").select("attendance_session_status_id, name"),
  ])

  const map: Record<string, string> = {}
  appealStatus?.forEach((s) => (map[s.appeal_status_id] = s.name.replace(/_/g, " ")))
  enrollmentStatus?.forEach((s) => (map[s.enrollment_status_id] = s.name))
  roles?.forEach((r) => (map[r.role_id] = r.code))
  attendanceStatus?.forEach((s) => (map[s.attendance_session_status_id] = s.name.replace(/_/g, " ")))
  return map
}

/** Adds class-status names, and the facilitators named in class rows, to an audit UUID map. */
export async function addSectionAuditNames(
  supabase: SupabaseClient,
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
