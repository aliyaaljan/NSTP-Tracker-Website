import { describe, expect, it } from "vitest"
import {
  formatSectionCutoffDisplay,
  formatSectionCutoffTime,
  isValidCutoff,
} from "@/lib/shared/cutoff-time"

describe("isValidCutoff", () => {
  it("accepts 00:00 to 23:59", () => {
    for (const v of ["00:00", "09:05", "17:00", "23:59"]) expect(isValidCutoff(v)).toBe(true)
  })

  it("rejects 24:00, bad minutes and other shapes", () => {
    for (const v of ["24:00", "23:60", "9:00", "", "17:00:00", " 17:00"]) {
      expect(isValidCutoff(v)).toBe(false)
    }
  })
})

describe("cutoff formatting", () => {
  it("shows 12-hour text", () => {
    expect(formatSectionCutoffDisplay("23:59")).toBe("11:59 PM")
    expect(formatSectionCutoffDisplay("00:00")).toBe("12:00 AM")
    expect(formatSectionCutoffDisplay("12:00")).toBe("12:00 PM")
    expect(formatSectionCutoffDisplay("17:00:00")).toBe("5:00 PM")
  })

  it("normalises Postgres time to HH:MM", () => {
    expect(formatSectionCutoffTime("17:00:00")).toBe("17:00")
    expect(formatSectionCutoffTime("9:05:00")).toBe("09:05")
  })
})
