import { describe, expect, it, vi } from "vitest"
import { FLAGGED_LOAD_ERROR, FLAGGED_ROW_LIMIT, loadFlaggedSessions } from "@/lib/admin/flagged-sessions-data"

// Stands in for service.from(t).select(…).eq(…).order(…).limit(…); records the calls.
function fakeService(tables: Record<string, { data?: unknown; error?: { message: string } | null }>) {
  const calls: { table: string; method: string; args: unknown[] }[] = []
  const from = vi.fn((table: string) => {
    const result = { data: tables[table]?.data ?? [], error: tables[table]?.error ?? null }
    const builder: Record<string, unknown> = {}
    for (const method of ["select", "eq", "order"]) {
      builder[method] = vi.fn((...args: unknown[]) => {
        calls.push({ table, method, args })
        return builder
      })
    }
    builder.limit = vi.fn((...args: unknown[]) => {
      calls.push({ table, method: "limit", args })
      return Promise.resolve(result)
    })
    return builder
  })
  return { service: { from } as never, from, calls }
}

const enrollment = (p: Record<string, unknown> = {}) => ({
  enrollment_id: "enr-1",
  enrollment_status: { code: "active" },
  student: { full_name: "TEST STUDENT LEADER", email: "leader@up.edu.ph", student_number: "201800002", avatar_url: null },
  section: {
    course_code: "NSTP 2 CWTS",
    adviser_user_id: "adv-1",
    adviser: { full_name: "Adviser Test Account" },
    term: { school_year: "2025-2026" },
  },
  ...p,
})

const OFFSITE = { code: "offsite_time_out", message: "Timed out 900 m away", at: "2026-12-10T04:21:00Z" }

const session = (p: Record<string, unknown> = {}) => ({
  attendance_session_id: "s-1",
  started_at: "2026-12-10T04:20:00Z", // Dec 10, 12:20 PM in Manila
  ended_at: "2026-12-10T04:21:00Z",
  flag_reasons: [OFFSITE],
  attendance_session_status: { code: "closed" },
  enrollment: enrollment(),
  ...p,
})

const rejected = {
  appeal_id: "a-1",
  created_at: "2026-12-10T14:45:00Z",
  resolved_at: "2026-12-10T15:00:00Z",
  resolution_note: null,
  requested_time_in: null,
  requested_time_out: null,
  flag_codes: null,
  appeal_status: { code: "rejected" },
}

