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
  },
  fileCount: 1,
  savedAt: NOW - 60_000,
}

describe("parseRequestDraft", () => {
  it("round-trips a valid draft", () => {
    expect(parseRequestDraft(JSON.stringify(draft), NOW)).toEqual(draft)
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
