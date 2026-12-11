// Client-safe helpers for staff clearing a session's flags (Concern 1, Step 11a):
// the flags grouped for a tick list, which flags a request explains, which are
// already covered by a request still waiting for review, button labels, and the
// input check shared by the "Clear flags" form and its server action.
//
// A flag is picked by its code: clearing a code clears every stored flag with
// that code (clear_session_flag_codes in 0005_leader_qr.sql).

import { flagLabel } from "@/lib/attendance/flag-reasons"

export type FlagGroup = { code: string; label: string; messages: string[] }

/** One entry per flag code, in first-seen order, with every message of that code. */
export function flagGroups(flags: { code: string; message: string }[]): FlagGroup[] {
  const byCode = new Map<string, FlagGroup>()
  for (const f of flags) {
    const group = byCode.get(f.code)
    if (group) group.messages.push(f.message)
    else byCode.set(f.code, { code: f.code, label: flagLabel(f.code), messages: [f.message] })
  }
  return [...byCode.values()]
}

/** How many stored flags have one of these codes (what a clear of them removes). */
export function countFlagsWithCodes(flags: { code: string }[], codes: string[]): number {
  const chosen = new Set(codes)
  return flags.filter((f) => chosen.has(f.code)).length
}

/**
 * The active flag codes a request explains, in the session's order. A request
 * with no flag list (sent before students could pick flags) explains them all.
 */
export function explainedCodes(flagCodes: string[] | null | undefined, activeCodes: string[]): string[] {
  if (flagCodes == null) return [...activeCodes]
  const explained = new Set(flagCodes)
  return activeCodes.filter((c) => explained.has(c))
}

/**
 * The flags a request explains that approving it would leave on the session
 * (not ticked to clear), in the session's order. Keeping one needs a note
 * telling the student why (Charles 2026-12-11).
 */
export function keptExplainedCodes(
  flagCodes: string[] | null | undefined,
  activeCodes: string[],
  clearCodes: string[]
): string[] {
  const cleared = new Set(clearCodes)
  return explainedCodes(flagCodes, activeCodes).filter((c) => !cleared.has(c))
}

/** Shown while explained flags are kept: they need a note. null when none are. */
export function keepNoteHint(keptCodes: string[]): string | null {
  if (keptCodes.length === 0) return null
  return keptCodes.length === 1
    ? `You're keeping ${flagLabel(keptCodes[0])}, which the student explained. Write a note telling them why.`
    : `You're keeping ${keptCodes.length} flags the student explained. Write a note telling them why.`
}

/** The approve check (UI and server): explained flags kept with no note. */
export function keepNoteError(keptCodes: string[], note: string | null | undefined): string | null {
  return (note ?? "").trim() ? null : keepNoteHint(keptCodes)
}

// Same "still waiting" statuses as the student's explain state (lib/student/flag-explain.ts).
const OPEN_STATUSES = new Set(["pending", "under_review", "open"])

type ExplanationLike = { status: string; has_requested_times: boolean }

/** Flag explanations (no requested times) still waiting for review. */
export function openExplanations<T extends ExplanationLike>(requests: T[]): T[] {
  return requests.filter((r) => !r.has_requested_times && OPEN_STATUSES.has(r.status))
}

/** Active flag codes that a request still waiting for review explains. */
export function codesInOpenRequests(
  requests: (ExplanationLike & { flag_codes?: string[] | null })[],
  activeCodes: string[]
): string[] {
  const covered = new Set(openExplanations(requests).flatMap((r) => explainedCodes(r.flag_codes, activeCodes)))
  return activeCodes.filter((c) => covered.has(c))
}

function flags(n: number): string {
  return n === 1 ? "flag" : "flags"
}

/** "Clear 1 flag" / "Clear 3 flags"; "Clear flags" when nothing is ticked. */
export function clearFlagsLabel(count: number): string {
  return count > 0 ? `Clear ${count} ${flags(count)}` : "Clear flags"
}

/**
 * The approve button of a flag explanation: "Approve & clear 1 flag", or
 * "Approve, keep flags" when none are ticked. null when the session has no
 * active flags (the caller keeps its plain label).
 */
export function approveFlagsLabel(clearCount: number, activeCount: number): string | null {
  if (clearCount > 0) return `Approve & clear ${clearCount} ${flags(clearCount)}`
  if (activeCount > 0) return `Approve, keep ${flags(activeCount)}`
  return null
}

export const CLEAR_NOTE_MAX = 1000
const MAX_CODES = 20
const CODE_PATTERN = /^[a-z][a-z0-9_]{0,63}$/

/**
 * Flag codes sent from the browser, trimmed and deduped (blanks dropped; may be
 * empty). null when it isn't a list of at most 20 lowercase flag codes.
 */
export function parseFlagCodes(codes: unknown): string[] | null {
  if (!Array.isArray(codes) || codes.length > MAX_CODES) return null
  const cleaned: string[] = []
  for (const c of codes) {
    if (typeof c !== "string") return null
    const code = c.trim()
    if (!code) continue
    if (!CODE_PATTERN.test(code)) return null
    if (!cleaned.includes(code)) cleaned.push(code)
  }
  return cleaned
}

export const UNREADABLE_FLAGS = "Those flags couldn't be read. Reload and try again."
export const NO_FLAGS_TICKED = "Tick at least one flag to clear."

export type ClearInput = { ok: true; codes: string[]; note: string } | { ok: false; error: string }

/**
 * Checks a "Clear flags" submission: at least one flag code (trimmed, deduped)
 * and a note of 1–1,000 characters. The server action runs it again, since its
 * arguments come from the browser.
 */
export function validateClearInput(codes: unknown, note: unknown): ClearInput {
  const cleaned = parseFlagCodes(codes)
  if (!cleaned) return { ok: false, error: UNREADABLE_FLAGS }
  if (cleaned.length === 0) return { ok: false, error: NO_FLAGS_TICKED }

  const text = typeof note === "string" ? note.trim() : ""
  if (!text) return { ok: false, error: "Write why you're clearing these flags." }
  if (text.length > CLEAR_NOTE_MAX) return { ok: false, error: "Keep the note under 1,000 characters." }

  return { ok: true, codes: cleaned, note: text }
}
