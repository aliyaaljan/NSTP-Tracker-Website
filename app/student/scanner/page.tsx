"use client"

import { manilaDate, manilaToday } from "@/lib/time/manila"
import { useState, useEffect, useMemo, useRef } from "react"
import { usePathname } from "next/navigation"
import Sidebar from "@/components/shared/ResponsiveStudentSidebar"
import { QrScanner } from "@/components/shared/QrScanner"
import { fetchLeaderScanHistory } from "@/lib/student/leader/scanner-fetch"
import {
  type RosterEntry,
  type ScanRecord,
  groupByMonth,
  groupByDate,
  filterScansByMonthAndWeek,
  notScannedNames,
  scanStats,
} from "@/lib/student/leader/scan-history"
import { getStudentDashboard } from "@/lib/student/dashboard-actions"
import { getInitials } from "@/lib/student/dashboard-view"
import LoadingPage from "@/components/shared/LoadingPage"
import { useStudent } from "@/app/student/StudentContext"

import { montserrat, C, COLLAPSED_W, RAIL_MARGIN } from "./_components/theme"
import { useIsMobile } from "./_components/useIsMobile"
import { PageHeader } from "./_components/PageHeader"
import { StatsCards } from "./_components/StatsCards"
import { QRCard } from "./_components/QRCard"
import { WeekFilter } from "./_components/WeekFilter"
import { ScanLogPanel } from "./_components/ScanLogPanel"
import { createClient } from "@/lib/client"

