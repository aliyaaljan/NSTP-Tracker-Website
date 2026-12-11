// Typed catalog for attendance_session.flag_reasons (jsonb array).
// Reasons are WRITTEN by the SQL RPCs (record_attendance_scan / record_leader_time_in /
// record_self_time_out) and READ by the facilitator UI.
//
// Students see every flag on their own sessions, in student wording (toStudentFlag;
// Concern 1, Steps 4 + 8, confirmed by Charles 2026-12-10). A reason's stored `message`
// and `meta` are STAFF text: they can name other students and carry device ids / IPs,
// so a student only ever gets what toStudentFlag builds, never the raw reason.

export type FlagReasonCode =
  | "offsite_time_in"          // time-in GPS off the student's site (assigned site if set, else any class site)
  | "offsite_time_out"         // time-out GPS off the student's site (same rule)
  | "device_changed"           // QR generated on a different device than the student's previous QR time-in
  | "shared_device"            // same device generated time-ins for two different students the same day
  | "scan_distance"            // QR generated too far from where it was scanned
  | "timeout_device_mismatch"  // timed out from a different device than the one that opened the session

export type FlagReason = {
  code: FlagReasonCode
  message: string
  at: string // ISO timestamp the reason was raised
  meta?: Record<string, unknown>
}

// One label per code, used for facilitators and students alike (all six are
// safe for students).
const FLAG_CODE_LABELS: Record<FlagReasonCode, string> = {
  offsite_time_in: "Off-site time-in",
  offsite_time_out: "Timed out away from site",
  device_changed: "New device",
  shared_device: "Shared device",
  scan_distance: "QR generated far from scanner",
  timeout_device_mismatch: "Timed out from another device",
}

export function flagLabel(code: string): string {
  return FLAG_CODE_LABELS[code as FlagReasonCode] ?? code
}

/**
 * Accessible name of the ⚑ count in session lists: "1 flag" / "4 flags", or
 * "Flags cleared" when none are left but some were cleared; "" otherwise.
 */
export function flagCountLabel(count: number, cleared = false): string {
  if (count > 0) return `${count} ${count === 1 ? "flag" : "flags"}`
  return cleared ? "Flags cleared" : ""
}

// ── Student view ──────────────────────────────────────────────────────

// Shown under the flags of a counted session (flags are advisory: Business Rule #2).
export const STUDENT_FLAG_FOOTNOTE =
  "This session still counts toward your hours unless your facilitator voids it."

// The line under a session's flags, by session status (open / closed / voided / corrected).
export function studentFlagFootnote(status: string): string {
  if (status === "open") {
    return "This session will count once you time out, unless your facilitator voids it."
  }
  if (status === "voided") {
    return "This session is voided, so it doesn't count toward your hours."
  }
  return STUDENT_FLAG_FOOTNOTE
}

// A flag as a student may see it: no staff message, no meta.
export type StudentFlag = {
  code: string
  label: string
  message: string
  howToClear: string
  at: string
}

type StudentFlagCopy = {
  // Builds the student message from the reason. Off-site codes reuse the saved
  // reason (it names only the class's own sites and a distance).
  message: (r: FlagReason) => string
  howToClear: string
}

const STUDENT_FLAG_COPY: Record<FlagReasonCode, StudentFlagCopy> = {
  offsite_time_in: {
    message: (r) => r.message,
    howToClear:
      "Tap \"Explain this flag\" and tell your facilitator where you were and why. Next time, time in only when you're at your site.",
  },
  offsite_time_out: {
    message: (r) => r.message,
    howToClear:
      "Tap \"Explain this flag\" and say where you were and why. Next time, time out before you leave your site.",
  },
  device_changed: {
    message: () =>
      "Your QR for this time-in was made on a different phone or browser than your last time-in.",
    howToClear:
      "If you changed phones, used another browser, or cleared your browser data, tap \"Explain this flag\" and say so. Use the same phone and browser each time.",
  },
  shared_device: {
    message: () =>
      "The phone used for this time-in was also used to time in another student today.",
    howToClear:
      "Every student must make their QR on their own phone. If another phone was used for a good reason (e.g. your battery died), tap \"Explain this flag\" and say what happened.",
  },
  scan_distance: {
    // The distance, never the allowed limit (that would help someone game it).
    message: (r) => {
      const d = r.meta?.distance_m
      return typeof d === "number" && Number.isFinite(d)
        ? `Your QR was made about ${Math.round(d)} m from where it was scanned.`
        : "Your QR was made far from where it was scanned."
    },
    howToClear:
      "Make your QR only when you're with the person scanning it. If your GPS was wrong, tap \"Explain this flag\" and say so.",
  },
  timeout_device_mismatch: {
    message: () =>
      "You timed out from a different phone or browser than the one you timed in with.",
    howToClear:
      "Time out from the same phone and browser you timed in with. If you had to switch, tap \"Explain this flag\" and say why.",
  },
}

// A code this file doesn't know yet: generic text, never the staff message.
const UNKNOWN_FLAG_COPY = {
  label: "Flagged session",
  message: "This session was flagged for your facilitator to review.",
  howToClear: "Tap \"Explain this flag\" and tell your facilitator what happened.",
}

export function toStudentFlag(reason: FlagReason): StudentFlag {
  const code = String(reason.code)
  const copy = STUDENT_FLAG_COPY[code as FlagReasonCode]
  if (!copy) {
    return { code, ...UNKNOWN_FLAG_COPY, at: reason.at }
  }
  return {
    code,
    label: flagLabel(code),
    message: copy.message(reason),
    howToClear: copy.howToClear,
    at: reason.at,
  }
}
