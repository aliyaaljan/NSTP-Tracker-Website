import { describe, expect, it } from "vitest"
import {
  REQUEST_DRAFT_MAX_AGE_MS,
  parseRequestDraft,
  type RequestDraft,
} from "@/lib/student/request-draft"

const NOW = Date.parse("2026-12-10T08:00:00Z")

const draft: RequestDraft = {
  formTypeId: "type-1",
  title: "Wrong time-out",
  body: "I left at 4 PM",
  leaderValidUntil: "",
  timeCorrection: {
    scenario: "wrong_time",
    sessionId: "sess-1",
    date: "",
    timeIn: "08:00",
    timeOut: "16:00",
    flagCodes: [],
  },
  fileCount: 1,
  savedAt: NOW - 60_000,
}

describe("parseRequestDraft", () => {
  it("round-trips a valid draft", () => {
    expect(parseRequestDraft(JSON.stringify(draft), NOW)).toEqual(draft)
  })

  it("keeps the ticked flags of a flag explanation", () => {
    const flagDraft: RequestDraft = {
      ...draft,
      timeCorrection: { ...draft.timeCorrection, scenario: "flag", flagCodes: ["device_changed"] },
    }
    expect(parseRequestDraft(JSON.stringify(flagDraft), NOW)).toEqual(flagDraft)
  })

  it("reads a draft saved before flags could be ticked as no ticks", () => {
    const { flagCodes: _omit, ...oldTc } = draft.timeCorrection
    const parsed = parseRequestDraft(JSON.stringify({ ...draft, timeCorrection: oldTc }), NOW)
    expect(parsed?.timeCorrection.flagCodes).toEqual([])
  })

  it("drops ticked flags it can't read", () => {
    const bad = { ...draft, timeCorrection: { ...draft.timeCorrection, flagCodes: ["ok_code", 7] } }
    expect(parseRequestDraft(JSON.stringify(bad), NOW)?.timeCorrection.flagCodes).toEqual([])
  })

  it("returns null when the draft is older than the max age", () => {
    const old = { ...draft, savedAt: NOW - REQUEST_DRAFT_MAX_AGE_MS - 1 }
    expect(parseRequestDraft(JSON.stringify(old), NOW)).toBeNull()
  })

  it("returns null for missing, malformed or wrongly-shaped input", () => {
    expect(parseRequestDraft(null, NOW)).toBeNull()
    expect(parseRequestDraft("{not json", NOW)).toBeNull()
    expect(parseRequestDraft(JSON.stringify({ title: "x" }), NOW)).toBeNull()
    expect(
      parseRequestDraft(
        JSON.stringify({ ...draft, timeCorrection: { scenario: "bogus" } }),
        NOW
      )
    ).toBeNull()
  })
})