export default function LeaderScannerPage() {
  const { isMobile, isSmallMobile, isTablet } = useIsMobile()
  const { isLeader, isLoading: contextLoading } = useStudent()
  const pathname = usePathname()

  const [scannerOpen, setScannerOpen] = useState(false)
  const [selectedWeek, setSelectedWeek] = useState<string>(() => {
    return `week-${Math.ceil(manilaToday().getDate() / 7)}`
  })
  const [selectedMonth, setSelectedMonth] = useState<string>(() => {
    return manilaDate(new Date(), "en-US", {
      month: "long",
      year: "numeric",
    })
  })
  const [shouldAutoSelect, setShouldAutoSelect] = useState(true)
  const [scans, setScans] = useState<ScanRecord[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [classRoster, setClassRoster] = useState<RosterEntry[]>([])
  // The leader's own enrollment, so they're left out of Not Scanned.
  const [myEnrollmentId, setMyEnrollmentId] = useState<string | null>(null)
  const [statusFilter, setStatusFilter] = useState<
    "present" | "not-scanned" | null
  >(null)
  const [loading, setLoading] = useState(true)
  const [resetKey, setResetKey] = useState(0)

  const [profile, setProfile] = useState<{
    name: string
    initials: string
    section: string
    avatarUrl: string | null
  } | null>(null)

  useEffect(() => {
    // reset back to "Today" when navigating back to page
    const today = manilaToday()
    setSelectedWeek(`week-${Math.ceil(today.getDate() / 7)}`)
    setSelectedMonth(
      manilaDate(new Date(), "en-US", { month: "long", year: "numeric" })
    )
    setStatusFilter(null)
    setResetKey((prev) => prev + 1)
  }, [pathname])

  useEffect(() => {
    let cancelled = false
    getStudentDashboard().then((res) => {
      if (cancelled || !res.ok) return
      setProfile({
        name: res.data.fullName,
        initials: getInitials(res.data.fullName),
        section: res.data.sectionName ?? "",
        avatarUrl: res.data.avatarUrl ?? null,
      })
      setMyEnrollmentId(res.data.enrollmentId ?? null)
      setLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const loadSeq = useRef(0)

  const loadDatabaseScans = async () => {
    const seq = ++loadSeq.current
    setIsLoading(true)

    // scan history for the log
    const dbScans = await fetchLeaderScanHistory()

    // the leader's class roster (enrollment id + name)
    const supabase = createClient()
    const { data: rosterData } = await supabase.rpc("get_leader_section_dashboard")

    if (seq !== loadSeq.current) return // a newer load is running; keep its result

    setScans(dbScans)
    const row = rosterData?.[0]
    setClassRoster(
      ((row?.students as any[]) ?? [])
        .map((s: any) => ({ enrollmentId: String(s.enrollment_id ?? ""), name: String(s.name ?? "") }))
        .filter((s) => s.name)
    )
    setIsLoading(false)
  }

  useEffect(() => {
    loadDatabaseScans()
  }, [])

  // Peers time out on their own phones. Reload when the leader comes back to
  // this page (tab switch, phone unlock) so those rows move from In progress
  // to Present without a manual reload.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") loadDatabaseScans()
    }
    document.addEventListener("visibilitychange", onVisible)
    return () => document.removeEventListener("visibilitychange", onVisible)
  }, [])

  /*
  useEffect(() => {
    if (shouldAutoSelect && !selectedMonth && scans.length > 0) {
      const months = Array.from(
        new Set(
          scans
            .map((scan) => new Date(scan.date))
            .filter((date) => !Number.isNaN(date.getTime()))
            .map((date) =>
              date.toLocaleDateString("en-US", {
                month: "long",
                year: "numeric",
              })
            )
        )
      ).sort((a, b) => {
        const dateA = new Date(a)
        const dateB = new Date(b)
        return dateB.getTime() - dateA.getTime()
      })

      if (months.length > 0) {
        setSelectedMonth(months[0])
        setShouldAutoSelect(false)
      }
    }
  }, [scans, selectedMonth, shouldAutoSelect])
*/
  // Handle General All
  const handleGeneralAllClick = () => {
    setSelectedMonth("")
    setSelectedWeek("all")
    setShouldAutoSelect(false)
    setStatusFilter(null)
  }

  // Handle month selection
  const handleSetSelectedMonth = (month: string) => {
    setSelectedMonth(month)
    if (month) {
      setShouldAutoSelect(false)
    }
  }

  // Card click filter
  const handleCardClick = (filterType: "present" | "not-scanned") => {
    if (statusFilter === filterType) {
      setStatusFilter(null)
    } else {
      setStatusFilter(filterType)
    }
  }

  // Responsive padding calculation
  const getResponsivePadding = () => {
    if (isSmallMobile) {
      return {
        paddingLeft: "12px",
        paddingRight: "12px",
        paddingTop: "12px",
        paddingBottom: "90px",
      }
    }
    if (isMobile) {
      return {
        paddingLeft: "16px",
        paddingRight: "16px",
        paddingTop: "16px",
        paddingBottom: "100px",
      }
    }
    if (isTablet) {
      const tabletRailWidth = Math.max(
        70,
        COLLAPSED_W * (window.innerWidth / 768)
      )
      return {
        paddingLeft: `${tabletRailWidth + RAIL_MARGIN * 2 + 12}px`,
        paddingRight: "24px",
        paddingTop: "24px",
        paddingBottom: "24px",
      }
    }
    return {
      paddingLeft: `${COLLAPSED_W + RAIL_MARGIN * 2 + 16}px`,
      paddingRight: "32px",
      paddingTop: "28px",
      paddingBottom: "28px",
    }
  }

  const responsivePadding = getResponsivePadding()

  // ==========================================
  // METRICS & FILTERING
  // ==========================================

  const baseFilteredScans = filterScansByMonthAndWeek(
    scans,
    selectedMonth,
    selectedWeek
  )

  // Present / Avg Hours count finished sessions only (the Present badge);
  // In progress and Voided scans are listed but never counted.
  const totalScans = baseFilteredScans.length
  const { presentCount, averageHours } = scanStats(baseFilteredScans)

  // Roster students not scanned in this period, minus the leader.
  const notScannedList = notScannedNames(classRoster, baseFilteredScans, myEnrollmentId)
  const notScannedCount = notScannedList.length

  let filteredScans = baseFilteredScans
  if (statusFilter) {
    filteredScans = filteredScans.filter((scan) => {
      if (statusFilter === "present") return scan.status === "Present"
      if (statusFilter === "not-scanned") return false // handled entirely by passing notScannedNames to the Panel
      return true
    })
  }

  const groupedByMonthData =
    selectedWeek === "all" ? groupByMonth(filteredScans) : null
  const groupedByDateData =
    selectedWeek !== "all" ? groupByDate(filteredScans) : null

  const months = useMemo(() => {
    if (!scans || scans.length === 0) return []
    const uniqueMonthStrings = Array.from(
      new Set(
        scans
          .map((scan) => new Date(scan.date))
          .filter((date) => !Number.isNaN(date.getTime()))
          .map((date) =>
            // scan.date is a Manila "YYYY-MM-DD"
            manilaDate(date, "en-US", {
              month: "long",
              year: "numeric",
            })
          )
      )
    )
    return uniqueMonthStrings.sort((a, b) => {
      const dateA = new Date(a)
      const dateB = new Date(b)
      return dateB.getTime() - dateA.getTime()
    })
  }, [scans])

  if (loading || contextLoading) {
    return <LoadingPage Sidebar={() => <Sidebar isLeader={isLeader} />} />
  }

  return (
    <div
      className={montserrat.variable}
      style={{
        fontFamily: "'Montserrat', sans-serif",
        background: C.pageBg,
        minHeight: "100vh",
        display: "flex",
        position: "relative",
      }}
    >
      <Sidebar isLeader={isLeader} />
      <main
        style={{
          flex: 1,
          paddingLeft: responsivePadding.paddingLeft,
          paddingRight: responsivePadding.paddingRight,
          paddingTop: responsivePadding.paddingTop,
          paddingBottom: responsivePadding.paddingBottom,
          display: "flex",
          flexDirection: "column",
          gap: isSmallMobile ? "10px" : isMobile ? "12px" : "24px",
          minWidth: 0,
          width: "100%",
          maxWidth: "100%",
          transition: "padding 0.3s ease",
          marginTop: isMobile ? "60px" : 0,
        }}
      >
        <PageHeader isMobile={isMobile} profile={profile ?? undefined} />

        <StatsCards
          isMobile={isMobile}
          totalScans={totalScans}
          presentCount={presentCount}
          averageHours={averageHours}
          notScannedCount={notScannedCount}
          selectedMonth={selectedMonth}
          selectedWeek={selectedWeek}
          onCardClick={handleCardClick}
          activeFilter={statusFilter}
        />

        <QRCard
          isMobile={isMobile}
          onOpenScanner={() => setScannerOpen(true)}
        />

        <WeekFilter
          key={resetKey}
          isMobile={isMobile}
          selectedWeek={selectedWeek}
          onSelectWeek={setSelectedWeek}
          months={months}
          selectedMonth={selectedMonth}
          setSelectedMonth={handleSetSelectedMonth}
          onGeneralAllClick={handleGeneralAllClick}
        />

        <ScanLogPanel
          isMobile={isMobile}
          scans={filteredScans}
          groupedByMonth={groupedByMonthData}
          groupedByDate={groupedByDateData}
          selectedWeek={selectedWeek}
          notScannedNames={
            statusFilter === "not-scanned" ? notScannedList : []
          }
        />

        {scannerOpen && (
          <QrScanner
            onClose={() => {
              setScannerOpen(false)
              loadDatabaseScans()
            }}
            onScanSuccess={() => {
              loadDatabaseScans()
            }}
          />
        )}
      </main>
    </div>
  )
}
