import { describe, expect, it } from "vitest"
import { classesLeftSentence, mergeCarryOverSentence } from "@/lib/admin/merge-wording"

describe("mergeCarryOverSentence", () => {
  it("uses a singular verb for exactly one thing", () => {
    expect(mergeCarryOverSentence(1, 0)).toBe("Its 1 site carries over.")
    expect(mergeCarryOverSentence(0, 1)).toBe("Its 1 form requirement carries over.")
  })

  it("uses a plural verb for more than one", () => {
    expect(mergeCarryOverSentence(3, 0)).toBe("Its 3 sites carry over.")
    expect(mergeCarryOverSentence(1, 1)).toBe("Its 1 site and 1 form requirement carry over.")
    expect(mergeCarryOverSentence(2, 5)).toBe("Its 2 sites and 5 form requirements carry over.")
  })

  it("mentions attendance history when nothing else moves", () => {
    expect(mergeCarryOverSentence(0, 0)).toBe("Attendance history moves with the students.")
  })
})

describe("classesLeftSentence", () => {
  it("agrees with the count", () => {
    expect(classesLeftSentence(1)).toBe("1 class still needs reassignment.")
    expect(classesLeftSentence(2)).toBe("2 classes still need reassignment.")
  })
})
