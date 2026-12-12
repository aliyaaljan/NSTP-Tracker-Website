import { describe, expect, it } from "vitest"
import {
  checkExplainCodes,
  defaultExplainCodes,
  explainHref,
  explainLinkTarget,
  explainOutcomes,
  explainPickerLabel,
  explainPrompt,
  explainTitle,
  EXPLAIN_OUTCOME_LABELS,
  EXPLAIN_OUTCOME_TONES,
  flagMarkerLabel,
  flagQuestion,
  flagStatusTag,
  flagToneCounts,
  statusTone,
  needsExplanation,
  requestHref,
  sessionExplainSummary,
  type ExplainRequest,
} from "@/lib/student/flag-explain"

const FLAG_AT = "2026-12-10T04:19:00Z"

const flag = (code: string, at = FLAG_AT) => ({ code, at })

function req(over: Partial<ExplainRequest> = {}): ExplainRequest {
  return {
    appeal_id: "a1",
    status: "pending",
    has_requested_times: false,
    created_at: "2026-12-10T05:00:00Z",
    resolved_at: null,
    resolution_note: null,
    flag_codes: null,
    ...over,
  }
}

/** The status of one code in a session's summary. */
function statusOf(flags: { code: string; at: string }[], requests: ExplainRequest[], code: string) {
  return sessionExplainSummary(flags, requests).flags.find((f) => f.code === code)
}

describe("sessionExplainSummary — one flag", () => {
  it("is empty when the session has no active flags", () => {
    expect(sessionExplainSummary([], [req()])).toEqual({
      flags: [],
      toExplain: [],
      pending: [],
      kept: [],
    })
  })

  it("asks to explain when nothing was sent", () => {
    expect(statusOf([flag("offsite_time_in")], [], "offsite_time_in")).toEqual({
      code: "offsite_time_in",
      label: "Off-site time-in",
      status: "explain",
      request: null,
    })
  })

  it("is pending while an explanation waits for review", () => {
    const r = req()
    expect(statusOf([flag("offsite_time_in")], [r], "offsite_time_in")).toMatchObject({
      status: "pending",
      request: r,
    })
  })

  it("is pending while an explanation is under review", () => {
    const r = req({ status: "under_review" })
    expect(statusOf([flag("offsite_time_in")], [r], "offsite_time_in")?.status).toBe("pending")
  })

  it("ignores requests that ask for new times", () => {
    const r = req({ has_requested_times: true })
    expect(statusOf([flag("offsite_time_in")], [r], "offsite_time_in")).toMatchObject({
      status: "explain",
      request: null,
    })
  })

  it("is declined when the latest explanation was rejected", () => {
    const r = req({ status: "rejected", resolved_at: "2026-12-10T06:00:00Z", resolution_note: "Attach a photo." })
    expect(statusOf([flag("offsite_time_in")], [r], "offsite_time_in")).toMatchObject({
      status: "declined",
      request: r,
    })
  })

  it("is approved_kept when approved but the flag was kept", () => {
    const r = req({ status: "approved", resolved_at: "2026-12-10T06:00:00Z" })
    expect(statusOf([flag("offsite_time_in")], [r], "offsite_time_in")).toMatchObject({
      status: "approved_kept",
      request: r,
    })
  })

  it("asks again when the flag was raised after the decision", () => {
    const r = req({ status: "rejected", created_at: "2026-12-10T05:00:00Z" })
    const flags = [flag("offsite_time_out", "2026-12-10T09:00:00Z")]
    expect(statusOf(flags, [r], "offsite_time_out")).toMatchObject({ status: "explain", request: null })
  })

  it("asks again after the student withdrew their explanation", () => {
    const r = req({ status: "canceled" })
    expect(statusOf([flag("offsite_time_in")], [r], "offsite_time_in")?.status).toBe("explain")
  })

  it("prefers an open explanation over an older decided one", () => {
    const old = req({ appeal_id: "old", status: "rejected", created_at: "2026-12-10T05:00:00Z" })
    const open = req({ appeal_id: "new", status: "pending", created_at: "2026-12-10T07:00:00Z" })
    expect(statusOf([flag("offsite_time_in")], [old, open], "offsite_time_in")).toMatchObject({
      status: "pending",
      request: open,
    })
  })

  it("uses the latest decided explanation", () => {
    const rejected = req({ appeal_id: "r", status: "rejected", created_at: "2026-12-10T05:00:00Z" })
    const approved = req({ appeal_id: "a", status: "approved", created_at: "2026-12-10T07:00:00Z" })
    expect(statusOf([flag("offsite_time_in")], [approved, rejected], "offsite_time_in")).toMatchObject({
      status: "approved_kept",
      request: approved,
    })
  })
})

