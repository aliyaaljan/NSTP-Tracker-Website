import { describe, expect, it } from "vitest"
import {
  approveFlagsLabel,
  clearFlagsLabel,
  codesInOpenRequests,
  countFlagsWithCodes,
  explainedCodes,
  flagGroups,
  keepNoteError,
  keepNoteHint,
  keptExplainedCodes,
  openExplanations,
  parseFlagCodes,
  validateClearInput,
} from "@/lib/attendance/flag-clear"

const flag = (code: string, message = `${code} message`) => ({ code, message })

describe("flagGroups", () => {
  it("groups flags by code in first-seen order, with each message", () => {
    expect(
      flagGroups([
        flag("offsite_time_out", "Out msg"),
        flag("device_changed", "Device msg"),
        flag("offsite_time_out", "Second out msg"),
      ])
    ).toEqual([
      { code: "offsite_time_out", label: "Timed out away from site", messages: ["Out msg", "Second out msg"] },
      { code: "device_changed", label: "New device", messages: ["Device msg"] },
    ])
  })

  it("is empty for no flags", () => {
    expect(flagGroups([])).toEqual([])
  })

  it("falls back to the raw code for an unknown code", () => {
    expect(flagGroups([flag("mystery", "?")])[0].label).toBe("mystery")
  })
})

describe("countFlagsWithCodes", () => {
  it("counts every stored flag whose code is chosen", () => {
    const flags = [flag("a"), flag("b"), flag("a")]
    expect(countFlagsWithCodes(flags, ["a"])).toBe(2)
    expect(countFlagsWithCodes(flags, ["a", "b"])).toBe(3)
    expect(countFlagsWithCodes(flags, [])).toBe(0)
  })
})

describe("explainedCodes", () => {
  const active = ["offsite_time_in", "offsite_time_out"]

  it("treats a request with no flag list (sent before flags could be picked) as explaining all", () => {
    expect(explainedCodes(null, active)).toEqual(active)
    expect(explainedCodes(undefined, active)).toEqual(active)
  })

  it("keeps only the request's codes that are still active, in the session's order", () => {
    expect(explainedCodes(["offsite_time_out", "device_changed"], active)).toEqual(["offsite_time_out"])
  })

  it("is empty when none of the request's flags are still active", () => {
    expect(explainedCodes(["device_changed"], active)).toEqual([])
  })
})

describe("openExplanations / codesInOpenRequests", () => {
  const req = (
    status: string,
    has_requested_times: boolean,
    flag_codes: string[] | null = null,
    appeal_id = status
  ) => ({ appeal_id, status, has_requested_times, flag_codes })

  it("keeps flag explanations still waiting for review", () => {
    const list = [
      req("pending", false),
      req("under_review", false),
      req("approved", false),
      req("rejected", false),
      req("canceled", false),
      req("pending", true, null, "time-fix"),
    ]
    expect(openExplanations(list).map((r) => r.appeal_id)).toEqual(["pending", "under_review"])
  })

  it("collects the active codes covered by waiting explanations", () => {
    const active = ["offsite_time_in", "offsite_time_out", "device_changed"]
    expect(
      codesInOpenRequests(
        [req("pending", false, ["offsite_time_out"]), req("approved", false, ["device_changed"])],
        active
      )
    ).toEqual(["offsite_time_out"])
    expect(codesInOpenRequests([req("under_review", false, null)], active)).toEqual(active)
    expect(codesInOpenRequests([], active)).toEqual([])
  })
})

describe("labels", () => {
  it("names the clear button by how many flags go", () => {
    expect(clearFlagsLabel(1)).toBe("Clear 1 flag")
    expect(clearFlagsLabel(3)).toBe("Clear 3 flags")
    expect(clearFlagsLabel(0)).toBe("Clear flags")
  })

  it("names the approve button by what happens to the flags", () => {
    expect(approveFlagsLabel(1, 2)).toBe("Approve & clear 1 flag")
    expect(approveFlagsLabel(2, 2)).toBe("Approve & clear 2 flags")
    expect(approveFlagsLabel(0, 2)).toBe("Approve, keep flags")
    expect(approveFlagsLabel(0, 1)).toBe("Approve, keep flag")
    expect(approveFlagsLabel(0, 0)).toBeNull()
  })
})

