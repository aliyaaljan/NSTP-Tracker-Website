// Staff view of a session's flags (Concern 1, Step 8a): the active flags, then
// every earlier clear from attendance_flag_clearance (when, by whom, which
// request, the flags as they were, and the note). Used by the facilitator's
// and the admin's request review. Staff wording: the stored flag messages.

import { flagLabel, type FlagReason } from "@/lib/attendance/flag-reasons"
// Type-only: session-detail.ts is server-only; `import type` is erased at build.
import type { FlagClearance } from "@/lib/attendance/session-detail"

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

function FlagList({ flags, color }: { flags: FlagReason[]; color: string }) {
  return (
    <ul style={{ margin: 0, paddingLeft: 18, color, overflowWrap: "anywhere" }}>
      {flags.map((f, i) => (
        <li key={`${f.code}-${i}`}>
          <strong>{flagLabel(f.code)}:</strong> {f.message}
        </li>
      ))}
    </ul>
  )
}

export function StaffFlagSummary({
  activeFlags,
  clearances,
  currentAppealId,
  hideActive = false,
}: {
  activeFlags: FlagReason[]
  clearances: FlagClearance[]
  /** Marks the clear made when this request was approved. */
  currentAppealId?: string
  /** Shows only the flag history (a FlagClearChecklist lists the active flags). */
  hideActive?: boolean
}) {
  if (hideActive && clearances.length === 0) return null
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8, fontSize: 12, lineHeight: 1.45 }}>
      {hideActive ? null : activeFlags.length > 0 ? (
        <FlagList flags={activeFlags} color="#92400E" />
      ) : (
        <div style={{ color: "#6B7280" }}>This session has no active flags.</div>
      )}

      {clearances.length > 0 && (
        <div>
          <div style={{ fontWeight: 700, color: "#374151", marginBottom: 4 }}>Flag history</div>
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
                style={{ borderLeft: "3px solid #D1D5DB", paddingLeft: 8, color: "#4B5563" }}
              >
                <div>
                  Cleared {formatClearedAt(c.cleared_at)} by {c.cleared_by ?? "an unknown user"}
                  {c.cleared_by_role === "admin" ? " (admin)" : ""}
                  {currentAppealId && c.appeal_id === currentAppealId ? " · with this request" : ""}
                </div>
                <FlagList flags={c.reasons} color="#6B7280" />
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
