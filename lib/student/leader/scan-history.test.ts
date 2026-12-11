import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  formatDate,
  notScannedNames,
  scanDurationLabel,
  scanSessionView,
  scanStats,
  type ScanRecord,
} from "@/lib/student/leader/scan-history"

// formatDate also runs in a server action (History's session picker), where the
// clock zone is UTC; "Today" / "Yesterday" must follow the Manila day anyway.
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

describe("formatDate", () => {
  it("labels today and yesterday by the Manila day in the evening", () => {
    vi.setSystemTime(new Date("2026-12-11T09:00:00Z")) // 5 PM Dec 11, Manila
    expect(formatDate("2026-12-11")).toBe("Today")
    expect(formatDate("2026-12-10")).toBe("Yesterday")
  })

  it("labels today and yesterday by the Manila day after midnight", () => {
    vi.setSystemTime(new Date("2026-12-10T17:30:00Z")) // 1:30 AM Dec 11, Manila
    expect(formatDate("2026-12-11")).toBe("Today")
    expect(formatDate("2026-12-10")).toBe("Yesterday")
  })

  it("shows other days as a short date, and '—' when empty", () => {
    vi.setSystemTime(new Date("2026-12-11T09:00:00Z"))
    expect(formatDate("2026-12-07")).toBe("Mon, Dec 7")
    expect(formatDate("")).toBe("—")
  })
})

function rec(status: ScanRecord["status"], hours?: number, name = "TEST STUDENT"): ScanRecord {
  return { id: `${name}-${status}-${hours}`, name, date: "2026-12-11", generatedTime: "—", scannedTime: "—", status, hours }
}

describe("scanSessionView", () => {
  it("a finished session is Present, with its Manila time-out and hours", () => {
    expect(scanSessionView({ code: "closed", ended_at: "2026-12-11T06:02:00Z", duration_minute: 75 })).toEqual({
      status: "Present",
      timeOut: "2:02 PM",
      hours: 1.25,
    })
  })

  it("a session the facilitator adjusted is still Present", () => {
    expect(scanSessionView({ code: "corrected", ended_at: "2026-12-11T06:02:00Z", duration_minute: 11 })).toEqual({
      status: "Present",
      timeOut: "2:02 PM",
      hours: 0.18,
    })
  })

  it("a session under a minute is Present with 0 hours (after midnight Manila)", () => {
    expect(scanSessionView({ code: "closed", ended_at: "2026-12-10T18:02:00Z", duration_minute: 0 })).toEqual({
      status: "Present",
      timeOut: "2:02 AM",
      hours: 0,
    })
  })

  it("an open session is In progress, not timed out yet, with no hours", () => {
    expect(scanSessionView({ code: "open", ended_at: null, duration_minute: null })).toEqual({
      status: "In progress",
      timeOut: "Not timed out yet",
      hours: undefined,
    })
  })

  it("an auto-voided session is Voided with no time-out and 0 hours", () => {
    expect(scanSessionView({ code: "voided", ended_at: null, duration_minute: null })).toEqual({
      status: "Voided",
      timeOut: "No time-out",
      hours: 0,
    })
  })

  it("a session voided by hand keeps its time-out but counts 0 hours", () => {
    expect(scanSessionView({ code: "voided", ended_at: "2026-12-11T06:02:00Z", duration_minute: 90 })).toEqual({
      status: "Voided",
      timeOut: "2:02 PM",
      hours: 0,
    })
  })

  it("a missing session or an unknown status is never counted as Present", () => {
    expect(scanSessionView(null).status).toBe("In progress")
    expect(scanSessionView({ code: "mystery", ended_at: null, duration_minute: 30 }).status).toBe("In progress")
  })
})

describe("scanDurationLabel", () => {
  it("shows hours for Present (0.00, never '—'), 'Not counted' for Voided, '—' otherwise", () => {
    expect(scanDurationLabel({ status: "Present", hours: 1.25 })).toBe("1.25 hrs")
    expect(scanDurationLabel({ status: "Present", hours: 0 })).toBe("0.00 hrs")
    expect(scanDurationLabel({ status: "Voided", hours: 0 })).toBe("Not counted")
    expect(scanDurationLabel({ status: "In progress" })).toBe("—")
    expect(scanDurationLabel({ status: "Not Scanned", hours: 0 })).toBe("—")
  })
})

describe("scanStats", () => {
  it("counts and averages Present scans only", () => {
    expect(scanStats([rec("Present", 1), rec("Present", 0.5), rec("Voided", 0), rec("In progress")])).toEqual({
      presentCount: 2,
      averageHours: 0.75,
    })
  })

  it("is 0 / 0 when nothing is Present", () => {
    expect(scanStats([rec("Voided", 0), rec("In progress")])).toEqual({ presentCount: 0, averageHours: 0 })
    expect(scanStats([])).toEqual({ presentCount: 0, averageHours: 0 })
  })
})

describe("notScannedNames", () => {
  const roster = [
    { enrollmentId: "e-me", name: "TEST STUDENT LEADER" },
    { enrollmentId: "e-1", name: "Ana" },
    { enrollmentId: "e-2", name: "Ben" },
  ]

  it("lists roster students with no scan, leaving the leader out", () => {
    expect(notScannedNames(roster, [rec("Present", 1, "Ana")], "e-me")).toEqual(["Ben"])
  })

  it("a voided or in-progress scan still counts as scanned", () => {
    expect(notScannedNames(roster, [rec("Voided", 0, "Ben"), rec("In progress", undefined, "Ana")], "e-me")).toEqual([])
  })

  it("keeps everyone until the leader's enrollment is known", () => {
    expect(notScannedNames(roster, [], null)).toEqual(["TEST STUDENT LEADER", "Ana", "Ben"])
  })
})
