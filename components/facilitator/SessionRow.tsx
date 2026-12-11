"use client"

// One row of the facilitator's Daily Time Record (My Students → student pop-up).
// Moved out of app/facilitator/my-students/page.tsx in Concern 1 Step 9:
//   • clicking the row (or its details icon) opens Session details;
//   • a flagged row keeps its red tint and hover tooltip (full flag messages),
//     and also gets a flag chip, a button, so the flags can be opened without
//     hovering (touch screens; the former Step 10);
//   • the pencil still opens Edit Session.
// The page's ms-session-* styles apply (this always renders inside the page).

import { useRef, useState } from "react"
import { createPortal } from "react-dom"
import { IconListDetails, IconPencil } from "@tabler/icons-react"
import { flagLabel } from "@/lib/attendance/flag-reasons"
import { statusInfo } from "@/lib/attendance/session-format"
import type { StaffSession } from "@/lib/attendance/staff-session"
import { FlagChip } from "@/components/shared/attendance/SessionFlags"

const TOOLTIP_WIDTH = 475

export default function SessionRow({
  session,
  onOpenDetails,
  onEdit,
}: {
  session: StaffSession
  onOpenDetails: () => void
  onEdit: () => void
}) {
  const rowRef = useRef<HTMLTableRowElement>(null)
  const [flagCoords, setFlagCoords] = useState<{ top: number; left: number } | null>(null)
  const status = statusInfo(session.status, "staff")
  const flags = session.flagReasons ?? []

  // The tooltip sits above the pop-ups (z-index 9999), so hide it before opening one.
  const open = (fn: () => void) => (e: React.MouseEvent) => {
    e.stopPropagation()
    setFlagCoords(null)
    fn()
  }

  return (
    <tr
      ref={rowRef}
      className={session.isFlagged ? "ms-session-row-flagged" : undefined}
      style={{ cursor: "pointer" }}
      onClick={open(onOpenDetails)}
      onMouseEnter={() => {
        if (!session.isFlagged || !rowRef.current) return
        const r = rowRef.current.getBoundingClientRect()
        const left = Math.min(Math.max(r.left, 8), window.innerWidth - TOOLTIP_WIDTH - 8)
        setFlagCoords({ top: r.top - 6, left })
      }}
      onMouseLeave={() => setFlagCoords(null)}
    >
      <td>{session.date}</td>
      <td>{session.timeIn}</td>
      <td>{session.timeOut}</td>
      <td>{session.hours}</td>
      <td>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", gap: 4 }}>
          <span className="ms-session-status-badge" style={{ background: status.bg, color: status.color }}>
            {status.label}
          </span>
          {session.isFlagged && flags.length > 0 && (
            <button
              type="button"
              onClick={open(onOpenDetails)}
              title="See the flags"
              aria-label={`See the ${flags.length === 1 ? "flag" : "flags"} on this session`}
              style={{ background: "none", border: "none", padding: 0, cursor: "pointer" }}
            >
              <FlagChip flags={flags} small />
            </button>
          )}
        </div>
      </td>
      {/* Flex on an inner div: a flex <td> stops filling the row's height (taller flagged rows). */}
      <td>
        <div className="flex flex-row gap-1">
          <button title="Edit Session" aria-label="Edit session" className="ms-session-action-btn" onClick={open(onEdit)}>
            <IconPencil size={14} stroke={1.75} />
          </button>
          <button
            title="Session details"
            aria-label="Session details"
            className="ms-session-action-btn"
            onClick={open(onOpenDetails)}
          >
            <IconListDetails size={14} stroke={1.75} />
          </button>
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
