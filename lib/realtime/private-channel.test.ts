import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { subscribePrivateChannel, type PrivateChannelOptions } from "@/lib/realtime/private-channel"
import { makeClient } from "@/test/fake-realtime"

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const flush = () => vi.advanceTimersByTimeAsync(0)
const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms)

function setup(over: Partial<PrivateChannelOptions> = {}, session?: unknown) {
  const fake = session === undefined ? makeClient() : makeClient(session)
  const onMessage = vi.fn()
  const onResync = vi.fn()
  const stop = subscribePrivateChannel(fake.client, {
    topic: (uid) => `attendance-user:${uid}`,
    events: ["session_changed", "cutoff_changed"],
    onMessage,
    onResync,
    ...over,
  })
  return { ...fake, onMessage, onResync, stop }
}

describe("subscribePrivateChannel", () => {
  it("joins the user's private topic with their token", async () => {
    const t = setup()
    await flush()
    expect(t.raw.realtime.setAuth).toHaveBeenCalledWith("tok")
    expect(t.raw.channel).toHaveBeenCalledWith("attendance-user:u1", { config: { private: true } })
    expect([...t.channels[0].handlers.keys()]).toEqual(["session_changed", "cutoff_changed"])
  })

  it("passes each broadcast payload to onMessage", async () => {
    const t = setup()
    await flush()
    t.channels[0].handlers.get("session_changed")!({ payload: { status: "voided" } })
    expect(t.onMessage).toHaveBeenCalledWith("session_changed", { status: "voided" })
  })

  it("reports joined, then rejoined, on every SUBSCRIBED", async () => {
    const t = setup()
    await flush()
    t.channels[0].status!("SUBSCRIBED")
    t.channels[0].status!("SUBSCRIBED")
    expect(t.onResync.mock.calls).toEqual([["joined"], ["rejoined"]])
  })

  it("rebuilds a channel the server closed, after 1 s", async () => {
    const t = setup()
    await flush()
    t.channels[0].status!("SUBSCRIBED")
    t.channels[0].status!("CLOSED")
    expect(t.channels).toHaveLength(1)
    await tick(999)
    expect(t.channels).toHaveLength(1)
    await tick(1)
    expect(t.channels).toHaveLength(2)
    t.channels[1].status!("SUBSCRIBED")
    expect(t.onResync).toHaveBeenLastCalledWith("rejoined")
  })

  it("backs off 1 s, 2 s and resets after a join", async () => {
    const t = setup()
    await flush()
    t.channels[0].status!("CLOSED")
    await tick(1000)
    t.channels[1].status!("CLOSED")
    await tick(1999)
    expect(t.channels).toHaveLength(2)
    await tick(1)
    expect(t.channels).toHaveLength(3)
    t.channels[2].status!("SUBSCRIBED")
    t.channels[2].status!("CLOSED")
    await tick(1000)
    expect(t.channels).toHaveLength(4)
  })

  it("CHANNEL_ERROR refreshes the session but keeps the channel", async () => {
    const t = setup()
    await flush()
    t.channels[0].status!("CHANNEL_ERROR")
    await flush()
    expect(t.raw.auth.getSession).toHaveBeenCalledTimes(2)
    expect(t.channels).toHaveLength(1)
  })

  it("stop() removes the channel and ignores its CLOSED", async () => {
    const t = setup()
    await flush()
    t.stop()
    expect(t.raw.removeChannel).toHaveBeenCalledWith(t.channels[0])
    t.channels[0].status!("CLOSED")
    await tick(60_000)
    expect(t.channels).toHaveLength(1)
    expect(t.onResync).not.toHaveBeenCalled()
  })

  it("stop() before the session loads creates nothing", async () => {
    const t = setup()
    t.stop()
    await flush()
    expect(t.raw.channel).not.toHaveBeenCalled()
  })

  it("signed out → no channel, no retry", async () => {
    const t = setup({}, null)
    await tick(60_000)
    expect(t.raw.channel).not.toHaveBeenCalled()
    expect(t.raw.auth.getSession).toHaveBeenCalledTimes(1)
  })

  it("a string topic is used as-is", async () => {
    const t = setup({ topic: "adviser:x" })
    await flush()
    expect(t.channels[0].topic).toBe("adviser:x")
  })
})
