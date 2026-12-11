"use client"

// One row of the facilitator's Daily Time Record (My Students → student pop-up).
// Moved out of app/facilitator/my-students/page.tsx in Concern 1 Step 9:
//   • clicking anywhere on the row opens Session details, which also holds
//     "Edit session" (so the row has no action buttons). The date is a real
//     button so the row can be opened from the keyboard too;
//   • a flagged row shows an amber ⚑ count after its status, and hovering it
//     shows the full flag messages in a tooltip.
// The page's ms-session-* styles apply (this always renders inside the page).

import { useRef, useState } from "react"
import { createPortal } from "react-dom"
import { flagLabel } from "@/lib/attendance/flag-reasons"
import { statusInfo } from "@/lib/attendance/session-format"
import type { StaffSession } from "@/lib/attendance/staff-session"
import { FlagCount } from "@/components/shared/attendance/SessionFlags"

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

  return (
    <tr
      ref={rowRef}
      className="ms-session-row"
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
          className="ms-session-row-open"
          aria-label={`Session details, ${session.date}`}
        >
          {session.date}
        </button>
      </td>
      <td>{session.timeIn}</td>
      <td>{session.timeOut}</td>
      <td>{session.hours}</td>
      <td>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span className="ms-session-status-badge" style={{ background: status.bg, color: status.color }}>
            {status.label}
          </span>
          {flagged && <FlagCount count={flags.length} />}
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
            {flags.map((r, i) => (
              <span key={i} style={{ display: "block" }}>
                <strong>{flagLabel(r.code)}</strong>: {r.message}
              </span>
            ))}
          </span>,
          document.body
        )}
    </tr>
  )
}
