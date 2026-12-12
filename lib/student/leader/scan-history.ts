import { addDaysToKey, manilaClock, manilaTodayKey } from "@/lib/time/manila"
import { timeOutFallback } from "@/lib/attendance/session-format"

// Concern 1, Decision 6: leaders see a peer's real session status only,
// never flags or void reasons. "Not Scanned" is a roster row, not a scan.
export type ScanStatus = "Present" | "In progress" | "Voided" | "Not Scanned"

export type ScanRecord = {
  id: string
  name: string
  date: string
  generatedTime: string
  scannedTime: string
  timeOut?: string
  hours?: number
  status: ScanStatus
}

/** The session a QR time-in opened, as scanner-fetch reads it. */
export type ScanSession = {
  code: string | null
  ended_at: string | null
  duration_minute: number | null
}

/** A roster student from get_leader_section_dashboard. */
export type RosterEntry = { enrollmentId: string; name: string }

/**
 * closed / corrected → Present (corrected = adjusted by the facilitator; a
 * peer doesn't need to know); open → In progress; voided → Voided. A missing
 * session or unknown code is never counted as Present.
 */
export function scanStatusFromCode(code: string | null | undefined): ScanStatus {
  switch (code) {
    case "closed":
    case "corrected":
      return "Present"
    case "voided":
      return "Voided"
    default:
      return "In progress"
  }
}

/** Status, Time Out text and hours for one scan row. */
export function scanSessionView(
  session: ScanSession | null
): Pick<ScanRecord, "status" | "timeOut" | "hours"> {
  const status = scanStatusFromCode(session?.code)
  const timeOut = session?.ended_at
    ? manilaClock(session.ended_at)
    : timeOutFallback(session?.code ?? "open")
  const hours =
    status === "Present"
      ? Math.round(((session?.duration_minute ?? 0) / 60) * 100) / 100
      : status === "Voided"
        ? 0
        : undefined
  return { status, timeOut, hours }
}

/** "1.25 hrs" / "0.00 hrs" when Present; "Not counted" when Voided; "—" otherwise. */
export function scanDurationLabel(scan: Pick<ScanRecord, "status" | "hours">): string {
  if (scan.status === "Present") return `${(scan.hours ?? 0).toFixed(2)} hrs`
  if (scan.status === "Voided") return "Not counted"
  return "—"
}

/** The Present and Avg Hours cards: finished (Present) scans only. */
export function scanStats(scans: ScanRecord[]): { presentCount: number; averageHours: number } {
  const present = scans.filter((s) => s.status === "Present")
  const total = present.reduce((sum, s) => sum + (Number(s.hours) || 0), 0)
  return { presentCount: present.length, averageHours: present.length > 0 ? total / present.length : 0 }
}

/**
 * Roster students with no scan in `scans` (any status counts as scanned),
 * minus the leader's own enrollment: leaders time themselves in, so they'd
 * always be listed. Matching scans by name is unchanged from before.
 */
export function notScannedNames(
  roster: RosterEntry[],
  scans: ScanRecord[],
  myEnrollmentId: string | null
): string[] {
  const scanned = new Set(scans.map((s) => s.name))
  return roster
    .filter((r) => r.name && r.enrollmentId !== myEnrollmentId && !scanned.has(r.name))
    .map((r) => r.name)
}

export function formatDate(dateStr: string) {
  if (!dateStr || dateStr.trim() === "") return "—"

  // "YYYY-MM-DD" Manila day keys (lib/time/manila.ts)
  const todayKey = manilaTodayKey()
  if (dateStr === todayKey) return "Today"
  if (dateStr === addDaysToKey(todayKey, -1)) return "Yesterday"

  const [y, m, d] = dateStr.split("-").map(Number)
  const dateObj = new Date(y, m - 1, d)

  return dateObj.toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  })
}

export function groupByMonth(
  scans: ScanRecord[]
): Record<string, ScanRecord[]> {
  return scans.reduce((acc, scan) => {
    if (!scan.date || scan.date.trim() === "") return acc
    const [y, m, d] = scan.date.split("-").map(Number)
    const dateObj = new Date(y, m - 1, d)

    const monthKey = dateObj.toLocaleDateString("en-US", {
      month: "long",
      year: "numeric",
    })

    if (!acc[monthKey]) acc[monthKey] = []
    acc[monthKey].push(scan)
    return acc
  }, {} as Record<string, ScanRecord[]>)
}

export function groupByDate(scans: ScanRecord[]): Record<string, ScanRecord[]> {
  return scans.reduce((acc, scan) => {
    if (!acc[scan.date]) acc[scan.date] = []
    acc[scan.date].push(scan)
    return acc
  }, {} as Record<string, ScanRecord[]>)
}

export function filterScansByMonthAndWeek(
  scans: ScanRecord[],
  monthString: string,
  weekOption: string
): ScanRecord[] {
  if (!scans || scans.length === 0) return []

  // return full array if no month is selecte . default to "all" upon page landing
  if (!monthString) {
    return weekOption === "all" ? scans : []
  }

  // apply normal filtering to selected month
  const targetDate = new Date(`${monthString} 1`)

  const targetMonth = targetDate.getMonth()
  const targetYear = targetDate.getFullYear()

  // check not scanned entries
  return scans.filter((scan) => {
    if (!scan.date || scan.date.trim() === "") return weekOption === "all"

    const [yearStr, monthStr, dayStr] = scan.date.split("-")
    const scanYear = parseInt(yearStr, 10)
    const scanMonth = parseInt(monthStr, 10) - 1
    const scanDay = parseInt(dayStr, 10)

    // Filter by the selected Month & Year first
    if (scanYear !== targetYear || scanMonth !== targetMonth) return false

    // If "all" weeks is selected, return all days in this specific month
    if (weekOption === "all") return true

    // filter specficic week of the month
    const targetWeek = parseInt(weekOption.replace("week-", ""), 10)
    const weekOfMonth = Math.ceil(scanDay / 7)

    return weekOfMonth === targetWeek
  })
}
