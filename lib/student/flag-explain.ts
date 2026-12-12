// Client-safe helpers for a student explaining a flagged session (Concern 1,
// Steps 8b and 11b): where each flag stands (explain / pending / declined /
// approved but kept), its status tag, which flags to tick by default, where a
// link should land, the outcome of each flag a request explained, the duplicate
// check the server runs again, the pre-filled title + Details prompt, and the
// links into the request page.
//
// A flag is picked by its code. A request explains the codes in its flag_codes;
// null (sent before students could pick flags) means every flag on the session.
// A declined or kept flag can be explained again (Charles 2026-12-11); only a
// flag with an explanation waiting for review is locked.
//
// Type-only import: session-detail.ts is server-only, but `import type` is erased.
import type { SessionRequest } from "@/lib/attendance/session-detail"
import { flagLabel } from "@/lib/attendance/flag-reasons"
import { UNREADABLE_FLAGS, parseFlagCodes } from "@/lib/attendance/flag-clear"
import type { FlagTone } from "@/lib/attendance/flag-tones"

export type FlagStatus = "explain" | "pending" | "declined" | "approved_kept"

/** The parts of a request about the session that decide where its flags stand. */
export type ExplainRequest = Pick<
  SessionRequest,
  | "appeal_id"
  | "status"
  | "has_requested_times"
  | "created_at"
  | "resolved_at"
  | "resolution_note"
  | "flag_codes"
>

type FlagLike = { code: string; at: string }

export type FlagExplainEntry = {
  code: string
  label: string
  status: FlagStatus
  /** The request behind the status (none for explain with nothing sent). */
  request: ExplainRequest | null
}

export type SessionExplainSummary = {
  flags: FlagExplainEntry[] // one per active flag code, in first-seen order
  toExplain: string[] // explain + declined + kept: what the student can (still) explain
  pending: string[]
  kept: string[] // approved but kept on record (also in toExplain)
}

const OPEN_STATUSES = new Set(["pending", "under_review", "open"])

function ms(iso: string | null | undefined): number {
  const t = iso ? new Date(iso).getTime() : NaN
  return Number.isFinite(t) ? t : 0
}

function latest<T extends { created_at: string }>(list: T[]): T | null {
  return list.reduce<T | null>((best, r) => (!best || ms(r.created_at) > ms(best.created_at) ? r : best), null)
}

/** A session's requests as PostgREST embeds them (attendance_session → appeal). */
export type EmbeddedExplainAppeal = {
  appeal_id: string
  created_at: string
  resolved_at: string | null
  resolution_note: string | null
  requested_time_in: string | null
  requested_time_out: string | null
  flag_codes: string[] | null
  appeal_status: { code: string } | null
}

/** The select for EmbeddedExplainAppeal, embedded in an attendance_session query. */
export const EXPLAIN_APPEAL_SELECT = `appeal ( appeal_id, created_at, resolved_at, resolution_note, requested_time_in,
           requested_time_out, flag_codes, appeal_status:appeal_status_id ( code ) )`

export function toExplainRequests(appeals: EmbeddedExplainAppeal[] | null | undefined): ExplainRequest[] {
  return (appeals ?? []).map((a) => ({
    appeal_id: a.appeal_id,
    status: a.appeal_status?.code ?? "",
    has_requested_times: !!(a.requested_time_in || a.requested_time_out),
    created_at: a.created_at,
    resolved_at: a.resolved_at,
    resolution_note: a.resolution_note,
    flag_codes: a.flag_codes ?? null,
  }))
}

/** A flag explanation (no new times asked for) that explains this flag code. */
export function explainsCode(r: ExplainRequest, code: string): boolean {
  return !r.has_requested_times && (r.flag_codes == null || r.flag_codes.includes(code))
}

/**
 * Where one flag code stands:
 * - an explanation of it waiting for review → pending
 * - else the latest decided one, if sent after the code's newest flag:
 *   rejected → declined, approved (flag kept) → approved_kept
 * - otherwise (nothing sent, withdrawn, or raised again since) → explain
 */
