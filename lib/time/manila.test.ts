import { afterEach, describe, expect, it } from "vitest"
import {
  addDaysToKey,
  dateKeyLabel,
  daysBetweenKeys,
  manilaClock,
  manilaDate,
  manilaDateKey,
  manilaDateTime,
  manilaDayStart,
  manilaHm,
  manilaIso,
  manilaLongDay,
  manilaShortDay,
  manilaTime,
  manilaToday,
  manilaTodayKey,
  manilaWeekStart,
  manilaYmd,
} from "@/lib/time/manila"

// 1:30 AM Dec 11 in Manila — still Dec 10 in UTC (the 12:00–7:59 AM window
// where UTC-based dates are a day behind).
const EARLY = "2026-12-10T17:30:00Z"
// 2:05 PM Dec 11 in Manila.
const AFTERNOON = "2026-12-11T06:05:00Z"

// Run a check as if the machine were in another timezone (Vercel is UTC).
const realTz = process.env.TZ
afterEach(() => {
  if (realTz === undefined) delete process.env.TZ
  else process.env.TZ = realTz
})

describe("fixed Manila shapes", () => {
  it("manilaYmd: the Manila calendar date, '' when missing or invalid", () => {
    expect(manilaYmd(EARLY)).toBe("2026-12-11")
    expect(manilaYmd(AFTERNOON)).toBe("2026-12-11")
    expect(manilaYmd(null)).toBe("")
    expect(manilaYmd(undefined)).toBe("")
    expect(manilaYmd("not a date")).toBe("")
  })

  it("manilaDateKey: same date, '—' when missing or invalid", () => {
    expect(manilaDateKey(EARLY)).toBe("2026-12-11")
    expect(manilaDateKey(null)).toBe("—")
    expect(manilaDateKey("nope")).toBe("—")
  })

  it("manilaHm: 24-hour Manila time for inputs, '' when missing", () => {
    expect(manilaHm(EARLY)).toBe("01:30")
    expect(manilaHm(AFTERNOON)).toBe("14:05")
    expect(manilaHm(null)).toBe("")
  })

  it("manilaClock: 12-hour Manila time, '—' when missing", () => {
    expect(manilaClock(EARLY)).toBe("1:30 AM")
    expect(manilaClock(AFTERNOON)).toBe("2:05 PM")
    expect(manilaClock(undefined)).toBe("—")
  })

  it("manilaShortDay / manilaLongDay", () => {
    expect(manilaShortDay(EARLY)).toBe("Dec 11")
    expect(manilaLongDay(EARLY)).toBe("Dec 11, 2026")
    expect(manilaShortDay(null)).toBe("")
    expect(manilaLongDay(null)).toBe("")
  })

  it("manilaIso: a Manila date + HH:MM back to the instant", () => {
    expect(manilaIso("2026-12-11", "01:30")).toBe(new Date(EARLY).toISOString())
    expect(manilaIso("2026-12-11", "")).toBeNull()
    expect(manilaIso("", "01:30")).toBeNull()
    expect(manilaIso("2026-13-40", "01:30")).toBeNull()
  })
})

