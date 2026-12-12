import { describe, expect, it, vi } from "vitest"
import {
  fetchFlagClearances,
  fetchSessionDetails,
  toStudentView,
  type SessionDetail,
} from "@/lib/attendance/session-detail"

// Shaped like a real attendance_session_details() element: a QR time-in scanned
// by a leader (scanner block present) and a self time-out, flagged twice.
function qrSession(): SessionDetail {
  return {
    session_id: "11111111-1111-1111-1111-111111111111",
    date: "2026-12-10",
    started_at: "2026-12-10T04:19:00+00:00",
    ended_at: "2026-12-10T04:21:00+00:00",
    duration_minute: 2,
    hours: 0.03,
    status: "closed",
    status_id: "22222222-2222-2222-2222-222222222222",
    is_flagged: true,
    flag_reasons: [
      {
        code: "shared_device",
        message: "The device that generated this QR also generated a time-in for TEST, STUDENT today.",
        at: "2026-12-10T04:19:00Z",
        meta: { device_id: "dev-student-phone", ip_address: "203.0.113.7", others: [{ student_name: "TEST, STUDENT" }] },
      },
      {
        code: "offsite_time_in",
        message: "Timed in ~750 m away from UP Baguio Social Hall.",
        at: "2026-12-10T04:19:00Z",
        meta: { site_label: "UP Baguio Social Hall", distance_outside_m: 750 },
      },
    ],
    void_reason: null,
    resolution_note: null,
    time_in: {
      at: "2026-12-10T04:19:00+00:00",
      event_at: "2026-12-10T04:19:00+00:00",
      source: "qr_scan",
      recorded_by: "TEST STUDENT LEADER",
      lat: 16.4023,
      lng: 120.596,
      accuracy_m: 12,
      proximity: {
        on_site: false,
        distance_outside_m: 750,
        site_id: "33333333-3333-3333-3333-333333333333",
        site_label: "UP Baguio Social Hall",
        basis: "assigned",
        at_other_site_label: null,
        site_count: 3,
      },
      device: {
        type: "mobile",
        browser: "Chrome",
        os: "Android",
        device_id: "dev-student-phone",
        ip_address: "203.0.113.7",
      },
      scanner: {
        lat: 16.4108,
        lng: 120.5962,
        accuracy_m: 8,
        device: {
          type: "mobile",
          browser: "Safari",
          os: "iOS",
          device_id: "dev-leader-phone",
          ip_address: "198.51.100.9",
        },
      },
    },
    time_out: {
      at: "2026-12-10T04:21:00+00:00",
      event_at: "2026-12-10T04:21:00+00:00",
      source: "self_student",
      recorded_by: "TEST STUDENT",
      lat: 16.4108,
      lng: 120.5962,
      accuracy_m: 10,
      proximity: {
        on_site: true,
        distance_outside_m: 0,
        site_id: "33333333-3333-3333-3333-333333333333",
        site_label: "UP Baguio Social Hall",
        basis: "assigned",
        at_other_site_label: null,
        site_count: 3,
      },
      device: {
        type: "mobile",
        browser: "Chrome",
        os: "Android",
        device_id: "dev-student-phone",
        ip_address: "203.0.113.8",
      },
      scanner: null,
    },
    sites: [
      {
        site_id: "33333333-3333-3333-3333-333333333333",
        label: "UP Baguio Social Hall",
        lat: 16.4108,
        lng: 120.5962,
        radius_m: 50,
        is_assigned: true,
      },
    ],
    flag_history: [
      {
        clearance_id: "44444444-4444-4444-4444-444444444444",
        cleared_at: "2026-12-11T01:00:00+00:00",
        cleared_by: "ADVISER, CLEARING",
        cleared_by_role: "adviser",
        note: "Was helping at the partner school.",
        appeal_id: "55555555-5555-5555-5555-555555555555",
        reasons: [
          {
            code: "scan_distance",
            message: "QR generated ~900 m from the scanner (dev-old-phone).",
            at: "2026-12-10T04:19:00Z",
            meta: { distance_m: 900, device_id: "dev-old-phone" },
          },
        ],
      },
    ],
    requests: [
      {
        appeal_id: "55555555-5555-5555-5555-555555555555",
        type: "hour adjustment",
        title: "Off-site time-in · Dec 10",
        status: "approved",
        status_name: "Approved",
        has_requested_times: false,
        created_at: "2026-12-10T05:00:00+00:00",
        resolved_at: "2026-12-11T01:00:00+00:00",
        resolution_note: "Thanks, noted.",
        flag_codes: ["offsite_time_in"],
      },
    ],
  }
}

