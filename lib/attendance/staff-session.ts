// Staff (facilitator / admin) view of one attendance session (Concern 1, Step 9):
// the session row get_my_students returns (or that toStaffSession builds from
// attendance_session_details, for admins), the map pins built from it (the
// student's IN / OUT plus the scanner's phone for QR scans) and how close pins
// lean apart. Pure and client-safe: type-only imports (session-detail.ts is
// server-only; `import type` is erased at build).

import type { FlagReason } from "@/lib/attendance/flag-reasons"
import type {
  EventDetail,
  FlagClearance,
  SessionDetail,
  SessionRequest,
  SessionSite,
} from "@/lib/attendance/session-detail"
import {
  distanceMeters,
  formatDistance,
  proximityLabel,
  staffDeviceLabel,
} from "@/lib/attendance/session-format"
import { manilaClock, manilaDate, manilaTime } from "@/lib/time/manila"

/**
 * One session in get_my_students' `sessions` array (camelCase keys; the detail
 * keys keep attendance_session_details' snake_case shape). Staff data: device
 * ids, IPs and the scanner's phone are in here, so it never goes to a student.
 */
export type StaffSession = {
  id: string
  date: string // "Dec 10, 2026" (Asia/Manila)
  timeIn: string | null // "12:19 PM"
  timeOut: string | null
  hours: number | null
  statusId: string
  status: string // open / closed / voided / corrected
  isFlagged: boolean
  flagReasons: FlagReason[]
  voidReason: string | null
  resolutionNote: string | null
  timeInDetail: EventDetail | null
  timeOutDetail: EventDetail | null
  sites: SessionSite[]
  // Missing only while an older get_my_students is deployed; read with ?? [].
  flagHistory?: FlagClearance[]
  requests?: SessionRequest[]
}

/** "Dec 01, 2026": get_my_students' to_char(started_at, 'Mon DD, YYYY') in Manila. Also the admin Flagged Sessions rows. */
export function dtrDate(iso: string | null): string {
  return manilaDate(iso, "en-US", { month: "short", day: "2-digit", year: "numeric" })
}

/** "01:53 AM": get_my_students' to_char(…, 'HH12:MI AM') in Manila; null when missing. Also the admin Flagged Sessions rows. */
export function dtrTime(iso: string | null): string | null {
  return iso ? manilaTime(iso, "en-US", { hour: "2-digit", minute: "2-digit", hour12: true }) : null
}

/**
 * One attendance_session_details element in the Daily Time Record shape, with
 * the same date / time text and raw hours get_my_students gives the facilitator
 * (admin "View sessions", Concern 1 Step 13). Staff data: never for students.
 */
export function toStaffSession(d: SessionDetail): StaffSession {
  return {
    id: d.session_id,
    date: dtrDate(d.started_at),
    timeIn: dtrTime(d.started_at),
    timeOut: dtrTime(d.ended_at),
    hours: d.hours,
    statusId: d.status_id,
    status: d.status,
    isFlagged: d.is_flagged,
    flagReasons: d.flag_reasons ?? [],
    voidReason: d.void_reason,
    resolutionNote: d.resolution_note,
    timeInDetail: d.time_in,
    timeOutDetail: d.time_out,
    sites: d.sites ?? [],
    flagHistory: d.flag_history ?? [],
    requests: d.requests ?? [],
  }
}

export type StaffPinKind = "in" | "out" | "scan"

export type StaffMarker = {
  id: string // unique per map: in / out / scan-in / scan-out
  kind: StaffPinKind
  lat: number
  lng: number
  title: string // popup heading and legend text
  lines: string[]
}

const hasPoint = (lat: number | null | undefined, lng: number | null | undefined) =>
  lat != null && lng != null

/** "~4 m from the student's phone", when both phones sent GPS. */
function scannerDistance(e: EventDetail): string | null {
  const s = e.scanner
  if (!s || !hasPoint(s.lat, s.lng) || !hasPoint(e.lat, e.lng)) return null
  const d = distanceMeters({ lat: e.lat!, lng: e.lng! }, { lat: s.lat!, lng: s.lng! })
  return `${formatDistance(d)} from the student's phone`
}

