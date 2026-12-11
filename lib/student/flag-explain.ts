// Client-safe helpers for a student explaining a flagged session (Concern 1, Step 8b):
// where the session stands (explain / pending / declined / approved but kept), the
// pre-filled title + Details prompt, and the links into the request page.
//
// Type-only import: session-detail.ts is server-only, but `import type` is erased.
import type { SessionRequest } from "@/lib/attendance/session-detail"

export type ExplainState = "explain" | "pending" | "declined" | "approved_kept" | "none"

/** The parts of a request about the session that decide its explain state. */
export type ExplainRequest = Pick<
  SessionRequest,
  "appeal_id" | "status" | "has_requested_times" | "created_at" | "resolved_at" | "resolution_note"
>

type FlagLike = { code: string; at: string }

const OPEN_STATUSES = new Set(["pending", "under_review", "open"])

function ms(iso: string | null | undefined): number {
  const t = iso ? new Date(iso).getTime() : NaN
  return Number.isFinite(t) ? t : 0
}

function latest<T extends { created_at: string }>(list: T[]): T | null {
  return list.reduce<T | null>((best, r) => (!best || ms(r.created_at) > ms(best.created_at) ? r : best), null)
}

/**
 * Where a flagged session stands. Only flag explanations count (a request linked to
 * the session that asks for no new times).
 * - no active flags → none
 * - an explanation waiting for review → pending
 * - else the latest decided one, if sent after the newest flag:
 *   rejected → declined, approved (flags kept) → approved_kept
 * - otherwise (nothing sent, withdrawn, or a newer flag since) → explain
 */
export function explainState(
  flags: FlagLike[],
  requests: ExplainRequest[]
): { state: ExplainState; request: ExplainRequest | null } {
  if (flags.length === 0) return { state: "none", request: null }

  const explanations = requests.filter((r) => !r.has_requested_times)

  const open = latest(explanations.filter((r) => OPEN_STATUSES.has(r.status)))
  if (open) return { state: "pending", request: open }

  const newestFlag = Math.max(...flags.map((f) => ms(f.at)))
  const decided = latest(
    explanations.filter((r) => r.status === "rejected" || r.status === "approved")
  )
  if (decided && ms(decided.created_at) >= newestFlag) {
    return { state: decided.status === "rejected" ? "declined" : "approved_kept", request: decided }
  }
  return { state: "explain", request: null }
}

/** Sessions the student still has to explain (counted on the dashboard). */
export function needsExplanation(state: ExplainState): boolean {
  return state === "explain" || state === "declined"
}

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const TITLE_MAX = 50 // the request form's title limit

function shortDate(dateKey: string | null): string | null {
  const m = dateKey?.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!m) return null
  const month = MONTHS_SHORT[Number(m[2]) - 1]
  return month ? `${month} ${Number(m[3])}` : null
}

/** Request title: "Off-site time-in · Dec 10", or "2 flags · Jul 12". */
export function explainTitle(
  flags: { code: string; label: string }[],
  dateKey: string | null
): string {
  const byCode = new Map(flags.map((f) => [f.code, f.label]))
  const what = byCode.size === 1 ? [...byCode.values()][0] : `${byCode.size} flags`
  const date = shortDate(dateKey)
  const title = date ? `${what} · ${date}` : what
  return title.length > TITLE_MAX ? title.slice(0, TITLE_MAX).trimEnd() : title
}

const PROMPTS: Record<string, string> = {
  offsite_time_in: "Where were you when you timed in, and why weren't you at your site?",
  offsite_time_out: "Where were you when you timed out, and why?",
  device_changed: "Did you change phones or browsers, or clear your browser data?",
  shared_device: "Whose phone was used to time you in, and why?",
  scan_distance: "Where were you when you made your QR, and where was the scanner?",
  timeout_device_mismatch: "Why did you time out from a different phone or browser?",
}
const PROMPT_SEVERAL = "Explain what happened for each flag."
const PROMPT_UNKNOWN = "Tell your facilitator what happened."

/** The Details placeholder for an explanation of these flag codes. */
export function explainPrompt(codes: string[]): string {
  const unique = [...new Set(codes)]
  if (unique.length > 1) return PROMPT_SEVERAL
  return PROMPTS[unique[0] ?? ""] ?? PROMPT_UNKNOWN
}

/** Opens Send Request on "Explain a flagged session" with this session picked. */
export function explainHref(sessionId: string): string {
  return `/student/request?scenario=flag&session=${encodeURIComponent(sessionId)}`
}

/** Opens one of the student's requests. */
export function requestHref(appealId: string): string {
  return `/student/request?request=${encodeURIComponent(appealId)}`
}
