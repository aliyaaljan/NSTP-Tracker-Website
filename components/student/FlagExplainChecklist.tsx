"use client"

// "Which flags are you explaining?" on the Send Request form (Concern 1, Step 11b).
// One row per flag code on the picked session:
// - can be explained (nothing sent, withdrawn, declined, or kept on record after
//   review): a tick box; a ticked flag shows the question to answer in Details
// - already sent and waiting for review: locked, with a link to that request,
//   so the student can't send the same flag twice
// Declined / kept / waiting flags carry a colored status tag (flag-tones.ts).
// Student wording only (the session's flags went through toStudentFlag).

import { IconInfoCircle, IconLock } from "@tabler/icons-react"
import type { RequestSessionOption } from "@/lib/student/attendance-history-actions"
import { studentFlagFootnote } from "@/lib/attendance/flag-reasons"
import {
  flagQuestion,
  flagStatusTag,
  sessionExplainSummary,
  statusTone,
  type FlagExplainEntry,
} from "@/lib/student/flag-explain"
import { FlagStatusTag, ToneFlag } from "@/components/shared/attendance/FlagStatusTag"
import { uniqueFlags } from "@/components/shared/attendance/SessionFlags"
import { FLAG_TONES } from "@/lib/attendance/flag-tones"

const MAROON = "#7B1D1D"
const GREEN = "#1A3C2D"
const INK = FLAG_TONES.flagged.dark
const BODY = "#5C4A2A"
const MUTED = "#6B7280"

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

/** "Dec 10" (Asia/Manila). */
function shortManilaDay(iso: string | null | undefined): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return ""
  const [y, m, day] = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .format(d)
    .split("-")
  return y ? `${MONTHS[Number(m) - 1]} ${Number(day)}` : ""
}

const linkButton: React.CSSProperties = {
  background: "none",
  border: "none",
  padding: 0,
  color: MAROON,
  fontFamily: "inherit",
  fontSize: 12,
  fontWeight: 700,
  cursor: "pointer",
  whiteSpace: "nowrap",
}

function ViewRequest({ entry, onOpenRequest }: { entry: FlagExplainEntry; onOpenRequest?: (id: string) => void }) {
  if (!entry.request || !onOpenRequest) return null
  const id = entry.request.appeal_id
  return (
    <button type="button" onClick={() => onOpenRequest(id)} style={linkButton}>
      View request →
    </button>
  )
}

/** The line under a flag saying where it stands; null when nothing was sent about it. */
function StatusLine({ entry, onOpenRequest }: { entry: FlagExplainEntry; onOpenRequest?: (id: string) => void }) {
  const r = entry.request
  const tag = flagStatusTag(entry, "student")
  if (!r || !tag) return null

  const decidedOn = shortManilaDay(r.resolved_at ?? r.created_at)
  const text =
    entry.status === "pending"
      ? `Already sent ${shortManilaDay(r.created_at)}`
      : entry.status === "approved_kept"
      ? `Reviewed ${decidedOn} and kept on record. You can explain it again.`
      : `Declined ${decidedOn}. You can explain it again.`

  return (
    <div style={{ marginTop: 6, fontSize: 12, lineHeight: 1.5, color: entry.status === "pending" ? MUTED : BODY }}>
      <span style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: "4px 8px" }}>
        <FlagStatusTag tone={tag.tone}>{tag.label}</FlagStatusTag>
        <span style={{ fontWeight: 600 }}>{text}</span>
        <ViewRequest entry={entry} onOpenRequest={onOpenRequest} />
      </span>
      {entry.status !== "pending" && r.resolution_note && (
        <div style={{ marginTop: 2, wordBreak: "break-word" }}>
          <span style={{ fontWeight: 700 }}>Facilitator&apos;s note:</span> {r.resolution_note}
        </div>
      )}
    </div>
  )
}

