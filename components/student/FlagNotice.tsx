"use client"

// Dashboard notice (Concern 1, Step 8b): how many flagged sessions still need the
// student's explanation, linking to History filtered to flagged sessions.
// Hidden when there are none.

import Link from "next/link"
import { IconFlag } from "@tabler/icons-react"
import { ATTENDANCE_HISTORY_HREF } from "@/components/student/AttendanceHistory"
import { FLAG_TONES } from "@/lib/attendance/flag-tones"

export default function FlagNotice({ count, isMobile }: { count: number; isMobile: boolean }) {
  if (count <= 0) return null
  const text =
    count === 1
      ? "1 flagged session needs your explanation"
      : `${count} flagged sessions need your explanation`
  return (
    <div
      role="status"
      style={{
        display: "flex",
        alignItems: "center",
        flexWrap: "wrap",
        gap: "6px 12px",
        background: FLAG_TONES.flagged.bg,
        border: `1px solid ${FLAG_TONES.flagged.border}`,
        borderRadius: 15,
        padding: isMobile ? "12px 16px" : "14px 22px",
        color: FLAG_TONES.flagged.text,
        fontFamily: "'Montserrat', sans-serif",
        flexShrink: 0,
      }}
    >
      <IconFlag size={18} stroke={2.2} color={FLAG_TONES.flagged.icon} style={{ flexShrink: 0 }} aria-hidden="true" />
      <span style={{ fontSize: isMobile ? 13 : 14, fontWeight: 700, flex: "1 1 200px", minWidth: 0 }}>
        {text}
      </span>
      <Link
        href={`${ATTENDANCE_HISTORY_HREF}?flagged=1`}
        style={{
          fontSize: isMobile ? 12.5 : 13,
          fontWeight: 700,
          color: "#7B1D1D",
          textDecoration: "none",
          whiteSpace: "nowrap",
          marginLeft: "auto",
        }}
      >
        Review →
      </Link>
    </div>
  )
}
