// Client-safe wording for one attendance session (Concern 1, Step 7): status
// badge, hours, location vs the student's site, device and who recorded each
// event. Pure functions over the attendance_session_details shapes, so History,
// Profile and the Details pop-up all say the same thing.
//
// Step 9 adds the staff wording (facilitator / admin Session details): an
// `audience` argument where the words differ ("assigned site", not "your site";
// the Daily Time Record's status names), plus staff-only helpers (device tag,
// scanner distance, site summary). The student wording is the default.
//
// Type-only import: session-detail.ts is server-only, but `import type` is
// erased at build, so nothing server-side reaches the client bundle.
import type {
  DeviceInfo,
  SessionSite,
  SiteProximity,
  StudentDeviceInfo,
  StudentEventDetail,
} from "@/lib/attendance/session-detail"

/** Who the words are for: the student about their own session, or staff. */
export type Audience = "student" | "staff"

// ── Status ────────────────────────────────────────────────────────────

export type StatusInfo = { label: string; bg: string; color: string }

// Same colours as the facilitator's Daily Time Record badges
// (app/facilitator/my-students/page.tsx sessionStatusStyle), student labels.
export const SESSION_STATUS_STYLE: Record<string, StatusInfo> = {
  closed: { label: "Completed", bg: "#D1FAE5", color: "#065F46" },
  open: { label: "In progress", bg: "#DBEAFE", color: "#1E40AF" },
  voided: { label: "Voided", bg: "#F3F4F6", color: "#374151" },
  corrected: { label: "Adjusted by facilitator", bg: "#FEF3C7", color: "#92400E" },
}

const UNKNOWN_STATUS_STYLE = { bg: "#F3F4F6", color: "#374151" }

function titleCase(code: string): string {
  const words = code.replace(/_/g, " ").trim()
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Unknown"
}

/**
 * Badge label + colours. Staff see the Daily Time Record's names (Closed / Open /
 * Voided / Corrected); students see SESSION_STATUS_STYLE's. Same colours.
 */
export function statusInfo(code: string, audience: Audience = "student"): StatusInfo {
  const known = SESSION_STATUS_STYLE[code]
  if (!known) return { label: titleCase(code), ...UNKNOWN_STATUS_STYLE }
  return audience === "staff" ? { ...known, label: titleCase(code) } : known
}

/** Sessions that count toward hours (same rule as the dashboard). */
export function isCounted(status: string): boolean {
  return status === "closed" || status === "corrected"
}

// ── Hours ─────────────────────────────────────────────────────────────

type HoursInput = { status: string; duration_minute: number | null }

/** null while open; 0 when voided; otherwise minutes → hours rounded to 0.1. */
export function sessionHours(s: HoursInput): number | null {
  if (s.status === "open") return null
  if (s.status === "voided") return 0
  return Math.round(((s.duration_minute ?? 0) / 60) * 10) / 10
}

export function hoursLabel(s: HoursInput): string {
  const h = sessionHours(s)
  if (h === null) return "—"
  if (s.status === "voided") return "0 hrs (not counted)"
  return `${h} hrs`
}

/**
 * Staff hours: the same number as the Daily Time Record row (get_my_students'
 * hours, 2 decimals), "—" while open, "Not counted" when voided.
 */
export function staffHoursLabel(status: string, hours: number | null): string {
  if (status === "open") return "—"
  if (status === "voided") return "Not counted"
  return `${hours ?? 0} hrs`
}

/** What to show in place of a time-out that never happened. */
export function timeOutFallback(status: string): string {
  if (status === "open") return "Not timed out yet"
  if (status === "voided") return "No time-out"
  return "—"
}

// ── Location ──────────────────────────────────────────────────────────

/** "~750 m" under 1 km; "~3.5 km" / "~1 km" from 1 km. */
export function formatDistance(meters: number): string {
  const m = Math.round(meters)
  if (m < 1000) return `~${m} m`
  return `~${Math.round(m / 100) / 10} km`
}

type LocatedEvent = Pick<StudentEventDetail, "lat" | "lng"> & {
  proximity: SiteProximity | null
}

