import { describe, expect, it } from "vitest"
import { pinLeans, scannerLine, sessionMarkers, toStaffSession, type StaffSession } from "@/lib/attendance/staff-session"
import type { EventDetail, SessionDetail, SiteProximity } from "@/lib/attendance/session-detail"
import type { FlagReason } from "@/lib/attendance/flag-reasons"

const prox: SiteProximity = {
  on_site: true,
  distance_outside_m: 0,
  site_id: "s1",
  site_label: "UP Baguio Social Hall",
  basis: "assigned",
  at_other_site_label: null,
  site_count: 1,
}

function ev(e: Partial<EventDetail>): EventDetail {
  return {
    at: "2026-12-10T04:19:00Z",
    event_at: "2026-12-10T04:19:00Z",
    source: "qr_scan",
    recorded_by: "TEST STUDENT LEADER",
    lat: 16.4,
    lng: 120.6,
    accuracy_m: 10,
    proximity: prox,
    device: null,
    scanner: null,
    ...e,
  }
}

function sess(p: Partial<StaffSession>): StaffSession {
  return {
    id: "sess-1",
    date: "Dec 10, 2026",
    timeIn: "12:19 PM",
    timeOut: "12:20 PM",
    hours: 0.02,
    statusId: "st-closed",
    status: "closed",
    isFlagged: false,
    flagReasons: [],
    voidReason: null,
    resolutionNote: null,
    timeInDetail: null,
    timeOutDetail: null,
    sites: [],
    flagHistory: [],
    requests: [],
    ...p,
  }
}

const SCANNER = {
  lat: 16.40004,
  lng: 120.6,
  accuracy_m: 8,
  device: { type: "mobile", browser: "Chrome", os: "Android", device_id: "7c21ffff", ip_address: "1.2.3.4" },
}

describe("sessionMarkers", () => {
  it("gives IN and OUT pins for the student's phone", () => {
    const ms = sessionMarkers(
      sess({ timeInDetail: ev({ source: "self_leader" }), timeOutDetail: ev({ source: "self_leader", lat: 16.401 }) })
    )
    expect(ms.map((m) => [m.id, m.kind, m.title])).toEqual([
      ["in", "in", "Time in"],
      ["out", "out", "Time out"],
    ])
  })

  it("adds a SCAN pin for a QR scan whose scanner sent GPS", () => {
    const ms = sessionMarkers(sess({ timeInDetail: ev({ scanner: SCANNER }) }))
    expect(ms.map((m) => [m.id, m.kind, m.title])).toEqual([
      ["in", "in", "Time in"],
      ["scan-in", "scan", "Scanner · TEST STUDENT LEADER"],
    ])
    const scan = ms[1]
    expect(scan.lat).toBe(SCANNER.lat)
    expect(scan.lines).toContain("Android · Chrome (mobile) · Device 7c21")
    expect(scan.lines).toContain("~4 m from the student's phone")
  })

  it("skips the scanner for non-QR events and scanners without GPS", () => {
    // Seed manual entries carry scan_* GPS that isn't a scanner.
    expect(
      sessionMarkers(sess({ timeInDetail: ev({ source: "adviser_manual", scanner: SCANNER }) })).map((m) => m.id)
    ).toEqual(["in"])
    expect(
      sessionMarkers(sess({ timeInDetail: ev({ scanner: { ...SCANNER, lat: null, lng: null } }) })).map((m) => m.id)
    ).toEqual(["in"])
  })

  it("says which event each scanner belongs to when both have one", () => {
    const ms = sessionMarkers(
      sess({ timeInDetail: ev({ scanner: SCANNER }), timeOutDetail: ev({ scanner: SCANNER, recorded_by: "Adviser Test" }) })
    )
    expect(ms.map((m) => m.title)).toEqual([
      "Time in",
      "Scanner at time in · TEST STUDENT LEADER",
      "Time out",
      "Scanner at time out · Adviser Test",
    ])
  })

  it("has no pins when nothing has GPS", () => {
    expect(sessionMarkers(sess({ timeInDetail: ev({ lat: null, lng: null }) }))).toEqual([])
  })
})

describe("scannerLine", () => {
  it("describes the scanning phone and its distance from the student's phone", () => {
    expect(scannerLine(ev({ scanner: SCANNER }))).toBe(
      "Scanner: Android · Chrome (mobile) · Device 7c21 · ~4 m from the student's phone"
    )
  })

  it("says when the scanner's location was not recorded", () => {
    expect(scannerLine(ev({ scanner: { ...SCANNER, lat: null, lng: null } }))).toBe(
      "Scanner: Android · Chrome (mobile) · Device 7c21 · location not recorded"
    )
    expect(scannerLine(ev({ scanner: null }))).toBe("Scanner's phone and location not recorded")
  })

  it("is null for anything but a QR scan", () => {
    expect(scannerLine(ev({ source: "self_leader", scanner: SCANNER }))).toBeNull()
    expect(scannerLine(null)).toBeNull()
  })
})

