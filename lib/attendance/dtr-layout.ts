// How wide the facilitator's Daily Time Record pop-up is (My Students → student
// pop-up; Charles 2026-12-11). A flagged row shows one colored ⚑ + count per
// flag status after its status badge (SessionRow), so the pop-up grows in
// steps with the most counts any of the student's sessions shows:
//   0–1 counts  compact  the original size (a badge + one count fits)
//   2 counts    medium   a bit wider
//   3–4 counts  full     wide enough for all four
// Only the right column (the Daily Time Record) grows; the left keeps its width.
// The admin's "View sessions" pop-up uses the same right-column widths as its own width.
// Worked out from all the student's sessions, not the "Flagged only" view, so
// toggling that doesn't resize the pop-up. Client-safe.

import type { StaffSession } from "@/lib/attendance/staff-session"
import { flagToneCounts, type FlagToneCount } from "@/lib/student/flag-explain"

type MarkerSession = Pick<StaffSession, "isFlagged" | "flagReasons" | "requests">

/** The parts of a Daily Time Record row's ⚑ marker; empty when it shows none. */
export function staffMarkerParts(session: MarkerSession): FlagToneCount[] {
  const flags = session.flagReasons ?? []
  if (!session.isFlagged || flags.length === 0) return []
  return flagToneCounts(flags, session.requests ?? [])
}

export type DtrSize = "compact" | "medium" | "full"

export function dtrSize(sessions: MarkerSession[]): DtrSize {
  const most = sessions.reduce((n, s) => Math.max(n, staffMarkerParts(s).length), 0)
  return most >= 3 ? "full" : most === 2 ? "medium" : "compact"
}

/** NstpModal `width` / `rightWidth` per size (undefined = the modal's 520 px). */
export const DTR_WIDTHS: Record<DtrSize, { modal: number; right: number | undefined }> = {
  compact: { modal: 1000, right: undefined },
  medium: { modal: 1040, right: 560 },
  full: { modal: 1080, right: 600 },
}
