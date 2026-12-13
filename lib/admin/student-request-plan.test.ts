import { describe, expect, it } from "vitest"
import {
  deriveApprovePlan,
  LEADER_ROLE_TRANSFER_CODE,
  type ApprovePlanInput,
} from "@/lib/admin/student-request-plan"

const SESSION_ID = "11111111-1111-1111-1111-111111111111"

// 2026-12-10 12:19 PM → 2026-12-10 2:05 PM, Asia/Manila
const STARTED = "2026-12-10T04:19:00+00:00"
const ENDED = "2026-12-10T06:05:00+00:00"

function request(over: Partial<ApprovePlanInput> = {}): ApprovePlanInput {
  return {
    typeCode: "hour adjustment",
    attendanceSessionId: SESSION_ID,
    requestedTimeIn: null,
    requestedTimeOut: null,
    session: { startedAt: STARTED, endedAt: ENDED, statusCode: "closed" },
    studentIsLeader: false,
    ...over,
  }
}

describe("deriveApprovePlan", () => {
  it("treats a linked session with no requested times as a flag explanation", () => {
    expect(deriveApprovePlan(request()).kind).toBe("flag")
  })

  it("treats a flag explanation on a voided session as a flag, not a restore", () => {
    const plan = deriveApprovePlan(
      request({ session: { startedAt: STARTED, endedAt: null, statusCode: "voided" } })
    )
    expect(plan.kind).toBe("flag")
    expect(plan.summary).toMatch(/voided/i)
  })

  it("treats a flag explanation on an in-progress session as a flag", () => {
    const plan = deriveApprovePlan(
      request({ session: { startedAt: STARTED, endedAt: null, statusCode: "open" } })
    )
    expect(plan.kind).toBe("flag")
  })

  it("restores a voided session when a time-out is requested", () => {
    const plan = deriveApprovePlan(
      request({
        requestedTimeOut: ENDED,
        session: { startedAt: STARTED, endedAt: null, statusCode: "voided" },
      })
    )
    expect(plan).toMatchObject({ kind: "restore", date: "2026-12-10", timeIn: "12:19", timeOut: "14:05" })
    expect(plan.summary).toBe("Approving restores this voided session with the requested time-out.")
  })

  it("edits an existing session when times are requested", () => {
    const plan = deriveApprovePlan(request({ requestedTimeIn: "2026-12-10T04:00:00+00:00" }))
    expect(plan).toMatchObject({ kind: "edit", date: "2026-12-10", timeIn: "12:00", timeOut: "14:05" })
  })

  it("adds a session when no session is linked", () => {
    const plan = deriveApprovePlan(
      request({
        attendanceSessionId: null,
        session: null,
        requestedTimeIn: STARTED,
        requestedTimeOut: ENDED,
      })
    )
    expect(plan).toMatchObject({ kind: "add", date: "2026-12-10", timeIn: "12:19", timeOut: "14:05" })
  })

  it("does nothing to attendance for a plain request", () => {
    const plan = deriveApprovePlan(
      request({ typeCode: "others", attendanceSessionId: null, session: null })
    )
    expect(plan.kind).toBe("none")
  })

  it("makes the student the leader for a leader role transfer", () => {
    expect(deriveApprovePlan(request({ typeCode: LEADER_ROLE_TRANSFER_CODE })).kind).toBe("leader")
    expect(
      deriveApprovePlan(request({ typeCode: LEADER_ROLE_TRANSFER_CODE, studentIsLeader: true })).kind
    ).toBe("none")
  })
})
