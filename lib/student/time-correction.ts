// Client-safe helpers for the structured "time correction" part of a request.
// Kept out of the "use server" action files so both the request page and the
// shared field component can import the types + pure builders.

import type { RequestSessionOption } from "@/lib/student/attendance-history-actions"
import { NO_FLAGS_TO_EXPLAIN, needsExplanation, sessionExplainSummary } from "@/lib/student/flag-explain"

// Structured payload written onto the appeal (consumed by the server actions).
export type StructuredCorrection = {
  attendanceSessionId?: string | null
  requestedTimeIn?: string | null
  requestedTimeOut?: string | null
  // Flag explanations only: the flag codes the student ticked (Step 11b).
  flagCodes?: string[] | null
}

export type TimeScenario = "" | "wrong_time" | "missing" | "restore" | "flag"

export type TimeCorrectionState = {
  scenario: TimeScenario
  sessionId: string // "" for a missing session
  date: string // YYYY-MM-DD — only used for the missing-session case
  timeIn: string // HH:MM (24h)
  timeOut: string // HH:MM (24h)
  flagCodes: string[] // flag scenario: the flag codes ticked to explain
}

export const EMPTY_TIME_CORRECTION: TimeCorrectionState = {
  scenario: "",
  sessionId: "",
  date: "",
  timeIn: "",
  timeOut: "",
  flagCodes: [],
}

export const SCENARIO_LABELS: Record<Exclude<TimeScenario, "">, string> = {
  wrong_time: "Wrong time on a session",
  missing: "Missing session (forgot to time in/out)",
  restore: "Restore an auto-timed-out (voided) session",
  flag: "Explain a flagged session",
}

// Asia/Manila is a fixed UTC+8 offset (no DST) — build an ISO instant from a
// local date + HH:MM the student entered.
export function manilaIso(date: string, hm: string): string | null {
  if (!date || !hm) return null
  const d = new Date(`${date}T${hm}:00+08:00`)
  return Number.isFinite(d.getTime()) ? d.toISOString() : null
}

// Reverse of manilaIso — client-safe Manila formatters for pre-filling the edit
// form from stored ISO instants (mirror server-only manilaTime24/manilaDateKey).
export function manilaHm(iso: string | null | undefined): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return ""
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Manila",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d)
}

export function manilaYmd(iso: string | null | undefined): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return ""
  // en-CA renders as YYYY-MM-DD, exactly what a <input type="date"> wants.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d)
}

function matchesScenario(scenario: TimeScenario, s: RequestSessionOption): boolean {
  switch (scenario) {
    case "restore":
      return s.statusCode === "voided"
    case "flag":
      // any flagged session, in progress and voided included (Step 8b)
      return s.isFlagged
    case "wrong_time":
      // finished sessions only: an in-progress one has no time-out yet
      return s.statusCode !== "voided" && s.statusCode !== "open"
    default:
      return true
  }
}

/** The distinct flag codes on a session, in its order. */
export function activeFlagCodes(s: Pick<RequestSessionOption, "flags">): string[] {
  return [...new Set(s.flags.map((f) => f.code))]
}

// Which sessions are selectable for a given scenario. keepSessionId (a saved
// request's own session) always stays, e.g. after its flag was cleared, so the
// edit form doesn't show a blank picker. For a flag, sessions with something
// still to explain come first (newest first within each group, like the list).
export function sessionsForScenario(
  scenario: TimeScenario,
  sessions: RequestSessionOption[],
  opts: { keepSessionId?: string | null } = {}
): RequestSessionOption[] {
  const keep = opts.keepSessionId || null
  const list = sessions.filter((s) => s.sessionId === keep || matchesScenario(scenario, s))
  if (scenario !== "flag") return list
  const toExplain = (s: RequestSessionOption) =>
    needsExplanation(sessionExplainSummary(s.flags, s.requests ?? []))
  return [...list.filter(toExplain), ...list.filter((s) => !toExplain(s))]
}

