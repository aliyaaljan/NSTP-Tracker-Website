// Daily-cutoff preview helpers (Concern 2 Step 3). Client-safe and pure.
// isOverdueUnder mirrors SQL section_cutoff_at(): the cutoff instant on the Manila
// day the session started; a session is overdue strictly after it (now() > cutoff).
import { manilaClock, manilaIso, manilaShortDay, manilaTodayKey, manilaYmd } from "@/lib/time/manila"
import { formatSectionCutoffDisplay } from "@/lib/shared/cutoff-time"

export interface TimedInStudent {
  name: string
  startedAt: string
}

export function cutoffInstant(startedAt: string, hm: string): string | null {
  return manilaIso(manilaYmd(startedAt), hm)
}

export function isOverdueUnder(startedAt: string, hm: string, now: Date = new Date()): boolean {
  const at = cutoffInstant(startedAt, hm)
  return at !== null && now.getTime() > new Date(at).getTime()
}

export function voidWarningText(count: number): string {
  // \u00a0 keeps "(0 hours)" on one line.
  return count === 1
    ? "1 student is timed in right now — their session will be voided (0\u00a0hours)."
    : `${count} students are timed in right now — their sessions will be voided (0\u00a0hours).`
}

/** "1:12 PM" today; "Dec 11, 11:02 PM" for an older (stale) session. */
export function timedInLabel(startedAt: string, now: Date = new Date()): string {
  const time = manilaClock(startedAt)
  return manilaYmd(startedAt) === manilaTodayKey(now) ? time : `${manilaShortDay(startedAt)}, ${time}`
}

export function cutoffSavedMessage(cutoffHm: string, voided: number, stillTimedIn: number): string {
  let msg = `Daily cutoff updated to ${formatSectionCutoffDisplay(cutoffHm)}.`
  if (voided > 0) msg += voided === 1 ? " 1 session was voided." : ` ${voided} sessions were voided.`
  if (stillTimedIn > 0)
    msg +=
      stillTimedIn === 1
        ? " 1 student is timed in and must time out before then."
        : ` ${stillTimedIn} students are timed in and must time out before then.`
  return msg
}
