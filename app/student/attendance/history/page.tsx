"use client"

// Attendance → History tab (Concern 1 Step 5). Lists all the student's
// sessions; moved here from the Profile page, which now shows only the latest 5.
// ?date=YYYY-MM-DD (from the dashboard calendar / time-out banner) jumps to and
// highlights that day (Step 6). ?flagged=1 (dashboard flag notice) lists only
// flagged sessions; the "Flagged only" toggle keeps it in the URL (Step 8b).

import { Suspense, useEffect, useState } from "react"
import { usePathname, useSearchParams } from "next/navigation"
import { Montserrat } from "next/font/google"
import StudentSidebar from "@/components/shared/ResponsiveStudentSidebar"
import LoadingPage from "@/components/shared/LoadingPage"
import AttendanceHeader from "@/components/student/AttendanceHeader"
import AttendanceHistoryCard from "@/components/student/AttendanceHistory"
import { getMyAttendanceHistory } from "@/lib/student/attendance-history-actions"
import type { AttendanceHistoryRow } from "@/lib/student/attendance-history-actions"
import { useStudent } from "@/app/student/StudentContext"
import { useIsMobile } from "@/app/student/scanner/_components/useIsMobile"
import { isDateKey } from "@/lib/student/rendered-calendar"

const montserrat = Montserrat({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-montserrat",
})

const LOAD_ERROR = "Failed to load attendance history. Please try again."

// useSearchParams needs a Suspense boundary for the build's static pass.
export default function AttendanceHistoryPage() {
  return (
    <Suspense fallback={<HistoryFallback />}>
      <AttendanceHistoryContent />
    </Suspense>
  )
}

function HistoryFallback() {
  const { isLeader } = useStudent()
  return <LoadingPage Sidebar={() => <StudentSidebar isLeader={isLeader} />} />
}

function AttendanceHistoryContent() {
  const { isMobile, isSmallMobile, isTablet } = useIsMobile()
  const { isLeader, isLoading: contextLoading, studentData } = useStudent()
  const searchParams = useSearchParams()
  const pathname = usePathname()
  const dateParam = searchParams.get("date")
  const highlightDate = isDateKey(dateParam) ? dateParam : null
  const flaggedOnly = searchParams.get("flagged") === "1"
  const setFlaggedOnly = (on: boolean) => {
    const next = new URLSearchParams(searchParams.toString())
    if (on) next.set("flagged", "1")
    else next.delete("flagged")
    const qs = next.toString()
    // The native history API (Next syncs useSearchParams with it) updates the URL
    // with no server round-trip; router.replace can be dropped while a server
    // action is still in flight.
    window.history.replaceState(null, "", qs ? `${pathname}?${qs}` : pathname)
  }
  const [rows, setRows] = useState<AttendanceHistoryRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    getMyAttendanceHistory()
      .then((res) => {
        if (cancelled) return
        if (res.ok) {
          setRows(res.data)
        } else {
          console.error("[AttendanceHistoryPage] failed to load attendance history", res.error)
          setError(res.error)
        }
      })
      .catch((err) => {
        if (cancelled) return
        console.error("[AttendanceHistoryPage] failed to load attendance history", err)
        setError(LOAD_ERROR)
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [])

  if (contextLoading) {
    return <LoadingPage Sidebar={() => <StudentSidebar isLeader={isLeader} />} />
  }

  const profile = {
    fullName: studentData?.fullName ?? "",
    sectionName: studentData?.sectionName ?? "",
    avatarUrl: studentData?.avatarUrl ?? null,
  }

  return (
    <>
      {/* Page shell: same padding as the Time in / out page's .qr-page / .qr-main. */}
      <style>{`
        .ah-page {
          min-height: 100vh;
          display: flex;
          background: #F0F0F0;
          font-family: 'Montserrat', sans-serif;
        }

        .ah-main {
          flex: 1;
          min-width: 0;
          width: 100%;
          max-width: 100%;
          transition: padding 0.3s ease;
        }

        /* Desktop: 1024px and above */
        @media (min-width: 1024px) {
          .ah-main { padding: 34px 40px 34px 130px; }
        }

        /* Tablet: 768px to 1023px */
        @media (min-width: 768px) and (max-width: 1023px) {
          .ah-main { padding: 28px 20px 28px 125px; }
        }

        /* Tall tablets (iPad) */
        @media (min-width: 768px) and (max-width: 1366px) and (min-height: 1024px) {
          .ah-main { padding: 34px 40px 34px 130px; }
        }

        /* Mobile: 767px and below (bottom padding clears the nav bar) */
        @media (max-width: 767px) {
          .ah-main { margin-left: 0; padding: 20px 16px 110px 16px; }
        }
      `}</style>

      <div className={`${montserrat.variable} ah-page`}>
        <StudentSidebar isLeader={isLeader} />

        <main className="ah-main">
          <AttendanceHeader active="history" profile={profile} />

          <AttendanceHistoryCard
            variant="full"
            rows={rows}
            loading={loading}
            error={error}
            isMobile={isMobile}
            isSmallMobile={isSmallMobile}
            isTablet={isTablet}
            highlightDate={highlightDate}
            classLabel={profile.sectionName}
            flaggedOnly={flaggedOnly}
            onFlaggedOnlyChange={setFlaggedOnly}
          />
        </main>
      </div>
    </>
  )
}