describe("toStudentView", () => {
  it("drops the scanner block and the device id / IP of the student's phone", () => {
    const v = toStudentView(qrSession())
    expect(v.time_in).not.toHaveProperty("scanner")
    expect(v.time_in?.device).toEqual({ type: "mobile", browser: "Chrome", os: "Android" })
    expect(v.time_out?.device).toEqual({ type: "mobile", browser: "Chrome", os: "Android" })
  })

  it("keeps the student's own location, site judgement, recorder and source", () => {
    const v = toStudentView(qrSession())
    expect(v.time_in).toMatchObject({
      at: "2026-12-10T04:19:00+00:00",
      source: "qr_scan",
      recorded_by: "TEST STUDENT LEADER",
      lat: 16.4023,
      lng: 120.596,
      accuracy_m: 12,
      proximity: { on_site: false, distance_outside_m: 750, site_label: "UP Baguio Social Hall" },
    })
    expect(v.sites).toEqual(qrSession().sites)
  })

  it("keeps the session fields as they are", () => {
    const v = toStudentView(qrSession())
    expect(v).toMatchObject({
      session_id: "11111111-1111-1111-1111-111111111111",
      date: "2026-12-10",
      hours: 0.03,
      status: "closed",
      is_flagged: true,
      void_reason: null,
      resolution_note: null,
    })
  })

  it("replaces flag reasons with student wording, without meta", () => {
    const v = toStudentView(qrSession())
    expect(v.flag_reasons.map((f) => f.code)).toEqual(["shared_device", "offsite_time_in"])
    expect(v.flag_reasons[0].message).toBe(
      "The phone used for this time-in was also used to time in another student today."
    )
    expect(v.flag_reasons[1].message).toBe("Timed in ~750 m away from UP Baguio Social Hall.")
    for (const f of v.flag_reasons) expect(f).not.toHaveProperty("meta")
  })

  it("leaks no device id, IP, scanner GPS or other student's name anywhere", () => {
    const json = JSON.stringify(toStudentView(qrSession()))
    for (const secret of [
      "dev-student-phone",
      "dev-leader-phone",
      "203.0.113.7",
      "203.0.113.8",
      "198.51.100.9",
      "Safari",
      "TEST, STUDENT",
      "ADVISER, CLEARING",
      "dev-old-phone",
      "device_id",
      "ip_address",
      // keys, not words: the student label "QR generated far from scanner" is fine
      '"scanner":',
      '"meta":',
    ]) {
      expect(json).not.toContain(secret)
    }
  })

  it("keeps a missing time-out and a missing device as null", () => {
    const s = qrSession()
    s.time_out = null
    s.time_in!.device = null
    const v = toStudentView(s)
    expect(v.time_out).toBeNull()
    expect(v.time_in?.device).toBeNull()
  })

  it("passes through only known fields, so a new staff field never reaches students", () => {
    const s = qrSession() as SessionDetail & Record<string, unknown>
    s.staff_note = "internal"
    ;(s.time_in as unknown as Record<string, unknown>).scanner_name = "internal"
    ;(s.flag_history[0] as unknown as Record<string, unknown>).staff_only = "internal"
    ;(s.requests[0] as unknown as Record<string, unknown>).staff_only = "internal"
    const json = JSON.stringify(toStudentView(s))
    expect(json).not.toContain("internal")
  })

  it("keeps cleared flags in student wording, without who cleared them or meta", () => {
    const v = toStudentView(qrSession())
    expect(v.flag_history).toHaveLength(1)
    const h = v.flag_history[0]
    expect(h).toMatchObject({
      clearance_id: "44444444-4444-4444-4444-444444444444",
      cleared_at: "2026-12-11T01:00:00+00:00",
      cleared_by_role: "adviser",
      note: "Was helping at the partner school.",
      appeal_id: "55555555-5555-5555-5555-555555555555",
    })
    expect(h).not.toHaveProperty("cleared_by")
    expect(h.reasons.map((f) => f.code)).toEqual(["scan_distance"])
    expect(h.reasons[0]).not.toHaveProperty("meta")
    expect(h.reasons[0].label).toBe("QR generated far from scanner")
  })

  it("keeps the requests linked to the session", () => {
    const v = toStudentView(qrSession())
    expect(v.requests).toEqual(qrSession().requests)
  })

  it("gives a request without a flag list (older DB function) flag_codes null", () => {
    const s = qrSession()
    delete s.requests[0].flag_codes
    expect(toStudentView(s).requests[0].flag_codes).toBeNull()
  })

  it("treats missing flag_history / requests (older DB function) as empty", () => {
    const s = qrSession() as Partial<SessionDetail>
    delete s.flag_history
    delete s.requests
    const v = toStudentView(s as SessionDetail)
    expect(v.flag_history).toEqual([])
    expect(v.requests).toEqual([])
  })

  it("does not change its input", () => {
    const s = qrSession()
    toStudentView(s)
    expect(s).toEqual(qrSession())
  })
})

