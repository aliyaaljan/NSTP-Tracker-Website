"use client"

// Admin → Student List → a student → "View sessions" (Concern 1, Step 13).
// Read-only: the facilitator's Daily Time Record and Session details (the same
// shared components) without Add Session, Edit session, Clear flags (plan
// Decision 8) or request links (the admin Requests page has no deep link). It
// takes the student pop-up's place; closing it brings that pop-up back
// (StudentListClient). Mount it keyed by enrollment, so each student starts fresh.

import { useEffect, useState } from "react"
import { NstpModal } from "@/components/shared/Modal"
import DailyTimeRecord from "@/components/shared/attendance/DailyTimeRecord"
import StaffSessionDetails from "@/components/shared/attendance/StaffSessionDetails"
import { LINK_STYLE } from "@/components/shared/attendance/SessionDetailParts"
import { DTR_WIDTHS, dtrSize } from "@/lib/attendance/dtr-layout"
import type { StaffSession } from "@/lib/attendance/staff-session"
import { getStudentSessionsForAdmin } from "@/lib/admin/student-sessions-actions"
import type { StudentListRow } from "@/lib/admin/student-list"

const LOAD_ERROR = "Couldn't load this student's sessions."

type Load =
  | { state: "loading" }
  | { state: "error"; error: string }
  | { state: "ready"; sessions: StaffSession[] }

/** Phone width, as the student pages' useIsMobile (< 768 px): a shorter map. */
function useIsPhone(): boolean {
  const [phone, setPhone] = useState(false)
  useEffect(() => {
    const check = () => setPhone(window.innerWidth < 768)
    check()
    window.addEventListener("resize", check)
    return () => window.removeEventListener("resize", check)
  }, [])
  return phone
}

export default function StudentSessionsModal({
  student,
  initials,
  onClose,
}: {
  student: StudentListRow
  initials?: string
  onClose: () => void
}) {
  const [load, setLoad] = useState<Load>({ state: "loading" })
  const [attempt, setAttempt] = useState(0) // "Try again" bumps it
  const [detailsId, setDetailsId] = useState<string | null>(null)
  const isPhone = useIsPhone()

  useEffect(() => {
    let cancelled = false
    setLoad({ state: "loading" })
    getStudentSessionsForAdmin(student.enrollmentId).then(
      (res) => {
        if (cancelled) return
        setLoad(res.ok ? { state: "ready", sessions: res.sessions } : { state: "error", error: res.error })
      },
      () => {
        if (!cancelled) setLoad({ state: "error", error: LOAD_ERROR })
      }
    )
    return () => {
      cancelled = true
    }
  }, [student.enrollmentId, attempt])

  const sessions = load.state === "ready" ? load.sessions : []
  const details = sessions.find((s) => s.id === detailsId) ?? null
  // The facilitator's Daily Time Record column widths, so rows wrap the same way.
  const width = DTR_WIDTHS[dtrSize(sessions)].right ?? 520

  const notice =
    load.state === "loading" ? (
      "Loading sessions…"
    ) : load.state === "error" ? (
      <span role="alert">
        <span style={{ color: "#B91C1C" }}>{load.error}</span>{" "}
        <button
          type="button"
          onClick={() => setAttempt((n) => n + 1)}
          style={{ ...LINK_STYLE, background: "none", border: "none", padding: 0, cursor: "pointer" }}
        >
          Try again
        </button>
      </span>
    ) : undefined

  return (
    <>
      <NstpModal
        open
        // Escape reaches every open pop-up: while Session details is on top,
        // only it closes.
        onClose={details ? () => {} : onClose}
        title={student.fullName}
        subtitle={student.classLabel}
        initials={initials}
        avatarUrl={student.avatarUrl}
        width={width}
      >
        <DailyTimeRecord sessions={sessions} onOpenDetails={setDetailsId} notice={notice} />
      </NstpModal>

      {/* Last, so it stacks above the Daily Time Record. Read-only: no
          onEditSession / onOpenRequest / onClearFlags. */}
      <StaffSessionDetails
        open={!!details}
        onClose={() => setDetailsId(null)}
        session={details}
        studentName={student.fullName}
        isMobile={isPhone}
      />
    </>
  )
}
