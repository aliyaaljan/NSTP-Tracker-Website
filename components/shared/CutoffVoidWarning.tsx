"use client"

// "N students are timed in — their sessions will be voided", shown before a
// cutoff change that would void sessions (facilitator dialog, admin pop-up).

import { formatSectionCutoffDisplay } from "@/lib/shared/cutoff-time"
import { timedInLabel, voidWarningText, type TimedInStudent } from "@/lib/attendance/cutoff-preview"

export function CutoffVoidWarning({ students, newCutoffHm }: { students: TimedInStudent[]; newCutoffHm: string }) {
  const shown = students.slice(0, 5)
  const more = students.length - shown.length
  return (
    <div
      role="alert"
      style={{ background: "#FEE2E2", color: "#991B1B", borderRadius: 8, padding: "10px 12px", fontSize: 12.5, lineHeight: 1.5 }}
    >
      <p style={{ margin: 0, fontWeight: 600 }}>{voidWarningText(students.length)}</p>
      <ul style={{ margin: "6px 0 0", paddingLeft: 18, listStyle: "disc" }}>
        {shown.map((s, i) => (
          <li key={i} style={{ overflowWrap: "anywhere" }}>
            {s.name} · <span style={{ whiteSpace: "nowrap" }}>timed in {timedInLabel(s.startedAt)}</span>
          </li>
        ))}
        {more > 0 && <li>+{more} more</li>}
      </ul>
      <p style={{ margin: "8px 0 0" }}>
        Change the cutoff to <span style={{ whiteSpace: "nowrap" }}>{formatSectionCutoffDisplay(newCutoffHm)}</span> anyway?
      </p>
    </div>
  )
}
