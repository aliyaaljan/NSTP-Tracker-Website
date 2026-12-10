import { describe, expect, it } from "vitest"
import {
  buildRenderedCalendar,
  formatDateKeyLong,
  isDateKey,
  yearMonthKey,
} from "@/lib/student/rendered-calendar"

describe("yearMonthKey", () => {
  it("pads the month index (0-11) to a 1-based two-digit month", () => {
    expect(yearMonthKey(2026, 10)).toBe("2026-11")
    expect(yearMonthKey(2025, 0)).toBe("2025-01")
  })
})

describe("isDateKey", () => {
  it("accepts a real YYYY-MM-DD date", () => {
    expect(isDateKey("2026-11-28")).toBe(true)
    expect(isDateKey("2024-02-29")).toBe(true)
  })

  it("rejects impossible, unpadded, empty and junk values", () => {
    expect(isDateKey("2026-02-30")).toBe(false)
    expect(isDateKey("2025-02-29")).toBe(false)
    expect(isDateKey("2026-1-5")).toBe(false)
    expect(isDateKey("")).toBe(false)
    expect(isDateKey("junk")).toBe(false)
    expect(isDateKey(null)).toBe(false)
  })
})

describe("formatDateKeyLong", () => {
  it("formats from the parts, with no timezone shift", () => {
    expect(formatDateKeyLong("2026-11-28")).toBe("Nov 28, 2026")
    expect(formatDateKeyLong("2026-01-01")).toBe("Jan 1, 2026")
  })
})

describe("buildRenderedCalendar", () => {
  it("keeps the same month of different years apart", () => {
    const cal = buildRenderedCalendar([
      { started_at: "2026-11-28T02:00:00Z", duration_minute: 20 },
      { started_at: "2025-11-03T02:00:00Z", duration_minute: 60 },
    ])
    expect(cal.daysByYearMonth["2026-11"]).toEqual([28])
    expect(cal.daysByYearMonth["2025-11"]).toEqual([3])
    expect(cal.timeByYearMonth["2026-11"][28]).toBe("0h 20m")
    expect(cal.timeByYearMonth["2025-11"][3]).toBe("1h 0m")
  })

  it("puts a session on its Manila date, not its UTC date", () => {
    // 16:30 UTC on Nov 30 is 00:30 on Dec 1 in Manila (UTC+8).
    const cal = buildRenderedCalendar([
      { started_at: "2026-11-30T16:30:00Z", duration_minute: 30 },
    ])
    expect(cal.daysByYearMonth["2026-12"]).toEqual([1])
    expect(cal.daysByYearMonth["2026-11"]).toBeUndefined()
  })

  it("sums minutes of sessions on the same day and sorts the days", () => {
    const cal = buildRenderedCalendar([
      { started_at: "2026-12-07T01:00:00Z", duration_minute: 50 },
      { started_at: "2026-12-04T01:00:00Z", duration_minute: 10 },
      { started_at: "2026-12-07T06:00:00Z", duration_minute: 15 },
    ])
    expect(cal.daysByYearMonth["2026-12"]).toEqual([4, 7])
    expect(cal.timeByYearMonth["2026-12"][7]).toBe("1h 5m")
  })

  it("treats a missing duration as 0 and skips unparseable dates", () => {
    const cal = buildRenderedCalendar([
      { started_at: "2026-12-04T01:00:00Z", duration_minute: null },
      { started_at: "not-a-date", duration_minute: 30 },
    ])
    expect(cal.daysByYearMonth).toEqual({ "2026-12": [4] })
    expect(cal.timeByYearMonth["2026-12"][4]).toBe("0h 0m")
  })
})
