import { describe, expect, it } from "vitest"
import {
  STUDENT_FLAG_FOOTNOTE,
  flagCountLabel,
  studentFlagFootnote,
  toStudentFlag,
  type FlagReason,
} from "@/lib/attendance/flag-reasons"

const AT = "2026-12-10T04:19:00Z"

function reason(code: string, message: string, meta?: Record<string, unknown>): FlagReason {
  return { code, message, at: AT, ...(meta ? { meta } : {}) } as FlagReason
}

describe("toStudentFlag", () => {
  it("reuses the saved reason for an off-site time-in", () => {
    const f = toStudentFlag(
      reason("offsite_time_in", "Timed in ~750 m away from UP Baguio Social Hall.", {
        site_label: "UP Baguio Social Hall",
      })
    )
    expect(f).toEqual({
      code: "offsite_time_in",
      label: "Off-site time-in",
      message: "Timed in ~750 m away from UP Baguio Social Hall.",
      howToClear:
        "Tap \"Explain this flag\" and tell your facilitator where you were and why. Next time, time in only when you're at your site.",
      at: AT,
    })
  })

  it("reuses the saved reason for an off-site time-out", () => {
    const f = toStudentFlag(
      reason("offsite_time_out", "Timed out ~200 m away from UP Baguio Social Hall.")
    )
    expect(f.label).toBe("Timed out away from site")
    expect(f.message).toBe("Timed out ~200 m away from UP Baguio Social Hall.")
    expect(f.howToClear).toBe(
      "Tap \"Explain this flag\" and say where you were and why. Next time, time out before you leave your site."
    )
  })

  it("uses fixed student text for a new device", () => {
    const f = toStudentFlag(
      reason(
        "device_changed",
        "QR was generated on a different device than this student's previous time-in.",
        { device_id: "dev-123", ip_address: "10.0.0.1" }
      )
    )
    expect(f.label).toBe("New device")
    expect(f.message).toBe(
      "Your QR for this time-in was made on a different phone or browser than your last time-in."
    )
    expect(f.howToClear).toBe(
      "If you changed phones, used another browser, or cleared your browser data, tap \"Explain this flag\" and say so. Use the same phone and browser each time."
    )
  })

  it("never names the other student on a shared device", () => {
    const f = toStudentFlag(
      reason(
        "shared_device",
        "The device that generated this QR also generated a time-in for TEST, STUDENT today.",
        { others: [{ student_name: "TEST, STUDENT" }] }
      )
    )
    expect(f.label).toBe("Shared device")
    expect(f.message).toBe(
      "The phone used for this time-in was also used to time in another student today."
    )
    expect(f.howToClear).toBe(
      "Every student must make their QR on their own phone. If another phone was used for a good reason (e.g. your battery died), tap \"Explain this flag\" and say what happened."
    )
    expect(JSON.stringify(f)).not.toContain("TEST, STUDENT")
  })

  it("shows the scan distance but not the allowed limit", () => {
    const f = toStudentFlag(
      reason(
        "scan_distance",
        "QR was generated ~450 m from where it was scanned (allowed ~215 m).",
        { distance_m: 450, allowed_m: 215 }
      )
    )
    expect(f.label).toBe("QR generated far from scanner")
    expect(f.message).toBe("Your QR was made about 450 m from where it was scanned.")
    expect(f.howToClear).toBe(
      "Make your QR only when you're with the person scanning it. If your GPS was wrong, tap \"Explain this flag\" and say so."
    )
    expect(JSON.stringify(f)).not.toContain("215")
  })

  it("drops the number when a scan-distance flag has no distance", () => {
    const f = toStudentFlag(reason("scan_distance", "QR was generated far away."))
    expect(f.message).toBe("Your QR was made far from where it was scanned.")
  })

  it("uses fixed student text for a time-out from another device", () => {
    const f = toStudentFlag(
      reason("timeout_device_mismatch", "Timed out from a different device than the one used at time-in.")
    )
    expect(f.label).toBe("Timed out from another device")
    expect(f.message).toBe(
      "You timed out from a different phone or browser than the one you timed in with."
    )
    expect(f.howToClear).toBe(
      "Time out from the same phone and browser you timed in with. If you had to switch, tap \"Explain this flag\" and say why."
    )
  })

  it("never passes an unknown code's staff message through", () => {
    const f = toStudentFlag(reason("something_new", "Staff-only detail about TEST, STUDENT."))
    expect(f.code).toBe("something_new")
    expect(f.label).toBe("Flagged session")
    expect(f.message).toBe("This session was flagged for your facilitator to review.")
    expect(f.howToClear).toBe(
      "Tap \"Explain this flag\" and tell your facilitator what happened."
    )
    expect(JSON.stringify(f)).not.toContain("TEST, STUDENT")
  })

  it("never includes meta", () => {
    const f = toStudentFlag(reason("device_changed", "x", { device_id: "dev-123" }))
    expect(f).not.toHaveProperty("meta")
  })
})

describe("studentFlagFootnote", () => {
  it("says a counted session still counts", () => {
    expect(STUDENT_FLAG_FOOTNOTE).toBe(
      "This session still counts toward your hours unless your facilitator voids it."
    )
    expect(studentFlagFootnote("closed")).toBe(STUDENT_FLAG_FOOTNOTE)
    expect(studentFlagFootnote("corrected")).toBe(STUDENT_FLAG_FOOTNOTE)
  })

  it("says an in-progress session will count once timed out", () => {
    expect(studentFlagFootnote("open")).toBe(
      "This session will count once you time out, unless your facilitator voids it."
    )
  })

  it("says a voided session doesn't count", () => {
    expect(studentFlagFootnote("voided")).toBe(
      "This session is voided, so it doesn't count toward your hours."
    )
  })
})

describe("flagCountLabel", () => {
  it("names the number of active flags", () => {
    expect(flagCountLabel(1)).toBe("1 flag")
    expect(flagCountLabel(4)).toBe("4 flags")
    expect(flagCountLabel(2, true)).toBe("2 flags")
  })

  it("says flags were cleared when none are left but some were cleared", () => {
    expect(flagCountLabel(0, true)).toBe("Flags cleared")
  })

  it("is empty for a session that never had a flag", () => {
    expect(flagCountLabel(0)).toBe("")
  })
})

describe("flag-reasons exports", () => {
  it("no longer limits which codes a student sees", async () => {
    const mod = await import("@/lib/attendance/flag-reasons")
    expect(mod).not.toHaveProperty("STUDENT_VISIBLE_FLAG_CODES")
  })
})
