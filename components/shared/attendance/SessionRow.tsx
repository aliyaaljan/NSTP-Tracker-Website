"use client"

// One row of the staff Daily Time Record (DailyTimeRecord.tsx: the facilitator's
// My Students pop-up and the admin's "View sessions" pop-up).
// Moved out of app/facilitator/my-students/page.tsx in Concern 1 Step 9:
//   • clicking anywhere on the row opens Session details, which also holds
//     "Edit session" (so the row has no action buttons). The date is a real
//     button so the row can be opened from the keyboard too;
//   • a flagged row shows one colored ⚑ + count per flag status after its
//     status (amber not explained yet, red declined, purple kept, blue
//     explanation pending), and hovering the row shows the full flag messages
//     with each flag's status in a tooltip.
// DailyTimeRecord's dtr-* styles apply (this always renders inside its table).

import { useRef, useState } from "react"
import { createPortal } from "react-dom"
import { flagLabel } from "@/lib/attendance/flag-reasons"
import { statusInfo } from "@/lib/attendance/session-format"
import type { StaffSession } from "@/lib/attendance/staff-session"
import { FlagCount } from "@/components/shared/attendance/SessionFlags"
import { FlagStatusTag } from "@/components/shared/attendance/FlagStatusTag"
import { flagMarkerLabel, flagStatusTag, sessionExplainSummary } from "@/lib/student/flag-explain"
import { staffMarkerParts } from "@/lib/attendance/dtr-layout"

const TOOLTIP_WIDTH = 475

export default function SessionRow({
  session,
  onOpenDetails,
}: {
  session: StaffSession
  onOpenDetails: () => void
}) {
  const rowRef = useRef<HTMLTableRowElement>(null)
  const [flagCoords, setFlagCoords] = useState<{ top: number; left: number } | null>(null)
  const status = statusInfo(session.status, "staff")
  const flags = session.flagReasons ?? []
  const flagged = session.isFlagged && flags.length > 0
  const requests = session.requests ?? []
  // Same parts the pop-up sizes itself by (dtr-layout.ts).
  const parts = staffMarkerParts(session)
  // Each flag code's status tag for the tooltip (shown on its first flag).
  const tags = flagged
    ? new Map(sessionExplainSummary(flags, requests).flags.map((e) => [e.code, flagStatusTag(e, "staff")]))
    : new Map()

  return (
    <tr
      ref={rowRef}
      className="dtr-row"
      onClick={() => {
        // The tooltip sits above the pop-ups (z-index 9999), so hide it first.
        setFlagCoords(null)
        onOpenDetails()
      }}
      onMouseEnter={() => {
        if (!flagged || !rowRef.current) return
        const r = rowRef.current.getBoundingClientRect()
        const left = Math.min(Math.max(r.left, 8), window.innerWidth - TOOLTIP_WIDTH - 8)
        setFlagCoords({ top: r.top - 6, left })
      }}
      onMouseLeave={() => setFlagCoords(null)}
    >
      <td>
        {/* Its click bubbles to the row, so Enter / Space open details too. */}
        <button
          type="button"
          className="dtr-row-open"
          aria-label={`Session details, ${session.date}`}
        >
          {session.date}
        </button>
      </td>
      <td>{session.timeIn}</td>
      <td>{session.timeOut}</td>
      <td>{session.hours}</td>
      <td>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "4px 6px" }}>
          <span className="dtr-status-badge" style={{ background: status.bg, color: status.color }}>
            {status.label}
          </span>
          {flagged && <FlagCount parts={parts} label={flagMarkerLabel(parts, "staff")} />}
        </div>
      </td>

      {flagCoords &&
        typeof document !== "undefined" &&
        createPortal(
          <span
            style={{
              display: "block",
              position: "fixed",
              top: flagCoords.top,
              left: flagCoords.left,
              transform: "translateY(-100%)",
              background: "#fff",
              fontSize: 13,
              borderRadius: 6,
              padding: "3px 10px",
              whiteSpace: "wrap",
              wordBreak: "break-word",
              zIndex: 9999,
              pointerEvents: "none",
              boxShadow: "0 4px 12px rgba(0,0,0,0.12)",
              color: "var(--maroon)",
              fontFamily: "Montserrat, 'Montserrat Fallback'",
              fontWeight: 500,
              maxWidth: TOOLTIP_WIDTH,
            }}
          >
            {flags.map((r, i) => {
              const tag = flags.findIndex((f) => f.code === r.code) === i ? tags.get(r.code) : null
              return (
                <span key={i} style={{ display: "block" }}>
                  <strong>{flagLabel(r.code)}</strong>: {r.message}
                  {tag && (
                    <>
                      {" "}
                      <FlagStatusTag tone={tag.tone}>{tag.label}</FlagStatusTag>
                    </>
                  )}
                </span>
              )
            })}
          </span>,
          document.body
        )}
    </tr>
  )
}
