import "server-only"
import { createClient } from "@supabase/supabase-js"

function getServiceRoleEnvVars() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error(
      "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY"
    )
  }

  return { supabaseUrl, serviceRoleKey }
}

/** Header naming the signed-in user behind a service-role write; fn_audit_log
 *  (0001_schema.sql) reads it, on service-role requests only, as the Audit Log actor. */
export const AUDIT_ACTOR_HEADER = "x-nstp-actor"

/**
 * Service-role client (bypasses RLS). Pass `actorUserId`, the verified caller,
 * whenever it writes, so the Audit Log shows who did it instead of "System". Leave it
 * out for reads and for writes the system makes on its own (auto-voids).
 */
export function createSupabaseServiceClient(actorUserId?: string | null) {
  const { supabaseUrl, serviceRoleKey } = getServiceRoleEnvVars()

  return createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
    ...(actorUserId ? { global: { headers: { [AUDIT_ACTOR_HEADER]: actorUserId } } } : {}),
  })
}
