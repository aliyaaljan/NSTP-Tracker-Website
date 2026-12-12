"use client"

// Shown on the Attendance page when the student's session was voided at the daily
// cutoff (Business Rule #1; Concern 2 Step 4). Same box as the green "You've timed
// out" banner, in maroon. Step 6 reuses it for the passive void.

import Link from "next/link"
import { IconClockX } from "@tabler/icons-react"
import { ATTENDANCE_HISTORY_HREF } from "@/components/student/AttendanceHistory"
import { voidedNotice } from "@/lib/attendance/cutoff"
import { restoreHref } from "@/lib/student/time-correction"
import { isDateKey } from "@/lib/student/rendered-calendar"
import { manilaYmd } from "@/lib/time/manila"

const MAROON = "#7B1113"
const FONT = "'Montserrat', 'Fallback Montserrat', sans-serif"
const link: React.CSSProperties = {
  color: MAROON,
  fontWeight: 700,
  textDecoration: "underline",
  textUnderlineOffset: 3,
  whiteSpace: "nowrap",
}

export default function VoidedAtCutoffNotice({
  sessionId,
  cutoffAt,
  isSmallMobile = false,
}: {
  sessionId: string
  cutoffAt: string
  isSmallMobile?: boolean
}) {
  const { title, body } = voidedNotice(cutoffAt)
  const day = manilaYmd(cutoffAt) // same Manila day the session started
  const historyHref = isDateKey(day) ? `${ATTENDANCE_HISTORY_HREF}?date=${day}` : ATTENDANCE_HISTORY_HREF

  return (
    <div
      role="status"
      style={{
        background: "#FDE8E8",
        color: MAROON,
        border: `2px solid ${MAROON}`,
        borderRadius: 14,
        padding: isSmallMobile ? "12px 14px" : "14px 20px",
        marginBottom: 20,
        fontFamily: FONT,
      }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
        <IconClockX
          size={isSmallMobile ? 18 : 20}
          stroke={2}
          style={{ flexShrink: 0, marginTop: 1 }}
          aria-hidden="true"
        />
        <div style={{ minWidth: 0 }}>
          <div style={{ fontWeight: 800, fontSize: isSmallMobile ? 14 : 16, lineHeight: 1.35 }}>{title}</div>
          <div style={{ fontWeight: 500, fontSize: isSmallMobile ? 12.5 : 13.5, marginTop: 4 }}>{body}</div>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: "6px 18px",
              marginTop: 10,
              fontSize: isSmallMobile ? 13 : 14,
            }}
          >
            <Link href={restoreHref(sessionId)} style={link}>
              Request hour adjustment →
            </Link>
            <Link href={historyHref} style={link}>
              View history →
            </Link>
          </div>
        </div>
      </div>
    </div>
  )
}
