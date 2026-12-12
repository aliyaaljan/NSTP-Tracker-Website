import { describe, expect, it } from "vitest"
import { facilitatorClassName } from "@/lib/shared/class-label"

describe("facilitatorClassName", () => {
  it("names a class by the facilitator's full name", () => {
    expect(facilitatorClassName("Ana Reyes", "x")).toBe("Ana Reyes's class")
    expect(facilitatorClassName("  Ana Reyes  ", "x")).toBe("Ana Reyes's class")
  })

  it("falls back when the name is missing", () => {
    expect(facilitatorClassName(null, "NSTP 2 CWTS")).toBe("NSTP 2 CWTS")
    expect(facilitatorClassName(undefined, "NSTP 2 CWTS")).toBe("NSTP 2 CWTS")
    expect(facilitatorClassName("", "NSTP 2 CWTS")).toBe("NSTP 2 CWTS")
    expect(facilitatorClassName("   ", "NSTP 2 CWTS")).toBe("NSTP 2 CWTS")
  })
})