function codeStatus(
  code: string,
  newestAt: number,
  requests: ExplainRequest[]
): { status: FlagStatus; request: ExplainRequest | null } {
  const about = requests.filter((r) => explainsCode(r, code))

  const open = latest(about.filter((r) => OPEN_STATUSES.has(r.status)))
  if (open) return { status: "pending", request: open }

  const decided = latest(about.filter((r) => r.status === "rejected" || r.status === "approved"))
  if (decided && ms(decided.created_at) >= newestAt) {
    return { status: decided.status === "rejected" ? "declined" : "approved_kept", request: decided }
  }
  return { status: "explain", request: null }
}

/**
 * Each active flag code with its own status, plus the codes still to explain,
 * pending and kept. `excludeAppealId` leaves out the request being edited, so
 * its own flags aren't shown as already sent.
 */
export function sessionExplainSummary(
  flags: FlagLike[],
  requests: ExplainRequest[],
  opts: { excludeAppealId?: string | null } = {}
): SessionExplainSummary {
  const newest = new Map<string, number>()
  for (const f of flags) newest.set(f.code, Math.max(newest.get(f.code) ?? 0, ms(f.at)))

  const others = opts.excludeAppealId
    ? requests.filter((r) => r.appeal_id !== opts.excludeAppealId)
    : requests

  const entries: FlagExplainEntry[] = [...newest].map(([code, at]) => ({
    code,
    label: flagLabel(code),
    ...codeStatus(code, at, others),
  }))

  const codesWith = (...statuses: FlagStatus[]) =>
    entries.filter((e) => statuses.includes(e.status)).map((e) => e.code)

  return {
    flags: entries,
    toExplain: codesWith("explain", "declined", "approved_kept"),
    pending: codesWith("pending"),
    kept: codesWith("approved_kept"),
  }
}

/** A session the student still has to explain (counted on the dashboard). */
export function needsExplanation(summary: SessionExplainSummary): boolean {
  return summary.toExplain.length > 0
}

/** The flags ticked when the form opens: the linked flag if it can be explained, else all still to explain. */
export function defaultExplainCodes(summary: SessionExplainSummary, linkedCode?: string | null): string[] {
  if (linkedCode && summary.toExplain.includes(linkedCode)) return [linkedCode]
  return [...summary.toExplain]
}

function flagCount(n: number): string {
  return `${n} ${n === 1 ? "flag" : "flags"}`
}

/** The session picker's note: "2 flags to explain" / "explanation pending". */
export function explainPickerLabel(summary: SessionExplainSummary): string {
  if (summary.toExplain.length > 0) return `${flagCount(summary.toExplain.length)} to explain`
  if (summary.pending.length > 0) return "explanation pending"
  return ""
}

/** "Explain 1 flag" / "Explain 2 flags". */
export function explainButtonLabel(count: number): string {
  return `Explain ${flagCount(count)}`
}

export type ExplainLinkTarget =
  | { kind: "form"; codes: string[] }
  | { kind: "request"; appealId: string } // a request waiting for review

function newestRequest(entries: FlagExplainEntry[], status: FlagStatus): ExplainRequest | null {
  return latest(
    entries.filter((e) => e.status === status && e.request).map((e) => e.request as ExplainRequest)
  )
}

/**
 * Where an "Explain" link lands. The form, ticking the linked flag or everything
 * still to explain; the waiting request when the linked flag (or every flag) was
 * already sent.
 */
export function explainLinkTarget(summary: SessionExplainSummary, linkedCode: string | null): ExplainLinkTarget {
  const linked = linkedCode ? summary.flags.find((f) => f.code === linkedCode) : undefined
  if (linked?.status === "pending" && linked.request) {
    return { kind: "request", appealId: linked.request.appeal_id }
  }
  if (summary.toExplain.length > 0) {
    return { kind: "form", codes: defaultExplainCodes(summary, linkedCode) }
  }
  const pending = newestRequest(summary.flags, "pending")
  if (pending) return { kind: "request", appealId: pending.appeal_id }
  return { kind: "form", codes: [] }
}

