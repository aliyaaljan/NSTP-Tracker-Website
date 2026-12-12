"use client"

// Shared header for the two Attendance pages: the "Attendance" title, the
// profile pill (desktop only) and the "Time in / out" | "History" pill tabs.
// Title/pill sizes were moved here from app/student/attendance/page.tsx
// (Concern 1 Step 5); the tab look matches the Scan History week filters
// (app/student/scanner/_components/WeekFilter.tsx).

import Link from "next/link"
import ProfilePill from "@/components/shared/StudentProfilePill"
import { getInitials } from "@/lib/student/dashboard-view"

export const ATTENDANCE_TABS = [
  { key: "time", label: "Time in / out", href: "/student/attendance" },
  { key: "history", label: "History", href: "/student/attendance/history" },
] as const

export type AttendanceTabKey = (typeof ATTENDANCE_TABS)[number]["key"]

interface AttendanceHeaderProps {
  active: AttendanceTabKey
  profile: {
    fullName: string
    sectionName: string
    avatarUrl: string | null
  }
}

export default function AttendanceHeader({ active, profile }: AttendanceHeaderProps) {
  return (
    <>
      <style>{`
        .att-header-wrap {
          margin-bottom: 24px;
        }

        .att-header {
          display: flex;
          justify-content: space-between;
          align-items: center;
          gap: 12px;
          flex-wrap: wrap;
          margin-bottom: 16px;
        }

        .att-title {
          font-size: 34px;
          font-weight: 800;
          color: #7B1113;
          margin: 0;
          letter-spacing: -0.01em;
        }

        .att-tabs {
          display: flex;
          gap: 8px;
          flex-wrap: nowrap;
        }

        .att-tab {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          height: 38px;
          padding: 0 20px;
          border-radius: 999px;
          border: 2px solid #E5E7EB;
          background: #FFFFFF;
          color: #6B7280;
          font-family: inherit;
          font-size: 13px;
          font-weight: 600;
          text-decoration: none;
          white-space: nowrap;
          transition: all 0.15s;
        }

        .att-tab:hover:not(.att-tab-active) {
          background: #F5F5F5;
          border-color: #6B7280;
        }

        .att-tab.att-tab-active {
          border-color: #2D6A4F;
          background: rgba(45,106,79,0.10);
          color: #2D6A4F;
        }

        .att-tab:focus-visible {
          outline: 2px solid #2D6A4F;
          outline-offset: 2px;
        }

        @media (min-width: 768px) {
          .att-pill { display: block; }
        }

        /* Tablet: 768px to 1023px */
        @media (min-width: 768px) and (max-width: 1023px) {
          .att-title { font-size: 28px; }
          .att-header-wrap { margin-bottom: 24px; }
        }

        /* Tall tablets (iPad) */
        @media (min-width: 768px) and (max-width: 1366px) and (min-height: 1024px) {
          .att-title { font-size: 32px; }
          .att-header-wrap { margin-bottom: 28px; }
        }

        /* Mobile: 767px and below */
        @media (max-width: 767px) {
          .att-header-wrap { margin-bottom: 16px; }
          .att-header { gap: 12px; align-items: center; margin-bottom: 12px; }
          .att-title { font-size: 28px; padding-top: clamp(43px, 0.5vw, 20px); }
          .att-pill { display: none; }
          .att-tabs { gap: 6px; }
          .att-tab { flex: 1; min-width: 0; height: 34px; padding: 0 12px; font-size: 12px; }
        }

        /* Small mobile: 480px and below */
        @media (max-width: 480px) {
          .att-title { font-size: 24px; }
        }
      `}</style>

      <div className="att-header-wrap">
        <div className="att-header">
          <h1 className="att-title">Attendance</h1>

          <div className="att-pill">
            <ProfilePill
              name={profile.fullName}
              initials={getInitials(profile.fullName)}
              section={profile.sectionName}
              avatarUrl={profile.avatarUrl}
            />
          </div>
        </div>

        <nav className="att-tabs" aria-label="Attendance views">
          {ATTENDANCE_TABS.map((tab) => {
            const isActive = tab.key === active
            return (
              <Link
                key={tab.key}
                href={tab.href}
                className={`att-tab${isActive ? " att-tab-active" : ""}`}
                aria-current={isActive ? "page" : undefined}
              >
                {tab.label}
              </Link>
            )
          })}
        </nav>
      </div>
    </>
  )
}
