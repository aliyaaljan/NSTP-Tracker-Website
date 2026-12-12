"use server"

import "server-only"
import { createSupabaseServerClient } from "@/lib/supabase/server-client"
import { createSupabaseServiceClient } from "@/lib/supabase/service-client"
import { resolveActiveStudentEnrollment } from "@/lib/student/enrollment"
import { lookupId } from "@/lib/lookups"
import { getInitials } from "@/lib/student/dashboard-view"
import { extractNstpType } from "@/lib/shared/class-label"
import { buildRenderedCalendar } from "@/lib/student/rendered-calendar"

export type StudentDashboardData = {
  enrollmentId: string | null
  isLeader: boolean
  fullName: string
  studentNumber: string | null
  email: string | null
  avatarUrl: string | null
  sectionName: string | null
  adviserName: string | null
  adviserEmail: string | null
  termEndDate: string | null
  requiredHours: number
  hoursRendered: number
  /** "YYYY-MM" → sorted days with counted sessions (calendar green days) */
  renderedDaysByYearMonth: Record<string, number[]>
  /** "YYYY-MM" → day → rendered time, e.g. "1h 5m" */
  renderedTimeByYearMonth: Record<string, Record<number, string>>
  classmateCount: number
  classmateInitials: string[]
  classmates: { initials: string; avatarUrl: string | null }[]
  programName: string | null
  classificationName: string | null
  nstpType: string | null
  siteLocation: string | null
}

type ActionResult =
  | { ok: true; data: StudentDashboardData }
  | { ok: false; error: string }

function emptyDashboard(
  fullName: string,
  studentNumber: string | null,
  email: string | null,
  avatarUrl: string | null
): StudentDashboardData {
  return {
    enrollmentId: null,
    isLeader: false,
    fullName,
    studentNumber,
    email,
    avatarUrl,
    sectionName: null,
    adviserName: null,
    adviserEmail: null,
    termEndDate: null,
    requiredHours: 60,
    hoursRendered: 0,
    renderedDaysByYearMonth: {},
    renderedTimeByYearMonth: {},
    classmateCount: 0,
    classmateInitials: [],
    classmates: [],
    programName: null,
    classificationName: null,
    nstpType: null,
    siteLocation: null,
  }
}

export async function getStudentDashboard(): Promise<ActionResult> {
  try {
    const supabase = await createSupabaseServerClient()
    const service = createSupabaseServiceClient()

    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return { ok: false, error: "Not authenticated" }

    const { data: appUser } = await service
      .from("app_user")
      .select("full_name, student_number, email, avatar_url")
      .eq("app_user_id", user.id)
      .single()

    const fullName = appUser?.full_name ?? ""
    const studentNumber = appUser?.student_number ?? null
    const email = appUser?.email ?? null
    const avatarUrl = (appUser as any)?.avatar_url ?? null

    const primary = await resolveActiveStudentEnrollment(service, user.id)

    if (!primary) {
      return { ok: true, data: emptyDashboard(fullName, studentNumber, email, avatarUrl) }
    }

    const { data: classmates } = await service
      .from("enrollment")
      .select("app_user:student_user_id(full_name, avatar_url)")
      .eq("section_id", primary.section.section_id)
      .eq(
        "enrollment_status_id",
        await lookupId("enrollment_status", "active")
      )

    const classmateCount = classmates?.length ?? 0
    const classmateInitials = (classmates ?? [])
      .map((c) => {
        const au = Array.isArray(c.app_user) ? c.app_user[0] : c.app_user
        return au?.full_name ? getInitials(au.full_name) : ""
      })
      .filter(Boolean)
      .slice(0, 4)
    const classmateRows = (classmates ?? [])
      .map((c) => {
        const au = Array.isArray(c.app_user) ? c.app_user[0] : c.app_user
        return au?.full_name
          ? { initials: getInitials(au.full_name), avatarUrl: (au as any).avatar_url ?? null }
          : null
      })
      .filter((c): c is { initials: string; avatarUrl: string | null } => c !== null)
      .slice(0, 4)

    // Rendered hours count completed sessions only: 'closed' (normal/manual) + 'corrected' (edited via appeal/adviser).
    const { data: countedStatuses } = await service
      .from("attendance_session_status")
      .select("attendance_session_status_id")
      .in("code", ["closed", "corrected"])

    if (!countedStatuses || countedStatuses.length === 0) {
      return {
        ok: true,
        data: {
          ...emptyDashboard(fullName, studentNumber, email, avatarUrl),
          enrollmentId: primary.enrollmentId,
          isLeader: primary.isStudentLeader,
          sectionName: primary.section.label,
          adviserName: primary.adviserName,
          adviserEmail: primary.adviserEmail,
          termEndDate: primary.termEndDate,
          requiredHours: primary.section.required_hour_total ?? 60,
          classmateCount,
          classmateInitials,
          classmates: classmateRows,
          programName: primary.programName,
          classificationName: primary.classificationName,
          nstpType: extractNstpType(primary.section.course_code),
          siteLocation: primary.siteLocation,
        },
      }
    }

    const { data: sessions } = await service
      .from("attendance_session")
      .select("started_at, duration_minute")
      .eq("enrollment_id", primary.enrollmentId)
      .in(
        "attendance_session_status_id",
        countedStatuses.map((s) => s.attendance_session_status_id)
      )

    const totalMinutes = (sessions ?? []).reduce(
      (sum, s) => sum + (s.duration_minute ?? 0),
      0
    )
    // Calendar green days, keyed "YYYY-MM" so different years never collide.
    const calendar = buildRenderedCalendar(sessions ?? [])

    return {
      ok: true,
      data: {
        enrollmentId: primary.enrollmentId,
        isLeader: primary.isStudentLeader,
        fullName,
        studentNumber,
        email,
        avatarUrl,
        sectionName: primary.section.label,
        adviserName: primary.adviserName,
        adviserEmail: primary.adviserEmail,
        termEndDate: primary.termEndDate,
        requiredHours: primary.section.required_hour_total ?? 60,
        hoursRendered: Math.floor(totalMinutes / 60),
        renderedDaysByYearMonth: calendar.daysByYearMonth,
        renderedTimeByYearMonth: calendar.timeByYearMonth,
        classmateCount,
        classmateInitials,
        classmates: classmateRows,
        programName: primary.programName,
        classificationName: primary.classificationName,
        nstpType: extractNstpType(primary.section.course_code),
        siteLocation: primary.siteLocation,
      },
    }
  } catch (err) {
    console.error("[getStudentDashboard] failed", err)
    return { ok: false, error: "Failed to load dashboard. Please try again." }
  }
}
