// The daily cutoff at attendance time (Business Rule #1; Concern 2 Step 4):
// whether today's cutoff has passed, and what students see when a time-in is
// refused or a late time-out voids the session. Client-safe and pure.
// SQL twin: section_cutoff_at() (0005_leader_qr.sql) — past = strictly after.
import { formatSectionCutoffDisplay, formatSectionCutoffTime, isValidCutoff } from "@/lib/shared/cutoff-time"
import { isOverdueUnder } from "@/lib/attendance/cutoff-preview"
import { manilaClock } from "@/lib/time/manila"

function hmOf(cutoff: string | null | undefined): string | null {
  if (!cutoff) return null
  const hm = formatSectionCutoffTime(cutoff) // "23:59:00" → "23:59"
  return isValidCutoff(hm) ? hm : null
}

// Keeps "11:59 PM" (and "(0 hours)") on one line, like voidWarningText in cutoff-preview.ts.
function nbsp(s: string): string {
  return s.replace(/ /g, "\u00a0")
}

/** Has today's (Manila) cutoff passed at `now`? Unknown cutoff → false (the server still enforces). */
export function isPastCutoffToday(cutoff: string | null | undefined, now: Date = new Date()): boolean {
  const hm = hmOf(cutoff)
  return hm !== null && isOverdueUnder(now.toISOString(), hm, now)
}

export const CLOSED_TITLE = "Attendance for today is closed"

/** The QR pop-up's footer once attendance is closed (the body already says "tomorrow"). */
export const QR_CLOSED_HINT = "QR codes are only available before the daily cutoff."

/** Refused time-in: "Attendance for today is closed — the daily cutoff (11:59 PM) has passed." The space in the time is non-breaking. */
export function pastCutoffMessage(cutoff: string | null | undefined): string {
  const hm = hmOf(cutoff)
  return hm
    ? `${CLOSED_TITLE} — the daily cutoff (${nbsp(formatSectionCutoffDisplay(hm))}) has passed.`
    : `${CLOSED_TITLE} — the daily cutoff has passed.`
}

/** Under the closed title: "The daily cutoff (11:59 PM) has passed. You can time in again tomorrow." (non-breaking space in the time) */
export function closedDetail(cutoff: string | null | undefined): string {
  const hm = hmOf(cutoff)
  const passed = hm ? `The daily cutoff (${nbsp(formatSectionCutoffDisplay(hm))}) has passed.` : "The daily cutoff has passed."
  return `${passed} You can time in again tomorrow.`
}

/** The void notice; cutoffAt = the cutoff instant (ISO) returned by record_self_time_out. */
export function voidedNotice(cutoffAt: string): { title: string; body: string } {
  return {
    title: `Your session was voided (0\u00a0hours) — you didn't time out before the ${nbsp(manilaClock(cutoffAt))} cutoff.`,
    body: "Forgot to time out? Request an hour adjustment with your real time-out.",
  }
}

// The cutoff a system void's reason names, as "HH:MM": the twin of
// to_char(…, 'FMHH12:MI AM') in void_overdue_sessions. The class cutoff may have
// changed since, so the notice reads it from the reason. Null for other reasons.
export function cutoffHmFromVoidReason(reason: string | null | undefined): string | null {
  const m = reason?.match(/before the (\d{1,2}):(\d{2}) ([AP]M) daily cutoff/)
  if (!m) return null
  const hour = (Number(m[1]) % 12) + (m[3] === "PM" ? 12 : 0)
  return `${String(hour).padStart(2, "0")}:${m[2]}`
}

/** "time out before 11:59 PM" (non-breaking space in the time). cutoffAt = an ISO instant. */
export function timeOutBeforeText(cutoffAt: string): string {
  return `time out before ${nbsp(manilaClock(cutoffAt))}`
}

const CUTOFF_RECHECK_GRACE_MS = 1_500
const OVERDUE_RECHECK_MS = 5_000

/** How long until the Attendance page should re-read an open session's status. */
export function cutoffRecheckDelay(cutoffAt: string, serverNowMs: number): number {
  const left = Date.parse(cutoffAt) - serverNowMs
  return left > 0 ? left + CUTOFF_RECHECK_GRACE_MS : OVERDUE_RECHECK_MS
}

export const VOID_REQUEST_SENT = "Request sent — your facilitator will review it."
