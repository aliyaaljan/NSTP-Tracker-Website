import { addDaysToKey, manilaTodayKey } from "@/lib/time/manila"

export type ScanStatus = "Present" | "Not Scanned"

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