export function proximityLabel(e: LocatedEvent, audience: Audience = "student"): string {
  if (e.lat == null || e.lng == null) return "Location not recorded"
  const p = e.proximity
  if (!p || p.site_count === 0 || !p.site_label) return "No site set"
  if (p.on_site) return "On site"
  if (p.distance_outside_m == null) return `Away from ${p.site_label}`
  const dist = formatDistance(p.distance_outside_m)
  if (p.at_other_site_label) {
    const whose = audience === "staff" ? "assigned site" : "your site"
    return `At ${p.at_other_site_label}, ${dist} from ${whose} (${p.site_label})`
  }
  return `${dist} away from ${p.site_label}`
}

/** Metres between two GPS points (haversine, same as SQL haversine_m). */
export function distanceMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  const R = 6371000
  const rad = (deg: number) => (deg * Math.PI) / 180
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)))
}

/**
 * Staff summary under the status row: which site the session is judged
 * against, and where the time-in / time-out were (null when neither happened).
 */
export function siteSummary(
  sites: SessionSite[],
  timeIn: LocatedEvent | null,
  timeOut: LocatedEvent | null
): { site: string; location: string | null } {
  const assigned = sites.find((s) => s.is_assigned)
  const site = assigned
    ? `Assigned site: ${assigned.label ?? "Unnamed site"}`
    : sites.length > 0
      ? "No assigned site — checked against all class sites"
      : "No class sites set"
  const parts: string[] = []
  if (timeIn) parts.push(`Time in: ${proximityLabel(timeIn, "staff")}`)
  if (timeOut) parts.push(`Time out: ${proximityLabel(timeOut, "staff")}`)
  return { site, location: parts.length > 0 ? parts.join(" · ") : null }
}

export function accuracyLabel(
  e: Pick<StudentEventDetail, "lat" | "lng" | "accuracy_m"> | null
): string | null {
  if (!e || e.lat == null || e.lng == null || e.accuracy_m == null) return null
  return `GPS accuracy ±${Math.round(e.accuracy_m)} m`
}

// ── Device + who recorded it ─────────────────────────────────────────

function present(v: string | null | undefined): v is string {
  return typeof v === "string" && v.trim() !== ""
}

/** "Android · Chrome (mobile)"; missing parts skipped; null if nothing recorded. */
export function deviceLabel(d: StudentDeviceInfo | null): string | null {
  if (!d) return null
  const base = [d.os, d.browser].filter(present).join(" · ")
  if (base && present(d.type)) return `${base} (${d.type})`
  if (base) return base
  if (present(d.type)) return d.type.charAt(0).toUpperCase() + d.type.slice(1)
  return null
}

/** First 4 letters/digits of an nstp_device_id ("3f9a"), so staff can tell phones apart. */
export function shortDeviceTag(id: string | null | undefined): string | null {
  if (!id) return null
  const tag = id.replace(/[^0-9a-z]/gi, "").slice(0, 4).toLowerCase()
  return tag || null
}

/** Staff device line: "Android · Chrome (mobile) · Device 3f9a". Never the IP. */
export function staffDeviceLabel(d: DeviceInfo | null): string | null {
  if (!d) return null
  const tag = shortDeviceTag(d.device_id)
  const parts = [deviceLabel(d), tag ? `Device ${tag}` : null].filter(present)
  return parts.length > 0 ? parts.join(" · ") : null
}

export function sourceLabel(
  e: Pick<StudentEventDetail, "source" | "recorded_by"> | null,
  which: "in" | "out",
  audience: Audience = "student"
): string | null {
  if (!e) return null
  switch (e.source) {
    case "qr_scan":
      return present(e.recorded_by) ? `Scanned by ${e.recorded_by}` : "Scanned by QR"
    case "self_leader":
    case "self_student":
      return which === "in" ? "Self time-in" : "Self time-out"
    case "adviser_manual":
      if (audience === "staff") {
        return present(e.recorded_by) ? `Entered by ${e.recorded_by}` : "Entered by a facilitator"
      }
      return "Entered by your facilitator"
    case "system_auto":
      return "Recorded automatically"
    default:
      return null
  }
}

/** The counted time was moved (by a facilitator) a minute or more from the original event. */
export function wasAdjusted(
  e: Pick<StudentEventDetail, "at" | "event_at"> | null
): boolean {
  if (!e?.at || !e.event_at) return false
  const a = new Date(e.at).getTime()
  const b = new Date(e.event_at).getTime()
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false
  return Math.abs(a - b) >= 60_000
}
