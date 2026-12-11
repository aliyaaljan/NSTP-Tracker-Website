"use client"

// What a student sees about a flagged session (Concern 1, Steps 8b and 11b): a ⚑
// marker for lists, one colored ⚑ + count per flag status (also used by the
// facilitator's Daily Time Record), the flag
// panel (what each flag means, how to clear it, and where the student's
// explanation of each flag stands, as a colored status tag), the history of
// cleared flags, and the heads-up shown on the Attendance page right after a
// flagged time-in / time-out. Colors: lib/attendance/flag-tones.ts.
//
// Student wording only: every flag here went through toStudentFlag (no staff
// message, no meta), and a clearance carries the clearer's role, never a name.

import Link from "next/link"
import { IconFlag, IconFlagFilled, IconFlagOff } from "@tabler/icons-react"
import { studentFlagFootnote, type StudentFlag } from "@/lib/attendance/flag-reasons"
import type { SessionRequest, StudentFlagClearance } from "@/lib/attendance/session-detail"
import {
  explainButtonLabel,
  explainHref,
  flagStatusTag,
  requestHref,
  sessionExplainSummary,
  statusTone,
  type FlagExplainEntry,
  type FlagToneCount,
} from "@/lib/student/flag-explain"
import { FLAG_TONES, type FlagTone } from "@/lib/attendance/flag-tones"
import { FlagStatusTag, ToneFlag } from "@/components/shared/attendance/FlagStatusTag"
import { manilaDateKey } from "@/lib/student/leader/scan-history"
import { formatDateKeyLong } from "@/lib/student/rendered-calendar"

const FONT = "'Montserrat', 'Fallback Montserrat', sans-serif"

const MAROON = "#7B1D1D"
const FLAGGED = FLAG_TONES.flagged
const CLEARED = FLAG_TONES.cleared