export function buildStructuredCorrection(
  tc: TimeCorrectionState,
  sessions: RequestSessionOption[]
):
  | { ok: true; value: StructuredCorrection }
  | { ok: false; error: string } {
  const sess = sessions.find((s) => s.sessionId === tc.sessionId)

  switch (tc.scenario) {
    case "missing": {
      if (!tc.date || !tc.timeIn || !tc.timeOut) {
        return { ok: false, error: "Enter the date and both times for the missing session." }
      }
      if (tc.timeOut <= tc.timeIn) {
        return { ok: false, error: "Time-out must be after time-in." }
      }
      return {
        ok: true,
        value: {
          attendanceSessionId: null,
          requestedTimeIn: manilaIso(tc.date, tc.timeIn),
          requestedTimeOut: manilaIso(tc.date, tc.timeOut),
        },
      }
    }
    case "wrong_time": {
      if (!sess) return { ok: false, error: "Select the session to correct." }
      if (!tc.timeIn || !tc.timeOut) {
        return { ok: false, error: "Enter the corrected time-in and time-out." }
      }
      if (tc.timeOut <= tc.timeIn) {
        return { ok: false, error: "Time-out must be after time-in." }
      }
      return {
        ok: true,
        value: {
          attendanceSessionId: sess.sessionId,
          requestedTimeIn: manilaIso(sess.dateKey, tc.timeIn),
          requestedTimeOut: manilaIso(sess.dateKey, tc.timeOut),
        },
      }
    }
    case "restore": {
      if (!sess) return { ok: false, error: "Select the voided session to restore." }
      if (!tc.timeOut) return { ok: false, error: "Enter the correct time-out." }
      if (sess.timeIn && tc.timeOut <= sess.timeIn) {
        return { ok: false, error: "Time-out must be after your time-in." }
      }
      return {
        ok: true,
        value: {
          attendanceSessionId: sess.sessionId,
          requestedTimeIn: null,
          requestedTimeOut: manilaIso(sess.dateKey, tc.timeOut),
        },
      }
    }
    case "flag": {
      if (!sess) return { ok: false, error: "Select the flagged session." }
      const active = activeFlagCodes(sess)
      if (active.length === 0) {
        return { ok: false, error: "This session has no flags left to explain." }
      }
      const ticked = new Set(tc.flagCodes ?? [])
      const flagCodes = active.filter((c) => ticked.has(c))
      if (flagCodes.length === 0) return { ok: false, error: NO_FLAGS_TO_EXPLAIN }
      return {
        ok: true,
        value: {
          attendanceSessionId: sess.sessionId,
          requestedTimeIn: null,
          requestedTimeOut: null,
          flagCodes,
        },
      }
    }
    default:
      return { ok: false, error: "Select what kind of time problem you're reporting." }
  }
}

// Reverse of buildStructuredCorrection: reconstruct the editable form state from a
// stored request. The DB keeps only session id + requested times (no scenario),
// so the scenario is inferred from which of those are present — the exact inverse
// of the mapping the builder produces above. A flag explanation's ticks are its
// flag_codes (none stored = every flag on the session), limited to the flags still
// on the session once the sessions have loaded.
export function inferTimeCorrectionState(
  req: {
    attendanceSessionId?: string | null
    requestedTimeIn?: string | null
    requestedTimeOut?: string | null
    flagCodes?: string[] | null
  },
  sessions: RequestSessionOption[]
): TimeCorrectionState {
  const { attendanceSessionId, requestedTimeIn, requestedTimeOut } = req

  // Missing session: no linked session, but requested in + out (a session to add).
  if (!attendanceSessionId && requestedTimeIn && requestedTimeOut) {
    return {
      scenario: "missing",
      sessionId: "",
      date: manilaYmd(requestedTimeIn),
      timeIn: manilaHm(requestedTimeIn),
      timeOut: manilaHm(requestedTimeOut),
      flagCodes: [],
    }
  }

  if (attendanceSessionId) {
    // Wrong time: both requested times set on an existing session.
    if (requestedTimeIn && requestedTimeOut) {
      return {
        scenario: "wrong_time",
        sessionId: attendanceSessionId,
        date: "",
        timeIn: manilaHm(requestedTimeIn),
        timeOut: manilaHm(requestedTimeOut),
        flagCodes: [],
      }
    }
    // Restore: only a requested time-out (the voided session's time-in stands).
    if (!requestedTimeIn && requestedTimeOut) {
      return {
        scenario: "restore",
        sessionId: attendanceSessionId,
        date: "",
        timeIn: "",
        timeOut: manilaHm(requestedTimeOut),
        flagCodes: [],
      }
    }
    // Flag explanation: a linked session with no requested time change.
    const sess = sessions.find((s) => s.sessionId === attendanceSessionId)
    const active = sess ? activeFlagCodes(sess) : null
    const sent = req.flagCodes ?? active ?? []
    return {
      scenario: "flag",
      sessionId: attendanceSessionId,
      date: "",
      timeIn: "",
      timeOut: "",
      flagCodes: active ? active.filter((c) => sent.includes(c)) : [...sent],
    }
  }

  return { ...EMPTY_TIME_CORRECTION }
}
