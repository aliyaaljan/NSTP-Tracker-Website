// A fake of the Supabase client parts used by subscribePrivateChannel (tests only).
import { vi } from "vitest"
import type { PrivateChannelClient } from "@/lib/realtime/private-channel"

export type Status = "SUBSCRIBED" | "CLOSED" | "CHANNEL_ERROR" | "TIMED_OUT"
export type FakeChannel = {
  topic: string
  opts: unknown
  handlers: Map<string, (m: { payload: unknown }) => void>
  status?: (s: Status) => void
}

export function makeClient(session: unknown = { user: { id: "u1" }, access_token: "tok" }) {
  const channels: FakeChannel[] = []
  const raw = {
    auth: { getSession: vi.fn(async () => ({ data: { session }, error: null })) },
    realtime: { setAuth: vi.fn(async () => {}) },
    channel: vi.fn((topic: string, opts: unknown) => {
      const ch = {
        topic,
        opts,
        handlers: new Map<string, (m: { payload: unknown }) => void>(),
        status: undefined as undefined | ((s: Status) => void),
        on(_t: string, f: { event: string }, cb: (m: { payload: unknown }) => void) {
          ch.handlers.set(f.event, cb)
          return ch
        },
        subscribe(cb: (s: Status) => void) {
          ch.status = cb
          return ch
        },
      }
      channels.push(ch)
      return ch
    }),
    removeChannel: vi.fn(async () => "ok"),
  }
  return { client: raw as unknown as PrivateChannelClient, raw, channels }
}