describe("parseFlagCodes", () => {
  it("trims and dedupes a list of flag codes, dropping blanks", () => {
    expect(parseFlagCodes([" device_changed", "device_changed", "", "offsite_time_in"])).toEqual([
      "device_changed",
      "offsite_time_in",
    ])
    expect(parseFlagCodes([])).toEqual([])
  })

  it("is null for anything that isn't a short list of flag codes", () => {
    expect(parseFlagCodes(null)).toBeNull()
    expect(parseFlagCodes("device_changed")).toBeNull()
    expect(parseFlagCodes([1])).toBeNull()
    expect(parseFlagCodes(["Device Changed"])).toBeNull()
    expect(parseFlagCodes(Array.from({ length: 21 }, (_, i) => `c${i}`))).toBeNull()
  })
})

describe("validateClearInput", () => {
  it("accepts chosen codes and a note, trimmed and deduped", () => {
    expect(validateClearInput([" offsite_time_in", "offsite_time_in", "device_changed"], "  Checked with the site.  ")).toEqual({
      ok: true,
      codes: ["offsite_time_in", "device_changed"],
      note: "Checked with the site.",
    })
  })

  it("needs at least one flag", () => {
    expect(validateClearInput([], "Note")).toEqual({ ok: false, error: "Tick at least one flag to clear." })
    expect(validateClearInput(["  "], "Note")).toEqual({ ok: false, error: "Tick at least one flag to clear." })
  })

  it("needs a note", () => {
    expect(validateClearInput(["offsite_time_in"], "   ")).toEqual({
      ok: false,
      error: "Write why you're clearing these flags.",
    })
  })

  it("caps the note at 1,000 characters", () => {
    expect(validateClearInput(["offsite_time_in"], "x".repeat(1000)).ok).toBe(true)
    expect(validateClearInput(["offsite_time_in"], "x".repeat(1001))).toEqual({
      ok: false,
      error: "Keep the note under 1,000 characters.",
    })
  })

  it("rejects input that isn't a list of flag codes", () => {
    const bad = { ok: false, error: "Those flags couldn't be read. Reload and try again." }
    expect(validateClearInput("offsite_time_in", "Note")).toEqual(bad)
    expect(validateClearInput([42], "Note")).toEqual(bad)
    expect(validateClearInput(["DROP TABLE"], "Note")).toEqual(bad)
    expect(validateClearInput(Array.from({ length: 21 }, (_, i) => `code_${"x".repeat(i)}`), "Note")).toEqual(bad)
    expect(validateClearInput(["offsite_time_in"], 5)).toEqual({
      ok: false,
      error: "Write why you're clearing these flags.",
    })
  })
})

describe("keptExplainedCodes", () => {
  const active = ["offsite_time_in", "device_changed", "scan_distance"]

  it("lists the explained flags left unticked, in the session's order", () => {
    expect(keptExplainedCodes(["scan_distance", "offsite_time_in"], active, ["offsite_time_in"])).toEqual([
      "scan_distance",
    ])
  })

  it("is empty when every explained flag is cleared", () => {
    expect(keptExplainedCodes(["device_changed"], active, ["device_changed", "scan_distance"])).toEqual([])
  })

  it("ignores flags the request didn't explain", () => {
    expect(keptExplainedCodes(["device_changed"], active, ["device_changed"])).toEqual([])
  })

  it("treats a request with no flag list as explaining every flag", () => {
    expect(keptExplainedCodes(null, active, ["device_changed"])).toEqual(["offsite_time_in", "scan_distance"])
  })

  it("ignores explained flags no longer on the session", () => {
    expect(keptExplainedCodes(["shared_device"], active, [])).toEqual([])
  })
})

describe("keepNoteError", () => {
  it("is null when nothing explained is kept", () => {
    expect(keepNoteError([], "")).toBeNull()
  })

  it("is null when a note is written", () => {
    expect(keepNoteError(["device_changed"], "  Still checking with the site.  ")).toBeNull()
  })

  it("asks for a note naming the kept flag", () => {
    expect(keepNoteError(["device_changed"], "  ")).toBe(
      "You're keeping New device, which the student explained. Write a note telling them why."
    )
    expect(keepNoteError(["device_changed"], null)).not.toBeNull()
  })

  it("counts several kept flags", () => {
    expect(keepNoteError(["device_changed", "scan_distance"], "")).toBe(
      "You're keeping 2 flags the student explained. Write a note telling them why."
    )
  })
})

describe("keepNoteHint", () => {
  it("is the same sentence, shown while explained flags are kept", () => {
    expect(keepNoteHint(["device_changed"])).toBe(
      "You're keeping New device, which the student explained. Write a note telling them why."
    )
    expect(keepNoteHint([])).toBeNull()
  })
})