describe("sessionExplainSummary — several flags", () => {
  const flags = [flag("offsite_time_in"), flag("device_changed"), flag("scan_distance")]

  it("gives each flag code its own status", () => {
    const pending = req({ appeal_id: "p", flag_codes: ["offsite_time_in"] })
    const kept = req({ appeal_id: "k", status: "approved", flag_codes: ["scan_distance"] })
    const s = sessionExplainSummary(flags, [pending, kept])
    expect(s.flags.map((f) => [f.code, f.status])).toEqual([
      ["offsite_time_in", "pending"],
      ["device_changed", "explain"],
      ["scan_distance", "approved_kept"],
    ])
    expect(s.toExplain).toEqual(["device_changed", "scan_distance"])
    expect(s.pending).toEqual(["offsite_time_in"])
    expect(s.kept).toEqual(["scan_distance"])
  })

  it("counts a flag kept after review as still to explain (it can be explained again)", () => {
    const kept = req({ status: "approved", flag_codes: ["device_changed"] })
    expect(sessionExplainSummary(flags, [kept]).toExplain).toEqual([
      "offsite_time_in",
      "device_changed",
      "scan_distance",
    ])
  })

  it("counts a declined flag as still to explain", () => {
    const declined = req({ status: "rejected", flag_codes: ["device_changed"] })
    expect(sessionExplainSummary(flags, [declined]).toExplain).toEqual([
      "offsite_time_in",
      "device_changed",
      "scan_distance",
    ])
  })

  it("treats a request with no flag list as explaining every flag", () => {
    const s = sessionExplainSummary(flags, [req({ flag_codes: null })])
    expect(s.pending).toEqual(["offsite_time_in", "device_changed", "scan_distance"])
    expect(s.toExplain).toEqual([])
  })

  it("lists a code once and dates it by its newest flag", () => {
    const r = req({ status: "rejected", created_at: "2026-12-10T06:00:00Z", flag_codes: ["shared_device"] })
    const twice = [flag("shared_device", "2026-12-10T05:00:00Z"), flag("shared_device", "2026-12-10T08:00:00Z")]
    const s = sessionExplainSummary(twice, [r])
    expect(s.flags).toHaveLength(1)
    expect(s.flags[0]).toMatchObject({ status: "explain", request: null })
  })

  it("can leave out the request being edited, so its own flags aren't locked", () => {
    const own = req({ appeal_id: "own", flag_codes: ["offsite_time_in"] })
    const s = sessionExplainSummary(flags, [own], { excludeAppealId: "own" })
    expect(s.pending).toEqual([])
    expect(s.toExplain).toEqual(["offsite_time_in", "device_changed", "scan_distance"])
  })
})

describe("needsExplanation", () => {
  it("is true only when a flag still needs the student's explanation", () => {
    const flags = [flag("offsite_time_in"), flag("device_changed")]
    expect(needsExplanation(sessionExplainSummary(flags, []))).toBe(true)
    expect(needsExplanation(sessionExplainSummary(flags, [req()]))).toBe(false)
    // kept after review: the student can explain it again
    expect(
      needsExplanation(sessionExplainSummary(flags, [req({ status: "approved" })]))
    ).toBe(true)
    expect(needsExplanation(sessionExplainSummary([], []))).toBe(false)
  })
})