describe("toLocale*String mirrors, always in Manila", () => {
  it("manilaDate keeps the caller's locale and options", () => {
    expect(manilaDate(EARLY, "en-US", { month: "long", day: "numeric", year: "numeric" })).toBe(
      "December 11, 2026"
    )
    expect(manilaDate(EARLY, "en-US", { month: "short", day: "numeric" })).toBe("Dec 11")
  })

  it("manilaTime and manilaDateTime", () => {
    expect(manilaTime(AFTERNOON, "en-US", { hour: "numeric", minute: "2-digit" })).toBe("2:05 PM")
    expect(
      manilaDateTime(EARLY, "en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })
    ).toBe("Dec 11, 2026, 1:30 AM")
  })

  it("accepts a Date or epoch milliseconds too", () => {
    expect(manilaDate(new Date(EARLY), "en-US", { day: "numeric" })).toBe("11")
    expect(manilaDate(Date.parse(EARLY), "en-US", { day: "numeric" })).toBe("11")
  })

  it("a date-only 'YYYY-MM-DD' keeps its calendar day", () => {
    expect(manilaDate("2026-12-11", "en-US", { month: "short", day: "numeric", year: "numeric" })).toBe(
      "Dec 11, 2026"
    )
  })

  it("returns '' for missing or invalid values", () => {
    expect(manilaDate(null, "en-US")).toBe("")
    expect(manilaTime("nope", "en-US")).toBe("")
    expect(manilaDateTime(undefined)).toBe("")
  })

  it("the same text whatever timezone the machine is in", () => {
    const opts: Intl.DateTimeFormatOptions = { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }
    const inManila = manilaDateTime(EARLY, "en-US", opts)
    process.env.TZ = "UTC"
    // the switch really took effect: the machine's own date is now Dec 10
    expect(new Date(EARLY).getDate()).toBe(10)
    expect(manilaDateTime(EARLY, "en-US", opts)).toBe(inManila)
    process.env.TZ = "America/Los_Angeles"
    expect(manilaDateTime(EARLY, "en-US", opts)).toBe(inManila)
  })
})

describe("today in Manila", () => {
  it("manilaTodayKey uses the Manila day, not the UTC one", () => {
    expect(manilaTodayKey(new Date(EARLY))).toBe("2026-12-11")
    expect(manilaTodayKey(new Date("2026-12-11T16:30:00Z"))).toBe("2026-12-12")
  })

  it("manilaToday: a local-midnight Date carrying Manila's year, month and day", () => {
    for (const tz of ["Asia/Manila", "UTC", "America/Los_Angeles"]) {
      process.env.TZ = tz
      const d = manilaToday(new Date(EARLY))
      expect([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()], tz).toEqual([2026, 11, 11, 0])
    }
  })

  it("manilaDayStart: midnight in Manila as an instant", () => {
    expect(manilaDayStart("2026-12-11")).toBe("2026-12-10T16:00:00.000Z")
  })

  it("manilaWeekStart: Monday 00:00 Manila of the current week", () => {
    // Fri Dec 11, 2026 → Mon Dec 7
    expect(manilaWeekStart(new Date(EARLY))).toBe("2026-12-06T16:00:00.000Z")
    // Mon Dec 7, 1:30 AM Manila is still Sunday in UTC → still Mon Dec 7
    expect(manilaWeekStart(new Date("2026-12-06T17:30:00Z"))).toBe("2026-12-06T16:00:00.000Z")
    // Sun Dec 13, 6 PM Manila → Mon Dec 7
    expect(manilaWeekStart(new Date("2026-12-13T10:00:00Z"))).toBe("2026-12-06T16:00:00.000Z")
  })
})

describe("calendar date keys", () => {
  it("addDaysToKey crosses months, years and leap days", () => {
    expect(addDaysToKey("2026-12-01", -1)).toBe("2026-11-30")
    expect(addDaysToKey("2026-12-31", 1)).toBe("2027-01-01")
    expect(addDaysToKey("2028-02-28", 1)).toBe("2028-02-29")
    expect(addDaysToKey("2026-12-11", 0)).toBe("2026-12-11")
  })

  it("daysBetweenKeys counts calendar days", () => {
    expect(daysBetweenKeys("2026-12-11", "2026-12-25")).toBe(14)
    expect(daysBetweenKeys("2026-12-11", "2026-12-11")).toBe(0)
    expect(daysBetweenKeys("2026-12-11", "2026-12-01")).toBe(-10)
    expect(daysBetweenKeys("2026-12-31", "2027-01-01")).toBe(1)
  })

  it("dateKeyLabel formats a calendar date and rejects bad input", () => {
    expect(dateKeyLabel("2026-12-14")).toBe("Dec 14, 2026")
    expect(dateKeyLabel("2027-01-01")).toBe("Jan 1, 2027")
    expect(dateKeyLabel("2026-13-40")).toBe("")
    expect(dateKeyLabel("")).toBe("")
    expect(dateKeyLabel(null)).toBe("")
  })
})
