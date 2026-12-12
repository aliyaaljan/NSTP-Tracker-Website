"use client"

// The staff Daily Time Record (Concern 1, Step 13): a student's sessions, newest
// first, with a "Flagged only" toggle. Shared by the facilitator (My Students →
// student pop-up, which passes its Add Session button in `actions`) and the admin
// (Student List → View sessions, read-only). Clicking a row calls onOpenDetails;
// the caller shows Session details (StaffSessionDetails).
//
// Holds its own dtr-* styles (moved from the My Students page). Both layouts
// define --muted / --white / --green / --text / --font. The table keeps a
// 460 px minimum and scrolls sideways inside narrow pop-ups (phones).

import { useState, type ReactNode } from "react"
import { IconFlag } from "@tabler/icons-react"
import SessionRow from "@/components/shared/attendance/SessionRow"
import { dtrSize } from "@/lib/attendance/dtr-layout"
import { FLAG_TONES } from "@/lib/attendance/flag-tones"
import type { StaffSession } from "@/lib/attendance/staff-session"

const DTR_CSS = `
  .dtr-title { font-size: 11px; font-weight: 700; color: var(--muted); text-transform: uppercase; letter-spacing: 0.6px; }
  .dtr-table-wrapper { overflow: auto; max-height: 500px; scrollbar-width: thin; }
  .dtr-table { width: 100%; min-width: 460px; border-collapse: collapse; table-layout: fixed; }
  .dtr-table th:nth-child(1) { width: 22%; }
  .dtr-table th:nth-child(2) { width: 18%; }
  .dtr-table th:nth-child(3) { width: 18%; }
  .dtr-table th:nth-child(4) { width: 12%; }
  .dtr-table th:nth-child(5) { width: 30%; }
  /* Widened pop-up (dtr-layout.ts): the first four columns get fixed widths
     that fit a date, a time and hours, so only Status takes the extra room. */
  .dtr-table-wide th:nth-child(1) { width: 100px; }
  .dtr-table-wide th:nth-child(2) { width: 81px; }
  .dtr-table-wide th:nth-child(3) { width: 81px; }
  .dtr-table-wide th:nth-child(4) { width: 52px; }
  .dtr-table-wide th:nth-child(5) { width: auto; }
  .dtr-table thead { position: sticky; top: 0; background: var(--white); text-align: left; font-size: 10px; font-weight: 700; color: var(--muted); letter-spacing: 0.6px; text-transform: uppercase; padding: 0 8px 6px; border-bottom: 1px solid #F3F4F6; border-top: 1px solid #F3F4F6}
  .dtr-table th { position: sticky; top: 0; background: var(--white); text-align: left; font-size: 10px; font-weight: 700; color: var(--muted); letter-spacing: 0.6px; text-transform: uppercase; padding: 6px 8px 6px; border-bottom: 1px solid #F3F4F6;}
  .dtr-table td { font-size: 12px; color: var(--text); padding: 8px; border-bottom: 1px solid #F3F4F6; }
  .dtr-table tbody tr:last-child td { border-bottom: none; }
  .dtr-table tr:hover { background: #FAFAFA; }
  .dtr-row { cursor: pointer; }
  .dtr-row:focus-within { background: #FAFAFA; }
  .dtr-row-open {
    background: none; border: none; padding: 0; margin: 0;
    font: inherit; color: inherit; text-align: left; cursor: pointer;
  }
  .dtr-row-open:focus-visible { outline: 2px solid var(--green); outline-offset: 2px; border-radius: 4px; }
  .dtr-status-badge {
    text-align: center;
    display: inline-block;
    padding: 3px 6px;
    border-radius: 20px;
    font-size: 11px;
    font-weight: 600;
    min-width: 88px;
    white-space: nowrap;
  }
  .dtr-empty { font-size: 12.5px; color: var(--muted); padding: 12px 0; }
`

export default function DailyTimeRecord({
  sessions,
  onOpenDetails,
  actions,
  notice,
  initialFlaggedOnly = false,
}: {
  /** Oldest first, as get_my_students and attendance_session_details return them. */
  sessions: StaffSession[]
  onOpenDetails: (sessionId: string) => void
  /** Buttons after the toggle, e.g. the facilitator's Add Session. */
  actions?: ReactNode
  /** Shown instead of the table, e.g. while loading. */
  notice?: ReactNode
  /** Start on "Flagged only" (admin Flagged Sessions → a flagged row). */
  initialFlaggedOnly?: boolean
}) {
  // Callers key this by student, so each student starts with every session
  // shown (or flagged only, when asked).
  const [flaggedOnly, setFlaggedOnly] = useState(initialFlaggedOnly)
  const flaggedCount = sessions.filter((s) => s.isFlagged).length
  // Off once no flag is left (e.g. the last one was just cleared), since the
  // toggle hides then.
  const showFlaggedOnly = flaggedOnly && flaggedCount > 0
  const rows = [...sessions].reverse().filter((s) => !showFlaggedOnly || s.isFlagged)
  // Widened pop-ups give the colored ⚑ counts room (dtr-layout.ts).
  const wide = dtrSize(sessions) !== "compact"

  return (
    <div>
      <style>{DTR_CSS}</style>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 8,
          marginBottom: 10,
        }}
      >
        <div className="dtr-title">Daily Time Record</div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginLeft: "auto" }}>
          {flaggedCount > 0 && (
            <button
              type="button"
              onClick={() => setFlaggedOnly(!showFlaggedOnly)}
              aria-pressed={showFlaggedOnly}
              title="Show only sessions with active flags"
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                padding: "4px 11px",
                borderRadius: 999,
                border: `1.5px solid ${showFlaggedOnly ? FLAG_TONES.flagged.border : "#E5E7EB"}`,
                background: showFlaggedOnly ? FLAG_TONES.flagged.bg : "#FFFFFF",
                color: showFlaggedOnly ? FLAG_TONES.flagged.text : "#374151",
                fontSize: 11.5,
                fontWeight: 600,
                fontFamily: "var(--font)",
                cursor: "pointer",
                whiteSpace: "nowrap",
              }}
            >
              <IconFlag size={13} stroke={2.2} aria-hidden="true" />
              Flagged only ({flaggedCount})
            </button>
          )}
          {actions}
        </div>
      </div>

      {notice ? (
        <div className="dtr-empty">{notice}</div>
      ) : sessions.length === 0 ? (
        <div className="dtr-empty">No sessions logged yet.</div>
      ) : rows.length === 0 ? (
        <div className="dtr-empty">No flagged sessions.</div>
      ) : (
        <div className="dtr-table-wrapper">
          <table className={wide ? "dtr-table dtr-table-wide" : "dtr-table"}>
            <thead>
              <tr>
                <th>Date</th>
                <th>Time In</th>
                <th>Time Out</th>
                <th>Hours</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((s) => (
                <SessionRow key={s.id} session={s} onOpenDetails={() => onOpenDetails(s.id)} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