describe("defaultExplainCodes", () => {
  const flags = [flag("offsite_time_in"), flag("device_changed"), flag("scan_distance")]
  const summary = sessionExplainSummary(flags, [req({ flag_codes: ["scan_distance"] })])

  it("ticks every flag that still needs explaining", () => {
    expect(defaultExplainCodes(summary)).toEqual(["offsite_time_in", "device_changed"])
  })

  it("ticks only the linked flag when it can be explained", () => {
    expect(defaultExplainCodes(summary, "device_changed")).toEqual(["device_changed"])
  })

  it("ignores a linked flag that is already sent or unknown", () => {
    expect(defaultExplainCodes(summary, "scan_distance")).toEqual(["offsite_time_in", "device_changed"])
    expect(defaultExplainCodes(summary, "nope")).toEqual(["offsite_time_in", "device_changed"])
  })
})

describe("explainPickerLabel", () => {
  it("says how many flags are left to explain", () => {
    expect(explainPickerLabel(sessionExplainSummary([flag("offsite_time_in")], []))).toBe("1 flag to explain")
    expect(
      explainPickerLabel(sessionExplainSummary([flag("offsite_time_in"), flag("device_changed")], []))
    ).toBe("2 flags to explain")
  })

  it("says the explanation is pending when everything was sent", () => {
    expect(explainPickerLabel(sessionExplainSummary([flag("offsite_time_in")], [req()]))).toBe(
      "explanation pending"
    )
  })

  it("counts a kept flag as one to explain", () => {
    expect(
      explainPickerLabel(sessionExplainSummary([flag("offsite_time_in")], [req({ status: "approved" })]))
    ).toBe("1 flag to explain")
  })

  it("is empty with no active flags", () => {
    expect(explainPickerLabel(sessionExplainSummary([], []))).toBe("")
  })
})

describe("explainLinkTarget", () => {
  const flags = [flag("offsite_time_in"), flag("device_changed")]

  it("opens the form on every flag still to explain", () => {
    expect(explainLinkTarget(sessionExplainSummary(flags, []), null)).toEqual({
      kind: "form",
      codes: ["offsite_time_in", "device_changed"],
    })
  })

  it("opens the form on the linked flag", () => {
    expect(explainLinkTarget(sessionExplainSummary(flags, []), "device_changed")).toEqual({
      kind: "form",
      codes: ["device_changed"],
    })
  })

  it("opens the waiting request when the linked flag was already sent", () => {
    const s = sessionExplainSummary(flags, [req({ appeal_id: "p", flag_codes: ["device_changed"] })])
    expect(explainLinkTarget(s, "device_changed")).toEqual({ kind: "request", appealId: "p" })
  })

  it("opens the form on what's left when an unlinked session is partly sent", () => {
    const s = sessionExplainSummary(flags, [req({ appeal_id: "p", flag_codes: ["device_changed"] })])
    expect(explainLinkTarget(s, null)).toEqual({ kind: "form", codes: ["offsite_time_in"] })
  })

  it("opens the newest waiting request when every flag was sent", () => {
    const older = req({ appeal_id: "old", created_at: "2026-12-10T05:00:00Z", flag_codes: ["offsite_time_in"] })
    const newer = req({ appeal_id: "new", created_at: "2026-12-10T06:00:00Z", flag_codes: ["device_changed"] })
    expect(explainLinkTarget(sessionExplainSummary(flags, [older, newer]), null)).toEqual({
      kind: "request",
      appealId: "new",
    })
  })

  it("opens the form on flags kept after review", () => {
    const kept = req({ appeal_id: "k", status: "approved" })
    expect(explainLinkTarget(sessionExplainSummary(flags, [kept]), "device_changed")).toEqual({
      kind: "form",
      codes: ["device_changed"],
    })
  })

  it("opens an empty form when the session has no flags now", () => {
    expect(explainLinkTarget(sessionExplainSummary([], []), "device_changed")).toEqual({
      kind: "form",
      codes: [],
    })
  })
})