/** One entry per distinct flag (a code can be raised twice with the same student text). */
export function uniqueFlags<F extends Pick<StudentFlag, "code" | "message">>(flags: F[]): F[] {
  const seen = new Set<string>()
  return flags.filter((f) => {
    const key = `${f.code}\u0000${f.message}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** "Dec 10, 2026" (Asia/Manila) from an ISO timestamp. */
function manilaDay(iso: string | null | undefined): string {
  return formatDateKeyLong(manilaDateKey(iso))
}

// ── Flag marker ───────────────────────────────────────────────────────

/** The ⚑ of a flag, colored by where the student's explanation of it stands. */
export function entryTone(entry: FlagExplainEntry): FlagTone {
  return statusTone(entry.status)
}

/**
 * A session's flags at a glance: one colored ⚑ + count per status (amber to
 * explain, red declined, purple kept, blue pending; flagToneCounts), or a grey
 * crossed-out flag when they were all cleared. Nothing when the session never
 * had a flag. `label` is the hover / screen-reader text (flagMarkerLabel). The
 * caller counts, so each list matches the pop-up it opens: students count
 * distinct flags, staff count every stored flag. Used by the student's History
 * and the facilitator's Daily Time Record.
 */
export function FlagCount({
  parts,
  label,
  cleared = false,
  small = false,
}: {
  parts: FlagToneCount[]
  label: string
  cleared?: boolean
  small?: boolean
}) {
  if (parts.length === 0 && !cleared) return null
  const iconSize = small ? 13 : 14
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 7,
        fontSize: small ? "11.5px" : "12px",
        fontWeight: 700,
        lineHeight: 1,
        fontFamily: FONT,
        whiteSpace: "nowrap",
        flexShrink: 0,
      }}
    >
      {parts.length > 0 ? (
        parts.map((p) => (
          <span
            key={p.tone}
            aria-hidden="true"
            style={{ display: "inline-flex", alignItems: "center", gap: 2, color: FLAG_TONES[p.tone].text }}
          >
            <IconFlagFilled size={iconSize} color={FLAG_TONES[p.tone].icon} />
            {p.count}
          </span>
        ))
      ) : (
        <IconFlagOff size={iconSize} stroke={2.2} color={CLEARED.text} aria-hidden="true" />
      )}
    </span>
  )
}

// ── Buttons ───────────────────────────────────────────────────────────

const primaryButton: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  gap: 6,
  padding: "9px 16px",
  borderRadius: 10,
  background: MAROON,
  color: "#FFFFFF",
  fontSize: 13,
  fontWeight: 700,
  fontFamily: FONT,
  textDecoration: "none",
  textAlign: "center",
}

const textLink: React.CSSProperties = {
  color: MAROON,
  fontSize: 12.5,
  fontWeight: 700,
  fontFamily: FONT,
  textDecoration: "none",
  whiteSpace: "nowrap",
}

// ── Flag panel ────────────────────────────────────────────────────────

function FlagList({ flags, showHowToClear }: { flags: StudentFlag[]; showHowToClear: boolean }) {
  return (
    <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 10 }}>
      {flags.map((f, i) => (
        <li key={`${f.code}-${i}`} style={{ minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: FLAGGED.dark }}>{f.label}</div>
          <div style={{ fontSize: 12.5, color: "#5C4A2A", marginTop: 2, wordBreak: "break-word" }}>
            {f.message}
          </div>
          {showHowToClear && (
            <div style={{ fontSize: 12, color: FLAGGED.text, marginTop: 4, lineHeight: 1.5, wordBreak: "break-word" }}>
              <span style={{ fontWeight: 700 }}>How to clear it: </span>
              {f.howToClear}
            </div>
          )}
        </li>
      ))}
    </ul>
  )
}

const noteStyle: React.CSSProperties = {
  fontSize: 12.5,
  color: "#5C4A2A",
  wordBreak: "break-word",
}

/** Can the student explain this flag (again)? Only a waiting explanation locks it. */
function canExplain(entry: FlagExplainEntry): boolean {
  return entry.status !== "pending"
}

/** Where one flag's explanation stands, under that flag (Step 11b). */
function FlagExplainStatus({
  sessionId,
  entry,
  showExplainLink,
}: {
  sessionId: string
  entry: FlagExplainEntry
  /** Per-flag "Explain →" links only when 2+ flags still need explaining. */
  showExplainLink: boolean
}) {
  const r = entry.request
  const row: React.CSSProperties = {
    display: "flex",
    flexWrap: "wrap",
    alignItems: "baseline",
    gap: "4px 12px",
    marginTop: 6,
  }

  if (entry.status === "explain") {
    return showExplainLink ? (
      <div style={row}>
        <Link href={explainHref(sessionId, entry.code)} style={textLink}>
          Explain →
        </Link>
      </div>
    ) : null
  }
  if (!r) return null

  const tag = flagStatusTag(entry, "student")
  const tagEl = tag ? <FlagStatusTag tone={tag.tone}>{tag.label}</FlagStatusTag> : null

  if (entry.status === "pending") {
    return (
      <div style={{ ...row, alignItems: "center", gap: "4px 10px" }}>
        {tagEl}
        <span style={noteStyle}>Explanation sent {manilaDay(r.created_at)}</span>
        <Link href={requestHref(r.appeal_id)} style={textLink}>
          View request →
        </Link>
      </div>
    )
  }

  // Declined, or approved but kept on record: either way it can be explained again.
  const decidedOn = manilaDay(r.resolved_at ?? r.created_at)
  return (
    <div style={{ marginTop: 6, display: "flex", flexDirection: "column", gap: 4 }}>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 8px" }}>
        {tagEl}
        <span style={{ ...noteStyle, fontWeight: 600 }}>
          {entry.status === "declined"
            ? `Your explanation was declined on ${decidedOn}.`
            : `Your facilitator reviewed your explanation on ${decidedOn} and kept this flag on record.`}
        </span>
      </div>
      {r.resolution_note && (
        <span style={noteStyle}>
          <span style={{ fontWeight: 700 }}>Facilitator&apos;s note:</span> {r.resolution_note}
        </span>
      )}
      <div style={{ ...row, marginTop: 0 }}>
        <span style={noteStyle}>You can explain it again.</span>
        {showExplainLink && (
          <Link href={explainHref(sessionId, entry.code)} style={textLink}>
            Explain again →
          </Link>
        )}
        <Link href={requestHref(r.appeal_id)} style={textLink}>
          View request →
        </Link>
      </div>
    </div>
  )
}

/**
 * A flagged session's flags, each with how to clear it and where the student's
 * explanation of it stands (explain / pending / declined / kept on record), and
 * one "Explain N flags" button for every flag the student can explain.
 * Renders nothing when the session has no active flags.
 */
export function FlagPanel({
  sessionId,
  status,
  flags,
  requests,
}: {
  sessionId: string
  status: string
  flags: StudentFlag[]
  requests: SessionRequest[]
}) {
  const list = uniqueFlags(flags)
  if (list.length === 0) return null
  const summary = sessionExplainSummary(flags, requests)
  const toExplain = summary.toExplain.length
  const many = summary.flags.length > 1

  return (
    <div
      role="region"
      aria-label="Flags on this session"
      style={{
        background: FLAGGED.bg,
        border: `1px solid ${FLAGGED.border}`,
        borderRadius: 12,
        padding: "12px 14px",
        fontFamily: FONT,
        color: FLAGGED.text,
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
        <IconFlag size={16} stroke={2.2} color={FLAGGED.icon} style={{ flexShrink: 0 }} aria-hidden="true" />
        <span style={{ fontSize: 13.5, fontWeight: 800 }}>
          {many
            ? `${summary.flags.length} flags for your facilitator to review`
            : "Flagged for your facilitator to review"}
        </span>
      </div>

      {/* One entry per flag code: its message(s), how to clear it, its status */}
      <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column" }}>
        {summary.flags.map((entry, i) => {
          const ofCode = list.filter((f) => f.code === entry.code)
          const stillToExplain = canExplain(entry)
          return (
            <li
              key={entry.code}
              style={{
                minWidth: 0,
                paddingTop: i === 0 ? 0 : 10,
                marginTop: i === 0 ? 0 : 10,
                borderTop: i === 0 ? "none" : `1px dashed ${FLAGGED.border}`,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, fontWeight: 700, color: FLAGGED.dark }}>
                <ToneFlag tone={entryTone(entry)} />
                {entry.label}
              </div>
              {ofCode.map((f, j) => (
                <div key={j} style={{ fontSize: 12.5, color: "#5C4A2A", marginTop: 2, wordBreak: "break-word" }}>
                  {f.message}
                </div>
              ))}
              {stillToExplain && ofCode[0] && (
                <div style={{ fontSize: 12, color: FLAGGED.text, marginTop: 4, lineHeight: 1.5, wordBreak: "break-word" }}>
                  <span style={{ fontWeight: 700 }}>How to clear it: </span>
                  {ofCode[0].howToClear}
                </div>
              )}
              <FlagExplainStatus sessionId={sessionId} entry={entry} showExplainLink={toExplain >= 2} />
            </li>
          )
        })}
      </ul>

      <div
        style={{
          marginTop: 12,
          paddingTop: 12,
          borderTop: `1px dashed ${FLAGGED.border}`,
          display: "flex",
          flexDirection: "column",
          gap: 10,
        }}
      >
        <div style={{ fontSize: 11.5, color: FLAGGED.text, opacity: 0.9 }}>{studentFlagFootnote(status)}</div>
        {toExplain > 0 && (
          <Link href={explainHref(sessionId)} style={{ ...primaryButton, alignSelf: "flex-start" }}>
            {explainButtonLabel(toExplain)}
          </Link>
        )}
      </div>
    </div>
  )
}

// ── Flag history ──────────────────────────────────────────────────────

function clearedBy(role: string | null): string {
  if (role === "admin") return " by an admin"
  if (role === "adviser") return " by your facilitator"
  return ""
}

/** Flags cleared earlier on this session, oldest first. */
export function FlagHistory({ clearances }: { clearances: StudentFlagClearance[] }) {
  if (clearances.length === 0) return null
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, fontFamily: FONT }}>
      {clearances.map((c) => {
        const reasons = uniqueFlags(c.reasons)
        return (
          <div
            key={c.clearance_id}
            style={{
              background: CLEARED.bg,
              border: `1px solid ${CLEARED.border}`,
              borderRadius: 12,
              padding: "10px 14px",
            }}
          >
            <div style={{ display: "flex", alignItems: "flex-start", gap: 8 }}>
              <IconFlagOff size={15} stroke={2} color={CLEARED.text} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
              <span style={{ fontSize: 12.5, fontWeight: 700, color: CLEARED.dark }}>
                {reasons.length > 1 ? "Flags" : "Flag"} cleared{clearedBy(c.cleared_by_role)} on{" "}
                {manilaDay(c.cleared_at)}
              </span>
            </div>
            {reasons.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6, paddingLeft: 23 }}>
                {reasons.map((f, i) => (
                  <span
                    key={`${f.code}-${i}`}
                    style={{
                      fontSize: 11,
                      fontWeight: 600,
                      color: CLEARED.text,
                      background: "#FFFFFF",
                      border: `1px solid ${CLEARED.border}`,
                      borderRadius: 10,
                      padding: "1px 8px",
                    }}
                  >
                    {f.label}
                  </span>
                ))}
              </div>
            )}
            {c.note && (
              <div style={{ fontSize: 12, color: CLEARED.dark, marginTop: 6, paddingLeft: 23, wordBreak: "break-word" }}>
                <span style={{ fontWeight: 700 }}>Note:</span> {c.note}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

// ── Attendance heads-up ───────────────────────────────────────────────

/** The amber box on the Attendance page after a flagged time-in / time-out. */
export function FlagHeadsUp({
  sessionId,
  flags,
  isSmallMobile = false,
}: {
  sessionId: string | null
  flags: StudentFlag[]
  isSmallMobile?: boolean
}) {
  const list = uniqueFlags(flags)
  if (list.length === 0) return null
  return (
    <div
      role="status"
      style={{
        background: FLAGGED.bg,
        border: `2px solid ${FLAGGED.border}`,
        borderRadius: 14,
        padding: isSmallMobile ? "12px 14px" : "14px 18px",
        marginBottom: 20,
        fontFamily: FONT,
        color: FLAGGED.text,
      }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", gap: 8, marginBottom: 8 }}>
        <IconFlag size={18} stroke={2.2} color={FLAGGED.icon} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
        <span style={{ fontSize: isSmallMobile ? 13.5 : 14.5, fontWeight: 800 }}>
          This session is flagged for your facilitator to review
        </span>
      </div>
      <div style={{ paddingLeft: 26 }}>
        <FlagList flags={list} showHowToClear={false} />
        {sessionId && (
          <div style={{ marginTop: 10 }}>
            <Link href={explainHref(sessionId)} style={{ ...textLink, fontSize: 13 }}>
              {list.length > 1 ? "Explain these flags →" : "Explain this flag →"}
            </Link>
          </div>
        )}
      </div>
    </div>
  )
}