describe("pinLeans", () => {
  const P = (id: string, kind: "in" | "out" | "scan", x: number, y = 0) => ({ id, kind, x, y })

  it("leaves a lone pin or far-apart pins upright", () => {
    expect(pinLeans([P("in", "in", 0)], 30)).toEqual({ in: 0 })
    expect(pinLeans([P("in", "in", 0), P("out", "out", 100)], 30)).toEqual({ in: 0, out: 0 })
  })

  it("leans two close pins apart, IN left and OUT right", () => {
    expect(pinLeans([P("out", "out", 5), P("in", "in", 0)], 30)).toEqual({ in: -40, out: 40 })
  })

  it("fans out three close pins in the order in, scan, out", () => {
    expect(
      pinLeans([P("out", "out", 2), P("scan-in", "scan", 4), P("in", "in", 0)], 30)
    ).toEqual({ in: -40, "scan-in": 0, out: 40 })
  })

  it("groups pins through a chain of close neighbours, and keeps others apart", () => {
    // in–scan close, scan–out close, in–out 50 px apart: still one group.
    expect(
      pinLeans([P("in", "in", 0), P("scan-in", "scan", 25), P("out", "out", 50)], 30)
    ).toEqual({ in: -40, "scan-in": 0, out: 40 })
    // in–scan close, out far away.
    expect(
      pinLeans([P("in", "in", 0), P("scan-in", "scan", 10), P("out", "out", 200)], 30)
    ).toEqual({ in: -40, "scan-in": 40, out: 0 })
  })
})

function detail(p: Partial<SessionDetail> = {}): SessionDetail {
  return {
    session_id: "sess-1",
    date: "2026-12-11",
    started_at: "2026-12-10T17:53:00Z", // Dec 11, 01:53 AM in Manila
    ended_at: "2026-12-10T17:54:00Z",
    duration_minute: 1,
    hours: 0.02,
    status: "closed",
    status_id: "st-closed",
    is_flagged: false,
    flag_reasons: [],
    void_reason: null,
    resolution_note: null,
    time_in: null,
    time_out: null,
    sites: [],
    flag_history: [],
    requests: [],
    ...p,
  }
}

describe("toStaffSession", () => {
  it("writes the date and times like get_my_students (Manila, zero-padded)", () => {
    const s = toStaffSession(detail())
    expect([s.id, s.date, s.timeIn, s.timeOut]).toEqual(["sess-1", "Dec 11, 2026", "01:53 AM", "01:54 AM"])
  })

  it("pads one-digit days, and reads noon and midnight like to_char HH12", () => {
    expect(
      toStaffSession(detail({ started_at: "2026-12-01T01:05:00Z", ended_at: "2026-12-01T04:20:00Z" }))
    ).toMatchObject({ date: "Dec 01, 2026", timeIn: "09:05 AM", timeOut: "12:20 PM" })
    expect(toStaffSession(detail({ started_at: "2026-12-10T16:05:00Z", ended_at: null }))).toMatchObject({
      date: "Dec 11, 2026",
      timeIn: "12:05 AM",
      timeOut: null,
    })
  })

  it("keeps hours as the raw number, like the facilitator's table", () => {
    expect(toStaffSession(detail({ hours: 0 })).hours).toBe(0)
    expect(toStaffSession(detail({ hours: 3.45 })).hours).toBe(3.45)
    expect(toStaffSession(detail({ hours: null, ended_at: null, status: "voided" })).hours).toBeNull()
  })

  it("passes the status, flags and staff details through", () => {
    const flag: FlagReason = { code: "offsite_time_out", message: "Timed out 900 m from the site", at: "2026-12-10T04:20:00Z" }
    const timeIn = ev({})
    const s = toStaffSession(
      detail({
        status: "voided",
        status_id: "st-voided",
        is_flagged: true,
        flag_reasons: [flag],
        void_reason: "No time-out before the cutoff",
        resolution_note: "note",
        time_in: timeIn,
      })
    )
    expect(s).toMatchObject({
      status: "voided",
      statusId: "st-voided",
      isFlagged: true,
      flagReasons: [flag],
      voidReason: "No time-out before the cutoff",
      resolutionNote: "note",
      timeInDetail: timeIn,
      timeOutDetail: null,
    })
  })

  it("defaults missing lists to empty", () => {
    const s = toStaffSession(
      detail({ flag_reasons: null as never, sites: null as never, flag_history: null as never, requests: null as never })
    )
    expect([s.flagReasons, s.sites, s.flagHistory, s.requests]).toEqual([[], [], [], []])
  })
})