describe("explainOutcomes", () => {
  const active = ["offsite_time_in", "device_changed"]

  it("is null for a request sent before students could pick flags", () => {
    expect(explainOutcomes(null, "pending", active)).toBeNull()
    expect(explainOutcomes(undefined, "approved", active)).toBeNull()
  })

  it("shows waiting flags while the request is open", () => {
    expect(explainOutcomes(["offsite_time_in"], "under_review", active)).toEqual([
      { code: "offsite_time_in", label: "Off-site time-in", outcome: "waiting" },
    ])
  })

  it("tells cleared flags from kept ones after approval", () => {
    expect(explainOutcomes(["offsite_time_in", "scan_distance"], "approved", active)).toEqual([
      { code: "offsite_time_in", label: "Off-site time-in", outcome: "kept" },
      { code: "scan_distance", label: "QR generated far from scanner", outcome: "cleared" },
    ])
  })

  it("shows declined after a decline, and still flagged after a withdrawal", () => {
    expect(explainOutcomes(["device_changed"], "rejected", active)?.[0].outcome).toBe("declined")
    expect(explainOutcomes(["device_changed"], "canceled", active)?.[0].outcome).toBe("still_flagged")
  })

  it("gives every outcome a label and a status color", () => {
    expect(EXPLAIN_OUTCOME_LABELS).toEqual({
      waiting: "Waiting for review",
      declined: "Declined",
      still_flagged: "Still flagged",
      kept: "Kept on record",
      cleared: "Cleared",
    })
    expect(EXPLAIN_OUTCOME_TONES).toEqual({
      waiting: "pending",
      declined: "declined",
      still_flagged: "flagged",
      kept: "kept",
      cleared: "cleared",
    })
  })

  it("shows cleared when a waiting flag was cleared directly", () => {
    expect(explainOutcomes(["scan_distance"], "pending", active)?.[0].outcome).toBe("cleared")
  })
})

describe("checkExplainCodes", () => {
  const active = [flag("offsite_time_in"), flag("device_changed")]

  it("accepts ticked flags that are on the session and not already sent", () => {
    expect(checkExplainCodes([" device_changed ", "device_changed"], active, [])).toEqual({
      ok: true,
      codes: ["device_changed"],
    })
  })

  it("needs at least one flag", () => {
    expect(checkExplainCodes([], active, [])).toEqual({ ok: false, error: "Tick at least one flag to explain." })
  })

  it("rejects a list it can't read", () => {
    expect(checkExplainCodes("device_changed", active, []).ok).toBe(false)
    expect(checkExplainCodes(["DROP TABLE"], active, []).ok).toBe(false)
  })

  it("rejects a flag that is no longer on the session", () => {
    expect(checkExplainCodes(["scan_distance"], active, [])).toEqual({
      ok: false,
      error: "Some of the flags you ticked are no longer on this session. Reload and try again.",
    })
  })

  it("rejects a flag already in a request waiting for review", () => {
    const open = req({ appeal_id: "p", flag_codes: ["device_changed"] })
    expect(checkExplainCodes(["device_changed"], active, [open])).toEqual({
      ok: false,
      error: "You already sent an explanation for New device. Open that request instead.",
    })
  })

  it("treats a request with no flag list as covering every flag", () => {
    expect(checkExplainCodes(["offsite_time_in"], active, [req({ flag_codes: null })]).ok).toBe(false)
  })

  it("lets the request being edited keep its own flags", () => {
    const own = req({ appeal_id: "own", flag_codes: ["device_changed"] })
    expect(checkExplainCodes(["device_changed"], active, [own], "own")).toEqual({
      ok: true,
      codes: ["device_changed"],
    })
  })

  it("allows a flag whose earlier explanation was declined", () => {
    const declined = req({ status: "rejected", flag_codes: ["device_changed"] })
    expect(checkExplainCodes(["device_changed"], active, [declined]).ok).toBe(true)
  })
})