describe("loadFlaggedSessions", () => {
  it("refuses anyone who isn't an admin, without reading anything", async () => {
    for (const role of [null, "student", "adviser"]) {
      const f = fakeService({})
      expect(await loadFlaggedSessions(role, f.service)).toEqual({ ok: false, error: "Unauthorized" })
      expect(f.from).not.toHaveBeenCalled()
    }
  })

  it("reads current students' flagged sessions newest first, and clears newest first", async () => {
    const f = fakeService({})
    await loadFlaggedSessions("admin", f.service)
    const sessionEq = f.calls.filter((c) => c.table === "attendance_session" && c.method === "eq")
    expect(sessionEq.map((c) => c.args)).toEqual([
      ["is_flagged", true],
      ["enrollment.enrollment_status.code", "active"],
    ])
    expect(f.calls).toContainEqual({ table: "attendance_session", method: "order", args: ["started_at", { ascending: false }] })
    expect(f.calls).toContainEqual({ table: "attendance_flag_clearance", method: "order", args: ["cleared_at", { ascending: false }] })
    expect(f.calls).toContainEqual({ table: "attendance_session", method: "limit", args: [FLAGGED_ROW_LIMIT] })
  })

  it("maps a flagged session to a row with the DTR's text and colored chips", async () => {
    const f = fakeService({ attendance_session: { data: [{ ...session(), appeal: [rejected] }] } })
    const res = await loadFlaggedSessions("admin", f.service)
    expect(res).toEqual({
      ok: true,
      truncated: false,
      cleared: [],
      flagged: [
        {
          sessionId: "s-1",
          enrollmentId: "enr-1",
          studentName: "TEST STUDENT LEADER",
          email: "leader@up.edu.ph",
          studentNumber: "201800002",
          avatarUrl: null,
          classLabel: "NSTP 2 CWTS — Account · A.Y. 2025-2026",
          courseCode: "NSTP 2 CWTS",
          adviserUserId: "adv-1",
          adviserName: "Adviser Test Account",
          schoolYear: "2025-2026",
          startedAt: "2026-12-10T04:20:00Z",
          date: "Dec 10, 2026",
          timeIn: "12:20 PM",
          timeOut: "12:21 PM",
          status: "closed",
          flags: [{ code: "offsite_time_out", label: "Timed out away from site", count: 1, tone: "declined" }],
        },
      ],
    })
  })

  it("leaves out students who aren't current, and sessions with no flags left", async () => {
    const f = fakeService({
      attendance_session: {
        data: [
          { ...session({ attendance_session_id: "s-dropped", enrollment: enrollment({ enrollment_status: { code: "dropped" } }) }), appeal: [] },
          { ...session({ attendance_session_id: "s-empty", flag_reasons: [] }), appeal: [] },
          { ...session({ attendance_session_id: "s-ok" }), appeal: null },
        ],
      },
    })
    const res = await loadFlaggedSessions("admin", f.service)
    expect(res.ok && res.flagged.map((r) => [r.sessionId, r.flags[0].tone])).toEqual([["s-ok", "flagged"]])
  })

  it("maps each clear: who, how, the flags cleared and what's still flagged", async () => {
    const SCAN = { code: "scan_distance", message: "m", at: "2026-12-10T04:20:00Z" }
    const f = fakeService({
      attendance_flag_clearance: {
        data: [
          {
            attendance_flag_clearance_id: "c-1",
            cleared_at: "2026-12-11T05:23:33Z", // Dec 11, 01:23 PM in Manila
            note: "On duty there",
            appeal_id: null,
            cleared_flag_reasons: [OFFSITE],
            cleared_by: { full_name: "Adviser Test Account", role: { code: "adviser" } },
            session: session({ flag_reasons: [] }),
          },
          {
            attendance_flag_clearance_id: "c-2",
            cleared_at: "2026-12-11T05:27:28Z",
            note: null,
            appeal_id: "a-9",
            cleared_flag_reasons: [OFFSITE],
            cleared_by: { full_name: "Admin Test Account", role: { code: "admin" } },
            session: session({ attendance_session_id: "s-2", flag_reasons: [SCAN] }),
          },
          {
            attendance_flag_clearance_id: "c-3",
            cleared_at: "2026-12-11T05:00:00Z",
            note: null,
            appeal_id: null,
            cleared_flag_reasons: [OFFSITE],
            cleared_by: null,
            session: session({ enrollment: enrollment({ enrollment_status: { code: "dropped" } }) }),
          },
        ],
      },
    })
    const res = await loadFlaggedSessions("admin", f.service)
    expect(res.ok && res.cleared).toMatchObject([
      {
        clearanceId: "c-1",
        sessionId: "s-1",
        clearedAt: "2026-12-11T05:23:33Z",
        clearedDate: "Dec 11, 2026",
        clearedTime: "01:23 PM",
        clearedBy: "Adviser Test Account",
        clearedByRole: "adviser",
        viaRequest: false,
        note: "On duty there",
        flags: [{ code: "offsite_time_out", label: "Timed out away from site", count: 1, tone: "cleared" }],
        stillFlagged: 0,
      },
      { clearanceId: "c-2", sessionId: "s-2", clearedByRole: "admin", viaRequest: true, note: null, stillFlagged: 1 },
    ])
    expect(res.ok && res.cleared).toHaveLength(2)
  })

  it("says when the read hit the row limit", async () => {
    const data = Array.from({ length: FLAGGED_ROW_LIMIT }, (_, i) => ({
      ...session({ attendance_session_id: `s-${i}` }),
      appeal: [],
    }))
    const res = await loadFlaggedSessions("admin", fakeService({ attendance_session: { data } }).service)
    expect(res.ok && res.truncated).toBe(true)
  })

  it("reports a failed read instead of throwing", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    const res = await loadFlaggedSessions(
      "admin",
      fakeService({ attendance_flag_clearance: { error: { message: "boom" } } }).service
    )
    expect(res).toEqual({ ok: false, error: FLAGGED_LOAD_ERROR })
    expect(log).toHaveBeenCalled()
    log.mockRestore()
  })
})
