import { describe, expect, it } from "vitest"
import type { RequestSessionOption } from "@/lib/student/attendance-history-actions"
import {
  SCENARIO_LABELS,
  buildStructuredCorrection,
  inferTimeCorrectionState,
  sessionsForScenario,
} from "@/lib/student/time-correction"

const OFFSITE = {
  code: "offsite_time_in",
  label: "Off-site time-in",
  message: "Timed in ~750 m away from UP Baguio Social Hall.",
  howToClear: "x",
  at: "2026-12-10T04:19:00Z",
}

function opt(id: string, over: Partial<RequestSessionOption> = {}): RequestSessionOption {
  return {
    sessionId: id,
    dateKey: "2026-12-10",
    dateLabel: "Today",
    timeIn: "08:00",
    timeOut: "12:00",
    timeInLabel: "8:00 AM",
    timeOutLabel: "12:00 PM",
    statusCode: "closed",
    statusLabel: "Completed",
    isFlagged: false,
    flags: [],
    ...over,
  }
}

const closed = opt("closed")
const corrected = opt("corrected", { statusCode: "corrected", statusLabel: "Adjusted by facilitator" })
const open = opt("open", { statusCode: "open", statusLabel: "In progress", timeOut: "", timeOutLabel: "—" })
const voided = opt("voided", { statusCode: "voided", statusLabel: "Voided", timeOut: "" })
const flaggedClosed = opt("flagged-closed", { isFlagged: true, flags: [OFFSITE] })
const flaggedOpen = opt("flagged-open", {
  statusCode: "open",
  statusLabel: "In progress",
  isFlagged: true,
  flags: [OFFSITE],
})
const flaggedVoided = opt("flagged-voided", {
  statusCode: "voided",
  statusLabel: "Voided",
  isFlagged: true,
  flags: [OFFSITE],
})
const all = [closed, corrected, open, voided, flaggedClosed, flaggedOpen, flaggedVoided]
const ids = (list: RequestSessionOption[]) => list.map((s) => s.sessionId)

describe("SCENARIO_LABELS", () => {
  it("calls the flag scenario 'Explain a flagged session'", () => {
    expect(SCENARIO_LABELS.flag).toBe("Explain a flagged session")
  })
})

describe("sessionsForScenario", () => {
  it("offers only finished, counted sessions for a wrong time", () => {
    expect(ids(sessionsForScenario("wrong_time", all))).toEqual([
      "closed",
      "corrected",
      "flagged-closed",
    ])
  })

  it("offers only voided sessions for a restore", () => {
    expect(ids(sessionsForScenario("restore", all))).toEqual(["voided", "flagged-voided"])
  })

  it("offers every flagged session for a flag, in progress and voided included", () => {
    expect(ids(sessionsForScenario("flag", all))).toEqual([
      "flagged-closed",
      "flagged-open",
      "flagged-voided",
    ])
  })

  it("keeps the request's own session even when it no longer matches", () => {
    // e.g. its flag was cleared after the request was sent
    expect(ids(sessionsForScenario("flag", all, { keepSessionId: "closed" }))).toEqual([
      "closed",
      "flagged-closed",
      "flagged-open",
      "flagged-voided",
    ])
  })

  it("doesn't list a kept session twice", () => {
    expect(
      ids(sessionsForScenario("flag", all, { keepSessionId: "flagged-closed" }))
    ).toEqual(["flagged-closed", "flagged-open", "flagged-voided"])
  })

  it("ignores a kept session that isn't in the list", () => {
    expect(ids(sessionsForScenario("restore", all, { keepSessionId: "gone" }))).toEqual([
      "voided",
      "flagged-voided",
    ])
  })
})

describe("buildStructuredCorrection — flag", () => {
  it("links the session and asks for no new times", () => {
    const res = buildStructuredCorrection(
      { scenario: "flag", sessionId: "flagged-open", date: "", timeIn: "", timeOut: "" },
      all
    )
    expect(res).toEqual({
      ok: true,
      value: { attendanceSessionId: "flagged-open", requestedTimeIn: null, requestedTimeOut: null },
    })
  })

  it("needs a session", () => {
    const res = buildStructuredCorrection(
      { scenario: "flag", sessionId: "", date: "", timeIn: "", timeOut: "" },
      all
    )
    expect(res).toEqual({ ok: false, error: "Select the flagged session." })
  })
})

describe("inferTimeCorrectionState", () => {
  it("reads a linked session with no times as a flag explanation", () => {
    expect(
      inferTimeCorrectionState(
        { attendanceSessionId: "flagged-voided", requestedTimeIn: null, requestedTimeOut: null },
        all
      )
    ).toEqual({ scenario: "flag", sessionId: "flagged-voided", date: "", timeIn: "", timeOut: "" })
  })

  it("reads a linked session with only a time-out as a restore", () => {
    expect(
      inferTimeCorrectionState(
        {
          attendanceSessionId: "voided",
          requestedTimeIn: null,
          requestedTimeOut: "2026-12-10T09:30:00Z",
        },
        all
      )
    ).toEqual({ scenario: "restore", sessionId: "voided", date: "", timeIn: "", timeOut: "17:30" })
  })
})