describe("explainTitle", () => {
  it("names a single flag and the date", () => {
    expect(
      explainTitle([{ code: "offsite_time_in", label: "Off-site time-in" }], "2026-12-10")
    ).toBe("Off-site time-in · Dec 10")
  })

  it("counts several flags", () => {
    expect(
      explainTitle(
        [
          { code: "shared_device", label: "Shared device" },
          { code: "scan_distance", label: "QR generated far from scanner" },
        ],
        "2026-07-12"
      )
    ).toBe("2 flags · Jul 12")
  })

  it("counts a repeated code once", () => {
    expect(
      explainTitle(
        [
          { code: "shared_device", label: "Shared device" },
          { code: "shared_device", label: "Shared device" },
        ],
        "2026-07-12"
      )
    ).toBe("Shared device · Jul 12")
  })

  it("leaves the date out when there is none", () => {
    expect(explainTitle([{ code: "device_changed", label: "New device" }], null)).toBe(
      "New device"
    )
  })

  it("never goes over the 50-character title limit", () => {
    const t = explainTitle([{ code: "x", label: "A".repeat(60) }], "2026-12-10")
    expect(t.length).toBeLessThanOrEqual(50)
  })
})

describe("explainPrompt", () => {
  it.each([
    ["offsite_time_in", "Where were you when you timed in, and why weren't you at your site?"],
    ["offsite_time_out", "Where were you when you timed out, and why?"],
    ["device_changed", "Did you change phones or browsers, or clear your browser data?"],
    ["shared_device", "Whose phone was used to time you in, and why?"],
    ["scan_distance", "Where were you when you made your QR, and where was the scanner?"],
    ["timeout_device_mismatch", "Why did you time out from a different phone or browser?"],
  ])("asks the right question for %s", (code, text) => {
    expect(explainPrompt([code])).toBe(text)
    expect(flagQuestion(code)).toBe(text)
  })

  it("points to the question under each ticked flag when there are several", () => {
    expect(explainPrompt(["offsite_time_in", "device_changed"])).toBe(
      "Answer the question under each flag you ticked."
    )
  })

  it("treats a repeated code as one flag", () => {
    expect(explainPrompt(["shared_device", "shared_device"])).toBe(
      "Whose phone was used to time you in, and why?"
    )
  })

  it("falls back for an unknown code or no flags", () => {
    expect(explainPrompt(["something_new"])).toBe("Tell your facilitator what happened.")
    expect(explainPrompt([])).toBe("Tell your facilitator what happened.")
    expect(flagQuestion("something_new")).toBe("Tell your facilitator what happened.")
  })
})

describe("links", () => {
  it("opens the request form on the flag scenario for a session", () => {
    expect(explainHref("s-1")).toBe("/student/request?scenario=flag&session=s-1")
  })

  it("can point at one flag", () => {
    expect(explainHref("s-1", "device_changed")).toBe(
      "/student/request?scenario=flag&session=s-1&flag=device_changed"
    )
  })

  it("opens one request", () => {
    expect(requestHref("a-1")).toBe("/student/request?request=a-1")
  })

  it("encodes ids", () => {
    expect(explainHref("a b")).toBe("/student/request?scenario=flag&session=a%20b")
  })
})

describe("flagStatusTag", () => {
  const flags = [flag("offsite_time_in")]
  const entryFor = (r: ExplainRequest | null) =>
    sessionExplainSummary(flags, r ? [r] : []).flags[0]

  it("has no tag while nothing was sent", () => {
    expect(flagStatusTag(entryFor(null), "student")).toBeNull()
    expect(flagStatusTag(entryFor(null), "staff")).toBeNull()
  })

  it("tags a waiting explanation blue", () => {
    expect(flagStatusTag(entryFor(req()), "student")).toEqual({ tone: "pending", label: "Pending review" })
    expect(flagStatusTag(entryFor(req({ status: "under_review" })), "student")).toEqual({
      tone: "pending",
      label: "Under review",
    })
    expect(flagStatusTag(entryFor(req()), "staff")).toEqual({ tone: "pending", label: "Explanation pending" })
  })

  it("tags a declined explanation red", () => {
    const r = req({ status: "rejected" })
    expect(flagStatusTag(entryFor(r), "student")).toEqual({ tone: "declined", label: "Declined" })
    expect(flagStatusTag(entryFor(r), "staff")).toEqual({ tone: "declined", label: "Explanation declined" })
  })

  it("tags a flag kept after review purple", () => {
    const r = req({ status: "approved" })
    expect(flagStatusTag(entryFor(r), "student")).toEqual({ tone: "kept", label: "Kept on record" })
    expect(flagStatusTag(entryFor(r), "staff")).toEqual({ tone: "kept", label: "Kept after review" })
  })
})

