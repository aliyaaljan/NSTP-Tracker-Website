import "server-only"
import { createSupabaseServiceClient } from "@/lib/supabase/service-client"

export type NotificationChannel = "email" | "push"

const COLUMN = {
  email: "email_notifications_enabled",
  push: "push_notifications_enabled",
} as const

/**
 * Users (of `userIds`) who want this kind of notification. Read with the service
 * role: the caller is often someone else (a student notifying their facilitator)
 * and RLS hides other users' rows. Server-only on purpose: never make this a
 * server action, or anyone could look up anyone's settings. If the read fails,
 * everyone is notified (a missed notice is worse than an unwanted one).
 */
export async function usersWantingNotification(
  userIds: string[],
  channel: NotificationChannel
): Promise<Set<string>> {
  const unique = [...new Set(userIds.filter(Boolean))]
  if (unique.length === 0) return new Set()
  const service = createSupabaseServiceClient()
  const column = COLUMN[channel]
  const wanting = new Set<string>()
  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100)
    const { data, error } = await service
      .from("app_user")
      .select(`app_user_id, ${column}`)
      .in("app_user_id", chunk)
    if (error) {
      console.error(`[notify] couldn't read ${channel} settings; notifying anyway`, error.message)
      chunk.forEach((id) => wanting.add(id))
      continue
    }
    for (const row of (data ?? []) as unknown as Record<string, unknown>[]) {
      const id = row.app_user_id as string
      if (row[column] === false) console.info(`[notify] ${channel} off for ${id}; skipped`)
      else wanting.add(id)
    }
  }
  return wanting
}

export async function wantsNotification(userId: string, channel: NotificationChannel): Promise<boolean> {
  return (await usersWantingNotification([userId], channel)).has(userId)
}
