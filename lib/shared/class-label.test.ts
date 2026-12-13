import { describe, expect, it } from "vitest"
import { facilitatorClassName, formatClassLabel, withDistinctClassLabels } from "@/lib/shared/class-label"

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

describe("withDistinctClassLabels", () => {
  const course = "NSTP 2 CWTS"
  const year = "2025-2026"
  const item = (name: string | null) => ({
    name,
    label: formatClassLabel({ courseCode: course, facilitatorName: name, schoolYear: year }),
  })
  const parts = (i: { name: string | null }) => ({ courseCode: course, facilitatorName: i.name, schoolYear: year })

  it("returns the same objects when no labels clash", () => {
    const items = [item("Ana Reyes"), item("Juan Cruz")]
    const out = withDistinctClassLabels(items, parts)
    expect(out[0]).toBe(items[0])
    expect(out[1]).toBe(items[1])
  })

  it("shows the full name only for the clashing classes", () => {
    const items = [item("Admin Test Account"), item("Adviser Test Account"), item("Juan Cruz")]
    const out = withDistinctClassLabels(items, parts)
    expect(out.map((o) => o.label)).toEqual([
      "NSTP 2 CWTS — Admin Test Account · A.Y. 2025-2026",
      "NSTP 2 CWTS — Adviser Test Account · A.Y. 2025-2026",
      "NSTP 2 CWTS — Cruz · A.Y. 2025-2026",
    ])
    expect(out[2]).toBe(items[2])
  })

  it("numbers classes whose full names are also identical", () => {
    const out = withDistinctClassLabels([item("Ana Reyes"), item("Ana Reyes")], parts)
    expect(out.map((o) => o.label)).toEqual([
      "NSTP 2 CWTS — Ana Reyes · A.Y. 2025-2026 (1)",
      "NSTP 2 CWTS — Ana Reyes · A.Y. 2025-2026 (2)",
    ])
  })

  it("numbers unassigned classes", () => {
    const out = withDistinctClassLabels([item(null), item(null)], parts)
    expect(out.map((o) => o.label)).toEqual([
      "NSTP 2 CWTS · A.Y. 2025-2026 (1)",
      "NSTP 2 CWTS · A.Y. 2025-2026 (2)",
    ])
  })
})