describe("statusTone", () => {
  it("colors each status", () => {
    expect(statusTone("explain")).toBe("flagged")
    expect(statusTone("pending")).toBe("pending")
    expect(statusTone("declined")).toBe("declined")
    expect(statusTone("approved_kept")).toBe("kept")
  })
})

describe("flagToneCounts", () => {
  const off = flag("offsite_time_in")
  const dev = flag("device_changed")
  const scan = flag("scan_distance")
  const shared = flag("shared_device")

  it("is empty with no active flags", () => {
    expect(flagToneCounts([], [req()])).toEqual([])
  })

  it("is one part when every flag has the same status", () => {
    expect(flagToneCounts([off, dev], [])).toEqual([{ tone: "flagged", count: 2 }])
    expect(flagToneCounts([off], [req()])).toEqual([{ tone: "pending", count: 1 }])
  })

  it("splits by status: to explain, declined, kept, then pending", () => {
    const requests = [
      req({ appeal_id: "p", flag_codes: ["device_changed"] }),
      req({ appeal_id: "d", status: "rejected", flag_codes: ["scan_distance"] }),
      req({ appeal_id: "k", status: "approved", flag_codes: ["shared_device"] }),
    ]
    expect(flagToneCounts([dev, scan, off, shared], requests)).toEqual([
      { tone: "flagged", count: 1 },
      { tone: "declined", count: 1 },
      { tone: "kept", count: 1 },
      { tone: "pending", count: 1 },
    ])
  })

  it("counts every given flag, so a code raised twice counts twice", () => {
    const twice = [flag("shared_device", "2026-12-10T03:00:00Z"), flag("shared_device", "2026-12-10T04:00:00Z")]
    expect(flagToneCounts(twice, [])).toEqual([{ tone: "flagged", count: 2 }])
  })

  it("can count fewer flags than it reads statuses from", () => {
    const all = [flag("shared_device", "2026-12-10T03:00:00Z"), flag("shared_device", "2026-12-10T04:00:00Z")]
    expect(flagToneCounts(all, [], [all[0]])).toEqual([{ tone: "flagged", count: 1 }])
  })
})

describe("flagMarkerLabel", () => {
  it("names each part for the student", () => {
    expect(
      flagMarkerLabel(
        [
          { tone: "flagged", count: 2 },
          { tone: "declined", count: 1 },
          { tone: "kept", count: 1 },
          { tone: "pending", count: 1 },
        ],
        "student"
      )
    ).toBe("2 flags to explain, 1 flag declined, 1 flag kept on record, 1 flag pending review")
  })

  it("names each part for staff", () => {
    expect(
      flagMarkerLabel(
        [
          { tone: "flagged", count: 1 },
          { tone: "declined", count: 2 },
          { tone: "kept", count: 1 },
          { tone: "pending", count: 1 },
        ],
        "staff"
      )
    ).toBe(
      "1 flag not explained yet, 2 flags with a declined explanation, 1 flag kept after review, 1 flag with an explanation pending"
    )
  })

  it("says the flags were cleared when none are left", () => {
    expect(flagMarkerLabel([], "student", true)).toBe("Flags cleared")
    expect(flagMarkerLabel([], "staff")).toBe("")
  })
})
