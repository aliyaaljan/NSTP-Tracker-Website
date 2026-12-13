"use client"

import { useState, useEffect, useRef, useCallback } from "react"
import Link from "next/link"
import { Montserrat } from "next/font/google"
import { QRCodeSVG } from "qrcode.react"
import StudentSidebar from "@/components/shared/ResponsiveStudentSidebar"
import AttendanceHeader from "@/components/student/AttendanceHeader"
import { ATTENDANCE_HISTORY_HREF } from "@/components/student/AttendanceHistory"
import AttendanceSessionCard from "@/components/shared/AttendanceSessionCard"
import { FlagHeadsUp } from "@/components/shared/attendance/SessionFlags"
import type { StudentFlag } from "@/lib/attendance/flag-reasons"
import { generateQrToken, getMyOpenSession, recordStudentTimeOut, recordLeaderTimeIn, recordLeaderTimeOut } from "@/lib/attendance/qr-actions"
import type { QrDisplayInfo, VoidedToday } from "@/lib/attendance/qr-actions"
import { callWithLocation, captureGeo, geoErrorMessage } from "@/lib/attendance/geo-client"
import { CLOSED_TITLE, closedDetail, cutoffRecheckDelay, isPastCutoffToday, timeOutBeforeText } from "@/lib/attendance/cutoff"
import VoidedAtCutoffNotice from "@/components/student/VoidedAtCutoffNotice"
import { subscribeToAttendanceSignal } from "@/lib/attendance/realtime"
import { playSuccessSound, primeAudio } from "@/lib/attendance/sounds"
import { getStudentDashboard } from "@/lib/student/dashboard-actions"
import { manilaClock, manilaDate, manilaDateKey, manilaDateTime, manilaTime } from "@/lib/time/manila"
import { isDateKey } from "@/lib/student/rendered-calendar"
import {
  KpiStatCard,
  KpiStatCardGrid,
  ChartStyles,
} from "@/components/shared/ChartModule"
import { ADMIN_COLORS as COLORS } from "@/lib/admin-theme"
import { IconCalendar, IconClock, IconClockX } from "@tabler/icons-react"
import { createClient } from "@/lib/client"
import LoadingPage from "@/components/shared/LoadingPage"
import { useStudent } from "@/app/student/StudentContext"

const montserrat = Montserrat({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-montserrat",
})

const C = {
  maroon: "#7B1113",
  pageBg: "#F0F0F0",
  cardShadow: "0 3px 10px rgba(0,0,0,0.15)",
  qrBg: "#C8D6D0",
  green: '#14492E',
  greenBg: '#E8F5EF',
  cardBg: "#FFFFFF",
  border: "#EDE9E6",
  textDark: "#1A1A1A",
  textGray: "#8A8580",
}

const COLLAPSED_W = 88
// One retry after a failed status check while online; offline waits for "online".
const STATUS_RETRY_MS = 5_000
const RAIL_MARGIN = 16

function useIsMobile() {
  const [isMobile, setIsMobile] = useState(false)
  const [isSmallMobile, setIsSmallMobile] = useState(false)
  const [isTablet, setIsTablet] = useState(false)
  const [isIPad, setIsIPad] = useState(false)
  
  useEffect(() => {
    const handleResize = () => {
      const width = window.innerWidth
      const isIPadPro = width >= 1024 && width <= 1366 && window.innerHeight >= 1366
      const isIPadMini = width >= 768 && width <= 1024 && window.innerHeight >= 1024
      setIsIPad(isIPadPro || isIPadMini)
      setIsMobile(width < 768)
      setIsTablet(width >= 768 && width < 1024)
      setIsSmallMobile(width < 480)
    }
    handleResize()
    window.addEventListener("resize", handleResize)
    return () => window.removeEventListener("resize", handleResize)
  }, [])
  
  return { isMobile, isSmallMobile, isTablet, isIPad }
}

