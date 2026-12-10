// Typed catalog for attendance_session.flag_reasons (jsonb array).
// Reasons are WRITTEN by the SQL RPCs (record_attendance_scan / record_leader_time_in /
// record_self_time_out) and READ by the facilitator UI. Students only ever learn about
// the codes in STUDENT_VISIBLE_FLAG_CODES.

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

// Codes a student may ever learn about; everything else is facilitator-only.
// Temporary (Concern 1, Step 2): only an off-site time-in shows the student "(Off-site)".
// Step 8 replaces this with student-safe wording for every code.
export const STUDENT_VISIBLE_FLAG_CODES: ReadonlySet<string> = new Set(["offsite_time_in"])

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
