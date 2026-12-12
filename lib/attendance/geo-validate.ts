// Location validation shared by the client and the server actions.
// Deliberately NOT "use server" (a "use server" file may only export async functions)
// and NOT "server-only" (the attendance page uses it too).
//
// Concern 1, Decision 2: location is mandatory for QR generation, QR scan and
// self time-in / time-out. No location = the action is refused (no flag is created).

export type GeoInput = {
  latitude: number
  longitude: number
  accuracy_meter?: number | null
}

// Valid = latitude and longitude are present and are real (finite) numbers.
// No range check (confirmed with Charles 2026-12-10).
export function isValidGeo(g: unknown): g is GeoInput {
  if (!g || typeof g !== "object") return false
  const { latitude, longitude } = g as Record<string, unknown>
  return (
    typeof latitude === "number" && Number.isFinite(latitude) &&
    typeof longitude === "number" && Number.isFinite(longitude)
  )
}

// Server-side messages, shown only if a request reaches the server without a location
// (the attendance UI stops earlier with the phone-specific geoErrorMessage()).
export const LOCATION_REQUIRED = {
  time_in: "Location is required to time in. Turn on location and try again.",
  time_out: "Location is required to time out. Turn on location and try again.",
  scan: "Location is required to scan. Turn on location and try again.",
} as const
