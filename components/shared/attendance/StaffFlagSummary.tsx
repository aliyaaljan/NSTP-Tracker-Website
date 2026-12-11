// Staff view of a session's flags (Concern 1, Step 8a): the active flags, then
// every earlier clear from attendance_flag_clearance (when, by whom, which
// request, the flags as they were, and the note). Used by the facilitator's
// and the admin's request review and the staff Session details. Given the
// session's requests, each active flag also shows where the student's
// explanation of it stands (pending / declined / kept), in the shared status
// colors (lib/attendance/flag-tones.ts). Staff wording: the stored messages.

import { flagLabel, type FlagReason } from "@/lib/attendance/flag-reasons"
// Type-only: session-detail.ts is server-only; `import type` is erased at build.
import type { FlagClearance } from "@/lib/attendance/session-detail"
import { FLAG_TONES } from "@/lib/attendance/flag-tones"
import {
  flagStatusTag,
  sessionExplainSummary,
  statusTone,
  type ExplainRequest,
  type FlagStatusTagInfo,
} from "@/lib/student/flag-explain"
import type { FlagTone } from "@/lib/attendance/flag-tones"
import { FlagStatusTag, ToneFlag } from "@/components/shared/attendance/FlagStatusTag"

type FlagMark = { tone: FlagTone; tag: FlagStatusTagInfo | null }

const clearedAtFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Manila",
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
})

function formatClearedAt(iso: string): string {
  const d = new Date(iso)
  return Number.isFinite(d.getTime()) ? clearedAtFormat.format(d) : "—"
}

function FlagList({
  flags,
  color,
  marks,
}: {
  flags: FlagReason[]
  color: string
  /**
   * Each flag code's status: a ⚑ in its color instead of the bullet, and its
   * status tag on the code's first flag. Plain bullets without it.
   */
  marks?: Map<string, FlagMark>
}) {
  const tagged = new Set<string>()
  return (
    <ul
      style={{
        margin: 0,
        paddingLeft: marks ? 0 : 18,
        listStyle: marks ? "none" : undefined,
        color,
        overflowWrap: "anywhere",
        display: marks ? "flex" : undefined,
        flexDirection: marks ? "column" : undefined,
        gap: marks ? 4 : undefined,
      }}
    >
      {flags.map((f, i) => {
        const mark = marks?.get(f.code)
        const tag = tagged.has(f.code) ? null : mark?.tag
        tagged.add(f.code)
        const body = (
          <>
            <strong>{flagLabel(f.code)}:</strong> {f.message}
            {tag && (
              <>
                {" "}
                <FlagStatusTag tone={tag.tone}>{tag.label}</FlagStatusTag>
              </>
            )}
          </>
        )
        return mark ? (
          <li key={`${f.code}-${i}`} style={{ display: "flex", alignItems: "flex-start", gap: 6 }}>
            <span style={{ display: "inline-flex", marginTop: 2 }}>
              <ToneFlag tone={mark.tone} />
            </span>
            <span style={{ minWidth: 0 }}>{body}</span>
          </li>
        ) : (
          <li key={`${f.code}-${i}`}>{body}</li>
        )
      })}
    </ul>
  )
}

export function StaffFlagSummary({
  activeFlags,
  clearances,
  currentAppealId,
  hideActive = false,
  requests,
}: {
  activeFlags: FlagReason[]
  clearances: FlagClearance[]
  /** Marks the clear made when this request was approved. */
  currentAppealId?: string
  /** Shows only the flag history (a FlagClearChecklist lists the active flags). */
  hideActive?: boolean
  /** The session's requests: tags each active flag with its explanation status. */
  requests?: ExplainRequest[]
}) {
  if (hideActive && clearances.length === 0) return null
  const marks = requests
    ? new Map<string, FlagMark>(
        sessionExplainSummary(activeFlags, requests).flags.map((e) => [
          e.code,
          { tone: statusTone(e.status), tag: flagStatusTag(e, "staff") },
        ])
      )
    : undefined
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 12, lineHeight: 1.45 }}>
      {hideActive ? null : activeFlags.length > 0 ? (
        <FlagList flags={activeFlags} color={FLAG_TONES.flagged.text} marks={marks} />
      ) : (
        <div style={{ color: FLAG_TONES.cleared.text }}>This session has no active flags.</div>
      )}

      {clearances.length > 0 && (
        <div>
          <div style={{ fontWeight: 700, color: FLAG_TONES.cleared.dark, marginBottom: 4 }}>Flag history</div>
          <ul
            style={{
              margin: 0,
              padding: 0,
              listStyle: "none",
              display: "flex",
              flexDirection: "column",
              gap: 8,
            }}
          >
            {clearances.map((c) => (
              <li
                key={c.clearance_id}
                style={{ borderLeft: `3px solid ${FLAG_TONES.cleared.border}`, paddingLeft: 8, color: FLAG_TONES.cleared.dark }}
              >
                <div>
                  Cleared {formatClearedAt(c.cleared_at)} by {c.cleared_by ?? "an unknown user"}
                  {c.cleared_by_role === "admin" ? " (admin)" : ""}
                  {currentAppealId && c.appeal_id === currentAppealId ? " · with this request" : ""}
                </div>
                <FlagList flags={c.reasons} color={FLAG_TONES.cleared.text} />
                {c.note && (
                  <div style={{ marginTop: 2, overflowWrap: "anywhere" }}>
                    <strong>Note:</strong> {c.note}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

/** "flag" / "flags" for button labels. */
export function flagWord(count: number): string {
  return count === 1 ? "flag" : "flags"
}
