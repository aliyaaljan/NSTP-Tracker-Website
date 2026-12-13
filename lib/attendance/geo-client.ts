export type Geo = {
  latitude: number
  longitude: number
  accuracy_meter: number
}

export type GeoFailReason = "denied" | "timeout" | "unavailable" | "unsupported"
export type GeoResult =
  | { ok: true; geo: Geo }
  | { ok: false; reason: GeoFailReason }

export function captureGeo(): Promise<GeoResult> {
  return new Promise((resolve) => {
    if (!navigator.geolocation)
      return resolve({ ok: false, reason: "unsupported" })
    navigator.geolocation.getCurrentPosition(
      (p) =>
        resolve({
          ok: true,
          geo: {
            latitude: p.coords.latitude,
            longitude: p.coords.longitude,
            accuracy_meter: p.coords.accuracy,
          },
        }),
      (err) => {
        const reason: GeoFailReason =
          err.code === err.PERMISSION_DENIED
            ? "denied"
            : err.code === err.TIMEOUT
            ? "timeout"
            : "unavailable"
        resolve({ ok: false, reason })
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 }
    )
  })
}

type Located = { ok: boolean; code?: string; error?: string }

/**
 * Cutoff first (Concern 2 Step 4). Once the cutoff has passed (skipGps), the
 * server voids or refuses without GPS, so don't make the student wait up to 15 s
 * for a fix. Otherwise GPS is required (Concern 1, Decision 2). If the server
 * still asks for location (clocks a second apart at the cutoff), capture it and
 * try once more.
 */
export async function callWithLocation<R extends Located>(
  skipGps: boolean,
  call: (geo: Geo | null) => Promise<R>
): Promise<R | { ok: false; code: "geo"; error: string }> {
  if (skipGps) {
    const res = await call(null)
    if (res.ok || res.code !== "location_required") return res
  }
  const g = await captureGeo()
  if (!g.ok) return { ok: false, code: "geo", error: geoErrorMessage(g.reason) }
  return call(g.geo)
}

export function geoErrorMessage(reason: GeoFailReason): string {
  switch (reason) {
    case "denied":
      return "Location access is off. Enable location for this site in your browser settings."
    case "timeout":
      return "Couldn't get your location in time. Make sure location is on and you have a signal."
    case "unavailable":
      return "Your location is currently unavailable. Make sure location services are on."
    case "unsupported":
      return "This device or browser doesn't support location."
  }
}
