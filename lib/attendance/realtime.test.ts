import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { subscribeToAttendanceSignal } from "@/lib/attendance/realtime"
import { makeClient } from "@/test/fake-realtime"

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms)

async function setup() {
  const fake = makeClient()
  const onSignal = vi.fn()
  const stop = subscribeToAttendanceSignal(onSignal, fake.client)
  await tick(0)
  return { ...fake, onSignal, stop, emit: (event: string) => fake.channels[0].handlers.get(event)!({ payload: {} }) }
}

describe("subscribeToAttendanceSignal", () => {
  it("coalesces a burst into one re-read", async () => {
    const t = await setup()
    t.channels[0].status!("SUBSCRIBED")
    t.emit("cutoff_changed")
    await tick(100)
    t.emit("session_changed")
    await tick(149) // 249 ms after the first event
    expect(t.onSignal).not.toHaveBeenCalled()
    await tick(1)
    expect(t.onSignal).toHaveBeenCalledTimes(1)
    await tick(1000)
    expect(t.onSignal).toHaveBeenCalledTimes(1)
  })

  it("re-reads after a rejoin", async () => {
    const t = await setup()
    t.channels[0].status!("SUBSCRIBED")
    await tick(250)
    expect(t.onSignal).toHaveBeenCalledTimes(1)
    t.channels[0].status!("SUBSCRIBED")
    await tick(250)
    expect(t.onSignal).toHaveBeenCalledTimes(2)
  })

  it("stop cancels a pending re-read", async () => {
    const t = await setup()
    t.emit("session_changed")
    t.stop()
    await tick(1000)
    expect(t.onSignal).not.toHaveBeenCalled()
  })

  it("listens only to session_changed and cutoff_changed", async () => {
    const t = await setup()
    expect([...t.channels[0].handlers.keys()]).toEqual(["session_changed", "cutoff_changed"])
    expect(t.channels[0].topic).toBe("attendance-user:u1")
  })
})
