import { describe, expect, it } from "vitest"
import {
  accuracyLabel,
  deviceLabel,
  formatDistance,
  hoursLabel,
  isCounted,
  proximityLabel,
  sessionHours,
  sourceLabel,
  statusInfo,
  timeOutFallback,
  wasAdjusted,
} from "@/lib/attendance/session-format"
import type { SiteProximity, StudentEventDetail } from "@/lib/attendance/session-detail"

const SOCIAL_HALL = "UP Baguio Social Hall"

function prox(p: Partial<SiteProximity>): SiteProximity {
  return {
    on_site: false,
    distance_outside_m: 0,
    site_id: "site-1",
    site_label: SOCIAL_HALL,
    basis: "assigned",
    at_other_site_label: null,
    site_count: 3,
    ...p,
  }
}

function ev(e: Partial<StudentEventDetail>): StudentEventDetail {
  return {
    at: "2026-12-10T04:19:00Z",
    event_at: "2026-12-10T04:19:00Z",
    source: "self_leader",
    recorded_by: "TEST STUDENT LEADER",
    lat: 16.4023,
    lng: 120.596,
    accuracy_m: 20,
    proximity: prox({}),
    device: null,
    ...e,
  }
}

describe("formatDistance", () => {
  it("keeps metres under 1 km", () => {
    expect(formatDistance(10)).toBe("~10 m")
    expect(formatDistance(750)).toBe("~750 m")
    expect(formatDistance(990)).toBe("~990 m")
  })

  it("switches to km with one decimal from 1 km, dropping .0", () => {
    expect(formatDistance(1000)).toBe("~1 km")
    expect(formatDistance(3460)).toBe("~3.5 km")
    expect(formatDistance(180720)).toBe("~180.7 km")
  })
})

describe("proximityLabel", () => {
  it("says the location is missing when the device sent no GPS", () => {
    expect(proximityLabel(ev({ lat: null, lng: null, proximity: null }))).toBe(
      "Location not recorded"
    )
  })

  it("says no site is set when the class has none", () => {
    expect(
      proximityLabel(
        ev({
          proximity: prox({
            site_count: 0,
            site_id: null,
            site_label: null,
            basis: null,
            on_site: null,
            distance_outside_m: null,
          }),
        })
      )
    ).toBe("No site set")
  })

  it("says on site inside the radius", () => {
    expect(proximityLabel(ev({ proximity: prox({ on_site: true }) }))).toBe("On site")
  })

  it("gives the distance from the site when outside it", () => {
    expect(
      proximityLabel(ev({ proximity: prox({ distance_outside_m: 750 }) }))
    ).toBe("~750 m away from UP Baguio Social Hall")
    expect(
      proximityLabel(ev({ proximity: prox({ distance_outside_m: 3460 }) }))
    ).toBe("~3.5 km away from UP Baguio Social Hall")
  })

  it("names the other class site the student was at", () => {
    expect(
      proximityLabel(
        ev({
          proximity: prox({
            distance_outside_m: 390,
            at_other_site_label: "UP Baguio Main Campus",
          }),
        })
      )
    ).toBe("At UP Baguio Main Campus, ~390 m from your site (UP Baguio Social Hall)")
  })
})

describe("deviceLabel", () => {
  it("joins os, browser and device type", () => {
    expect(deviceLabel({ os: "Android", browser: "Chrome", type: "mobile" })).toBe(
      "Android · Chrome (mobile)"
    )
    expect(deviceLabel({ os: "Windows", browser: "Chrome", type: "desktop" })).toBe(
      "Windows · Chrome (desktop)"
    )
  })

  it("skips missing parts", () => {
    expect(deviceLabel({ os: "Windows", browser: "Chrome", type: null })).toBe(
      "Windows · Chrome"
    )
    expect(deviceLabel({ os: null, browser: null, type: "mobile" })).toBe("Mobile")
  })

  it("is null when nothing was recorded", () => {
    expect(deviceLabel(null)).toBeNull()
    expect(deviceLabel({ os: null, browser: "", type: null })).toBeNull()
  })
})

