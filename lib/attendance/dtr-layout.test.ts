import { describe, expect, it } from "vitest"
import type { FlagReason, FlagReasonCode } from "@/lib/attendance/flag-reasons"
import type { SessionRequest } from "@/lib/attendance/session-detail"
import { DTR_WIDTHS, dtrSize, staffMarkerParts } from "@/lib/attendance/dtr-layout"

const flag = (code: FlagReasonCode): FlagReason => ({ code, message: code, at: "2026-12-10T04:19:00Z" })

function req(over: Partial<SessionRequest> = {}): SessionRequest {
  return {
    appeal_id: "a1",
    type: "hour adjustment",
    title: "Explain flags",
    status: "pending",
    status_name: "Pending",
    has_requested_times: false,
    created_at: "2026-12-10T05:00:00Z",
    resolved_at: null,
    resolution_note: null,
    flag_codes: null,
    ...over,
  }
}

const session = (flagReasons: FlagReason[], requests: SessionRequest[] = []) => ({
  isFlagged: flagReasons.length > 0,
  flagReasons,
  requests,
})

const noFlags = session([])
const oneStatus = session([flag("offsite_time_in"), flag("device_changed")]) // amber 2
const twoStatuses = session(
  [flag("offsite_time_in"), flag("device_changed")],
  [req({ flag_codes: ["device_changed"] })]
) // amber 1 + blue 1
const fourStatuses = session(
  [flag("device_changed"), flag("scan_distance"), flag("offsite_time_in"), flag("shared_device")],
  [
    req({ appeal_id: "p", flag_codes: ["device_changed"] }),
    req({ appeal_id: "d", status: "rejected", resolved_at: "2026-12-10T06:00:00Z", flag_codes: ["scan_distance"] }),
    req({ appeal_id: "k", status: "approved", resolved_at: "2026-12-10T06:00:00Z", flag_codes: ["shared_device"] }),
  ]
) // amber, red, purple, blue

describe("staffMarkerParts", () => {
  it("is empty for a session with no flags", () => {
    expect(staffMarkerParts(noFlags)).toEqual([])
  })

  it("is empty when the session isn't flagged, whatever its old reasons say", () => {
    expect(staffMarkerParts({ ...oneStatus, isFlagged: false })).toEqual([])
  })

  it("has one part per flag status, like the row's marker", () => {
    expect(staffMarkerParts(oneStatus)).toEqual([{ tone: "flagged", count: 2 }])
    expect(staffMarkerParts(twoStatuses)).toEqual([
      { tone: "flagged", count: 1 },
      { tone: "pending", count: 1 },
    ])
    expect(staffMarkerParts(fourStatuses)).toHaveLength(4)
  })

  it("reads missing requests (older get_my_students) as none", () => {
    expect(staffMarkerParts({ isFlagged: true, flagReasons: [flag("offsite_time_in")] })).toEqual([
      { tone: "flagged", count: 1 },
    ])
  })
})

describe("dtrSize", () => {
  it("keeps the original size with no sessions or no flags", () => {
    expect(dtrSize([])).toBe("compact")
    expect(dtrSize([noFlags, noFlags])).toBe("compact")
  })

  it("keeps the original size when every row shows one colored count", () => {
    expect(dtrSize([noFlags, oneStatus])).toBe("compact")
  })

  it("grows a bit when some row shows two colored counts", () => {
    expect(dtrSize([oneStatus, twoStatuses, noFlags])).toBe("medium")
  })

  it("grows to full width when some row shows three or four", () => {
    const threeStatuses = session(fourStatuses.flagReasons.slice(0, 3), fourStatuses.requests)
    expect(staffMarkerParts(threeStatuses)).toHaveLength(3)
    expect(dtrSize([threeStatuses])).toBe("full")
    expect(dtrSize([twoStatuses, fourStatuses])).toBe("full")
  })
})

describe("DTR_WIDTHS", () => {
  it("compact is the original pop-up: 1000 px with the default right column", () => {
    expect(DTR_WIDTHS.compact).toEqual({ modal: 1000, right: undefined })
  })

  it("only the right column grows, so the left column keeps its width", () => {
    const left = (s: keyof typeof DTR_WIDTHS) => DTR_WIDTHS[s].modal - (DTR_WIDTHS[s].right ?? 520)
    expect(left("medium")).toBe(left("compact"))
    expect(left("full")).toBe(left("compact"))
    expect(DTR_WIDTHS.medium.modal).toBeGreaterThan(DTR_WIDTHS.compact.modal)
    expect(DTR_WIDTHS.full.modal).toBeGreaterThan(DTR_WIDTHS.medium.modal)
  })
})
