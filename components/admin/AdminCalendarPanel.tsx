"use client"

import { manilaToday } from "@/lib/time/manila"
import { useState } from "react"
import AdminCalendar from "@/components/admin/AdminCalendar"
import AdminAttendanceStrip, {
  type TodayAttendance,
} from "@/components/admin/AdminAttendanceStrip"
import { hasNoClasses } from "@/lib/class-days"

export default function AdminCalendarPanel({
  attendance,
  holidayDates = [],
}: {
  attendance: TodayAttendance
  holidayDates?: string[]
}) {
  const [selectedDate, setSelectedDate] = useState(() => manilaToday())
  const noClasses = hasNoClasses(selectedDate, holidayDates)

  return (
    <>
      <AdminCalendar selectedDate={selectedDate} onSelectDate={setSelectedDate} />
      <AdminAttendanceStrip data={attendance} noClasses={noClasses} />
    </>
  )
}
