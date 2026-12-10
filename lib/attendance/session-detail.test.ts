import { describe, expect, it, vi } from "vitest"
import {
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
      "device_id",
      "ip_address",
      "scanner",
      "meta",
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
    const json = JSON.stringify(toStudentView(s))
    expect(json).not.toContain("internal")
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