export default function FlagExplainChecklist({
  session,
  ticked,
  onChange,
  excludeAppealId = null,
  onOpenRequest,
}: {
  session: RequestSessionOption
  ticked: string[]
  onChange: (codes: string[]) => void
  /** The request being edited: its own flags stay tickable. */
  excludeAppealId?: string | null
  /** Opens one of the student's requests ("View request →"). */
  onOpenRequest?: (appealId: string) => void
}) {
  const flags = uniqueFlags(session.flags)

  if (flags.length === 0) {
    return (
      <div
        style={{
          display: "flex",
          gap: 8,
          padding: "10px 12px",
          borderRadius: 8,
          background: "#F3F4F6",
          border: "1px solid #E5E7EB",
          fontSize: 12,
          color: MUTED,
        }}
      >
        <IconInfoCircle size={16} stroke={2} style={{ flexShrink: 0, marginTop: 1 }} aria-hidden="true" />
        This session has no flags now.
      </div>
    )
  }

  const summary = sessionExplainSummary(session.flags, session.requests ?? [], { excludeAppealId })
  const messages = (code: string) => flags.filter((f) => f.code === code).map((f) => f.message)
  const tickedSet = new Set(ticked)

  const toggle = (code: string) => {
    const next = new Set(tickedSet)
    if (next.has(code)) next.delete(code)
    else next.add(code)
    // keep the session's order
    onChange(summary.flags.map((f) => f.code).filter((c) => next.has(c)))
  }

  return (
    <fieldset style={{ border: "none", margin: 0, padding: 0, minWidth: 0 }}>
      <legend
        style={{
          fontSize: 11,
          fontWeight: 700,
          color: MUTED,
          textTransform: "uppercase",
          letterSpacing: "0.6px",
          padding: 0,
          marginBottom: 8,
        }}
      >
        Which flags are you explaining?
      </legend>

      <div
        style={{
          borderRadius: 8,
          background: FLAG_TONES.flagged.bg,
          border: `1px solid ${FLAG_TONES.flagged.border}`,
          overflow: "hidden",
        }}
      >
        {summary.flags.map((entry, i) => {
          const locked = entry.status === "pending"
          const isTicked = !locked && tickedSet.has(entry.code)
          const inputId = `explain-flag-${session.sessionId}-${entry.code}`
          return (
            <div
              key={entry.code}
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 10,
                padding: "10px 12px",
                borderTop: i === 0 ? "none" : `1px dashed ${FLAG_TONES.flagged.border}`,
                background: locked ? "rgba(255,255,255,0.45)" : "transparent",
              }}
            >
              {locked ? (
                <IconLock
                  size={16}
                  stroke={2}
                  color={MUTED}
                  style={{ flexShrink: 0, marginTop: 1 }}
                  aria-label="Already sent, waiting for review"
                />
              ) : (
                <input
                  id={inputId}
                  type="checkbox"
                  checked={isTicked}
                  onChange={() => toggle(entry.code)}
                  style={{ accentColor: GREEN, width: 16, height: 16, margin: "1px 0 0", flexShrink: 0, cursor: "pointer" }}
                />
              )}
              <div style={{ minWidth: 0, flex: 1 }}>
                <label
                  htmlFor={locked ? undefined : inputId}
                  style={{ display: "block", cursor: locked ? "default" : "pointer" }}
                >
                  <span
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 5,
                      fontSize: 13,
                      fontWeight: 700,
                      color: locked ? MUTED : INK,
                    }}
                  >
                    {!locked && <ToneFlag tone={statusTone(entry.status)} />}
                    {entry.label}
                  </span>
                  {messages(entry.code).map((m, j) => (
                    <span
                      key={j}
                      style={{
                        display: "block",
                        fontSize: 12,
                        color: locked ? MUTED : BODY,
                        marginTop: 2,
                        lineHeight: 1.45,
                        wordBreak: "break-word",
                      }}
                    >
                      {m}
                    </span>
                  ))}
                </label>

                <StatusLine entry={entry} onOpenRequest={onOpenRequest} />

                {isTicked && (
                  <div
                    style={{
                      marginTop: 8,
                      padding: "7px 10px",
                      borderRadius: 6,
                      background: "#FFFFFF",
                      fontSize: 12,
                      lineHeight: 1.45,
                      color: GREEN,
                      wordBreak: "break-word",
                    }}
                  >
                    <span style={{ fontWeight: 700 }}>In Details, answer: </span>
                    {flagQuestion(entry.code)}
                  </div>
                )}
              </div>
            </div>
          )
        })}
      </div>

      <div style={{ fontSize: 11.5, color: FLAG_TONES.flagged.text, marginTop: 8, lineHeight: 1.5 }}>
        {studentFlagFootnote(session.statusCode)}
      </div>
    </fieldset>
  )
}
