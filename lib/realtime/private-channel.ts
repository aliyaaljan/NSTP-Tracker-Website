// One private Realtime broadcast channel that survives drops (Concern 2 Step 6).
// Realtime never replays missed messages, so every (re)join calls onResync: the
// caller re-reads its data. A channel the server closes (e.g. expired token,
// Realtime restart) never rejoins by itself, so we build a new one. Client-only.
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js"

export type ResyncReason = "joined" | "rejoined"
export type PrivateChannelClient = Pick<SupabaseClient, "auth" | "realtime" | "channel" | "removeChannel">
export type PrivateChannelOptions = {
  /** A fixed topic, or one built from the signed-in user's id. */
  topic: string | ((uid: string) => string)
  events: readonly string[]
  onMessage: (event: string, payload: unknown) => void
  /** After every join: "joined" the first time, "rejoined" after a drop or rebuild. */
  onResync?: (reason: ResyncReason) => void
}

const REOPEN_BACKOFF_MS = [1_000, 2_000, 5_000, 10_000, 30_000] as const

export function subscribePrivateChannel(client: PrivateChannelClient, opts: PrivateChannelOptions): () => void {
  let stopped = false
  let channel: RealtimeChannel | null = null
  let reopenTimer: ReturnType<typeof setTimeout> | null = null
  let attempt = 0
  let everJoined = false

  const reopenLater = () => {
    if (stopped || reopenTimer) return
    const ms = REOPEN_BACKOFF_MS[Math.min(attempt, REOPEN_BACKOFF_MS.length - 1)]
    attempt++
    reopenTimer = setTimeout(() => {
      reopenTimer = null
      void open()
    }, ms)
  }

  const open = async () => {
    const { data, error } = await client.auth.getSession()
    if (stopped) return
    if (error) {
      reopenLater()
      return
    }
    const session = data.session
    if (!session) return // signed out: the page redirects; nothing to listen to
    await client.realtime.setAuth(session.access_token)
    if (stopped) return

    const topic = typeof opts.topic === "function" ? opts.topic(session.user.id) : opts.topic
    const ch = client.channel(topic, { config: { private: true } })
    for (const event of opts.events) {
      ch.on("broadcast", { event }, (msg: { payload?: unknown }) => opts.onMessage(event, msg.payload))
    }
    channel = ch
    ch.subscribe((status) => {
      if (stopped || channel !== ch) return
      if (status === "SUBSCRIBED") {
        attempt = 0
        const reason: ResyncReason = everJoined ? "rejoined" : "joined"
        everJoined = true
        opts.onResync?.(reason)
      } else if (status === "CLOSED") {
        channel = null
        reopenLater()
      } else if (status === "CHANNEL_ERROR") {
        void client.auth.getSession() // refreshes an expired token; the library rejoins on its own
      }
      // TIMED_OUT: the library rejoins on its own; the next SUBSCRIBED resyncs.
    })
  }

  void open()

  return () => {
    stopped = true
    if (reopenTimer) clearTimeout(reopenTimer)
    reopenTimer = null
    if (channel) void client.removeChannel(channel)
    channel = null
  }
}
