import { describe, expect, it } from "vitest"
import type { RequestSessionOption } from "@/lib/student/attendance-history-actions"
import {
  SCENARIO_LABELS,
  buildStructuredCorrection,
  inferTimeCorrectionState,
  restoreHref,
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
    requests: [],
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

const DEVICE = { ...OFFSITE, code: "device_changed", label: "New device", message: "New phone." }
const twoFlags = opt("two-flags", { isFlagged: true, flags: [OFFSITE, DEVICE] })

function explanation(over: Partial<RequestSessionOption["requests"][number]> = {}) {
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
const ids = (list: RequestSessionOption[]) => list.map((s) => s.sessionId)

describe("restoreHref", () => {
  it("links to Send Request with the voided session picked", () => {
    expect(restoreHref("s-1")).toBe("/student/request?scenario=restore&session=s-1")
    expect(restoreHref("a b")).toBe("/student/request?scenario=restore&session=a%20b")
  })
})

describe("SCENARIO_LABELS", () => {
  it("names the missing and restore scenarios", () => {
    expect(SCENARIO_LABELS.missing).toBe("Missing session (forgot to time in)")
    expect(SCENARIO_LABELS.restore).toBe("Restore a voided session")
  })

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
    // e.g. its flag was cleared after the request was sent; nothing to explain, so last
    expect(ids(sessionsForScenario("flag", all, { keepSessionId: "closed" }))).toEqual([
      "flagged-closed",
      "flagged-open",
      "flagged-voided",
      "closed",
    ])
  })

  it("doesn't list a kept session twice", () => {
    expect(
      ids(sessionsForScenario("flag", all, { keepSessionId: "flagged-closed" }))
    ).toEqual(["flagged-closed", "flagged-open", "flagged-voided"])
  })

  it("lists flagged sessions with something to explain first (kept and declined flags can be explained again)", () => {
    const sent = opt("sent", { isFlagged: true, flags: [OFFSITE], requests: [explanation()] })
    const kept = opt("kept", { isFlagged: true, flags: [OFFSITE], requests: [explanation({ status: "approved" })] })
    const declined = opt("declined", {
      isFlagged: true,
      flags: [OFFSITE],
      requests: [explanation({ status: "rejected" })],
    })
    expect(ids(sessionsForScenario("flag", [sent, flaggedClosed, kept, declined]))).toEqual([
      "flagged-closed",
      "kept",
      "declined",
      "sent",
    ])
  })

  it("ignores a kept session that isn't in the list", () => {
    expect(ids(sessionsForScenario("restore", all, { keepSessionId: "gone" }))).toEqual([
      "voided",
      "flagged-voided",
    ])
  })
})

const flagState = (sessionId: string, flagCodes: string[]) => ({
  scenario: "flag" as const,
  sessionId,
  date: "",
  timeIn: "",
  timeOut: "",
  flagCodes,
})

describe("buildStructuredCorrection — flag", () => {
  it("links the session, asks for no new times and lists the ticked flags", () => {
    const res = buildStructuredCorrection(flagState("flagged-open", ["offsite_time_in"]), all)
    expect(res).toEqual({
      ok: true,
      value: {
        attendanceSessionId: "flagged-open",
        requestedTimeIn: null,
        requestedTimeOut: null,
        flagCodes: ["offsite_time_in"],
      },
    })
  })

  it("keeps only ticked flags that are still on the session, in its order", () => {
    const res = buildStructuredCorrection(
      flagState("two-flags", ["scan_distance", "device_changed", "offsite_time_in"]),
      [twoFlags]
    )
    expect(res.ok && res.value.flagCodes).toEqual(["offsite_time_in", "device_changed"])
  })

  it("needs a session", () => {
    expect(buildStructuredCorrection(flagState("", []), all)).toEqual({
      ok: false,
      error: "Select the flagged session.",
    })
  })

  it("needs at least one ticked flag", () => {
    expect(buildStructuredCorrection(flagState("two-flags", []), [twoFlags])).toEqual({
      ok: false,
      error: "Tick at least one flag to explain.",
    })
    expect(buildStructuredCorrection(flagState("two-flags", ["scan_distance"]), [twoFlags])).toEqual({
      ok: false,
      error: "Tick at least one flag to explain.",
    })
  })

  it("says so when the session has no flags left", () => {
    expect(buildStructuredCorrection(flagState("closed", ["offsite_time_in"]), all)).toEqual({
      ok: false,
      error: "This session has no flags left to explain.",
    })
  })
})

describe("inferTimeCorrectionState", () => {
  it("reads a linked session with no times as a flag explanation", () => {
    expect(
      inferTimeCorrectionState(
        { attendanceSessionId: "flagged-voided", requestedTimeIn: null, requestedTimeOut: null },
        all
      )
    ).toEqual({
      scenario: "flag",
      sessionId: "flagged-voided",
      date: "",
      timeIn: "",
      timeOut: "",
      flagCodes: ["offsite_time_in"], // no flag list: every flag on the session
    })
  })

  it("reads the request's ticked flags, dropping ones no longer on the session", () => {
    expect(
      inferTimeCorrectionState(
        { attendanceSessionId: "two-flags", flagCodes: ["device_changed", "scan_distance"] },
        [twoFlags]
      ).flagCodes
    ).toEqual(["device_changed"])
  })

  it("keeps the request's flags as sent while the sessions are still loading", () => {
    expect(
      inferTimeCorrectionState({ attendanceSessionId: "two-flags", flagCodes: ["scan_distance"] }, [])
        .flagCodes
    ).toEqual(["scan_distance"])
    expect(inferTimeCorrectionState({ attendanceSessionId: "two-flags" }, []).flagCodes).toEqual([])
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
    ).toEqual({
      scenario: "restore",
      sessionId: "voided",
      date: "",
      timeIn: "",
      timeOut: "17:30",
      flagCodes: [],
    })
  })
})