export default function QRGenerationPage() {
  const { isMobile, isSmallMobile, isTablet, isIPad } = useIsMobile()
  const [isStudentLeader, setIsStudentLeader] = useState(false)
  const [generated, setGenerated] = useState(false)
  const [token, setToken] = useState<string | null>(null)
  const [display, setDisplay] = useState<QrDisplayInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [qrHidden, setQrHidden] = useState(false)
  const [locationDenied, setLocationDenied] = useState(false)
  const [loadingPhase, setLoadingPhase] = useState<
    "locating" | "generating" | null
  >(null)
  const [profile, setProfile] = useState<{
    fullName: string
    sectionName: string
    avatarUrl: string | null
  }>({
    fullName: "",
    sectionName: "",
    avatarUrl: null,
  })

  const [hasOpenSession, setHasOpenSession] = useState(false)
  const [sessionStartedAt, setSessionStartedAt] = useState<string | null>(null)
  // The open session's flags (Concern 1 Step 8b heads-up above the session card).
  const [openSessionId, setOpenSessionId] = useState<string | null>(null)
  const [openFlags, setOpenFlags] = useState<StudentFlag[]>([])
  const [justTimedIn, setJustTimedIn] = useState(false)
  // Time-out confirmation (Concern 1 Step 6): stays until a new session starts
  // or the student leaves the page. dateKey = the session's start date, so the
  // banner's link highlights that session in History. sessionId + flags: the
  // heads-up under the banner when the closed session is flagged (Step 8b).
  const [justTimedOut, setJustTimedOut] = useState<{
    at: string
    dateKey: string | null
    sessionId: string | null
    flags: StudentFlag[]
  } | null>(null)
  // Daily cutoff (Business Rule #1; Concern 2 Step 4), judged on the server's clock.
  const [cutoff, setCutoff] = useState<string | null>(null) // today's class cutoff "HH:MM"
  const [clockOffset, setClockOffset] = useState(0) // server − device clock, ms
  const [sessionCutoffAt, setSessionCutoffAt] = useState<string | null>(null)
  // Today's session the system voided at the cutoff (not named voidedNotice: that's the wording helper).
  const [voidNotice, setVoidNotice] = useState<VoidedToday | null>(null)
  const [qrErrorClosed, setQrErrorClosed] = useState(false) // the server said past_cutoff
  const closedRef = useRef(false)
  const [timeoutPending, setTimeoutPending] = useState(false)
  const [timeoutFeedback, setTimeoutFeedback] = useState<string | undefined>(undefined)
  const [currentTime, setCurrentTime] = useState(new Date())
  const [loading, setLoading] = useState(true)
  const { isLeader: contextIsLeader, isLoading: contextLoading } = useStudent()

  const generatingRef = useRef(false)
  const displayRef = useRef<QrDisplayInfo | null>(null)
  const prevOpenRef = useRef(false)
  const initialLoadedRef = useRef(false)
  const timedInTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const loadSeqRef = useRef(0)
  const statusRetryRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const loadStatusRef = useRef<() => Promise<void>>(async () => {})

  useEffect(() => {
    displayRef.current = display
  }, [display])

  useEffect(() => {
    let cancelled = false

    const loadUserData = async () => {
      const res = await getStudentDashboard()
      if (cancelled || !res.ok) return

      setProfile({
        fullName: res.data.fullName,
        sectionName: res.data.sectionName ?? "",
        avatarUrl: res.data.avatarUrl ?? null,
      })

      // Check if leader
      const supabase = createClient()
      const { data: userData } = await supabase
        .from('enrollment')
        .select('is_student_leader')
        .eq('enrollment_id', res.data.enrollmentId)
        .single()

      if (userData) {
        setIsStudentLeader(userData.is_student_leader)
      }
      setLoading(false)
    }

    loadUserData()

    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    const interval = setInterval(() => {
      setCurrentTime(new Date())
    }, 1000)
    return () => clearInterval(interval)
  }, [])

  const loadSessionStatus = useCallback(async () => {
    const seq = ++loadSeqRef.current
    const retryLater = () => {
      // Offline: the "online" listener re-checks. Online: one retry 5 s later (a server hiccup).
      if (statusRetryRef.current || (typeof navigator !== "undefined" && !navigator.onLine)) return
      statusRetryRef.current = setTimeout(() => {
        statusRetryRef.current = null
        void loadStatusRef.current()
      }, STATUS_RETRY_MS)
    }

    let res: Awaited<ReturnType<typeof getMyOpenSession>>
    try {
      res = await getMyOpenSession()
    } catch (e) {
      console.warn("[attendance] status check failed", e)
      if (seq === loadSeqRef.current) retryLater()
      return
    }
    if (seq !== loadSeqRef.current) return

    if (!res.ok) {
      initialLoadedRef.current = true
      retryLater()
      return
    }
    const nowOpen = !!res.session
    setCutoff(res.cutoff)
    setClockOffset(Date.parse(res.serverNow) - Date.now())
    setSessionCutoffAt(res.session?.cutoffAt ?? null)
    setQrErrorClosed(false) // a fresh cutoff is the truth, not an earlier refusal

    if (initialLoadedRef.current && nowOpen && !prevOpenRef.current) {
      setVoidNotice(null)
      setJustTimedOut(null)
      setJustTimedIn(true)
      playSuccessSound()
      if (timedInTimerRef.current) clearTimeout(timedInTimerRef.current)
      timedInTimerRef.current = setTimeout(() => setJustTimedIn(false), 5000)
    }

    setVoidNotice(nowOpen ? null : res.voidedToday)
    prevOpenRef.current = nowOpen
    setHasOpenSession(nowOpen)
    setSessionStartedAt(res.session?.startedAt ?? null)
    setOpenSessionId(res.session?.sessionId ?? null)
    setOpenFlags(res.session?.flags ?? [])
    initialLoadedRef.current = true
  }, [])
  loadStatusRef.current = loadSessionStatus

  useEffect(() => {
    loadSessionStatus()
  }, [loadSessionStatus])

  useEffect(() => {
    const prime = () => primeAudio()
    window.addEventListener("pointerdown", prime, { once: true })
    window.addEventListener("keydown", prime, { once: true })
    return () => {
      window.removeEventListener("pointerdown", prime)
      window.removeEventListener("keydown", prime)
    }
  }, [])

  useEffect(() => {
    // One private channel: session_changed + cutoff_changed, plus a re-read after every (re)join.
    const unsubscribe = subscribeToAttendanceSignal(() => loadSessionStatus())
    const reconcile = () => {
      if (!document.hidden) loadSessionStatus()
    }
    window.addEventListener("focus", reconcile)
    window.addEventListener("online", reconcile) // back from offline: missed signals are never replayed
    document.addEventListener("visibilitychange", reconcile)
    return () => {
      unsubscribe()
      window.removeEventListener("focus", reconcile)
      window.removeEventListener("online", reconcile)
      document.removeEventListener("visibilitychange", reconcile)
      if (timedInTimerRef.current) clearTimeout(timedInTimerRef.current)
      if (statusRetryRef.current) clearTimeout(statusRetryRef.current)
      statusRetryRef.current = null
    }
  }, [loadSessionStatus])

  // Re-check at the open session's cutoff, without relying on Realtime:
  // getMyOpenSession voids an overdue session itself.
  useEffect(() => {
    if (!hasOpenSession || !sessionCutoffAt) return
    const id = setTimeout(
      () => loadSessionStatus(),
      cutoffRecheckDelay(sessionCutoffAt, Date.now() + clockOffset)
    )
    return () => clearTimeout(id)
  }, [hasOpenSession, sessionCutoffAt, clockOffset, loadSessionStatus])

  useEffect(() => {
    if (typeof navigator !== "undefined" && navigator.permissions) {
      navigator.permissions
        .query({ name: "geolocation" })
        .then((status) => {
          setLocationDenied(status.state === "denied")
          status.addEventListener("change", () => {
            setLocationDenied(status.state === "denied")
          })
        })
        .catch(() => { })
    }
  }, [])

  useEffect(() => {
    function onVisChange() {
      setQrHidden(document.hidden)
    }
    function onBlur() {
      setQrHidden(true)
    }
    function onFocus() {
      setQrHidden(false)
    }
    function onKeyDown(e: KeyboardEvent) {
      if (
        e.key === "PrintScreen" ||
        (e.key === "s" && (e.ctrlKey || e.metaKey) && e.shiftKey)
      ) {
        setQrHidden(true)
        navigator.clipboard?.writeText("")?.catch(() => { })
        setTimeout(() => setQrHidden(false), 800)
      }
    }

    document.addEventListener("visibilitychange", onVisChange)
    window.addEventListener("blur", onBlur)
    window.addEventListener("focus", onFocus)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("visibilitychange", onVisChange)
      window.removeEventListener("blur", onBlur)
      window.removeEventListener("focus", onFocus)
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [])

  const runGenerate = useCallback(async (opts?: { silent?: boolean }) => {
    if (generatingRef.current) return
    generatingRef.current = true
    setQrErrorClosed(false)
    if (!opts?.silent) setLoadingPhase("locating")
    try {
      const result = await captureGeo()
      if (!result.ok) {
        setError(geoErrorMessage(result.reason))
        setToken(null)
        setDisplay(null)
        setGenerated(true)
        return
      }

      if (!opts?.silent) setLoadingPhase("generating")
      const res = await generateQrToken(result.geo)
      if (!res.ok) {
        if (res.code === "past_cutoff") {
          setQrErrorClosed(true)
          loadSessionStatus() // resync the cutoff and server clock
        }
        setError(res.error)
        setToken(null)
        setDisplay(null)
        setGenerated(true)
        return
      }
      setError(null)
      setToken(res.token)
      setDisplay(res.display)
      setGenerated(true)
      setNow(Date.now())
    } catch (e) {
      console.error("[QR] generate failed", e)
      setError("Couldn't generate QR. Please try again.")
      setToken(null)
      setDisplay(null)
      setGenerated(true)
    } finally {
      generatingRef.current = false
      setLoadingPhase(null)
    }
  }, [loadSessionStatus])

  // Auto-refresh
  useEffect(() => {
    if (!generated) return
    const PREFETCH_MS = 5000
    const id = setInterval(() => {
      setNow(Date.now())
      if (closedRef.current) return // past the cutoff: a new QR would be refused
      const d = displayRef.current
      if (
        d &&
        new Date(d.expiresAt).getTime() - Date.now() <= PREFETCH_MS &&
        !generatingRef.current
      ) {
        runGenerate({ silent: true })
      }
    }, 1000)
    return () => clearInterval(id)
  }, [generated, runGenerate])

  const showTimedOut = (
    at: string | undefined,
    startedAt: string | null,
    sessionId: string | null,
    flags: StudentFlag[]
  ) => {
    const key = startedAt ? manilaDateKey(startedAt) : null
    setJustTimedOut({
      at: at ?? new Date().toISOString(),
      dateKey: isDateKey(key) ? key : null,
      sessionId,
      flags,
    })
    setOpenSessionId(null)
    setOpenFlags([])
    setVoidNotice(null)
    setJustTimedIn(false)
    if (timedInTimerRef.current) clearTimeout(timedInTimerRef.current)
  }

  // A late time-out: the server voided the session instead (Business Rule #1).
  const showVoided = (sessionId: string, cutoffAt: string) => {
    loadSeqRef.current++
    prevOpenRef.current = false
    setHasOpenSession(false)
    setSessionStartedAt(null)
    setSessionCutoffAt(null)
    setOpenSessionId(null)
    setOpenFlags([])
    setJustTimedIn(false)
    setJustTimedOut(null)
    setTimeoutFeedback(undefined)
    if (timedInTimerRef.current) clearTimeout(timedInTimerRef.current)
    setVoidNotice({ sessionId, cutoffAt, requestPending: false })
  }

  // Derived from the once-a-second clock, corrected to the server's.
  const serverNow = new Date(currentTime.getTime() + clockOffset)
  const closedNow = !hasOpenSession && isPastCutoffToday(cutoff, serverNow)
  const sessionOverdue =
    hasOpenSession && !!sessionCutoffAt && serverNow.getTime() > Date.parse(sessionCutoffAt)

  // The QR box is closed when today's cutoff has passed (server clock) or the server
  // just refused a QR. Closing or reopening starts clean: no QR on screen after the
  // cutoff, and the Generate button (not a stale error) once attendance reopens.
  const qrClosed = closedNow || qrErrorClosed
  useEffect(() => {
    closedRef.current = qrClosed
    setGenerated(false)
    setToken(null)
    setDisplay(null)
    setError(null)
  }, [qrClosed])

  const handleTimeOut = async () => {
    if (timeoutPending) return
    const startedAt = sessionStartedAt
    setTimeoutPending(true)
    setTimeoutFeedback(undefined)
    try {
      // Location is mandatory before the cutoff (Concern 1); after it, the
      // server voids without it (Concern 2 Step 4).
      const res = await callWithLocation(sessionOverdue, recordStudentTimeOut)
      if (res.ok) {
        loadSeqRef.current++
        prevOpenRef.current = false
        setHasOpenSession(false)
        setSessionStartedAt(null)
        setTimeoutFeedback(undefined)
        showTimedOut(res.result?.effective_at, startedAt, res.result?.session_id ?? null, res.flags ?? [])
      } else if (res.code === "voided") {
        showVoided(res.sessionId, res.cutoffAt)
      } else {
        setTimeoutFeedback(res.error)
      }
    } finally {
      setTimeoutPending(false)
    }
  }

  // Leader toggle
  const handleLeaderToggle = async () => {
    if (timeoutPending) return
    if (!hasOpenSession && closedNow) return // the button is disabled; belt and braces
    const startedAt = sessionStartedAt
    setTimeoutPending(true)
    setTimeoutFeedback(undefined)
    try {
      if (!hasOpenSession) {
        const res = await callWithLocation(false, recordLeaderTimeIn)
        if (res.ok) {
          setVoidNotice(null)
          setJustTimedOut(null)
          setHasOpenSession(true)
          setOpenSessionId(res.result?.session_id ?? null)
          setOpenFlags(res.flags ?? [])
          setTimeoutFeedback(undefined)
          loadSessionStatus()
        } else {
          setTimeoutFeedback(res.error)
          if (res.code === "past_cutoff") loadSessionStatus()
        }
      } else {
        const res = await callWithLocation(sessionOverdue, recordLeaderTimeOut)
        if (res.ok) {
          setHasOpenSession(false)
          setTimeoutFeedback(undefined)
          showTimedOut(res.result?.effective_at, startedAt, res.result?.session_id ?? null, res.flags ?? [])
          loadSessionStatus()
        } else if (res.code === "voided") {
          showVoided(res.sessionId, res.cutoffAt)
          loadSessionStatus()
        } else {
          setTimeoutFeedback(res.error)
        }
      }
    } finally {
      setTimeoutPending(false)
    }
  }

  const timeLabel = display
    ? manilaDateTime(display.generatedAt, "en-PH", {
      dateStyle: "medium",
      timeStyle: "short",
    })
    : ""

  const locationLabel = display
    ? `${display.latitude.toFixed(5)}, ${display.longitude.toFixed(5)}`
    : ""

  const remainingMs = display
    ? Math.max(0, new Date(display.expiresAt).getTime() - now)
    : 0
  const remainingSec = Math.ceil(remainingMs / 1000)
  const pct = display
    ? Math.max(0, Math.min(100, (remainingMs / 60000) * 100))
    : 0

  const sessionHelperText = hasOpenSession && sessionStartedAt
    ? sessionCutoffAt
      ? `since ${manilaClock(sessionStartedAt)} · ${timeOutBeforeText(sessionCutoffAt)}`
      : `since ${manilaClock(sessionStartedAt)}`
    : !hasOpenSession
      ? isStudentLeader
        ? "Time in to start your attendance session"
        : "Your leader scans your QR to time you in."
      : undefined

  const formatDate = (date: Date) => {
    return manilaDate(date, 'en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    })
  }

  const formatTime = (date: Date) => {
    return manilaTime(date, 'en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    })
  }

  const info = [
    {
      id: 'date',
      label: 'Date',
      value: formatDate(currentTime),
      icon: 'ti-calendar',
      color: {
        bg: "#C8D8C0",
        text: "#2D5C3A",
        border: "#8AAE8A",
        icon: "#3A7A4A",
      },
    },
    {
      id: 'time',
      label: 'Time',
      value: formatTime(currentTime),
      icon: 'ti-clock',
      color: {
        bg: "#F5E6C0",
        text: "#8B5E1A",
        border: "#D4A840",
        icon: "#C8882A",
      },
    },
  ]

  // Responsive padding calculation
  const getResponsivePadding = () => {
    if (isSmallMobile) {
      return {
        paddingLeft: '16px',
        paddingRight: '16px',
        paddingTop: '20px',
        paddingBottom: '110px',
      }
    }
    if (isMobile) {
      return {
        paddingLeft: '16px',
        paddingRight: '16px',
        paddingTop: '20px',
        paddingBottom: '110px',
      }
    }
    if (isTablet || isIPad) {
      const tabletRailWidth = Math.max(70, COLLAPSED_W * (window.innerWidth / 768))
      return {
        paddingLeft: `${tabletRailWidth + RAIL_MARGIN * 2}px`,
        paddingRight: '24px',
        paddingTop: '24px',
        paddingBottom: '24px',
      }
    }
    return {
      paddingLeft: `${COLLAPSED_W + RAIL_MARGIN * 2}px`,
      paddingRight: '32px',
      paddingTop: '28px',
      paddingBottom: '28px',
    }
  }

  const responsivePadding = getResponsivePadding()

  const finalIsLeader = contextIsLeader || isStudentLeader

  if (loading || contextLoading) {
    return <LoadingPage Sidebar={() => <StudentSidebar isLeader={finalIsLeader} />} />
  }

  return (
    <>
      <style>{`
        .qr-page {
          min-height: 100vh;
          display: flex;
          background: ${C.pageBg};
          font-family: 'Montserrat', sans-serif;
        }

        .qr-main {
          flex: 1;
          min-width: 0;
          width: 100%;
          max-width: 100%;
          transition: padding 0.3s ease;
        }

        .qr-box{
          position: relative;
          overflow: hidden;
          background:
            radial-gradient(circle at top left, rgba(127,165,143,.18), transparent 45%),
            radial-gradient(circle at bottom right, rgba(123,17,19,.08), transparent 40%),
            linear-gradient(180deg, #FBFCFB 0%, #F4F7F5 100%);
          border: 2px solid #D9DDD8;
          border-radius: 28px;
          min-height: 650px;
          padding: 40px;
          display: flex;
          justify-content: center;
          align-items: center;
          width: 100%;
        }

        .qr-card {
          width: 420px;
          max-width: 100%;
          min-height: 560px;
          background: #FFFFFF;
          border-radius: 28px;
          box-shadow: 0 8px 25px rgba(0,0,0,.08);
          display: flex;
          flex-direction: column;
          justify-content: center;
          align-items: center;
          padding: 40px;
          border: 1px solid #E7E7E7;
          position: relative;
        }

        /* Close button */
        .qr-close-btn {
          position: absolute;
          top: 20px;
          right: 20px;
          background: none;
          border: none;
          cursor: pointer;
          color: #8A8A8A;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 6px;
          border-radius: 8px;
          transition: background 0.12s;
          font-size: 22px;
          font-weight: 300;
          z-index: 10;
          width: 36px;
          height: 36px;
        }

        .qr-close-btn:hover {
          background: #F0F0F0;
        }

        .qr-code {
          width: 300px;
          height: 300px;
          border-radius: 8px;
          user-select: none;
          -webkit-user-select: none;
          -webkit-touch-callout: none;
        }

        .qr-spinner {
          width: 48px;
          height: 48px;
          border: 5px solid #E3E8E4;
          border-top-color: #7FA58F;
          border-radius: 50%;
          animation: qr-spin 0.9s linear infinite;
        }

        .info-box {
          background: #F7F8F6;
          padding: 12px;
          border-radius: 14px;
          font-size: 12px;
          font-weight: 600;
          color: #555;
        }

        .qr-heading {
          text-align: center;
          margin-bottom: 24px;
        }

        .qr-heading h2 {
          font-size: 22px;
          font-weight: 800;
          color: #7B1113;
          margin: 0;
        }

        .qr-heading p {
          font-size: 13px;
          color: #7A7A7A;
          margin-top: 8px;
        }

        .qr-loading {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 18px;
        }

        .qr-loading p {
          font-size: 14px;
          font-weight: 600;
          color: #7B1113;
          text-align: center;
        }

        .qr-message {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 12px;
          text-align: center;
        }

        .qr-error {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 18px;
          text-align: center;
        }

        .qr-error p {
          font-size: 14px;
          font-weight: 600;
          color: #7B1113;
          max-width: 300px;
        }

        .qr-button {
          background: #7FA58F;
          border: none;
          border-radius: 40px;
          padding: 14px 28px;
          font-size: 16px;
          font-weight: 800;
          cursor: pointer;
          transition: .2s;
        }

        .qr-button:hover {
          transform: translateY(-2px);
        }

        .qr-generate-button {
          padding: 18px 38px;
          font-size: 22px;
        }

        .qr-disabled {
          background: #ccc;
          cursor: not-allowed;
          opacity: .6;
        }

        .qr-active {
          background: #E4F0E7;
          color: #7FA58F;
          padding: 6px 16px;
          border-radius: 999px;
          font-size: 12px;
          font-weight: 700;
        }

        .qr-display {
          display: flex;
          flex-direction: column;
          align-items: center;
          gap: 16px;
          text-align: center;
          width: 100%;
        }

        .qr-progress-container {
          width: 220px;
          max-width: 100%;
        }

        .qr-progress {
          height: 6px;
          border-radius: 999px;
          background: #E3E8E4;
          overflow: hidden;
        }

        .qr-progress-bar {
          height: 100%;
          background: #7FA58F;
          transition: width 1s linear;
        }

        .qr-countdown {
          font-size: 12px;
          font-weight: 600;
          margin-top: 6px;
          text-align: center;
        }

        .qr-info {
          background: #F7F8F6;
          padding: 12px;
          border-radius: 14px;
          font-size: 12px;
          font-weight: 600;
          color: #555;
        }

        .qr-regenerate {
          box-shadow: 0 8px 20px rgba(1,68,33,.25);
        }

        .qr-info-grid {
          display: flex;
          flex-direction: column;
          gap: 6px;
          width: 100%;
          max-width: 280px;
          background: #F7F8F6;
          padding: 12px 16px;
          border-radius: 12px;
        }

        .qr-info-item {
          display: flex;
          justify-content: space-between;
          font-size: 12px;
          font-weight: 500;
        }

        .qr-info-label {
          color: #888;
        }

        .qr-info-value {
          color: #333;
          text-align: right;
          max-width: 60%;
          word-break: break-all;
        }

        @keyframes qr-spin {
          to { transform: rotate(360deg); }
        }

        /* Desktop: 1024px and above */
        @media (min-width: 1024px) {
          .qr-main { padding: 34px 40px 34px 130px !important; }
        }

        /* Tablet: 768px to 1023px */
        @media (min-width: 768px) and (max-width: 1023px) {
          .qr-main { padding: 28px 20px 28px 125px !important; }
        }

        @media (min-width: 768px) and (max-width: 1366px) and (min-height: 1024px) {
          .qr-main { padding: 34px 40px 34px 130px !important; }

          .attendance-stat-card .db-kpi-value {
            font-size: 34px !important;
            line-height: 1.2 !important;
          }
          
          .attendance-stat-card .db-kpi-label {
            font-size: 16px !important;
            line-height: 1.2 !important;
          }
          
          .attendance-stat-card .db-kpi-card {
            padding: 24px !important;
            min-height: 100px !important;
          }
          
          .attendance-stat-card .db-kpi-icon {
            font-size: 24px !important;
          }
        }

        /* Mobile: 767px and below */
        @media (max-width: 767px) {
          .qr-main { margin-left: 0 !important; padding: 20px 16px 110px 16px !important; }

          .qr-box {
            min-height: 580px;
            padding: 20px;
            border-radius: 28px;
            margin-top: 30px;
          }
          
          .qr-card {
            width: 100%;
            min-height: 400px;
            padding: 20px;
            border-radius: 22px;
          }
          
          .qr-code {
            width: 280px;
            height: 280px;
          }
          
          .qr-generate-button {
            padding: 14px 28px;
            font-size: 18px;
          }
          
          .qr-button {
            padding: 12px 24px;
            font-size: 14px;
          }
          
          .qr-heading h2 {
            font-size: 18px;
          }
          
          .qr-heading p {
            font-size: 12px;
          }
          
          .qr-active {
            font-size: 10px;
            padding: 4px 12px;
          }
          
          .qr-progress-container {
            width: 180px;
          }
          
          .qr-countdown {
            font-size: 10px;
          }
          
          .qr-info {
            font-size: 10px;
            padding: 8px;
          }

          .qr-info-grid {
            max-width: 240px;
            padding: 10px 14px;
          }

          .qr-info-item {
            font-size: 11px;
          }
          
          .attendance-stat-card .db-kpi-card {
            padding: 18px !important;
            height: auto !important;
            min-height: unset !important;
          }
          
          .attendance-stat-card .db-kpi-value {
            font-size: 15px !important;
            line-height: 1.2 !important;
          }
          
          .attendance-stat-card .db-kpi-label {
            font-size: 15px !important;
            line-height: 1.2 !important;
          }
          
          .attendance-stat-card .db-kpi-icon {
            font-size: 16px !important;
          }
        }

        /* Small mobile: 480px and below */
        @media (max-width: 480px) {
          .qr-main { padding: 20px 16px 110px 16px !important; }
          
          .qr-card {
            padding: 16px;
            min-height: 360px;
          }
          
          .qr-code {
            width: 240px;
            height: 240px;
          }
          
          .qr-box {
            min-height: 480px;
            padding: 16px;
            border-radius: 20px;
          }
          
          .qr-generate-button {
            padding: 12px 20px;
            font-size: 16px;
          }
          
          .qr-heading h2 {
            font-size: 16px;
          }
          
          .qr-heading p {
            font-size: 11px;
          }
          
          .qr-button {
            padding: 10px 18px;
            font-size: 12px;
          }
          
          .qr-active {
            font-size: 10px;
            padding: 4px 12px;
          }
          
          .qr-progress-container {
            width: 180px;
          }
          
          .qr-countdown {
            font-size: 10px;
          }
          
          .qr-info {
            font-size: 10px;
            padding: 8px;
          }

          .qr-info-grid {
            max-width: 200px;
            padding: 8px 12px;
          }

          .qr-info-item {
            font-size: 10px;
          }

          .attendance-stat-card .db-kpi-card {
            padding: 18px !important;
            height: auto !important;
            min-height: unset !important;
          }
          
          .attendance-stat-card .db-kpi-value {
            font-size: 15px !important;
            line-height: 1.2 !important;
          }
          
          .attendance-stat-card .db-kpi-label {
            font-size: 15px !important;
            line-height: 1.2 !important;
          }
          
          .attendance-stat-card .db-kpi-icon {
            font-size: 16px !important;
          }
        }

        /* Tablet view */
        @media (min-width: 768px) and (max-width: 1023px) and (max-height: 1023px) {
          .qr-main { padding: 28px 20px 28px 125px !important; }
          .qr-box { margin-top: 30px; }
          
          .attendance-stat-card .db-kpi-card {
            padding: 18px !important;
            height: auto !important;
            min-height: unset !important;
          }
          
          .attendance-stat-card .db-kpi-value {
            font-size: 20px !important;
            line-height: 1.2 !important;
          }
          
          .attendance-stat-card .db-kpi-label {
            font-size: 14px !important;
            line-height: 1.2 !important;
          }
          
          .attendance-stat-card .db-kpi-icon {
            font-size: 18px !important;
          }
        }

        .attendance-stat-card {
          cursor: default !important;
        }
        .attendance-stat-card .db-kpi-card {
          cursor: default !important;
        }
        .attendance-stat-card:hover {
          border-color: ${COLORS.border} !important;
          transform: none !important;
        }
        .attendance-stat-card:hover .db-kpi-card {
          transform: none !important;
        }

        .qr-stats-grid {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 16px;
          width: 100%;
          margin-bottom: 24px;
        }

        @media (max-width: 767px) {
          .qr-stats-grid {
            gap: 10px;
            margin-bottom: 16px;
          }
        }

        @media (max-width: 480px) {
          .qr-stats-grid {
            gap: 10px;
            margin-bottom: 16px;
          }
        }

        @media (min-width: 768px) and (max-width: 1023px) {
          .qr-stats-grid {
            gap: 12px;
            margin-bottom: 24px;
          }
        }

        @media (min-width: 768px) and (max-width: 1366px) and (min-height: 1024px) {
          .qr-stats-grid {
            gap: 20px;
            margin-bottom: 28px;
          }
        }

        @media (min-width: 1024px) {
          .qr-stats-grid {
            gap: 16px;
            margin-bottom: 24px;
          }
        }

      `}</style>

      <div className={`${montserrat.variable} qr-page`}>
        <StudentSidebar isLeader={finalIsLeader} />

        <main 
          className="qr-main" 
          style={{
            paddingLeft: responsivePadding.paddingLeft,
            paddingRight: responsivePadding.paddingRight,
            paddingTop: responsivePadding.paddingTop,
            paddingBottom: responsivePadding.paddingBottom,
            marginTop: isMobile ? '0px' : 0,
          }}
        >
          <AttendanceHeader active="time" profile={profile} />

          {isStudentLeader && (
            <>
              <ChartStyles />
              <div className="qr-stats-grid">
                {info.map((stat) => {
                  return (
                    <div
                      key={stat.id}
                      className="attendance-stat-card"
                      style={{
                        cursor: "default",
                        borderRadius: COLORS.radius,
                        overflow: "hidden",
                        background: COLORS.cardBg,
                        color: "#000000",
                        border: `2px solid ${COLORS.border}`,
                      }}
                    >
                      <KpiStatCard
                        icon={stat.icon}
                        label={stat.label}
                        value={stat.value}
                      />
                    </div>
                  )
                })}
              </div>
            </>
          )}

          {justTimedIn && (
            <div
              role="status"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: 10,
                background: "#E8F5EF",
                color: "#14492E",
                border: "2px solid #14492E",
                borderRadius: 14,
                padding: "14px 20px",
                marginBottom: 20,
                fontWeight: 800,
                fontSize: isSmallMobile ? 14 : 16,
                textAlign: "center",
                flexWrap: "wrap",
              }}
            >
              ✓ You&apos;ve been timed in!
              {sessionStartedAt ? ` (${manilaClock(sessionStartedAt)})` : ""}
            </div>
          )}

          {voidNotice && !hasOpenSession && (
            <VoidedAtCutoffNotice
              sessionId={voidNotice.sessionId}
              cutoffAt={voidNotice.cutoffAt}
              requestPending={voidNotice.requestPending}
              isSmallMobile={isSmallMobile}
            />
          )}

          {justTimedOut && !hasOpenSession && (
            <div
              role="status"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                gap: "4px 10px",
                background: "#E8F5EF",
                color: "#14492E",
                border: "2px solid #14492E",
                borderRadius: 14,
                padding: "14px 20px",
                marginBottom: 20,
                fontWeight: 800,
                fontSize: isSmallMobile ? 14 : 16,
                textAlign: "center",
                flexWrap: "wrap",
              }}
            >
              <span>✓ You&apos;ve timed out ({manilaClock(justTimedOut.at)})</span>
              <Link
                href={
                  justTimedOut.dateKey
                    ? `${ATTENDANCE_HISTORY_HREF}?date=${justTimedOut.dateKey}`
                    : ATTENDANCE_HISTORY_HREF
                }
                style={{
                  color: "#14492E",
                  fontWeight: 700,
                  textDecoration: "underline",
                  textUnderlineOffset: 3,
                  whiteSpace: "nowrap",
                }}
              >
                View history →
              </Link>
            </div>
          )}

          {/* Flagged time-out: what was flagged + the explain shortcut */}
          {justTimedOut && !hasOpenSession && (
            <FlagHeadsUp
              sessionId={justTimedOut.sessionId}
              flags={justTimedOut.flags}
              isSmallMobile={isSmallMobile}
            />
          )}

          {/* Open session flagged at time-in (QR or leader self time-in) */}
          {hasOpenSession && (
            <FlagHeadsUp sessionId={openSessionId} flags={openFlags} isSmallMobile={isSmallMobile} />
          )}

          {hasOpenSession ? (
            <AttendanceSessionCard
              mode={isStudentLeader ? "toggle" : "timeoutOnly"}
              isActive={hasOpenSession}
              pending={timeoutPending}
              onPrimary={isStudentLeader ? handleLeaderToggle : handleTimeOut}
              isMobile={isMobile}
              helperText={timeoutFeedback ?? sessionHelperText}
            />
          ) : isStudentLeader ? (
            <AttendanceSessionCard
              mode="toggle"
              isActive={hasOpenSession}
              pending={timeoutPending}
              onPrimary={handleLeaderToggle}
              isMobile={isMobile}
              closed={closedNow}
              helperText={closedNow ? closedDetail(cutoff) : timeoutFeedback ?? sessionHelperText}
            />
          ) : (
            <div className="qr-box">
              <div className="qr-card" style={{ position: "relative" }}>
                {/* X Button */}
                {generated && !error && token && (
                  <button
                    onClick={() => {
                      setGenerated(false);
                      setToken(null);
                      setDisplay(null);
                      setError(null);
                    }}
                    className="qr-close-btn"
                    aria-label="Close QR"
                  >
                    ✕
                  </button>
                )}

                <div
                  className="qr-heading"
                  style={{
                    textAlign: "center",
                    marginBottom: isSmallMobile ? 16 : isMobile ? 20 : 24,
                  }}
                >
                  <h2
                    style={{
                      fontSize: isSmallMobile ? 18 : isMobile ? 20 : 22,
                      fontWeight: 800,
                      color: C.maroon,
                      margin: 0,
                    }}
                  >
                    ATTENDANCE QR
                  </h2>

                  {!qrClosed && (
                    <p
                      style={{
                        fontSize: isSmallMobile ? 11 : isMobile ? 12 : 13,
                        color: "#7A7A7A",
                        marginTop: isSmallMobile ? 4 : 8,
                      }}
                    >
                      Scan this QR code to record attendance
                    </p>
                  )}
                </div>

                {qrClosed ? (
                  <div className="qr-message" role="status">
                    <IconClockX size={isSmallMobile ? 40 : 48} stroke={1.5} color={C.maroon} aria-hidden="true" />
                    <p style={{ fontSize: isSmallMobile ? 14 : 16, fontWeight: 800, color: C.maroon, margin: 0 }}>
                      {CLOSED_TITLE}
                    </p>
                    <p style={{ fontSize: isSmallMobile ? 12 : 13, fontWeight: 500, color: "#7A7A7A", maxWidth: 280, margin: 0 }}>
                      {closedDetail(cutoff)}
                    </p>
                  </div>
                ) : loadingPhase ? (
                  <div className="qr-loading">
                    <div className="qr-spinner" />
                    <p
                      style={{
                        fontSize: isSmallMobile ? 12 : 14,
                        fontWeight: 600,
                        color: C.maroon,
                        textAlign: "center",
                      }}
                    >
                      {loadingPhase === "locating"
                        ? "Getting your location…"
                        : "Generating secure QR…"}
                    </p>
                  </div>
                ) : !generated ? (
                  <div className="qr-message">
                    {locationDenied && (
                      <p
                        style={{
                          fontSize: isSmallMobile ? 11 : 13,
                          fontWeight: 600,
                          color: C.maroon,
                          textAlign: "center",
                          maxWidth: 260,
                        }}
                      >
                        Location access is off. Enable it for this site in your
                        browser settings to generate a QR.
                      </p>
                    )}
                    <button
                      onClick={() => runGenerate()}
                      disabled={locationDenied}
                      className={`${locationDenied ? "qr-disabled" : ""}`}
                      style={{
                        padding: isSmallMobile ? "12px 24px" : isMobile ? "14px 32px" : "16px 40px",
                        fontSize: isSmallMobile ? 14 : isMobile ? 15 : 16,
                        border: "none",
                        background: locationDenied ? "#ccc" : "#14492E",
                        color: "#fff",
                        fontWeight: 700,
                        borderRadius: "999px",
                        cursor: locationDenied ? "not-allowed" : "pointer",
                        transition: "all 0.2s ease",
                        fontFamily: "'Montserrat', sans-serif",
                        boxShadow: locationDenied ? "none" : "0 4px 12px rgba(20, 73, 46, 0.3)",
                        opacity: locationDenied ? 0.6 : 1,
                      }}
                      onMouseEnter={(e) => {
                        if (!locationDenied) {
                          e.currentTarget.style.transform = "scale(1.03)";
                          e.currentTarget.style.boxShadow = "0 6px 20px rgba(20, 73, 46, 0.4)";
                        }
                      }}
                      onMouseLeave={(e) => {
                        if (!locationDenied) {
                          e.currentTarget.style.transform = "scale(1)";
                          e.currentTarget.style.boxShadow = "0 4px 12px rgba(20, 73, 46, 0.3)";
                        }
                      }}
                      onMouseDown={(e) => {
                        if (!locationDenied) {
                          e.currentTarget.style.transform = "scale(0.97)";
                        }
                      }}
                      onMouseUp={(e) => {
                        if (!locationDenied) {
                          e.currentTarget.style.transform = "scale(1.03)";
                        }
                      }}
                    >
                      Generate QR
                    </button>
                  </div>
                ) : error ? (
                  <div className="qr-error">
                    <p
                      style={{
                        fontSize: isSmallMobile ? 12 : 14,
                        fontWeight: 600,
                        color: C.maroon,
                        textAlign: "center",
                        maxWidth: 300,
                      }}
                    >
                      {error}
                    </p>
                    <button
                      onClick={() => runGenerate()}
                      style={{
                        padding: isSmallMobile ? "12px 24px" : isMobile ? "14px 32px" : "16px 40px",
                        fontSize: isSmallMobile ? 14 : isMobile ? 15 : 16,
                        border: "none",
                        background: "#14492E",
                        color: "#fff",
                        fontWeight: 700,
                        borderRadius: "999px",
                        cursor: "pointer",
                        transition: "all 0.2s ease",
                        fontFamily: "'Montserrat', sans-serif",
                        boxShadow: "0 4px 12px rgba(20, 73, 46, 0.3)",
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.transform = "scale(1.03)";
                        e.currentTarget.style.boxShadow = "0 6px 20px rgba(20, 73, 46, 0.4)";
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.transform = "scale(1)";
                        e.currentTarget.style.boxShadow = "0 4px 12px rgba(20, 73, 46, 0.3)";
                      }}
                      onMouseDown={(e) => {
                        e.currentTarget.style.transform = "scale(0.97)";
                      }}
                      onMouseUp={(e) => {
                        e.currentTarget.style.transform = "scale(1.03)";
                      }}
                    >
                      Try Again
                    </button>
                  </div>
                ) : (
                  <div className="qr-display">
                    <div className="qr-active">● QR ACTIVE</div>

                    <div
                      className="qr-code"
                      style={{
                        width: isSmallMobile ? 240 : isMobile ? 280 : 300,
                        height: isSmallMobile ? 240 : isMobile ? 280 : 300,
                      }}
                    >
                      {token && !qrHidden && (
                        <QRCodeSVG
                          value={token}
                          size={isSmallMobile ? 240 : isMobile ? 280 : 300}
                          level="M"
                          style={{
                            width: "100%",
                            height: "100%",
                            display: "block",
                          }}
                        />
                      )}
                      {token && qrHidden && (
                        <div
                          style={{
                            width: "100%",
                            height: "100%",
                            background: "#000",
                            borderRadius: 8,
                          }}
                        />
                      )}
                    </div>

                    {token && (
                      <div className="qr-progress-container">
                        <div className="qr-progress">
                          <div
                            className="qr-progress-bar"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <p
                          style={{
                            fontSize: isSmallMobile ? 10 : 12,
                            fontWeight: 600,
                            marginTop: 6,
                            textAlign: "center",
                          }}
                        >
                          Refreshes in {remainingSec}s
                        </p>
                      </div>
                    )}

                    <div className="qr-info-grid">
                      <div className="qr-info-item">
                        <span className="qr-info-label">Student:</span>
                        <span className="qr-info-value">{profile.fullName || "—"}</span>
                      </div>
                      <div className="qr-info-item">
                        <span className="qr-info-label">Location:</span>
                        <span className="qr-info-value">{locationLabel || "—"}</span>
                      </div>
                      <div className="qr-info-item">
                        <span className="qr-info-label">Generated:</span>
                        <span className="qr-info-value">{timeLabel || "—"}</span>
                      </div>
                    </div>

                    <button
                      onClick={() => runGenerate()}
                      className="generator-regenerate-btn"
                      style={{
                        padding: isSmallMobile ? "10px 24px" : isMobile ? "12px 28px" : "14px 36px",
                        fontSize: isSmallMobile ? 13 : isMobile ? 14 : 15,
                        border: "none",
                        background: "#7FA58F",
                        color: "#fff",
                        fontWeight: 700,
                        borderRadius: "999px",
                        cursor: "pointer",
                        transition: "all 0.2s ease",
                        fontFamily: "'Montserrat', sans-serif",
                        boxShadow: "0 4px 12px rgba(127, 165, 143, 0.3)",
                      }}
                      onMouseEnter={(e) => {
                        e.currentTarget.style.transform = "translateY(-2px)";
                        e.currentTarget.style.boxShadow = "0 6px 20px rgba(127, 165, 143, 0.4)";
                      }}
                      onMouseLeave={(e) => {
                        e.currentTarget.style.transform = "translateY(0)";
                        e.currentTarget.style.boxShadow = "0 4px 12px rgba(127, 165, 143, 0.3)";
                      }}
                      onMouseDown={(e) => {
                        e.currentTarget.style.transform = "scale(0.97)";
                      }}
                      onMouseUp={(e) => {
                        e.currentTarget.style.transform = "translateY(-2px)";
                      }}
                    >
                      Regenerate QR
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}
        </main>
      </div>
    </>
  )
}