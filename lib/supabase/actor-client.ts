import "server-only"
import { createSupabaseServerClient } from "@/lib/supabase/server-client"
import { createSupabaseServiceClient } from "@/lib/supabase/service-client"

/**
 * A service-role client whose writes the Audit Log attributes to the signed-in caller.
 * For actions that check only the role (getAppUserRole) and so do not have the id.
 * Costs one auth call: when `user` is already at hand, use createSupabaseServiceClient(user.id).
 */
export async function createActorServiceClient() {
  const supabase = await createSupabaseServerClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  return createSupabaseServiceClient(user?.id ?? null)
}