/** Each status's color (lib/attendance/flag-tones.ts). */
export function statusTone(status: FlagStatus): FlagTone {
  switch (status) {
    case "pending":
      return "pending"
    case "declined":
      return "declined"
    case "approved_kept":
      return "kept"
    default:
      return "flagged"
  }
}

export type FlagToneCount = { tone: FlagTone; count: number }

// The ⚑ marker's order: what the student still has to act on first.
const MARKER_ORDER: FlagTone[] = ["flagged", "declined", "kept", "pending"]

/**
 * The parts of a session's ⚑ marker (History rows, the Daily Time Record):
 * how many flags are in each status, in MARKER_ORDER, leaving out empty ones.
 * Statuses come from `flags` (every active flag); `counted` is what gets
 * counted: students count distinct flags, staff every stored flag (default).
 */
export function flagToneCounts(
  flags: FlagLike[],
  requests: ExplainRequest[],
  counted: { code: string }[] = flags
): FlagToneCount[] {
  const toneOf = new Map(sessionExplainSummary(flags, requests).flags.map((e) => [e.code, statusTone(e.status)]))
  const counts = new Map<FlagTone, number>()
  for (const f of counted) {
    const tone = toneOf.get(f.code) ?? "flagged"
    counts.set(tone, (counts.get(tone) ?? 0) + 1)
  }
  return MARKER_ORDER.filter((t) => counts.has(t)).map((tone) => ({ tone, count: counts.get(tone) as number }))
}

const MARKER_WORDS: Record<"student" | "staff", Record<FlagTone, string>> = {
  student: {
    flagged: "to explain",
    declined: "declined",
    kept: "kept on record",
    pending: "pending review",
    cleared: "cleared",
  },
  staff: {
    flagged: "not explained yet",
    declined: "with a declined explanation",
    kept: "kept after review",
    pending: "with an explanation pending",
    cleared: "cleared",
  },
}

/** The ⚑ marker's hover / screen-reader text: "1 flag to explain, 1 flag pending review". */
export function flagMarkerLabel(
  parts: FlagToneCount[],
  audience: "student" | "staff",
  cleared = false
): string {
  if (parts.length === 0) return cleared ? "Flags cleared" : ""
  return parts.map((p) => `${flagCount(p.count)} ${MARKER_WORDS[audience][p.tone]}`).join(", ")
}

export type FlagStatusTagInfo = { tone: FlagTone; label: string }

/**
 * The small status tag beside a flag; null while nothing was sent about it.
 * Students read "Pending review" / "Declined" / "Kept on record"; staff read
 * which explanation the status is about.
 */
export function flagStatusTag(entry: FlagExplainEntry, audience: "student" | "staff"): FlagStatusTagInfo | null {
  const staff = audience === "staff"
  switch (entry.status) {
    case "pending":
      if (staff) return { tone: "pending", label: "Explanation pending" }
      return { tone: "pending", label: entry.request?.status === "under_review" ? "Under review" : "Pending review" }
    case "declined":
      return { tone: "declined", label: staff ? "Explanation declined" : "Declined" }
    case "approved_kept":
      return { tone: "kept", label: staff ? "Kept after review" : "Kept on record" }
    default:
      return null
  }
}

export type ExplainOutcome = "waiting" | "declined" | "still_flagged" | "kept" | "cleared"

export const EXPLAIN_OUTCOME_LABELS: Record<ExplainOutcome, string> = {
  waiting: "Waiting for review",
  declined: "Declined",
  still_flagged: "Still flagged", // the request was withdrawn
  kept: "Kept on record",
  cleared: "Cleared",
}

