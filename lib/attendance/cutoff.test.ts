import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  closedDetail,
  cutoffHmFromVoidReason,
  cutoffRecheckDelay,
  timeOutBeforeText,
  VOID_REQUEST_SENT,
  isPastCutoffToday,
  pastCutoffMessage,
  QR_CLOSED_HINT,
  voidedNotice,
} from "@/lib/attendance/cutoff"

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

// Manila is UTC+8, so 23:59 Manila on Dec 12 = 15:59 UTC.
const at = (utc: string) => new Date(utc)

describe("isPastCutoffToday", () => {
  it("is past strictly after the Manila cutoff", () => {
    expect(isPastCutoffToday("23:59:00", at("2026-12-12T15:58:00Z"))).toBe(false)
    expect(isPastCutoffToday("23:59:00", at("2026-12-12T15:59:30Z"))).toBe(true)
    // 00:30 the next Manila day: the new day's cutoff is still ahead
    expect(isPastCutoffToday("23:59:00", at("2026-12-12T16:30:00Z"))).toBe(false)
  })
  it("handles an afternoon cutoff", () => {
    expect(isPastCutoffToday("17:00", at("2026-12-12T08:59:59Z"))).toBe(false)
    expect(isPastCutoffToday("17:00", at("2026-12-12T09:00:01Z"))).toBe(true)
  })
  it("is false when the cutoff is unknown", () => {
    expect(isPastCutoffToday(null)).toBe(false)
    expect(isPastCutoffToday("garbage")).toBe(false)
  })
})

describe("messages", () => {
  it("refused time-in", () => {
    expect(pastCutoffMessage("23:59:00")).toBe(
      "Attendance for today is closed — the daily cutoff (11:59\u00a0PM) has passed."
    )
    expect(pastCutoffMessage(null)).toBe("Attendance for today is closed — the daily cutoff has passed.")
  })
  it("closed detail", () => {
    expect(closedDetail("17:00")).toBe("The daily cutoff (5:00\u00a0PM) has passed. You can time in again tomorrow.")
  })
  it("never breaks a time or (0 hours) across lines", () => {
    expect(closedDetail("17:00")).not.toContain("5:00 PM") // the plain-space form
    expect(voidedNotice("2026-12-12T15:59:00+00:00").title).toContain("(0\u00a0hours)")
  })
  it("the pop-up hint doesn't repeat the closed detail", () => {
    expect(QR_CLOSED_HINT).not.toMatch(/tomorrow/i)
  })
  it("void notice", () => {
    expect(voidedNotice("2026-12-12T15:59:00+00:00").title).toBe(
      "Your session was voided (0\u00a0hours) — you didn't time out before the 11:59\u00a0PM cutoff."
    )
  })
})

describe("cutoffHmFromVoidReason", () => {
  it("reads the cutoff the void reason names", () => {
    const r = (t: string) => `Auto-voided: not timed out before the ${t} daily cutoff.`
    expect(cutoffHmFromVoidReason(r("5:00 PM"))).toBe("17:00")
    expect(cutoffHmFromVoidReason(r("11:59 PM"))).toBe("23:59")
    expect(cutoffHmFromVoidReason(r("12:05 AM"))).toBe("00:05")
    expect(cutoffHmFromVoidReason(r("12:30 PM"))).toBe("12:30")
  })
  it("is null for any other reason", () => {
    expect(cutoffHmFromVoidReason("Duplicate entry")).toBeNull()
    expect(cutoffHmFromVoidReason(null)).toBeNull()
  })
})

describe("timed-in wording and re-check timing", () => {
  it("timeOutBeforeText", () => {
    expect(timeOutBeforeText("2026-12-12T15:59:00Z")).toBe("time out before 11:59\u00a0PM")
  })
  it("fires 1.5 s after the cutoff on the server clock", () => {
    expect(cutoffRecheckDelay("2026-12-12T09:00:00Z", Date.parse("2026-12-12T08:59:00Z"))).toBe(61_500)
  })
  it("waits 5 s when already overdue (the load that just ran saw it open)", () => {
    expect(cutoffRecheckDelay("2026-12-12T09:00:00Z", Date.parse("2026-12-12T09:00:05Z"))).toBe(5_000)
  })
  it("request-sent line", () => {
    expect(VOID_REQUEST_SENT).toBe("Request sent — your facilitator will review it.")
  })
})