describe("sourceLabel", () => {
  it("names the scanner for a QR time-in", () => {
    expect(sourceLabel(ev({ source: "qr_scan", recorded_by: "Ana Cruz" }), "in")).toBe(
      "Scanned by Ana Cruz"
    )
  })

  it("says self time-in / time-out for self-recorded events", () => {
    expect(sourceLabel(ev({ source: "self_leader" }), "in")).toBe("Self time-in")
    expect(sourceLabel(ev({ source: "self_leader" }), "out")).toBe("Self time-out")
    expect(sourceLabel(ev({ source: "self_student" }), "out")).toBe("Self time-out")
  })

  it("says the facilitator entered it, without naming them", () => {
    expect(
      sourceLabel(ev({ source: "adviser_manual", recorded_by: "Adviser Test" }), "in")
    ).toBe("Entered by your facilitator")
    expect(sourceLabel(ev({ source: "adviser_manual" }), "out")).toBe(
      "Entered by your facilitator"
    )
  })

  it("covers system events and unknowns", () => {
    expect(sourceLabel(ev({ source: "system_auto" }), "out")).toBe("Recorded automatically")
    expect(sourceLabel(ev({ source: null }), "in")).toBeNull()
    expect(sourceLabel(null, "out")).toBeNull()
  })
})

describe("statusInfo", () => {
  it("uses the facilitator badge colours with student labels", () => {
    expect(statusInfo("closed")).toEqual({ label: "Completed", bg: "#D1FAE5", color: "#065F46" })
    expect(statusInfo("open")).toEqual({ label: "In progress", bg: "#DBEAFE", color: "#1E40AF" })
    expect(statusInfo("voided")).toEqual({ label: "Voided", bg: "#F3F4F6", color: "#374151" })
    expect(statusInfo("corrected")).toEqual({
      label: "Adjusted by facilitator",
      bg: "#FEF3C7",
      color: "#92400E",
    })
  })

  it("title-cases an unknown code in grey", () => {
    expect(statusInfo("under_review")).toEqual({
      label: "Under review",
      bg: "#F3F4F6",
      color: "#374151",
    })
  })
})

describe("hours", () => {
  it("rounds counted sessions to 0.1 h", () => {
    expect(sessionHours({ status: "closed", duration_minute: 185 })).toBe(3.1)
    expect(hoursLabel({ status: "closed", duration_minute: 185 })).toBe("3.1 hrs")
    expect(hoursLabel({ status: "corrected", duration_minute: 180 })).toBe("3 hrs")
    expect(hoursLabel({ status: "closed", duration_minute: 0 })).toBe("0 hrs")
  })

  it("shows a dash while open and 0 (not counted) when voided", () => {
    expect(sessionHours({ status: "open", duration_minute: null })).toBeNull()
    expect(hoursLabel({ status: "open", duration_minute: null })).toBe("—")
    expect(sessionHours({ status: "voided", duration_minute: 90 })).toBe(0)
    expect(hoursLabel({ status: "voided", duration_minute: 90 })).toBe("0 hrs (not counted)")
  })

  it("counts closed and corrected only", () => {
    expect(isCounted("closed")).toBe(true)
    expect(isCounted("corrected")).toBe(true)
    expect(isCounted("open")).toBe(false)
    expect(isCounted("voided")).toBe(false)
  })
})

describe("timeOutFallback", () => {
  it("explains a missing time-out", () => {
    expect(timeOutFallback("open")).toBe("Not timed out yet")
    expect(timeOutFallback("voided")).toBe("No time-out")
    expect(timeOutFallback("closed")).toBe("—")
  })
})

describe("wasAdjusted", () => {
  it("is true when the counted time moved by a minute or more", () => {
    expect(
      wasAdjusted(ev({ at: "2026-07-13T01:00:00Z", event_at: "2026-07-13T01:03:00Z" }))
    ).toBe(true)
  })

  it("is false for the same time, a few seconds apart, or no original event", () => {
    expect(wasAdjusted(ev({}))).toBe(false)
    expect(
      wasAdjusted(ev({ at: "2026-07-13T01:00:00Z", event_at: "2026-07-13T01:00:30Z" }))
    ).toBe(false)
    expect(wasAdjusted(ev({ event_at: null }))).toBe(false)
    expect(wasAdjusted(null)).toBe(false)
  })
})

describe("accuracyLabel", () => {
  it("shows the GPS accuracy when known", () => {
    expect(accuracyLabel(ev({ accuracy_m: 24.6 }))).toBe("GPS accuracy ±25 m")
    expect(accuracyLabel(ev({ accuracy_m: null }))).toBeNull()
    expect(accuracyLabel(ev({ lat: null, lng: null, accuracy_m: 20 }))).toBeNull()
  })
})
