import { describe, expect, it } from "vitest"
import {
  explainHref,
  explainPrompt,
  explainState,
  explainTitle,
  needsExplanation,
  requestHref,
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
    ...over,
  }
}

describe("explainState", () => {
  it("is none when the session has no active flags", () => {
    expect(explainState([], [req()])).toEqual({ state: "none", request: null })
  })

  it("is explain when flagged and nothing was sent", () => {
    expect(explainState([flag("offsite_time_in")], [])).toEqual({
      state: "explain",
      request: null,
    })
  })

  it("is pending while an explanation waits for review", () => {
    const r = req()
    expect(explainState([flag("offsite_time_in")], [r])).toEqual({ state: "pending", request: r })
  })

  it("is pending while an explanation is under review", () => {
    const r = req({ status: "under_review" })
    expect(explainState([flag("offsite_time_in")], [r]).state).toBe("pending")
  })

  it("ignores requests that ask for new times", () => {
    const r = req({ has_requested_times: true })
    expect(explainState([flag("offsite_time_in")], [r])).toEqual({
      state: "explain",
      request: null,
    })
  })

  it("is declined when the latest explanation was rejected", () => {
    const r = req({
      status: "rejected",
      resolved_at: "2026-12-10T06:00:00Z",
      resolution_note: "Please attach a photo.",
    })
    expect(explainState([flag("offsite_time_in")], [r])).toEqual({ state: "declined", request: r })
  })

  it("is approved_kept when approved but the flags were kept", () => {
    const r = req({ status: "approved", resolved_at: "2026-12-10T06:00:00Z" })
    expect(explainState([flag("offsite_time_in")], [r])).toEqual({
      state: "approved_kept",
      request: r,
    })
  })

  it("asks again when a newer flag came after the decision", () => {
    const r = req({ status: "rejected", created_at: "2026-12-10T05:00:00Z" })
    const flags = [flag("offsite_time_in"), flag("offsite_time_out", "2026-12-10T09:00:00Z")]
    expect(explainState(flags, [r])).toEqual({ state: "explain", request: null })
  })

  it("is explain again after the student withdrew their explanation", () => {
    const r = req({ status: "canceled" })
    expect(explainState([flag("offsite_time_in")], [r])).toEqual({
      state: "explain",
      request: null,
    })
  })

  it("prefers an open explanation over an older decided one", () => {
    const old = req({ appeal_id: "old", status: "rejected", created_at: "2026-12-10T05:00:00Z" })
    const open = req({ appeal_id: "new", status: "pending", created_at: "2026-12-10T07:00:00Z" })
    expect(explainState([flag("offsite_time_in")], [old, open])).toEqual({
      state: "pending",
      request: open,
    })
  })

  it("uses the latest decided explanation", () => {
    const rejected = req({ appeal_id: "r", status: "rejected", created_at: "2026-12-10T05:00:00Z" })
    const approved = req({ appeal_id: "a", status: "approved", created_at: "2026-12-10T07:00:00Z" })
    expect(explainState([flag("offsite_time_in")], [approved, rejected])).toEqual({
      state: "approved_kept",
      request: approved,
    })
  })
})

describe("needsExplanation", () => {
  it("is true only when the student still has to explain", () => {
    expect(needsExplanation("explain")).toBe(true)
    expect(needsExplanation("declined")).toBe(true)
    expect(needsExplanation("pending")).toBe(false)
    expect(needsExplanation("approved_kept")).toBe(false)
    expect(needsExplanation("none")).toBe(false)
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
  })

  it("asks about each flag when there are several", () => {
    expect(explainPrompt(["offsite_time_in", "device_changed"])).toBe(
      "Explain what happened for each flag."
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
  })
})

describe("links", () => {
  it("opens the request form on the flag scenario for a session", () => {
    expect(explainHref("s-1")).toBe("/student/request?scenario=flag&session=s-1")
  })

  it("opens one request", () => {
    expect(requestHref("a-1")).toBe("/student/request?request=a-1")
  })

  it("encodes ids", () => {
    expect(explainHref("a b")).toBe("/student/request?scenario=flag&session=a%20b")
  })
})
