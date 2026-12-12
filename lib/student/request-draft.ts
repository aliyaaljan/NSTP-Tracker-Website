// A one-shot draft of the "Send Request" form, kept in sessionStorage while the
// student checks their attendance history (the form is a pop-up, so leaving
// the page would otherwise lose what they typed). Restored once, then removed.
// Attached files can't be stored — only how many there were.

import type { TimeCorrectionState, TimeScenario } from "@/lib/student/time-correction"
import { parseFlagCodes } from "@/lib/attendance/flag-clear"

export type RequestDraft = {
  formTypeId: string
  title: string
  body: string
  leaderValidUntil: string
  timeCorrection: TimeCorrectionState
  fileCount: number
  savedAt: number // epoch ms
}

export const REQUEST_DRAFT_KEY = "nstp:request-draft"
export const REQUEST_DRAFT_MAX_AGE_MS = 30 * 60 * 1000

const SCENARIOS: TimeScenario[] = ["", "wrong_time", "missing", "restore", "flag"]

function isString(v: unknown): v is string {
  return typeof v === "string"
}

function isTimeCorrection(v: unknown): v is TimeCorrectionState {
  if (!v || typeof v !== "object") return false
  const t = v as Record<string, unknown>
  return (
    SCENARIOS.includes(t.scenario as TimeScenario) &&
    isString(t.sessionId) &&
    isString(t.date) &&
    isString(t.timeIn) &&
    isString(t.timeOut)
  )
}

/** Pure: parse + validate a stored draft. null if missing, malformed or too old. */
export function parseRequestDraft(
  raw: string | null,
  nowMs: number
): RequestDraft | null {
  if (!raw) return null
  let v: unknown
  try {
    v = JSON.parse(raw)
  } catch {
    return null
  }
  if (!v || typeof v !== "object") return null
  const d = v as Record<string, unknown>
  if (
    !isString(d.formTypeId) ||
    !isString(d.title) ||
    !isString(d.body) ||
    !isString(d.leaderValidUntil) ||
    !isTimeCorrection(d.timeCorrection) ||
    typeof d.fileCount !== "number" ||
    typeof d.savedAt !== "number"
  ) {
    return null
  }
  if (nowMs - d.savedAt > REQUEST_DRAFT_MAX_AGE_MS) return null
  return {
    formTypeId: d.formTypeId,
    title: d.title,
    body: d.body,
    leaderValidUntil: d.leaderValidUntil,
    timeCorrection: {
      scenario: d.timeCorrection.scenario,
      sessionId: d.timeCorrection.sessionId,
      date: d.timeCorrection.date,
      timeIn: d.timeCorrection.timeIn,
      timeOut: d.timeCorrection.timeOut,
      // ticked flags (Step 11b); none in an older draft or one that can't be read
      flagCodes: parseFlagCodes((d.timeCorrection as Record<string, unknown>).flagCodes) ?? [],
    },
    fileCount: d.fileCount,
    savedAt: d.savedAt,
  }
}

export function saveRequestDraft(draft: Omit<RequestDraft, "savedAt">): void {
  try {
    sessionStorage.setItem(
      REQUEST_DRAFT_KEY,
      JSON.stringify({ ...draft, savedAt: Date.now() })
    )
  } catch {
    // storage blocked (private mode, etc.) — the link still works, just no draft
  }
}

/** Read the draft and remove it, so it is restored at most once. */
export function takeRequestDraft(): RequestDraft | null {
  try {
    const raw = sessionStorage.getItem(REQUEST_DRAFT_KEY)
    sessionStorage.removeItem(REQUEST_DRAFT_KEY)
    return parseRequestDraft(raw, Date.now())
  } catch {
    return null
  }
}
