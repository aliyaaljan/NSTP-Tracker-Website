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
