import { describe, expect, it } from "vitest"
import { isValidGeo, LOCATION_REQUIRED } from "@/lib/attendance/geo-validate"

describe("isValidGeo", () => {
  it("accepts finite latitude and longitude", () => {
    expect(isValidGeo({ latitude: 16.4108, longitude: 120.5962, accuracy_meter: 10 })).toBe(true)
  })

  it("accepts a location without accuracy", () => {
    expect(isValidGeo({ latitude: 16.4108, longitude: 120.5962 })).toBe(true)
    expect(isValidGeo({ latitude: 16.4108, longitude: 120.5962, accuracy_meter: null })).toBe(true)
  })

  it("accepts zero coordinates (real numbers, no range check)", () => {
    expect(isValidGeo({ latitude: 0, longitude: 0 })).toBe(true)
  })

  it("rejects a missing location object", () => {
    expect(isValidGeo(undefined)).toBe(false)
    expect(isValidGeo(null)).toBe(false)
    expect(isValidGeo("16.4,120.5")).toBe(false)
  })

  it("rejects a missing or null latitude/longitude", () => {
    expect(isValidGeo({ longitude: 120.5962 })).toBe(false)
    expect(isValidGeo({ latitude: 16.4108 })).toBe(false)
    expect(isValidGeo({ latitude: null, longitude: 120.5962 })).toBe(false)
    expect(isValidGeo({ latitude: 16.4108, longitude: null })).toBe(false)
  })

  it("rejects non-finite numbers", () => {
    expect(isValidGeo({ latitude: NaN, longitude: 120.5962 })).toBe(false)
    expect(isValidGeo({ latitude: 16.4108, longitude: Infinity })).toBe(false)
  })

  it("rejects numbers sent as strings", () => {
    expect(isValidGeo({ latitude: "16.4108", longitude: "120.5962" })).toBe(false)
  })
})

describe("LOCATION_REQUIRED", () => {
  it("has the confirmed per-action messages", () => {
    expect(LOCATION_REQUIRED.time_in).toBe("Location is required to time in. Turn on location and try again.")
    expect(LOCATION_REQUIRED.time_out).toBe("Location is required to time out. Turn on location and try again.")
    expect(LOCATION_REQUIRED.scan).toBe("Location is required to scan. Turn on location and try again.")
  })
})
