import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { auditLogRangeStart, formatAuditLogTimestamp, sanitizeLogSummary } from "@/lib/admin/audit-log"

// These run on the server too (audit page, admin dashboard, export route),
// where the clock zone is UTC: they must come out in Manila time anyway.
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

describe("formatAuditLogTimestamp (Manila)", () => {
  it("calls a change from 1:30 AM Manila today 'Today', with the Manila time", () => {
    vi.setSystemTime(new Date("2026-12-11T01:00:00Z")) // 9 AM Dec 11, Manila
    // 1:30 AM Dec 11 in Manila is still Dec 10 in UTC
    expect(formatAuditLogTimestamp("2026-12-10T17:30:00Z")).toBe("Today at 1:30 AM")
  })

  it("calls yesterday (Manila) 'Yesterday'", () => {
    vi.setSystemTime(new Date("2026-12-11T09:00:00Z")) // 5 PM Dec 11, Manila
    expect(formatAuditLogTimestamp("2026-12-10T06:05:00Z")).toBe("Yesterday at 2:05 PM")
  })

  it("older changes show the Manila date", () => {
    vi.setSystemTime(new Date("2026-12-11T09:00:00Z"))
    // 1:30 AM Dec 5, Manila (Dec 4 in UTC)
    expect(formatAuditLogTimestamp("2026-12-04T17:30:00Z")).toBe("December 5, 2026 · 1:30 AM")
  })
})

describe("auditLogRangeStart (Manila)", () => {
  it("starts at midnight Manila, N days back from today in Manila", () => {
    vi.setSystemTime(new Date("2026-12-10T17:30:00Z")) // 1:30 AM Dec 11, Manila
    expect(auditLogRangeStart("7d")).toBe("2026-12-03T16:00:00.000Z") // Dec 4 00:00 Manila
    expect(auditLogRangeStart("30d")).toBe("2026-11-10T16:00:00.000Z") // Nov 11 00:00 Manila
    expect(auditLogRangeStart("all")).toBeNull()
  })
})

describe("sanitizeLogSummary timestamps (Manila)", () => {
  it("shows a changed time-in in Manila time", () => {
    const summary = sanitizeLogSummary({
      summary: "",
      changed_fields: ["started_at"],
      old_data: { started_at: "2026-12-10T17:30:00+00:00" },
      new_data: { started_at: "2026-12-11T00:00:00+00:00" },
      tableLabel: "Attendance Session",
      uuidMap: {},
    })
    expect(summary).toBe("Attendance Session updated (started at: 'Dec 11, 1:30 AM' → 'Dec 11, 8:00 AM')")
  })
})
