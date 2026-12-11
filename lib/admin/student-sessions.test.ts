import { describe, expect, it, vi } from "vitest"
import { adminStudentSessions } from "@/lib/admin/student-sessions"
import type { SessionDetail } from "@/lib/attendance/session-detail"

const ROW: SessionDetail = {
  session_id: "s1",
  date: "2026-12-11",
  started_at: "2026-12-10T17:53:00Z",
  ended_at: null,
  duration_minute: null,
  hours: null,
  status: "open",
  status_id: "st-open",
  is_flagged: false,
  flag_reasons: [],
  void_reason: null,
  resolution_note: null,
  time_in: null,
  time_out: null,
  sites: [],
  flag_history: [],
  requests: [],
}

function fakeService(data: unknown, error: { message: string } | null = null) {
  return { rpc: vi.fn().mockResolvedValue({ data, error }) }
}

describe("adminStudentSessions", () => {
  it("refuses anyone who isn't an admin, without reading anything", async () => {
    for (const role of [null, "student", "adviser"]) {
      const service = fakeService([ROW])
      expect(await adminStudentSessions(role, service as never, "enr-1")).toEqual({ ok: false, error: "Unauthorized" })
      expect(service.rpc).not.toHaveBeenCalled()
    }
  })

  it("needs an enrollment id", async () => {
    const service = fakeService([ROW])
    expect(await adminStudentSessions("admin", service as never, "")).toEqual({
      ok: false,
      error: "Enrollment ID is required.",
    })
    expect(service.rpc).not.toHaveBeenCalled()
  })

  it("returns the enrollment's sessions oldest first, in the Daily Time Record shape", async () => {
    const service = fakeService([ROW, { ...ROW, session_id: "s2", started_at: "2026-12-11T01:05:00Z" }])
    const res = await adminStudentSessions("admin", service as never, "enr-1")
    expect(service.rpc).toHaveBeenCalledWith("attendance_session_details", { p_enrollment_id: "enr-1" })
    expect(res.ok && res.sessions.map((s) => [s.id, s.date, s.timeIn, s.timeOut])).toEqual([
      ["s1", "Dec 11, 2026", "01:53 AM", null],
      ["s2", "Dec 11, 2026", "09:05 AM", null],
    ])
  })

  it("reports a failed read instead of throwing", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    const res = await adminStudentSessions("admin", fakeService(null, { message: "boom" }) as never, "enr-1")
    expect(res).toEqual({ ok: false, error: "Couldn't load this student's sessions." })
    expect(log).toHaveBeenCalled()
    log.mockRestore()
  })
})