describe("fetchSessionDetails", () => {
  it("calls attendance_session_details for the enrollment", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [qrSession()], error: null })
    const rows = await fetchSessionDetails({ rpc } as never, "enr-1")
    expect(rpc).toHaveBeenCalledWith("attendance_session_details", { p_enrollment_id: "enr-1" })
    expect(rows).toEqual([qrSession()])
  })

  it("returns an empty list when there are no sessions", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: null })
    expect(await fetchSessionDetails({ rpc } as never, "enr-1")).toEqual([])
  })

  it("throws when the RPC fails", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { message: "boom" } })
    await expect(fetchSessionDetails({ rpc } as never, "enr-1")).rejects.toThrow(
      "attendance_session_details failed: boom"
    )
  })
})

describe("fetchFlagClearances", () => {
  // A minimal stand-in for service.from(...).select(...).in(...).order(...)
  function fakeService(rows: unknown[], error: { message: string } | null = null) {
    const calls: { ids: string[] }[] = []
    const order = vi.fn().mockImplementation(() =>
      Promise.resolve({ data: error ? null : rows, error })
    )
    const query = {
      select: vi.fn().mockReturnThis(),
      in: vi.fn().mockImplementation((_col: string, ids: string[]) => {
        calls.push({ ids })
        return { order }
      }),
    }
    const from = vi.fn().mockReturnValue(query)
    return { service: { from } as never, from, query, calls }
  }

  const dbRow = {
    attendance_flag_clearance_id: "c-1",
    attendance_session_id: "s-1",
    cleared_at: "2026-12-11T01:00:00+00:00",
    note: "ok",
    appeal_id: "a-1",
    cleared_flag_reasons: [{ code: "offsite_time_in", message: "m", at: "t" }],
    cleared_by: { full_name: "Adviser Test", role: { code: "adviser" } },
  }

  it("returns nothing and skips the query for no sessions", async () => {
    const f = fakeService([])
    expect(await fetchFlagClearances(f.service, [])).toEqual({})
    expect(f.from).not.toHaveBeenCalled()
  })

  it("groups clears by session in the FlagClearance shape", async () => {
    const f = fakeService([dbRow, { ...dbRow, attendance_flag_clearance_id: "c-2", cleared_by: null }])
    const out = await fetchFlagClearances(f.service, ["s-1", "s-1", ""])
    expect(f.from).toHaveBeenCalledWith("attendance_flag_clearance")
    expect(f.calls).toEqual([{ ids: ["s-1"] }])
    expect(out["s-1"]).toEqual([
      {
        clearance_id: "c-1",
        cleared_at: "2026-12-11T01:00:00+00:00",
        cleared_by: "Adviser Test",
        cleared_by_role: "adviser",
        note: "ok",
        appeal_id: "a-1",
        reasons: [{ code: "offsite_time_in", message: "m", at: "t" }],
      },
      {
        clearance_id: "c-2",
        cleared_at: "2026-12-11T01:00:00+00:00",
        cleared_by: null,
        cleared_by_role: null,
        note: "ok",
        appeal_id: "a-1",
        reasons: [{ code: "offsite_time_in", message: "m", at: "t" }],
      },
    ])
  })

  it("queries in chunks of 100 sessions", async () => {
    const ids = Array.from({ length: 250 }, (_, i) => `s-${i}`)
    const f = fakeService([])
    await fetchFlagClearances(f.service, ids)
    expect(f.calls.map((c) => c.ids.length)).toEqual([100, 100, 50])
  })

  it("throws when the read fails", async () => {
    const f = fakeService([], { message: "boom" })
    await expect(fetchFlagClearances(f.service, ["s-1"])).rejects.toThrow(
      "attendance_flag_clearance read failed: boom"
    )
  })
})
