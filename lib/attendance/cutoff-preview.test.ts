import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  cutoffSavedMessage,
  isOverdueUnder,
  timedInLabel,
  voidWarningText,
} from "@/lib/attendance/cutoff-preview"

const realTz = process.env.TZ
beforeEach(() => {
  process.env.TZ = "UTC"
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  if (realTz === undefined) delete process.env.TZ
  else process.env.TZ = realTz
})

describe("isOverdueUnder (Manila, mirrors section_cutoff_at)", () => {
  const onePm = "2026-12-12T05:00:00Z" // 1:00 PM Dec 12, Manila
  it("is overdue strictly after the cutoff", () => {
    expect(isOverdueUnder(onePm, "14:00", new Date("2026-12-12T06:30:00Z"))).toBe(true)
    expect(isOverdueUnder(onePm, "14:00", new Date("2026-12-12T05:30:00Z"))).toBe(false)
    expect(isOverdueUnder(onePm, "14:00", new Date("2026-12-12T06:00:00Z"))).toBe(false)
  })
  it("uses the Manila day the session started", () => {
    // 11 PM Dec 11 Manila; now 12:30 AM Dec 12 Manila
    expect(isOverdueUnder("2026-12-11T15:00:00Z", "23:59", new Date("2026-12-11T16:30:00Z"))).toBe(true)
  })
})

describe("messages", () => {
  it("warning text", () => {
    expect(voidWarningText(1)).toBe("1 student is timed in right now — their session will be voided (0\u00a0hours).")
    expect(voidWarningText(3)).toBe("3 students are timed in right now — their sessions will be voided (0\u00a0hours).")
  })
  it("saved message", () => {
    expect(cutoffSavedMessage("15:00", 0, 0)).toBe("Daily cutoff updated to 3:00 PM.")
    expect(cutoffSavedMessage("13:00", 2, 1)).toBe(
      "Daily cutoff updated to 1:00 PM. 2 sessions were voided. 1 student is timed in and must time out before then."
    )
  })
  it("time-in label shows the day only when it is not today", () => {
    const now = new Date("2026-12-12T06:00:00Z")
    expect(timedInLabel("2026-12-12T05:12:00Z", now)).toBe("1:12 PM")
    expect(timedInLabel("2026-12-11T15:02:00Z", now)).toBe("Dec 11, 11:02 PM")
  })
})
