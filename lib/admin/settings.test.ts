import { describe, expect, it } from "vitest"
import { isTermPastEnd } from "./settings"

describe("isTermPastEnd", () => {
  it("is false up to and including the last day, true after it", () => {
    expect(isTermPastEnd("2027-06-30", "2027-06-29")).toBe(false)
    expect(isTermPastEnd("2027-06-30", "2027-06-30")).toBe(false)
    expect(isTermPastEnd("2027-06-30", "2027-07-01")).toBe(true)
  })

  it("is false without a valid end date", () => {
    expect(isTermPastEnd(null, "2027-07-01")).toBe(false)
    expect(isTermPastEnd("", "2027-07-01")).toBe(false)
  })
})