/** Each outcome's color (lib/attendance/flag-tones.ts). */
export const EXPLAIN_OUTCOME_TONES: Record<ExplainOutcome, FlagTone> = {
  waiting: "pending",
  declined: "declined",
  still_flagged: "flagged",
  kept: "kept",
  cleared: "cleared",
}

/**
 * What became of each flag a request explained, for the student's request view.
 * null for a request with no flag list (it explains every flag on the session).
 */
export function explainOutcomes(
  flagCodes: string[] | null | undefined,
  requestStatus: string,
  activeCodes: string[]
): { code: string; label: string; outcome: ExplainOutcome }[] | null {
  if (flagCodes == null) return null
  const active = new Set(activeCodes)
  return flagCodes.map((code) => {
    let outcome: ExplainOutcome = "cleared"
    if (active.has(code)) {
      if (OPEN_STATUSES.has(requestStatus)) outcome = "waiting"
      else if (requestStatus === "approved") outcome = "kept"
      else if (requestStatus === "rejected") outcome = "declined"
      else outcome = "still_flagged"
    }
    return { code, label: flagLabel(code), outcome }
  })
}

export const NO_FLAGS_TO_EXPLAIN = "Tick at least one flag to explain."

/**
 * The server's check of the flags a student explains: a readable, non-empty
 * list of flags still on the session, none of them already in another request
 * waiting for review (`excludeAppealId` is the request being edited).
 */
export function checkExplainCodes(
  codes: unknown,
  activeFlags: { code: string }[],
  requests: ExplainRequest[],
  excludeAppealId?: string | null
): { ok: true; codes: string[] } | { ok: false; error: string } {
  const cleaned = parseFlagCodes(codes)
  if (!cleaned) return { ok: false, error: UNREADABLE_FLAGS }
  if (cleaned.length === 0) return { ok: false, error: NO_FLAGS_TO_EXPLAIN }

  const active = new Set(activeFlags.map((f) => f.code))
  if (cleaned.some((c) => !active.has(c))) {
    return {
      ok: false,
      error: "Some of the flags you ticked are no longer on this session. Reload and try again.",
    }
  }

  const open = requests.filter(
    (r) => r.appeal_id !== excludeAppealId && OPEN_STATUSES.has(r.status)
  )
  const taken = cleaned.find((c) => open.some((r) => explainsCode(r, c)))
  if (taken) {
    return {
      ok: false,
      error: `You already sent an explanation for ${flagLabel(taken)}. Open that request instead.`,
    }
  }
  return { ok: true, codes: cleaned }
}

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const TITLE_MAX = 50 // the request form's title limit

function shortDate(dateKey: string | null): string | null {
  const m = dateKey?.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!m) return null
  const month = MONTHS_SHORT[Number(m[2]) - 1]
  return month ? `${month} ${Number(m[3])}` : null
}

/** Request title from the ticked flags: "Off-site time-in · Dec 10", or "2 flags · Jul 12". */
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
const PROMPT_SEVERAL = "Answer the question under each flag you ticked."
const PROMPT_UNKNOWN = "Tell your facilitator what happened."

/** The question a student answers about one flag (shown under a ticked flag). */
export function flagQuestion(code: string): string {
  return PROMPTS[code] ?? PROMPT_UNKNOWN
}

/** The Details placeholder for an explanation of these flag codes. */
export function explainPrompt(codes: string[]): string {
  const unique = [...new Set(codes)]
  if (unique.length > 1) return PROMPT_SEVERAL
  return flagQuestion(unique[0] ?? "")
}

/** Opens Send Request on "Explain a flagged session" with this session (and flag) picked. */
export function explainHref(sessionId: string, code?: string): string {
  const base = `/student/request?scenario=flag&session=${encodeURIComponent(sessionId)}`
  return code ? `${base}&flag=${encodeURIComponent(code)}` : base
}

/** Opens one of the student's requests. */
export function requestHref(appealId: string): string {
  return `/student/request?request=${encodeURIComponent(appealId)}`
}
