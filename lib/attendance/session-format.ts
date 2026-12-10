// Client-safe wording for one attendance session (Concern 1, Step 7): status
// badge, hours, location vs the student's site, device and who recorded each
// event. Pure functions over the attendance_session_details shapes, so History,
// Profile and the Details pop-up all say the same thing.
//
// Type-only import: session-detail.ts is server-only, but `import type` is
// erased at build, so nothing server-side reaches the client bundle.
import type {
  SiteProximity,
  StudentDeviceInfo,
  StudentEventDetail,
} from "@/lib/attendance/session-detail"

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

export function statusInfo(code: string): StatusInfo {
  const known = SESSION_STATUS_STYLE[code]
  if (known) return known
  const words = code.replace(/_/g, " ").trim()
  const label = words ? words.charAt(0).toUpperCase() + words.slice(1) : "Unknown"
  return { label, ...UNKNOWN_STATUS_STYLE }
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

export function proximityLabel(e: LocatedEvent): string {
  if (e.lat == null || e.lng == null) return "Location not recorded"
  const p = e.proximity
  if (!p || p.site_count === 0 || !p.site_label) return "No site set"
  if (p.on_site) return "On site"
  if (p.distance_outside_m == null) return `Away from ${p.site_label}`
  const dist = formatDistance(p.distance_outside_m)
  if (p.at_other_site_label) {
    return `At ${p.at_other_site_label}, ${dist} from your site (${p.site_label})`
  }
  return `${dist} away from ${p.site_label}`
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

export function sourceLabel(
  e: Pick<StudentEventDetail, "source" | "recorded_by"> | null,
  which: "in" | "out"
): string | null {
  if (!e) return null
  switch (e.source) {
    case "qr_scan":
      return present(e.recorded_by) ? `Scanned by ${e.recorded_by}` : "Scanned by QR"
    case "self_leader":
    case "self_student":
      return which === "in" ? "Self time-in" : "Self time-out"
    case "adviser_manual":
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