/**
 * The scanning phone on a QR scan, for the time-in / time-out card. Null for
 * any other source (seed manual entries carry scan_* GPS that isn't a scanner).
 */
export function scannerLine(e: EventDetail | null): string | null {
  if (!e || e.source !== "qr_scan") return null
  const s = e.scanner
  if (!s) return "Scanner's phone and location not recorded"
  const parts: string[] = []
  const device = staffDeviceLabel(s.device)
  if (device) parts.push(device)
  if (!hasPoint(s.lat, s.lng)) parts.push("location not recorded")
  else {
    const dist = scannerDistance(e)
    if (dist) parts.push(dist)
  }
  if (parts.length === 0) return "Scanner: location on the map"
  return `Scanner: ${parts.join(" · ")}`
}

function studentPin(id: "in" | "out", e: EventDetail | null): StaffMarker | null {
  if (!e || !hasPoint(e.lat, e.lng)) return null
  return {
    id,
    kind: id,
    lat: e.lat!,
    lng: e.lng!,
    title: id === "in" ? "Time in" : "Time out",
    lines: [manilaClock(e.at), proximityLabel(e, "staff")],
  }
}

function scannerPin(
  which: "in" | "out",
  e: EventDetail | null,
  both: boolean
): StaffMarker | null {
  if (!e || e.source !== "qr_scan" || !e.scanner || !hasPoint(e.scanner.lat, e.scanner.lng)) {
    return null
  }
  const label = both ? `Scanner at time ${which}` : "Scanner"
  const lines = [manilaClock(e.event_at ?? e.at)]
  const device = staffDeviceLabel(e.scanner.device)
  if (device) lines.push(device)
  const dist = scannerDistance(e)
  if (dist) lines.push(dist)
  return {
    id: `scan-${which}`,
    kind: "scan",
    lat: e.scanner.lat!,
    lng: e.scanner.lng!,
    title: e.recorded_by ? `${label} · ${e.recorded_by}` : label,
    lines,
  }
}

/** Map pins for a session, in legend order: in, its scanner, out, its scanner. */
export function sessionMarkers(s: StaffSession): StaffMarker[] {
  const hasScanner = (e: EventDetail | null) =>
    !!e && e.source === "qr_scan" && !!e.scanner && hasPoint(e.scanner.lat, e.scanner.lng)
  const both = hasScanner(s.timeInDetail) && hasScanner(s.timeOutDetail)
  return [
    studentPin("in", s.timeInDetail),
    scannerPin("in", s.timeInDetail, both),
    studentPin("out", s.timeOutDetail),
    scannerPin("out", s.timeOutDetail, both),
  ].filter((m): m is StaffMarker => m !== null)
}

// ── Leaning close pins apart ──────────────────────────────────────────

export const LEAN_DEG = 40

const KIND_ORDER: Record<string, number> = { in: 0, scan: 1, out: 2 }

/**
 * Lean angle per pin id. Pins closer on screen than `minPx` (directly or through
 * a chain of close neighbours) form a group whose pins fan out from −40° to +40°
 * in the order in, scan, out; a pin on its own stays upright.
 */
export function pinLeans(
  points: { id: string; kind: string; x: number; y: number }[],
  minPx: number
): Record<string, number> {
  const parent = points.map((_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const dx = points[i].x - points[j].x
      const dy = points[i].y - points[j].y
      if (Math.hypot(dx, dy) < minPx) parent[find(i)] = find(j)
    }
  }

  const groups = new Map<number, typeof points>()
  points.forEach((p, i) => {
    const root = find(i)
    groups.set(root, [...(groups.get(root) ?? []), p])
  })

  const leans: Record<string, number> = {}
  for (const group of groups.values()) {
    const ordered = [...group].sort(
      (a, b) => (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9) || a.id.localeCompare(b.id)
    )
    const n = ordered.length
    ordered.forEach((p, i) => {
      leans[p.id] = n === 1 ? 0 : -LEAN_DEG + (2 * LEAN_DEG * i) / (n - 1)
    })
  }
  return leans
}
