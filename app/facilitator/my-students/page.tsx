"use client"

import {
  useState,
  useEffect,
  useRef,
  useCallback,
  Suspense,
  useTransition,
} from "react"
import { useRouter } from "next/navigation"
import {
  IconSearch,
  IconChevronDown,
  IconChevronUp,
  IconSelector,
  IconFilter,
  IconUsers,
  IconCircleCheck,
  IconClock,
  IconAlertCircle,
  IconX,
  IconPaperclip,
  IconDownload,
  IconPlus,
  IconFlag,
  IconListDetails,
} from "@tabler/icons-react"
import { FaRegQuestionCircle } from "react-icons/fa"
import { Sidebar, dashboardStyles, navRoutes, InfoCircle } from "../facilitator"
import { signOutWithAudit } from "@/lib/auth-actions"
import { ChartStyles } from "@/components/shared/ChartModule"
import { NstpModal, ModalField, ModalRow } from "@/components/shared/Modal"
import { useSearchParams } from "next/navigation"
import { createClient } from "@/lib/client"
import { googleAvatarUrl } from "@/lib/auth/avatar"
import { parse, format } from "date-fns"
import {
  getAdviserPendingRequests,
  resolveStudentRequest,
  transitionToUnderReview,
  approveRequestWithCorrection,
  type ApproveCorrection,
} from "@/lib/facilitator/appeal-actions"
import { useAdviserBroadcast } from "@/lib/hooks/broadcastListener"
import LoadingPage from "@/components/shared/LoadingPage"
import FacilitatorProfilePill from "@/components/facilitator/FacilitatorProfilePill"
import type { FlagReason } from "@/lib/attendance/flag-reasons"
import type { FlagClearance } from "@/lib/attendance/session-detail"
import { StaffFlagSummary } from "@/components/shared/attendance/StaffFlagSummary"
import FlagClearChecklist from "@/components/shared/attendance/FlagClearChecklist"
import {
  approveFlagsLabel,
  countFlagsWithCodes,
  explainedCodes,
  flagGroups,
  keepNoteError,
  keepNoteHint,
  keptExplainedCodes,
} from "@/lib/attendance/flag-clear"
import { clearSessionFlags } from "@/lib/facilitator/flag-actions"
import { flagExplanationSummary } from "@/lib/admin/student-request-plan"
import type { StaffSession } from "@/lib/attendance/staff-session"
import StaffSessionDetails from "@/components/shared/attendance/StaffSessionDetails"
import SessionRow from "@/components/facilitator/SessionRow"
import { FLAG_TONES } from "@/lib/attendance/flag-tones"
import { DTR_WIDTHS, dtrSize } from "@/lib/attendance/dtr-layout"

// ── Data ──────────────────────────────────────────────────────────────
type Status = "Completed" | "In Progress" | "Not Started"
type studentClassification = "Freshman" | "Sophomore" | "Junior" | "Senior"

// One Daily Time Record row: a get_my_students session (lib/attendance/staff-session.ts).
type StudentSession = StaffSession

interface Student {
  section_id: string
  section_name: string
  enrollment_id: string
  student_name: string
  student_avatar_url: string | null
  student_number: string
  student_email: string
  is_student_leader: boolean
  sais_id: number
  section_geofence_id: number
  site_location: string
  program: string
  classification: string
  status: Status
  hours_logged: number
  total_hours: number
  completion_percentage: number
  sessions: StudentSession[]
}

interface Attachment {
  storage_path: string
  file_name: string
  content_type: string
  file_size_byte: number
}

interface PendingRequest {
  section_id: string
  section_name: string
  enrollment_id: string
  student_name: string
  student_avatar_url: string | null
  student_number: string
  appeal_id: string
  appeal_type_id: string
  appeal_type_name: string
  date: string // display text, e.g. "Dec 11, 2026"
  createdAt: string | null // ISO instant the request was sent; what the Date column sorts by
  title: string
  note: string
  resolution_note: string
  status: string
  statusCode: string
  attachments: Attachment[]
  // structured time-correction context (null for legacy/free-text requests)
  attendanceSessionId: string | null
  requestedTimeIn: string | null
  requestedTimeOut: string | null
  /** Flag explanations: the flag codes it explains; null = all of them. */
  flagCodes: string[] | null
  session: {
    startedAt: string | null
    endedAt: string | null
    isFlagged: boolean
    flagReasons: FlagReason[]
    statusCode: string | null
  } | null
  /** Flags cleared earlier on the linked session, oldest first. */
  flagClearances: FlagClearance[]
  leaderRoleExpiresAt: string | null
}

// ISO instant -> Manila local date / 24h time (for pre-filling the correction).
function isoToManilaDate(iso: string | null | undefined): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return ""
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Manila",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d)
}
function isoToManilaTime(iso: string | null | undefined): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return ""
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Manila",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d)
}

function getLeaderValidUntilError(value: string, termRange: { start_date: string; end_date: string } | null, today: string): string {
  if (!value) return ""

  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return "Please enter a valid date."

  const [, yearStr, monthStr, dayStr] = match
  const year = parseInt(yearStr, 10)
  const month = parseInt(monthStr, 10)
  const day = parseInt(dayStr, 10)

  const d = new Date(value)
  const isRealDate = !isNaN(d.getTime()) && d.getUTCFullYear() === year && d.getUTCMonth() + 1 === month && d.getUTCDate() === day
  if (!isRealDate) return "Please enter a valid date."

  if (value < today) return "Date can't be in the past."

  if (termRange) {
    if (value < termRange.start_date || value > termRange.end_date) {
      return `Date must be within the current term (${termRange.start_date} to ${termRange.end_date}).`
    }
  } else if (year < new Date().getFullYear() || year > new Date().getFullYear() + 6) {
    return `Year must be between ${new Date().getFullYear()} and ${new Date().getFullYear() + 6}.`
  }

  return ""
}

type ApplyPlan = {
  isTimeRequest: boolean
  isFlagCase: boolean
  action: ApproveCorrection["action"]
  date: string
  timeIn: string
  timeOut: string
  timeInLocked: boolean // restore keeps the existing time-in
  summary: string
}

function deriveApplyPlan(r: PendingRequest | null): ApplyPlan {
  const empty: ApplyPlan = {
    isTimeRequest: false,
    isFlagCase: false,
    action: "none",
    date: "",
    timeIn: "",
    timeOut: "",
    timeInLocked: false,
    summary: "",
  }
  if (!r) return empty
  const hasTimes = !!r.requestedTimeIn || !!r.requestedTimeOut
  const isTimeRequest = !!r.attendanceSessionId || hasTimes
  if (!isTimeRequest) return empty

  if (!r.attendanceSessionId) {
    return {
      isTimeRequest: true,
      isFlagCase: false,
      action: "add",
      date:
        isoToManilaDate(r.requestedTimeIn) ||
        isoToManilaDate(r.requestedTimeOut),
      timeIn: isoToManilaTime(r.requestedTimeIn),
      timeOut: isoToManilaTime(r.requestedTimeOut),
      timeInLocked: false,
      summary: "Add a new session for this student.",
    }
  }
  // Session referenced, no requested times -> flag explanation, whatever the
  // session's status (checked before "voided": a restore needs a time-out).
  if (!hasTimes) {
    return {
      isTimeRequest: true,
      isFlagCase: true,
      action: "none",
      date: "",
      timeIn: "",
      timeOut: "",
      timeInLocked: false,
      summary: flagExplanationSummary(r.session?.statusCode ?? null),
    }
  }
  if (r.session?.statusCode === "voided") {
    return {
      isTimeRequest: true,
      isFlagCase: false,
      action: "restore",
      date: isoToManilaDate(r.session.startedAt),
      timeIn: isoToManilaTime(r.session.startedAt),
      timeOut:
        isoToManilaTime(r.requestedTimeOut) ||
        isoToManilaTime(r.session.endedAt),
      timeInLocked: true,
      summary: "Restore this auto-timed-out session with the correct time-out.",
    }
  }
  return {
    isTimeRequest: true,
    isFlagCase: false,
    action: "edit",
    date:
      isoToManilaDate(r.session?.startedAt) ||
      isoToManilaDate(r.requestedTimeIn),
    timeIn:
      isoToManilaTime(r.requestedTimeIn) ||
      isoToManilaTime(r.session?.startedAt),
    timeOut:
      isoToManilaTime(r.requestedTimeOut) ||
      isoToManilaTime(r.session?.endedAt),
    timeInLocked: false,
    summary: "Correct the recorded time on this session.",
  }
}

const statusConfig: Record<
  Status,
  { bg: string; color: string; label: string }
> = {
  Completed: { bg: "#D1FAE5", color: "#065F46", label: "Completed" },
  "In Progress": { bg: "#FEF3C7", color: "#92400E", label: "In Progress" },
  "Not Started": { bg: "#FEE2E2", color: "#991B1B", label: "Not Started" },
}

function progressColor(status: Status): string {
  if (status === "Completed") return "#059669"
  if (status === "In Progress") return "#D97706"
  return "#EF4444"
}

function formatDate(inputDate: string): string {
  const parsedDate = parse(inputDate, "MMM dd, yyyy", new Date())
  const outputDate = format(parsedDate, "yyyy-MM-dd")
  return outputDate
}

function formatDateReadable(inputDate: string): string {
  const parsedDate = parse(inputDate, "yyyy-MM-dd", new Date())
  const outputDate = format(parsedDate, "MMM dd, yyyy")
  return outputDate
}

function to24HourFormat(time12: string | null): string {
  if (!time12) return ""

  const match = time12.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i)
  if (!match) return ""

  let [, hourStr, minuteStr, period] = match
  let hour = parseInt(hourStr, 10)

  if (period.toUpperCase() === "PM" && hour !== 12) hour += 12
  if (period.toUpperCase() === "AM" && hour === 12) hour = 0

  return `${String(hour).padStart(2, "0")}:${minuteStr}`
}

function to12HourFormat(time24: string): string {
  const [hourStr, minuteStr] = time24.split(":")
  let hour = parseInt(hourStr, 10)
  const period = hour >= 12 ? "PM" : "AM"

  if (hour === 0) hour = 12
  else if (hour > 12) hour -= 12

  return `${hour}:${minuteStr} ${period}`
}

function getPageNumbers(current: number, total: number): (number | "...")[] {
  const gap = 2
  const shown = new Set<number>()

  shown.add(1)
  shown.add(total)
  let start = current - gap
  let end = current + gap

  if (start < 1) {
    end += 1 - start
    start = 1
  }

  if (end > total) {
    start -= end - total
    end = total
  }

  for (let i = Math.max(1, start); i <= Math.min(total, end); i++) {
    shown.add(i)
  }

  const sorted = Array.from(shown).sort((a, b) => a - b)
  const result: (number | "...")[] = []

  for (let i = 0; i < sorted.length; i++) {
    if (total <= 7) {
      return Array.from({ length: total }, (_, i) => i + 1)
    }
    if (i > 0) {
      const gap = sorted[i] - sorted[i - 1]
      if (gap === 2) {
        result.push(sorted[i - 1] + 1)
      } else if (gap > 2) {
        result.push("...")
      }
    }
    result.push(sorted[i])
  }

  return result
}

type Tab = "list" | "pending"
type StatusFilter = "All Status" | Status
type classificationFilter = "All Classifications" | studentClassification

const myStudentsStyles = `
  ${dashboardStyles}

  /* ── My Students extras ── */
  .ms-body { flex: 1; overflow: auto; padding-top: 16px; }
  .adv-table th:nth-child(1) { width: 24%; }
  .adv-table th:nth-child(2) { width: 14%; }
  .adv-table th:nth-child(3) { width: 15%; }
  .adv-table th:nth-child(4) { width: 13%; }
  .adv-table th:nth-child(5) { width: 14%; }
  .adv-table th:nth-child(6) { width: 20%; }
  .ms-status-badge { display: inline-block; padding: 4px 12px; border-radius: 20px; font-size: 12px; font-weight: 600; min-width: 110px; text-align: center; white-space: nowrap; }
  .ms-site-badge { display: inline-block; padding: 3px 0; font-size: 12px; font-weight: 500; color: var(--text); }
  .ms-role-badge {display: inline-block; padding: 4px 12px; border-radius: 20px; font-size: 12px; font-weight: 600; min-width: 110px; text-align: center;}
  .ms-hours-cell { min-width: 160px; }
  .ms-hours-label { display: flex; justify-content: space-between; font-size: 11.5px; color: var(--muted); margin-bottom: 4px; }
  .ms-hours-track { height: 11px; background: var(--border); border-radius: 999px; overflow: hidden; }
  .ms-hours-fill  { height: 100%; border-radius: 999px; transition: width 0.35s ease; }

  /* Pending Requests */
  .ms-requests-toolbar {
    display: flex; align-items: center; justify-content: space-between;
    padding: 16px 20px; border-bottom: 1px solid var(--border);
  }
  .ms-requests-list { display: flex; flex-direction: column; }
  .ms-request-row {
    display: grid;
    grid-template-columns: 1.8fr 1.1fr 1fr 1fr 1.8fr 90px;
    align-items: center;
    gap: 12px;
    padding: 14px 20px;
    border-bottom: 1px solid #F3F4F6;
    cursor: pointer;
    transition: background 0.12s;
  }
  .ms-request-row > div { min-width: 0; }
  .ms-request-row:last-child { border-bottom: none; }
  .ms-request-row:hover { background: #FAFAFA; }
  .ms-request-student { display: flex; align-items: center; gap: 10px; min-width: 0; }
  .ms-request-avatar {
    width: 36px; height: 36px; border-radius: 50%;
    background: #E5E7EB; flex-shrink: 0;
    display: flex; align-items: center; justify-content: center;
    font-size: 11.5px; font-weight: 700; color: #4B5563;
  }
  .ms-request-name  { font-size: 13.5px; font-weight: 600; color: var(--text); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .ms-request-meta  { font-size: 11.5px; color: var(--muted); margin-top: 1px; }
  .ms-request-type  { font-size: 11.5px; font-weight: 600; padding: 3px 10px; border-radius: 20px; white-space: nowrap; display: inline-block; }
  .ms-request-date  { font-size: 12px; color: var(--muted); white-space: nowrap; }
  .ms-request-note  { font-size: 12px; color: var(--muted); line-height: 1.5; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; word-break: break-word; }
  .ms-attachment-tag { display: flex; align-items: center; justify-content: center; gap: 4px; font-size: 11.5px; color: var(--muted); }

  .ms-requests-thead {
    display: grid;
    grid-template-columns: 1.8fr 1.1fr 1fr 1fr 1.8fr 90px;
    gap: 12px;
    padding: 10px 20px;
    background: #F9FAFB;
    border-bottom: 1px solid var(--border);
  }
  .ms-requests-thead span, .ms-requests-thead button {
    font-size: 11px; font-weight: 700; color: var(--maroon);
    letter-spacing: 0.8px; text-transform: uppercase;
  }
  .ms-requests-thead span:last-child { text-align: center; }

  /* Request modal */
  .ms-req-modal-section { margin-bottom: 2px; }
  .ms-req-modal-note {
    font-size: 13px; color: var(--text); line-height: 1.6;
    background: #F9FAFB; border-radius: 10px; padding: 12px 14px;
    margin-top: 4px; overflow-wrap: anywhere; word-break: break-word;
  }
  .ms-req-modal-attachment {
    display: flex; align-items: center; gap: 14px;
    font-size: 13px; color: var(--text); font-weight: 600;
    background: #F9FAFB; border-radius: 10px; padding: 10px 14px;
    margin-top: 4px; cursor: pointer;
  }

  /* Modal */
  .ms-modal-backdrop {
    position: fixed; inset: 0; background: rgba(0,0,0,0.4);
    backdrop-filter: blur(4px); z-index: 100;
    display: flex; align-items: center; justify-content: center;
  }
  .ms-modal {
    background: var(--white); border-radius: 20px;
    width: 550px; box-shadow: 0 20px 60px rgba(0,0,0,0.3); overflow: hidden;
  }
  .ms-modal-wide { width: 900px; }
  .ms-modal-flex { display: flex; }
  .ms-modal-left { flex: 1; min-width: 0; padding: 22px; display: flex; flex-direction: column; gap: 14px; }
  .ms-modal-right { width: 430px; flex-shrink: 0; border-left: 1px solid var(--border); padding: 22px; display: flex; flex-direction: column; gap: 10px; }
  .ms-modal-right-title { font-size: 11px; font-weight: 700; color: var(--muted); text-transform: uppercase; letter-spacing: 0.6px; }
  .ms-session-table-wrapper {overflow: auto; max-height:500px; scrollbar-width: thin; }
  .ms-session-table { width: 100%; border-collapse: collapse; table-layout: fixed;}
  .ms-session-table th:nth-child(1) { width: 22%; }
  .ms-session-table th:nth-child(2) { width: 18%; }
  .ms-session-table th:nth-child(3) { width: 18%; }
  .ms-session-table th:nth-child(4) { width: 12%; }
  .ms-session-table th:nth-child(5) { width: 30%; }
  /* Widened pop-up (dtr-layout.ts): the first four columns get fixed widths
     that fit a date, a time and hours, so only Status takes the extra room. */
  .ms-session-table-wide th:nth-child(1) { width: 100px; }
  .ms-session-table-wide th:nth-child(2) { width: 81px; }
  .ms-session-table-wide th:nth-child(3) { width: 81px; }
  .ms-session-table-wide th:nth-child(4) { width: 52px; }
  .ms-session-table-wide th:nth-child(5) { width: auto; }
  .ms-session-table { width: 100%; border-collapse: collapse; }
  .ms-session-table thead { position: sticky; top: 0; background: var(--white); text-align: left; font-size: 10px; font-weight: 700; color: var(--muted); letter-spacing: 0.6px; text-transform: uppercase; padding: 0 8px 6px; border-bottom: 1px solid #F3F4F6; border-top: 1px solid #F3F4F6}
  .ms-session-table th { position: sticky; top: 0; background: var(--white); text-align: left; font-size: 10px; font-weight: 700; color: var(--muted); letter-spacing: 0.6px; text-transform: uppercase; padding: 6px 8px 6px; border-bottom: 1px solid #F3F4F6;}
  .ms-session-table td { font-size: 12px; color: var(--text); padding: 8px; border-bottom: 1px solid #F3F4F6; }
  .ms-session-table tbody tr:last-child td { border-bottom: none; }
  .ms-session-table  tr:hover { background: #FAFAFA; }
  .ms-session-row { cursor: pointer; }
  .ms-session-row:focus-within { background: #FAFAFA; }
  .ms-session-row-open {
    background: none; border: none; padding: 0; margin: 0;
    font: inherit; color: inherit; text-align: left; cursor: pointer;
  }
  .ms-session-row-open:focus-visible { outline: 2px solid var(--green); outline-offset: 2px; border-radius: 4px; }
  .ms-session-status-badge {
    text-align: center;
    display: inline-block;
    padding: 3px 6px;
    border-radius: 20px;
    font-size: 11px;
    font-weight: 600;
    min-width: 88px;
    white-space: nowrap;
  }
  .ms-session-add-btn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    margin-left: auto;
    padding: 5px 12px;
    border: none;
    border-radius: 999px;
    background: var(--green);
    color: #fff;
    font-size: 11.5px;
    font-weight: 600;
    font-family: var(--font);
    cursor: pointer;
    transition: opacity 0.12s;
  }
  .ms-session-add-btn:hover {
    opacity: 0.9;
  }
  .ms-session-empty { font-size: 12.5px; color: var(--muted); padding: 12px 0; }
  .ms-modal-header {
    background: var(--green);
    padding: 20px 22px;
    display: flex; align-items: center; justify-content: space-between; gap: 14px;
  }
  .ms-modal-avatar {
    width: 48px; height: 48px; border-radius: 50%;
    background: rgba(255,255,255,0.15); flex-shrink: 0;
    display: flex; align-items: center; justify-content: center;
    font-size: 16px; font-weight: 700; color: #fff;
  }
  .ms-modal-header-info { flex: 1; min-width: 0; }
  .ms-modal-title  { font-weight: 700; font-size: 17px; color: #fff; }
  .ms-modal-subtitle { font-size: 12px; color: rgba(255,255,255,0.75); margin-top: 2px; }
  .ms-modal-close  {
    background: none; border: none; cursor: pointer; color: #fff;
    display: flex; align-items: center; padding: 4px;
    border-radius: 6px; transition: background 0.12s; flex-shrink: 0;
  }
  .ms-modal-close:hover { background: rgba(255,255,255,0.15); }
  .ms-modal-body   { padding: 22px; display: flex; flex-direction: column; gap: 14px; }
  .ms-modal-row    { display: flex; gap: 12px; }
  .ms-modal-field  { flex: 1; }
  .ms-modal-label  { font-size: 11px; font-weight: 700; color: var(--muted); text-transform: uppercase; letter-spacing: 0.6px; margin-bottom: 4px; }
  .ms-modal-value  { font-size: 14px; font-weight: 600; color: var(--text); }
  .ms-modal-progress { margin-top: 4px; }

  .ms-edit-input {
    width: 100%;
    border: 1.5px solid var(--border);
    border-radius: 8px;
    padding: 8px 12px;
    font-size: 13px;
    font-family: var(--font);
    color: var(--text);
    outline: none;
    transition: border-color 0.13s;
  }
  .ms-edit-input:focus { border-color: var(--green); }

  .ms-edit-cancel-btn {
    flex: 1;
    padding: 8px 16px;
    border: 1.5px solid var(--border);
    border-radius: 8px;
    background: var(--white);
    font-size: 13px;
    font-weight: 600;
    font-family: var(--font);
    color: var(--text);
    cursor: pointer;
  }
  .ms-edit-cancel-btn:hover { background: #F9FAFB; }

  .ms-edit-save-btn {
    flex: 1;
    padding: 8px 16px;
    border: none;
    border-radius: 8px;
    background: var(--green);
    font-size: 13px;
    font-weight: 600;
    font-family: var(--font);
    color: #fff;
    cursor: pointer;
  }
  .ms-edit-save-btn:hover { opacity: 0.9; }
  .adv-filter-btn:hover { background: #F4F3F0 !important; filter: brightness(0.97); }
  .adv-filter-btn:active { transform: scale(0.96); }
`

function AnimatedBar({ pct, color }: { pct: number; color: string }) {
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const t = requestAnimationFrame(() => setWidth(pct))
    return () => cancelAnimationFrame(t)
  }, [pct])
  return (
    <div className="ms-hours-track">
      <div
        className="ms-hours-fill"
        style={{
          width: `${width}%`,
          background: color,
          transition: "width 0.5s cubic-bezier(0.4,0,0.2,1)",
        }}
      />
    </div>
  )
}

function MyStudentsContent() {
  const router = useRouter()
  const supabase = createClient()
  const searchParams = useSearchParams()

  const today = format(new Date(), "yyyy-MM-dd")

  const [userId, setUserId] = useState<string | null>(null)
  const [sidebarOpen, setSidebarOpen] = useState(false)
  const [activeTab, setActiveTab] = useState<Tab>("list")
  const [headerSearch, setHeaderSearch] = useState("")
  const [tableSearch, setTableSearch] = useState("")
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(5)
  const [sortField, setSortField] = useState<keyof Student | null>("student_name")
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("asc")
  const [pendingSortField, setPendingSortField] = useState<keyof PendingRequest | null>("date")
  const [pendingSortDirection, setPendingSortDirection] = useState<"asc" | "desc">("desc")
  const [pendingSearch, setPendingSearch] = useState("")
  const [pendingRequests, setPendingRequests] = useState<PendingRequest[]>([])
  const [selectedRequest, setSelectedRequest] = useState<PendingRequest | null>(
    null
  )
  const [requestType, setRequestTypes] = useState<
    { appeal_type_id: string; name: string }[]
  >([])
  const [isPageLoading, setIsPageLoading] = useState(true)

  const [exportStudent, setExportStudent] = useState(false)
  const [isExporting, setIsExporting] = useState(false)
  const [exportSection, setExportSection] = useState("All Sections")
  const [exportColumns, setExportColumns] = useState<string[]>([
    "student_name",
    "student_number",
    "student_email",
    "sais_id",
    "section_name",
    "site_location",
    "program",
    "classification",
    "status",
    "hours_logged",
    // "total_hours",
    "completion_percentage",
    "is_student_leader",
  ])
  // Session details pop-up (Concern 1 Step 9). Ids only: the session is read live
  // from `students`, so it shows fresh data after an edit or a realtime refresh.
  // fromRequestId: opened from that request's review (its "Open →" is hidden).
  const [sessionDetails, setSessionDetails] = useState<{
    enrollmentId: string
    sessionId: string
    fromRequestId?: string
  } | null>(null)
  // Daily Time Record: show only flagged sessions (reset per student).
  const [dtrFlaggedOnly, setDtrFlaggedOnly] = useState(false)

  // ── Pending unified filter ─────────────────────────────────────────
  type PendingFilterField = "appeal_type_name" | "status" | "section_name"
  type PendingActiveFilters = Partial<Record<PendingFilterField, string[]>>
  const [pendingActiveFilters, setPendingActiveFilters] =
    useState<PendingActiveFilters>({})
  const [showPendingFilterPanel, setShowPendingFilterPanel] = useState(false)
  const pendingFilterPanelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!showPendingFilterPanel) return
    function handleClickOutside(e: MouseEvent) {
      if (
        pendingFilterPanelRef.current &&
        !pendingFilterPanelRef.current.contains(e.target as Node)
      ) {
        setShowPendingFilterPanel(false)
      }
    }
    document.addEventListener("mousedown", handleClickOutside)
    return () => document.removeEventListener("mousedown", handleClickOutside)
  }, [showPendingFilterPanel])

  function togglePendingFilter(field: PendingFilterField, value: string) {
    setPendingActiveFilters((prev) => {
      const current = prev[field] ?? []
      const updated = current.includes(value)
        ? current.filter((v) => v !== value)
        : [...current, value]
      const next = { ...prev }
      if (updated.length === 0) delete next[field]
      else next[field] = updated
      return next
    })
    setPendingPage(1)
  }

  const [pendingPage, setPendingPage] = useState(1)
  const [pendingPageSize, setPendingPageSize] = useState(5)

  const pendingFilterGroups: {
    label: string
    field: PendingFilterField
    values: () => string[]
  }[] = [
    {
      label: "Type",
      field: "appeal_type_name",
      values: () => requestType.map((t) => t.name),
    },
    {
      label: "Status",
      field: "status",
      values: () => [
        "Pending Review",
        "Under Review",
        "Approved",
        "Rejected",
        "Canceled",
      ],
    },
    // { label: "Section", field: "section_name",      values: () => [...new Set(pendingRequests.map(r => r.section_name).filter(Boolean))].sort() },
  ]

  // ── Unified filter system ──────────────────────────────────────────
  type FilterField =
    | "status"
    | "classification"
    | "site_location"
    | "section"
    | "program"
    | "is_student_leader"
  type ActiveFilters = Partial<Record<FilterField, string[]>>
  const [activeFilters, setActiveFilters] = useState<ActiveFilters>({})
  const [showFilterPanel, setShowFilterPanel] = useState(false)
  const filterPanelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!showFilterPanel) return
    function handleClickOutside(e: MouseEvent) {
      if (
        filterPanelRef.current &&
        !filterPanelRef.current.contains(e.target as Node)
      ) {
        setShowFilterPanel(false)
      }
    }
    document.addEventListener("mousedown", handleClickOutside)
    return () => document.removeEventListener("mousedown", handleClickOutside)
  }, [showFilterPanel])

  const filterGroups: {
    label: string
    field: FilterField
    values: () => string[]
  }[] = [
    {
      label: "Classification",
      field: "classification",
      values: () => ["Freshman", "Sophomore", "Junior", "Senior"],
    },
    {
      label: "Program",
      field: "program",
      values: () =>
        [...new Set(students.map((s) => s.program).filter(Boolean))].sort(),
    },
    // { label: "Section",        field: "section",        values: () => [...new Set(students.map(s => s.section_name).filter(Boolean))].sort() },
    {
      label: "Role",
      field: "is_student_leader",
      values: () => ["Student", "Student Leader"],
    },
    {
      label: "Site Location",
      field: "site_location",
      values: () =>
        [
          ...new Set(students.map((s) => s.site_location).filter(Boolean)),
        ].sort(),
    },
    {
      label: "Status",
      field: "status",
      values: () => ["Completed", "In Progress", "Not Started"],
    },
  ]

  function toggleFilter(field: FilterField, value: string) {
    setActiveFilters((prev) => {
      const current = prev[field] ?? []
      const updated = current.includes(value)
        ? current.filter((v) => v !== value)
        : [...current, value]
      const next = { ...prev }
      if (updated.length === 0) delete next[field]
      else next[field] = updated
      return next
    })
    setCurrentPage(1)
  }

  function clearAllFilters() {
    setActiveFilters({})
    setHeaderSearch("")
    setTableSearch("")
    setCurrentPage(1)
  }

  const totalActiveFilters = Object.values(activeFilters).reduce(
    (sum, arr) => sum + (arr?.length ?? 0),
    0
  )

  useEffect(() => {
    const tab = searchParams.get("tab")
    if (tab === "pending" || tab === "list") {
      setActiveTab(tab)
    }

    const statuses = searchParams.getAll("status")
    if (statuses.length === 0) return

    const listStatuses = statuses.filter((s) =>
      (["Completed", "In Progress", "Not Started"] as string[]).includes(s)
    )
    const pendingStatuses = statuses.filter((s) =>
      (
        ["Pending Review", "Under Review", "Approved", "Rejected"] as string[]
      ).includes(s)
    )

    if (listStatuses.length > 0) {
      setActiveFilters({ status: listStatuses })
      setCurrentPage(1)
    }
    if (pendingStatuses.length > 0) {
      setPendingActiveFilters({ status: pendingStatuses })
      setPendingPage(1)
    }
  }, [searchParams])

  const [firstName, setFirstName] = useState("")
  const [lastName, setLastName] = useState("")
  const [initials, setInitials] = useState("")
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null)
  const [sections, setSections] = useState<{ id: string; name: string }[]>([])
  const [selectedSection, setSelectedSection] = useState("All Sections")
  const [sectionDropdownOpen, setSectionDropdownOpen] = useState(false)

  const [statData, setStatData] = useState<
    {
      section_id: string
      section_name: string
      total: number
      completed: number
      in_progress: number
      pending_request: number
    }[]
  >([])
  const [students, setStudents] = useState<Student[]>([])
  const [selectedStudentKey, setSelectedStudentKey] = useState<string | null>(
    null
  )
  const [editingSession, setEditingSession] = useState<StudentSession | null>(
    null
  )
  const [isEditing, setIsEditing] = useState(false)
  const [editDate, setEditDate] = useState("")
  const [editTimeIn, setEditTimeIn] = useState("")
  const [editTimeOut, setEditTimeOut] = useState("")
  const [editStatus, setEditStatus] = useState("")
  const [voidReason, setVoidReason] = useState("")
  const [sessionStatusOptions, setSessionStatusOptions] = useState<
    { attendance_session_status_id: string; code: string; name: string }[]
  >([])
  const [editTermRange, setEditTermRange] = useState<{
    start_date: string
    end_date: string
  } | null>(null)
  const [editTimeError, setEditTimeError] = useState<string>("")
  const [isPending, startTransition] = useTransition()
  const [isApproving, setIsApproving] = useState(false)
  const [isRejecting, setIsRejecting] = useState(false)
  const isDecisionDisabled = selectedRequest?.status === "Approved" || selectedRequest?.status === "Rejected" || selectedRequest?.status === "Canceled"

  const [addingSession, setAddingSession] = useState(false)
  const [isAdding, setIsAdding] = useState(false)
  const [newSessionDate, setNewSessionDate] = useState("")
  const [newSessionTimeIn, setNewSessionTimeIn] = useState("")
  const [newSessionTimeOut, setNewSessionTimeOut] = useState("")
  const [newSessionError, setNewSessionError] = useState("")

  const [resolutionNote, setResolutionNote] = useState("")
  const [applyDate, setApplyDate] = useState("")
  const [applyTimeIn, setApplyTimeIn] = useState("")
  const [applyTimeOut, setApplyTimeOut] = useState("")
  // Flag explanations: the flag codes ticked to clear on approval.
  const [clearCodes, setClearCodes] = useState<string[]>([])
  const [leaderValidUntil, setLeaderValidUntil] = useState("")
  const [leaderValidUntilError, setLeaderValidUntilError] = useState("")
  const [validUntilTermRange, setValidUntilTermRange] = useState<{start_date: string, end_date: string} | null>(null)

  // Pre-fill the correction whenever a (time) request is opened for review.
  useEffect(() => {
    const plan = deriveApplyPlan(selectedRequest)
    setApplyDate(plan.date)
    setApplyTimeIn(plan.timeIn)
    setApplyTimeOut(plan.timeOut)
    // Approving a flag explanation clears the flags it explains by default
    // (Charles 2026-12-10, per flag since Step 11a); they stay in the session's
    // flag history. A request with no flag list explains every flag.
    setClearCodes(
      plan.isFlagCase
        ? explainedCodes(
            selectedRequest?.flagCodes,
            flagGroups(selectedRequest?.session?.flagReasons ?? []).map((g) => g.code)
          )
        : []
    )
    setLeaderValidUntil(selectedRequest?.leaderRoleExpiresAt ?? "")
    setLeaderValidUntilError("")

    if (selectedRequest?.appeal_type_name === "Leader Role Transfer") {
      const requestStudent = students.find((s) => s.enrollment_id === selectedRequest.enrollment_id)
      if (requestStudent?.section_id) {
        supabase.rpc("get_section_term_range", {p_section_id: requestStudent.section_id,})
          .then(({ data, error }) => {
            if (!error && data && data.length > 0) setValidUntilTermRange(data[0])
            else setValidUntilTermRange(null)
          })
      } else {
        setValidUntilTermRange(null)
      }
    } else {
      setValidUntilTermRange(null)
    }
  }, [selectedRequest])

  const applyPlan = deriveApplyPlan(selectedRequest)
  const isLeaderRoleTransfer = selectedRequest?.appeal_type_name === "Leader Role Transfer"
  const activeFlags = selectedRequest?.session?.flagReasons ?? []
  const activeFlagCount = activeFlags.length
  const activeFlagCodes = flagGroups(activeFlags).map((g) => g.code)
  // Only flags still on the session (a live update may have removed some).
  const flagCodesToClear = applyPlan.isFlagCase
    ? clearCodes.filter((c) => activeFlagCodes.includes(c))
    : []
  const flagsToClearCount = countFlagsWithCodes(activeFlags, flagCodesToClear)
  const requestExplainedCodes = applyPlan.isFlagCase
    ? explainedCodes(selectedRequest?.flagCodes, activeFlagCodes)
    : []
  // Keeping a flag this request explains needs a note telling the student why
  // (Charles 2026-12-11); the server checks it again.
  const keptCodes = applyPlan.isFlagCase
    ? keptExplainedCodes(selectedRequest?.flagCodes, activeFlagCodes, flagCodesToClear)
    : []
  const keepHint = keepNoteHint(keptCodes)
  const keepError = keepNoteError(keptCodes, resolutionNote)

  const selectedStatusOption = sessionStatusOptions.find(
    (opt) => opt.attendance_session_status_id === editStatus
  )
  const isVoidedSelected = selectedStatusOption?.code === "voided"
  const isSaveDisabled =
    !editDate ||
    !editTimeIn ||
    !editTimeOut ||
    !editStatus ||
    !!editTimeError ||
    (editingSession != null &&
      editDate === formatDate(editingSession.date) &&
      editTimeIn === to24HourFormat(editingSession.timeIn) &&
      editTimeOut === to24HourFormat(editingSession.timeOut) &&
      editStatus === editingSession.statusId)
  const isAddSaveDisabled =
    !newSessionDate ||
    !newSessionTimeIn ||
    !newSessionTimeOut ||
    !!newSessionError
  // fetch student requests from database
  const refreshRequests = async () => {
    const res = await getAdviserPendingRequests()
    if (res.ok) setPendingRequests(res.data)
  }

  // trigger fetch on mount
  useEffect(() => {
    refreshRequests()
  }, [])

  useEffect(() => {
    const timeoutId = setTimeout(() => {
      setEditTimeError(
        validateEditTimeEdit(editDate, editTimeIn, editTimeOut, editTermRange)
      )
    }, 600)
    return () => clearTimeout(timeoutId)
  }, [editDate, editTimeIn, editTimeOut, editTermRange])

  useEffect(() => {
    const timeoutId = setTimeout(() => {
      setNewSessionError(
        validateEditTimeEdit(
          newSessionDate,
          newSessionTimeIn,
          newSessionTimeOut,
          editTermRange
        )
      )
    }, 600)
    return () => clearTimeout(timeoutId)
  }, [newSessionDate, newSessionTimeIn, newSessionTimeOut, editTermRange])

  const fetchStatsAndSections = useCallback(
    async (userId: string) => {
      const { data: statData, error: statError } = await supabase.rpc(
        "get_students_stats",
        { p_adviser_user_id: userId }
      )
      if (statError)
        console.error(
          "get_students_stats error:",
          statError.message,
          statError.details
        )
      if (statData) setStatData(statData)

      const { data: sectionData, error: sectionError } = await supabase.rpc(
        "get_sections",
        { p_adviser_user_id: userId }
      )
      if (sectionError)
        console.error(
          "get_sections error:",
          sectionError.message,
          sectionError.details
        )
      if (sectionData && statData) {
        const mappedSection = statData.map(
          (r: { section_id: string | null; section_name: string }) => ({
            id: r.section_id ?? "all",
            name: r.section_name,
          })
        )
        const sortedSection = [...mappedSection].sort((a, b) => {
          if (a.name === "All Sections") return -1
          if (b.name === "All Sections") return 1
          return a.name.localeCompare(b.name)
        })
        setSections(sortedSection)
      }
    },
    [supabase]
  )

  const fetchStudents = useCallback(
    async (userId: string) => {
      const { data, error } = await supabase.rpc("get_my_students", {
        p_adviser_user_id: userId,
      })
      if (error)
        console.error("get_my_students error:", error.message, error.details)
      if (data) setStudents(data)
    },
    [supabase]
  )

  useEffect(() => {
    supabase.auth.getUser().then(async ({ data: { user } }) => {
      const full: string = user?.user_metadata?.full_name ?? ""
      const parts = full.trim().split(" ")
      setFirstName(parts[0] ?? "")
      setLastName(parts.at(-1) ?? "")
      setInitials(((parts[0] ?? "")[0] ?? "") + ((parts.at(-1) ?? "")[0] ?? ""))
      setAvatarUrl(googleAvatarUrl(user))
      setUserId(user?.id ?? null)

      if (!user?.id) return

      const { data: requestTypeData } = await supabase
        .from("appeal_type")
        .select(`appeal_type_id, name`)
        .order("name")
      if (requestTypeData) setRequestTypes(requestTypeData)

      // fetch session status
      const { data: sessionStatusData } = await supabase
        .from("attendance_session_status")
        .select(`*`)
        .order("name")
      if (sessionStatusData) setSessionStatusOptions(sessionStatusData)
      await Promise.all([
        fetchStatsAndSections(user.id),
        fetchStudents(user.id),
      ])

      setIsPageLoading(false)
    })
  }, [supabase, fetchStatsAndSections, fetchStudents])

  const selectedStudent = selectedStudentKey
    ? students.find((s) => s.enrollment_id === selectedStudentKey) ?? null
    : null

  // A new student's Daily Time Record starts with every session shown.
  useEffect(() => {
    setDtrFlaggedOnly(false)
  }, [selectedStudentKey])

  /** The student a session belongs to (the Edit / details pop-ups may be open without the student's). */
  function sessionOwner(sessionId: string): Student | null {
    return students.find((s) => s.sessions.some((x) => x.id === sessionId)) ?? null
  }

  /** A request's linked session, when that student is on this roster. */
  function requestSession(r: PendingRequest | null): StudentSession | null {
    if (!r?.attendanceSessionId) return null
    const owner = students.find((s) => s.enrollment_id === r.enrollment_id)
    return owner?.sessions.find((x) => x.id === r.attendanceSessionId) ?? null
  }

  // Daily Time Record rows: newest first (get_my_students returns oldest first),
  // optionally only the sessions with active flags.
  const flaggedSessionCount = selectedStudent
    ? selectedStudent.sessions.filter((x) => x.isFlagged).length
    : 0
  // Off once no flag is left (e.g. the last one was just cleared), since the
  // toggle hides then.
  const dtrShowFlaggedOnly = dtrFlaggedOnly && flaggedSessionCount > 0
  const dtrSessions = selectedStudent
    ? [...selectedStudent.sessions]
        .reverse()
        .filter((x) => !dtrShowFlaggedOnly || x.isFlagged)
    : []
  // The pop-up only widens when a row's colored ⚑ counts need the room.
  const dtrLayout = dtrSize(selectedStudent?.sessions ?? [])

  const detailsStudent = sessionDetails
    ? students.find((s) => s.enrollment_id === sessionDetails.enrollmentId) ?? null
    : null
  const detailsSession =
    detailsStudent?.sessions.find((x) => x.id === sessionDetails?.sessionId) ?? null

  function openSessionDetails(enrollmentId: string, sessionId: string, fromRequestId?: string) {
    setSessionDetails({ enrollmentId, sessionId, fromRequestId })
  }

  /** Edit Session pop-up for a session (the Daily Time Record pencil, or Session details). */
  async function openEditSession(sess: StudentSession) {
    setEditingSession(sess)
    setEditDate(formatDate(sess.date))
    setEditTimeIn(to24HourFormat(sess.timeIn))
    setEditTimeOut(to24HourFormat(sess.timeOut))
    setEditTermRange(null)
    setEditStatus(sess.statusId)
    setVoidReason("")
    const owner = sessionOwner(sess.id)
    if (!owner) return
    const { data, error } = await supabase.rpc("get_section_term_range", {
      p_section_id: owner.section_id,
    })
    if (!error && data && data.length > 0) setEditTermRange(data[0])
  }

  /** Opens a request's review; a pending one moves to Under Review. */
  function openRequest(r: PendingRequest) {
    setSelectedRequest(r)

    if (r.status === "Pending Review" || r.statusCode === "pending") {
      setPendingRequests((prev) =>
        prev.map((req) =>
          req.appeal_id === r.appeal_id
            ? { ...req, status: "Under Review", statusCode: "under_review" }
            : req
        )
      )
    }

    startTransition(async () => {
      const res = await transitionToUnderReview(r.appeal_id)
      if (res.ok) {
        router.refresh()
      } else {
        console.error("Failed to advance request status:", res.error)
      }
    })
  }

  useAdviserBroadcast(supabase, {
    adviserUserId: userId,
    onChange: (payload) => {
      if (!userId) return
      if (payload.table === "appeal") {
        refreshRequests()
      }
      if (
        payload.table === "attendance_session" ||
        payload.table === "enrollment"
      ) {
        Promise.all([fetchStudents(userId), fetchStatsAndSections(userId)])
      }
      if (
        payload.table === "form_submission" ||
        payload.table === "form_requirement"
      ) {
        Promise.all([fetchStudents(userId), fetchStatsAndSections(userId)])
      }
      if (payload.table === "section") {
        Promise.all([fetchStudents(userId), fetchStatsAndSections(userId)])
        router.refresh()
      }
    },
  })

  const currentData = statData.find(
    (r) => r.section_name === selectedSection
  ) ?? {
    section_id: "",
    section_name: selectedSection,
    total: 0,
    completed: 0,
    in_progress: 0,
    pending_request: 0,
  }

  function buildStatCards() {
    return [
      {
        label: "Total Students",
        value: currentData?.total,
        Icon: IconUsers,
        onClick: () => {
          setActiveTab("list")
          clearListFilters()
        },
      },
      {
        label: "Completed",
        value: currentData?.completed,
        Icon: IconCircleCheck,
        onClick: () => {
          setActiveTab("list")
          clearListFilters()
          setActiveFilters({ status: ["Completed"] })
        },
      },
      {
        label: "In Progress",
        value: currentData?.in_progress,
        Icon: IconClock,
        onClick: () => {
          setActiveTab("list")
          clearListFilters()
          setActiveFilters({ status: ["In Progress"] })
        },
      },
      {
        label: "Pending Requests",
        value: currentData?.pending_request,
        Icon: IconAlertCircle,
        onClick: () => {
          setActiveTab("pending")
          clearPendingFilters()
          setPendingActiveFilters({
            status: ["Pending Review", "Under Review"],
          })
          setPendingPage(1)
        },
      },
    ]
  }

  const filtered = students.filter((s) => {
    const q = (headerSearch || tableSearch).trim().toLowerCase()
    const matchSearch =
      q === "" ||
      (s.student_name ?? "").toLowerCase().includes(q) ||
      (s.student_number ?? "").includes(q) ||
      (s.student_email ?? "").toLowerCase().includes(q)
    const matchSection =
      selectedSection === "All Sections" || s.section_name === selectedSection
    const matchFilters = (
      Object.entries(activeFilters) as [FilterField, string[]][]
    ).every(([field, values]) => {
      if (!values || values.length === 0) return true
      if (field === "status") return values.includes(s.status)
      if (field === "classification") return values.includes(s.classification)
      if (field === "site_location") return values.includes(s.site_location)
      if (field === "section") return values.includes(s.section_name)
      if (field === "program") return values.includes(s.program)
      if (field === "is_student_leader") {
        const label = s.is_student_leader ? "Student Leader" : "Student"
        return values.includes(label)
      }
      return true
    })
    return matchSearch && matchSection && matchFilters
  })

  const filteredPending = pendingRequests.filter((r) => {
    const q = pendingSearch.trim().toLowerCase()
    const matchSearch =
      q === "" ||
      r.student_name.toLowerCase().includes(q) ||
      (r.title ?? "").toLowerCase().includes(q)
    const matchSection =
      selectedSection === "All Sections" || r.section_name === selectedSection
    const matchFilters = (
      Object.entries(pendingActiveFilters) as [PendingFilterField, string[]][]
    ).every(([field, values]) => {
      if (!values || values.length === 0) return true
      return values.includes(r[field] as string)
    })
    return matchSearch && matchSection && matchFilters
  })

  const handleSort = (field: keyof Student) => {
    if (sortField === field) {
      setSortDirection((d) => (d === "asc" ? "desc" : "asc"))
    } else {
      setSortField(field)
      setSortDirection("asc")
    }
    setCurrentPage(1)
  }

  const sorted = sortField
    ? [...filtered].sort((a, b) => {
        const av = a[sortField]
        const bv = b[sortField]
        if (typeof av === "number" && typeof bv === "number") {
          return sortDirection === "asc" ? av - bv : bv - av
        }
        const as = String(av ?? "").toLowerCase()
        const bs = String(bv ?? "").toLowerCase()
        if (as < bs) return sortDirection === "asc" ? -1 : 1
        if (as > bs) return sortDirection === "asc" ? 1 : -1
        return 0
      })
    : filtered

  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize))
  const paginated = sorted.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize
  )

  const handlePendingSort = (field: keyof PendingRequest) => {
    if (pendingSortField === field) {
      setPendingSortDirection((d) => (d === "asc" ? "desc" : "asc"))
    } else {
      setPendingSortField(field)
      setPendingSortDirection("asc")
    }
    setPendingPage(1)
  }

  const sortedPending = pendingSortField
    ? [...filteredPending].sort((a, b) => {
        // "date" is display text ("Dec 11, 2026"), which sorts by month name:
        // sort by when the request was sent instead, time of day included.
        if (pendingSortField === "date") {
          const at = a.createdAt ? new Date(a.createdAt).getTime() || 0 : 0
          const bt = b.createdAt ? new Date(b.createdAt).getTime() || 0 : 0
          return pendingSortDirection === "asc" ? at - bt : bt - at
        }
        const av = a[pendingSortField]
        const bv = b[pendingSortField]
        if (typeof av === "number" && typeof bv === "number") {
          return pendingSortDirection === "asc" ? av - bv : bv - av
        }
        const as = String(av ?? "").toLowerCase()
        const bs = String(bv ?? "").toLowerCase()
        if (as < bs) return pendingSortDirection === "asc" ? -1 : 1
        if (as > bs) return pendingSortDirection === "asc" ? 1 : -1
        return 0
      })
    : filteredPending

  const totalPendingPages = Math.max(
    1,
    Math.ceil(sortedPending.length / pendingPageSize)
  )
  const paginatedPending = sortedPending.slice(
    (pendingPage - 1) * pendingPageSize,
    pendingPage * pendingPageSize
  )

  const statCards = buildStatCards()

  const hasListFilters =
    headerSearch.trim() !== "" ||
    tableSearch.trim() !== "" ||
    totalActiveFilters > 0
  const totalPendingActiveFilters = Object.values(pendingActiveFilters).reduce(
    (sum, arr) => sum + (arr?.length ?? 0),
    0
  )
  const hasPendingFilters =
    pendingSearch.trim() !== "" || totalPendingActiveFilters > 0

  function clearListFilters() {
    clearAllFilters()
    router.replace(`${navRoutes["My Students"]}`)
  }

  function clearPendingFilters() {
    setPendingSearch("")
    setPendingActiveFilters({})
    router.replace(`${navRoutes["My Students"]}`)
  }

  async function handleViewAttachment(storagePath: string) {
    const { data, error } = await supabase.storage
      .from("request-attachments")
      .createSignedUrl(storagePath, 60 * 20) // 20 min

    if (error || !data?.signedUrl) {
      console.error("Signed URL error:", error)
      alert("Failed to open attachment")
      return
    }

    window.open(data.signedUrl, "_blank")
  }

  async function handleRoleChange() {
    if (!selectedStudent || !userId) return

    const { error } = await supabase.rpc("update_student_role", {
      p_adviser_user_id: userId,
      p_enrollment_id: selectedStudent.enrollment_id,
    })

    if (error) {
      console.error("update_student_role: ", error.message, error.details)
      return
    }

    setStudents((prev) =>
      prev.map((s) =>
        s.enrollment_id === selectedStudent.enrollment_id
          ? { ...s, is_student_leader: !s.is_student_leader }
          : s
      )
    )
  }

  async function handleRoleChangeFor(student: Student | undefined, validUntil: string | null = null) {
    if (!student || !userId) return

    const { error } = await supabase.rpc("update_student_role", {
      p_adviser_user_id: userId,
      p_enrollment_id: student.enrollment_id,
      p_leader_role_expires_at: student.is_student_leader ? null : validUntil,
    })

    if (error) {
      console.error("update_student_role: ", error.message, error.details)
      return
    }

    setStudents((prev) =>
      prev.map((s) =>
        s.enrollment_id === student.enrollment_id
          ? { ...s, is_student_leader: !s.is_student_leader }
          : s
      )
    )
  }

  async function handleSaveSession() {
    setIsEditing(true)
    const validationError = validateEditTimeEdit(
      editDate,
      editTimeIn,
      editTimeOut,
      editTermRange
    )
    setEditTimeError(validationError)
    // The session's own student: Edit can be opened from Session details while
    // the student pop-up is closed (e.g. from a request's review).
    const owner = editingSession ? sessionOwner(editingSession.id) : null
    if (validationError || !editingSession || !owner || !userId)
      return

    const updatedSession: StudentSession = {
      ...editingSession,
      date: formatDateReadable(editDate),
      timeIn: to12HourFormat(editTimeIn),
      timeOut: to12HourFormat(editTimeOut),
      statusId: editStatus,
    }

    const updatedSessions = owner.sessions.map((s) =>
      s.id === editingSession.id ? updatedSession : s
    )

    const updatedStudent = { ...owner, sessions: updatedSessions }

    const {
      data: { user },
    } = await supabase.auth.getUser()

    const { error } = await supabase.rpc("update_attendance_session", {
      p_attendance_session_id: editingSession.id,
      p_adviser_user_id: user?.id,
      p_session_date: editDate,
      p_time_in: editTimeIn,
      p_time_out: editTimeOut,
      p_attendance_session_status_id: editStatus,
      p_void_reason: isVoidedSelected ? voidReason : null,
    })

    if (error) {
      console.error(
        "update_attendance_session error:",
        error.message,
        error.details
      )
      return
    }

    setStudents((prev) =>
      prev.map((s) =>
        s.enrollment_id === updatedStudent.enrollment_id ? updatedStudent : s
      )
    )

    setEditingSession(null)
    setIsEditing(false)
    await fetchStudents(userId)
  }

  async function handleAddSession() {
    setIsAdding(true)
    const validationError = validateEditTimeEdit(
      newSessionDate,
      newSessionTimeIn,
      newSessionTimeOut,
      editTermRange
    )
    setNewSessionError(validationError)
    if (validationError || !selectedStudent || !userId) return

    const {
      data: { user },
    } = await supabase.auth.getUser()

    const { error } = await supabase.rpc("create_attendance_session", {
      p_enrollment_id: selectedStudent.enrollment_id,
      p_session_date: newSessionDate,
      p_time_in: newSessionTimeIn,
      p_time_out: newSessionTimeOut,
    })

    if (error) {
      console.error(
        "create_attendance_session error:",
        error.message,
        error.details
      )
      return
    }

    setAddingSession(false)
    setIsAdding(false)
    await fetchStudents(userId)
  }

  function validateEditTimeEdit(
    date: string,
    timeIn: string,
    timeOut: string,
    termRange: { start_date: string; end_date: string } | null
  ): string {
    if (!date || !timeIn || !timeOut) return ""

    if (date > today) {
      return "Date cannot be in the future."
    }

    if (termRange) {
      if (date < termRange.start_date || date > termRange.end_date) {
        return `Date must be within the term (${formatDateReadable(
          termRange.start_date
        )} to ${formatDateReadable(termRange.end_date)}).`
      }
    }

    if (timeOut <= timeIn) {
      return "Time out must be later than time in."
    }

    return ""
  }

  async function handleSignOut() {
    await signOutWithAudit()
    router.push("/")
    router.refresh()
  }

  function requestTypeStyle(type: string): { bg: string; color: string } {
    const map: Record<string, { bg: string; color: string }> = {
      "Excused Absence": { bg: "#FEF3C7", color: "#92400E" },
      "Hour Adjustment": { bg: "#DBEAFE", color: "#1E40AF" },
      "Form Submission": { bg: "#FCE7F3", color: "#9D174D" },
      Others: { bg: "#F3F4F6", color: "#374151" },
    }
    return map[type] ?? { bg: "#F3F4F6", color: "#374151" }
  }

  const EXPORT_COLUMNS: { key: keyof Student; label: string }[] = [
    { key: "section_name", label: "Course Code" },
    { key: "student_name", label: "Student Name" },
    { key: "student_number", label: "Student Number" },
    { key: "sais_id", label: "SAIS ID" },
    { key: "student_email", label: "Email"},
    { key: "site_location", label: "Site Location" },
    { key: "program", label: "Program" },
    { key: "classification", label: "Classification" },
    { key: "is_student_leader", label: "Role" },
    { key: "status", label: "Status" },
    { key: "hours_logged", label: "Hours Logged" },
    // { key: "total_hours", label: "Total Hours" },
    { key: "completion_percentage", label: "Completion Percentage" },
  ]

  function toggleExportColumn(key: string) {
    setExportColumns((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    )
  }

  async function handleExportCSV() {
    setIsExporting(true)
    const rows = filtered.filter(
      (s) =>
        exportSection === "All Sections" || s.section_name === exportSection
    )
    const cols = EXPORT_COLUMNS.filter((c) => exportColumns.includes(c.key))

    const formatCell = (s: Student, key: keyof Student) => {
      if (key === "is_student_leader")
        return s.is_student_leader ? "Student Leader" : "Student"
      return s[key] ?? ""
    }

    const escape = (val: unknown) => `"${String(val).replace(/"/g, '""')}"`

    const header = cols.map((c) => escape(c.label)).join(",")
    const body = rows
      .map((s) => cols.map((c) => escape(formatCell(s, c.key))).join(","))
      .join("\n")

    const csv = `${header}\n${body}`
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" })
    const url = URL.createObjectURL(blob)
    const courseCode = students[0]?.section_name ?? null
    const sectionId = students[0]?.section_id
    let termYear: number | null = null
    if (sectionId) {
      const { data, error } = await supabase.rpc("get_section_term_range", {p_section_id: sectionId,})
      if (!error && data && data.length > 0) {
        const { start_date } = data[0]
        const parsed = parseInt(start_date?.slice(0, 4), 10)
        if (!Number.isNaN(parsed)) termYear = parsed
      }
    }
    const yearRange = termYear ? `${termYear - 1}-${termYear}` : `${new Date().getFullYear() - 1}-${new Date().getFullYear()}` // fallback

    const link = document.createElement("a")
    link.href = url
    link.download = `${courseCode} Students A.Y.${yearRange}.csv`
    link.click()
    URL.revokeObjectURL(url)
    setIsExporting(false)
    setExportStudent(false)
  }

  function getSortIcons(activeField: string, currentField: string, direction: "asc" | "desc") {
    const isActive = activeField === currentField
    const isAsc = isActive && direction === "asc"
    const isDesc = isActive && direction === "desc"

    return (
      <span
        style={{
          display: "inline-flex",
          flexDirection: "column",
          marginLeft: 6,
        }}
      >
        <IconChevronUp
          size={12}
          stroke={2}
          style={{
            color: isAsc ? "var(--maroon)" : "#CFCFCF",
            marginBottom: -2,
          }}
        />
        <IconChevronDown
          size={12}
          stroke={2}
          style={{
            color: isDesc ? "var(--maroon)" : "#CFCFCF",
            marginTop: -2,
          }}
        />
      </span>
    )
  }

  const BoundSidebar = () => (
    <Sidebar
      open={sidebarOpen}
      activeNav="My Students"
      onToggle={() => setSidebarOpen((o) => !o)}
      onNavClick={(label) => {
        setSidebarOpen(false)
        router.push(navRoutes[label])
      }}
      onSignOut={handleSignOut}
    />
  )

  if (isPageLoading) {
    return (
      <>
        <style>{dashboardStyles}</style>
        <ChartStyles />
        <LoadingPage Sidebar={BoundSidebar} />
      </>
    )
  }
  return (
    <>
      <style>{myStudentsStyles}</style>
      <ChartStyles />

      <div className="db-root">
        <Sidebar
          open={sidebarOpen}
          activeNav="My Students"
          onToggle={() => {
            setSidebarOpen((o) => !o)
            setShowFilterPanel(false)
          }}
          onNavClick={(label) => {
            setSidebarOpen(false)
            router.push(navRoutes[label])
          }}
          onSignOut={handleSignOut}
        />

        {sidebarOpen && (
          <div
            className="sb-overlay"
            onClick={() => {
              setSidebarOpen(false)
              setShowFilterPanel(false)
            }}
            aria-hidden="true"
          />
        )}

        <div className="main-wrapper">
          <main className="main">
            {/* Header */}
            <header className="header">
              <h1 className="header-greeting">My Students</h1>
              <FacilitatorProfilePill
                name={lastName ? `${lastName}, ${firstName}` : "Facilitator"}
                avatarUrl={avatarUrl}
                initials={initials}
              />
            </header>

            <div className="body">
              {/* Sections filter */}
              <div className="overview-header">
                <div className="overview-label">Class Overview</div>
                {/* <div style={{ position: "relative" }} onMouseLeave={() => setSectionDropdownOpen(false)}>
                <button
                  className="sections-btn"
                  onClick={() => setSectionDropdownOpen((o) => !o)}
                >
                  {selectedSection} <IconChevronDown size={13} stroke={2} />
                </button>

                {sectionDropdownOpen && (
                  <div
                    style={{
                      position: "absolute",
                      top: "100%",
                      right: 0,
                      paddingTop: 6,
                      zIndex: 10,
                    }}
                  >
                    <div
                      style={{
                        background: "var(--white)",
                        border: "1px solid var(--border)",
                        borderRadius: 10,
                        boxShadow: "var(--shadow)",
                        minWidth: 160,
                        overflow: "hidden",
                      }}
                    >
                      {sections.map((s) => (
                        <div
                          key={s.id}
                          onClick={() => {
                            setSelectedSection(s.name)
                            setSectionDropdownOpen(false)
                            setCurrentPage(1)
                            setAnimKey((k) => k + 1)
                            setSectionKey((k) => k + 1)
                          }}
                          className={`block w-full px-4 py-2.25 text-left text-[13px] cursor-pointer border-none font-sans hover:bg-green/30 ${
                            s.name === selectedSection
                              ? "font-semibold bg-green text-white"
                              : "font-normal text-text"
                          }`}
                        >
                          {s.name}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div> */}
              </div>

              {/* Stat cards */}
              <div className="stat-cards">
                {statCards.map(({ label, value, Icon, onClick }) => (
                  <button
                    key={label}
                    className="db-kpi-card db-kpi-card--interactive"
                    onClick={onClick}
                    aria-label={`${label}: ${value}`}
                  >
                    <div className="db-kpi-header">
                      <span className="db-kpi-label">{label}</span>
                    </div>
                    <div className="db-kpi-value">{value}</div>
                    <div className="db-kpi-deco">
                      <Icon size={110} stroke={1.2} />
                    </div>
                  </button>
                ))}
              </div>

              {/* Tabs */}
              <div className="page-tabs">
                <button
                  className={`page-tab${
                    activeTab === "list" ? " page-tab-active" : ""
                  }`}
                  onClick={() => setActiveTab("list")}
                >
                  <IconUsers size={16} stroke={1.75} />
                  Student List
                </button>
                <button
                  className={`page-tab${
                    activeTab === "pending" ? " page-tab-active" : ""
                  }`}
                  onClick={() => setActiveTab("pending")}
                >
                  <FaRegQuestionCircle size={16} />
                  Request List
                </button>
              </div>

              {/* Body */}
              <div className="ms-body">
                {activeTab === "list" ? (
                  <div className="adv-table-card">
                    <div className="adv-table-toolbar">
                      <div>
                        <div className="adv-table-title">All Students</div>
                        <div className="adv-table-count">
                          {filtered.length} student
                          {filtered.length !== 1 ? "s" : ""} found
                        </div>
                      </div>
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 12,
                          marginLeft: "auto",
                        }}
                      >
                        <div className="adv-search-bar">
                          <IconSearch
                            size={16}
                            stroke={1.75}
                            color="var(--muted)"
                          />
                          <input
                            className="adv-search-input"
                            value={tableSearch}
                            onChange={(e) => {
                              setTableSearch(e.target.value)
                              setHeaderSearch("")
                              setCurrentPage(1)
                            }}
                            placeholder="Search..."
                          />
                        </div>

                        {/* Filter Button */}
                        <div
                          ref={filterPanelRef}
                          style={{ position: "relative" }}
                        >
                          <button
                            className="adv-filter-btn"
                            onClick={() => setShowFilterPanel((v) => !v)}
                            style={{
                              width: 60,
                              height: 38,
                              border: `1.5px solid ${
                                totalActiveFilters > 0
                                  ? "var(--maroon)"
                                  : "var(--green)"
                              }`,
                              borderRadius: 999,
                              background: "white",
                              color:
                                totalActiveFilters > 0
                                  ? "var(--maroon)"
                                  : "var(--green)",
                              fontSize: 22,
                              cursor: "pointer",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                              transition: "0.2s ease",
                              position: "relative",
                            }}
                          >
                            <IconFilter size={18} stroke={1.75} />
                            {totalActiveFilters > 0 && (
                              <span
                                style={{
                                  position: "absolute",
                                  top: -6,
                                  right: -6,
                                  background: "var(--maroon)",
                                  color: "#fff",
                                  borderRadius: "50%",
                                  width: 16,
                                  height: 16,
                                  fontSize: 9,
                                  fontWeight: 700,
                                  display: "inline-flex",
                                  alignItems: "center",
                                  justifyContent: "center",
                                }}
                              >
                                {totalActiveFilters}
                              </span>
                            )}
                          </button>

                          {showFilterPanel && (
                            <div
                              style={{
                                position: "absolute",
                                top: "calc(100% + 8px)",
                                right: 0,
                                background: "var(--white)",
                                border: "1px solid var(--border)",
                                borderRadius: 14,
                                boxShadow: "0 8px 24px rgba(0,0,0,0.12)",
                                zIndex: 100,
                                padding: 16,
                              }}
                            >
                              <div
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  justifyContent: "space-between",
                                  marginBottom: 12,
                                }}
                              >
                                <span
                                  style={{
                                    fontSize: 12,
                                    fontWeight: 700,
                                    color: "var(--muted)",
                                    textTransform: "uppercase",
                                    letterSpacing: "0.5px",
                                  }}
                                >
                                  Filters
                                </span>
                                {totalActiveFilters > 0 && (
                                  <button
                                    onClick={() => {
                                      setActiveFilters({})
                                      setCurrentPage(1)
                                    }}
                                    style={{
                                      background: "none",
                                      border: "none",
                                      cursor: "pointer",
                                      fontSize: 11.5,
                                      color: "var(--maroon)",
                                      fontWeight: 600,
                                      fontFamily: "var(--font)",
                                      padding: 0,
                                    }}
                                  >
                                    Clear all
                                  </button>
                                )}
                              </div>

                              <div style={{ display: "flex", gap: 24 }}>
                                {filterGroups.map(
                                  ({ label, field, values }) => {
                                    const opts = values()
                                    if (opts.length === 0) return null
                                    const checked = activeFilters[field] ?? []
                                    return (
                                      <div
                                        key={field}
                                        style={{ minWidth: 130 }}
                                      >
                                        <div
                                          style={{
                                            fontSize: 11,
                                            fontWeight: 700,
                                            color: "var(--text)",
                                            marginBottom: 8,
                                            textTransform: "uppercase",
                                            letterSpacing: "0.4px",
                                          }}
                                        >
                                          {label}
                                        </div>
                                        <div
                                          style={{
                                            display: "flex",
                                            flexDirection: "column",
                                            gap: 6,
                                          }}
                                        >
                                          {opts.map((v) => (
                                            <label
                                              key={v}
                                              style={{
                                                display: "flex",
                                                alignItems: "center",
                                                gap: 8,
                                                cursor: "pointer",
                                                fontSize: 13,
                                                color: "var(--text)",
                                                fontFamily: "var(--font)",
                                              }}
                                            >
                                              <input
                                                type="checkbox"
                                                checked={checked.includes(v)}
                                                onChange={() =>
                                                  toggleFilter(field, v)
                                                }
                                                style={{
                                                  accentColor: "var(--maroon)",
                                                  width: 14,
                                                  height: 14,
                                                  cursor: "pointer",
                                                  flexShrink: 0,
                                                }}
                                              />
                                              {v}
                                            </label>
                                          ))}
                                        </div>
                                      </div>
                                    )
                                  }
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                        {/* {hasListFilters && (
                        <button className="adv-filter-btn" onClick={clearListFilters} style={{ color: "var(--maroon)", borderColor: "var(--maroon)" }}>
                          <IconX size={13} stroke={2} /> Clear
                        </button>
                      )} */}
                        {/* Export button */}
                        <button
                          className="sections-btn"
                          onClick={() => {
                            setExportSection(selectedSection)
                            setExportStudent(true)
                          }}
                          style={{
                            padding: "8px 18px",
                            fontSize: 13.5,
                          }}
                        >
                          <IconDownload size={16} stroke={2} />
                          Export CSV
                        </button>
                      </div>
                    </div>

                    <div className="adv-table-wrapper">
                      <table className="adv-table">
                        <thead className="pt-0">
                          <tr>
                            {[
                              {
                                field: "student_name" as const,
                                label: "Student",
                              },
                              {
                                field: "site_location" as const,
                                label: "Site Location",
                              },
                              { field: "program" as const, label: "Program" },
                              {
                                field: "classification" as const,
                                label: "Classification",
                              },
                              { field: "status" as const, label: "Status" },
                              {
                                field: "hours_logged" as const,
                                label: "Hours Logged",
                              },
                            ].map((col) => (
                              <th key={col.field}>
                                <button
                                  onClick={() => handleSort(col.field)}
                                  style={{
                                    display: "flex",
                                    alignItems: "center",
                                    gap: 4,
                                    background: "none",
                                    border: "none",
                                    padding: 0,
                                    cursor: "pointer",
                                    fontFamily: "var(--font)",
                                    fontSize: 11,
                                    fontWeight: 700,
                                    color: "var(--maroon)",
                                    letterSpacing: "0.6px",
                                    textTransform: "uppercase",
                                  }}
                                  aria-label={`Sort by ${col.label}`}
                                >
                                  {col.label}
                                  {getSortIcons(sortField ?? "", col.field, sortDirection)}
                                </button>
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {filtered.length === 0 ? (
                            <tr key="empty-row">
                              <td colSpan={6} className="adv-empty">
                                No students match your search.
                              </td>
                            </tr>
                          ) : (
                            paginated.map((s) => {
                              const cfg = statusConfig[s.status]
                              const initials = s.student_name
                                ?.split(" ")
                                .slice(0, 2)
                                .map((w: string) => w[0])
                                .join("")
                                .toUpperCase()
                              return (
                                <tr
                                  key={s.enrollment_id}
                                  onClick={() =>
                                    setSelectedStudentKey(s.enrollment_id)
                                  }
                                >
                                  <td>
                                    {/* <div className="ms-student-name">{s.student_name}</div>
                                  <div className="ms-student-no">{s.student_number}</div> */}
                                    <div className="ms-request-student">
                                      <div className="ms-request-avatar">
                                        {s.student_avatar_url ? (
                                          <img
                                            src={s.student_avatar_url}
                                            alt=""
                                            referrerPolicy="no-referrer"
                                            style={{
                                              width: "100%",
                                              height: "100%",
                                              borderRadius: "50%",
                                              objectFit: "cover",
                                            }}
                                          />
                                        ) : (
                                          initials
                                        )}
                                      </div>
                                      <div>
                                        <div className="ms-request-name">
                                          {s.student_name}
                                        </div>
                                        <div className="ms-request-meta">
                                          {s.student_number} · {s.sais_id} ·{" "}
                                          {s.section_name}
                                        </div>
                                      </div>
                                    </div>
                                  </td>
                                  <td>
                                    <span className="ms-site-badge">
                                      {s.site_location}
                                    </span>
                                  </td>
                                  <td>
                                    <span className="ms-site-badge">
                                      {s.program}
                                    </span>
                                  </td>
                                  <td>
                                    <span className="ms-site-badge">
                                      {s.classification}
                                    </span>
                                  </td>
                                  <td>
                                    <span
                                      className="ms-status-badge"
                                      style={{
                                        background: cfg.bg,
                                        color: cfg.color,
                                      }}
                                    >
                                      {cfg.label}
                                    </span>
                                  </td>
                                  <td className="ms-hours-cell">
                                    <div className="ms-hours-label">
                                      <span>
                                        {s.hours_logged}/{s.total_hours} hrs
                                      </span>
                                      <span>{s.completion_percentage}%</span>
                                    </div>
                                    <AnimatedBar
                                      pct={s.completion_percentage}
                                      color={progressColor(s.status)}
                                    />
                                  </td>
                                </tr>
                              )
                            })
                          )}
                        </tbody>
                      </table>
                    </div>

                    {/* Pagination */}
                    <div className="adv-pagination">
                      <div className="adv-pagination-info">
                        Showing{" "}
                        {filtered.length === 0
                          ? 0
                          : (currentPage - 1) * pageSize + 1}
                        –{Math.min(currentPage * pageSize, filtered.length)} of{" "}
                        {filtered.length} students
                      </div>
                      <div className="adv-pagination-controls">
                        <button
                          className="adv-page-btn adv-page-btn-nav"
                          disabled={currentPage === 1}
                          onClick={() =>
                            setCurrentPage((p) => Math.max(1, p - 1))
                          }
                          aria-label="Previous page"
                        >
                          &#8249;
                        </button>
                        {getPageNumbers(currentPage, totalPages).map((p, idx) =>
                          p === "..." ? (
                            <span
                              key={`ellipsis-${idx}`}
                              style={{
                                width: 28,
                                height: 28,
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                fontSize: 12,
                                color: "var(--muted)",
                              }}
                            >
                              &#8230;
                            </span>
                          ) : (
                            <button
                              key={p}
                              onClick={() => {
                                setCurrentPage(p)
                              }}
                              style={{
                                width: 28,
                                height: 28,
                                borderRadius: 6,
                                border: "1px solid var(--border)",
                                background:
                                  p === currentPage
                                    ? "var(--maroon)"
                                    : "var(--white)",
                                color:
                                  p === currentPage ? "#fff" : "var(--text)",
                                fontWeight: p === currentPage ? 700 : 500,
                                cursor: "pointer",
                                fontSize: 12,
                                fontFamily: "var(--font)",
                              }}
                            >
                              {p}
                            </button>
                          )
                        )}
                        <button
                          className="adv-page-btn adv-page-btn-nav"
                          disabled={currentPage === totalPages}
                          onClick={() =>
                            setCurrentPage((p) => Math.min(totalPages, p + 1))
                          }
                          aria-label="Next page"
                        >
                          &#8250;
                        </button>
                      </div>
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 6,
                          fontSize: 12.5,
                          color: "var(--muted)",
                        }}
                      >
                        <span>Rows per page:</span>
                        <select
                          value={pageSize}
                          onChange={(e) => {
                            setPageSize(Number(e.target.value))
                            setCurrentPage(1)
                          }}
                          style={{
                            border: "1.5px solid var(--border)",
                            borderRadius: 8,
                            padding: "4px 8px",
                            fontSize: 12.5,
                            fontFamily: "var(--font)",
                            color: "var(--text)",
                            background: "var(--white)",
                            cursor: "pointer",
                            outline: "none",
                          }}
                        >
                          {[5, 10, 20, 50].map((n) => (
                            <option key={n} value={n}>
                              {n}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="adv-table-card">
                    <div className="adv-table-toolbar">
                      <div>
                        <div className="adv-table-title">All Requests</div>
                        <div className="adv-table-count">
                          {filteredPending.length} request
                          {filteredPending.length !== 1 ? "s" : ""} found
                        </div>
                      </div>
                      <div
                        style={{
                          display: "flex",
                          alignItems: "center",
                          gap: 12,
                          marginLeft: "auto",
                        }}
                      >
                        {/* Search bar */}
                        <div className="adv-search-bar">
                          <IconSearch
                            size={16}
                            stroke={1.75}
                            color="var(--muted)"
                          />
                          <input
                            className="adv-search-input"
                            value={pendingSearch}
                            onChange={(e) => {
                              setPendingSearch(e.target.value)
                              setPendingPage(1)
                            }}
                            placeholder="Search..."
                          />
                        </div>

                        {/* Unified Filter Button */}
                        <div
                          ref={pendingFilterPanelRef}
                          style={{ position: "relative" }}
                        >
                          <button
                            className="adv-filter-btn"
                            onClick={() => setShowPendingFilterPanel((v) => !v)}
                            style={{
                              width: 60,
                              height: 38,
                              border: `1.5px solid ${
                                totalPendingActiveFilters > 0
                                  ? "var(--maroon)"
                                  : "var(--green)"
                              }`,
                              borderRadius: 999,
                              background: "white",
                              color:
                                totalPendingActiveFilters > 0
                                  ? "var(--maroon)"
                                  : "var(--green)",
                              fontSize: 22,
                              cursor: "pointer",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                              transition: "0.2s ease",
                              position: "relative",
                            }}
                          >
                            <IconFilter size={18} stroke={1.75} />
                            {totalPendingActiveFilters > 0 && (
                              <span
                                style={{
                                  position: "absolute",
                                  top: -6,
                                  right: -6,
                                  background: "var(--maroon)",
                                  color: "#fff",
                                  borderRadius: "50%",
                                  width: 16,
                                  height: 16,
                                  fontSize: 9,
                                  fontWeight: 700,
                                  display: "inline-flex",
                                  alignItems: "center",
                                  justifyContent: "center",
                                }}
                              >
                                {totalPendingActiveFilters}
                              </span>
                            )}
                          </button>

                          {showPendingFilterPanel && (
                            <div
                              style={{
                                position: "absolute",
                                top: "calc(100% + 8px)",
                                right: 0,
                                background: "var(--white)",
                                border: "1px solid var(--border)",
                                borderRadius: 14,
                                boxShadow: "0 8px 24px rgba(0,0,0,0.12)",
                                zIndex: 100,
                                padding: 16,
                              }}
                            >
                              <div
                                style={{
                                  display: "flex",
                                  alignItems: "center",
                                  justifyContent: "space-between",
                                  marginBottom: 12,
                                }}
                              >
                                <span
                                  style={{
                                    fontSize: 12,
                                    fontWeight: 700,
                                    color: "var(--muted)",
                                    textTransform: "uppercase",
                                    letterSpacing: "0.5px",
                                  }}
                                >
                                  Filters
                                </span>
                                {totalPendingActiveFilters > 0 && (
                                  <button
                                    onClick={() => {
                                      setPendingActiveFilters({})
                                    }}
                                    style={{
                                      background: "none",
                                      border: "none",
                                      cursor: "pointer",
                                      fontSize: 11.5,
                                      color: "var(--maroon)",
                                      fontWeight: 600,
                                      fontFamily: "var(--font)",
                                      padding: 0,
                                    }}
                                  >
                                    Clear all
                                  </button>
                                )}
                              </div>
                              <div style={{ display: "flex", gap: 24 }}>
                                {pendingFilterGroups.map(
                                  ({ label, field, values }) => {
                                    const opts = values()
                                    if (opts.length === 0) return null
                                    const checked =
                                      pendingActiveFilters[field] ?? []
                                    return (
                                      <div
                                        key={field}
                                        style={{ minWidth: 130 }}
                                      >
                                        <div
                                          style={{
                                            fontSize: 11,
                                            fontWeight: 700,
                                            color: "var(--text)",
                                            marginBottom: 8,
                                            textTransform: "uppercase",
                                            letterSpacing: "0.4px",
                                          }}
                                        >
                                          {label}
                                        </div>
                                        <div
                                          style={{
                                            display: "flex",
                                            flexDirection: "column",
                                            gap: 6,
                                          }}
                                        >
                                          {opts.map((v) => (
                                            <label
                                              key={v}
                                              style={{
                                                display: "flex",
                                                alignItems: "center",
                                                gap: 8,
                                                cursor: "pointer",
                                                fontSize: 13,
                                                color: "var(--text)",
                                                fontFamily: "var(--font)",
                                              }}
                                            >
                                              <input
                                                type="checkbox"
                                                checked={checked.includes(v)}
                                                onChange={() =>
                                                  togglePendingFilter(field, v)
                                                }
                                                style={{
                                                  accentColor: "var(--maroon)",
                                                  width: 14,
                                                  height: 14,
                                                  cursor: "pointer",
                                                  flexShrink: 0,
                                                }}
                                              />
                                              {v}
                                            </label>
                                          ))}
                                        </div>
                                      </div>
                                    )
                                  }
                                )}
                              </div>
                            </div>
                          )}
                        </div>

                        {/* {hasPendingFilters && (
                        <button className="adv-filter-btn" onClick={clearPendingFilters} style={{ color: "var(--maroon)", borderColor: "var(--maroon)" }}>
                          <IconX size={13} stroke={2} /> Clear
                        </button>
                      )} */}
                      </div>
                    </div>

                    {filteredPending.length === 0 ? (
                      <div className="adv-empty">No requests found.</div>
                    ) : (
                      <>
                        <div className="ms-requests-thead">
                          {[
                            {
                              field: "student_name" as const,
                              label: "Student",
                            },
                            {
                              field: "appeal_type_name" as const,
                              label: "Type",
                            },
                            { field: "status" as const, label: "Status" },
                            { field: "date" as const, label: "Date" },
                          ].map((col) => (
                            <button
                              key={col.field}
                              onClick={() => handlePendingSort(col.field)}
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: 4,
                                background: "none",
                                border: "none",
                                padding: 0,
                                cursor: "pointer",
                                fontFamily: "var(--font)",
                              }}
                              aria-label={`Sort by ${col.label}`}
                            >
                              {col.label}
                              {getSortIcons(pendingSortField ?? "", col.field, pendingSortDirection)}
                            </button>
                          ))}
                          <span>Details</span>
                          <span>Attachment</span>
                        </div>
                        <div className="ms-requests-list">
                          {paginatedPending.map((r, i) => {
                            const typeStyle = requestTypeStyle(
                              r.appeal_type_name
                            )
                            const initials = r.student_name
                              ?.split(" ")
                              .slice(0, 2)
                              .map((w: string) => w[0])
                              .join("")
                              .toUpperCase()

                            // Define clean history badges
                            const getStatusBadge = (status: string) => {
                              if (status === "Approved")
                                return { bg: "#D1FAE5", color: "#065F46" }
                              if (status === "Rejected")
                                return { bg: "#FEE2E2", color: "#991B1B" }
                              if (status === "Pending Review")
                                return { bg: "#FEF3C7", color: "#92400E" }
                              if (status === "Under Review")
                                return { bg: "#DBEAFE", color: "#1E40AF" }
                              return { bg: "#F3F4F6", color: "#374151" } // Open
                            }
                            const badge = getStatusBadge(r.status)

                            return (
                              <div
                                key={r.appeal_id || i}
                                className="ms-request-row"
                                onClick={() => openRequest(r)}
                              >
                                <div className="ms-request-student">
                                  <div className="ms-request-avatar">
                                    {r.student_avatar_url ? (
                                      <img
                                        src={r.student_avatar_url}
                                        alt=""
                                        referrerPolicy="no-referrer"
                                        style={{
                                          width: "100%",
                                          height: "100%",
                                          borderRadius: "50%",
                                          objectFit: "cover",
                                        }}
                                      />
                                    ) : (
                                      initials
                                    )}
                                  </div>
                                  <div>
                                    <div className="ms-request-name">
                                      {r.student_name}
                                    </div>
                                    <div className="ms-request-meta">
                                      {r.student_number} · {r.section_name}
                                    </div>
                                  </div>
                                </div>
                                <div>
                                  <span
                                    className="ms-request-type"
                                    style={{
                                      background: typeStyle.bg,
                                      color: typeStyle.color,
                                    }}
                                  >
                                    {r.appeal_type_name}
                                  </span>
                                </div>
                                <div>
                                  <span
                                    className="ms-status-badge"
                                    style={{
                                      background: badge.bg,
                                      color: badge.color,
                                    }}
                                  >
                                    {r.status}
                                  </span>
                                </div>
                                <div className="ms-request-date">{r.date}</div>

                                {/* Separated Title and Note - No Triple Pipes! */}
                                <div>
                                  <div
                                    className="ms-request-name"
                                    style={{ fontSize: "13px" }}
                                  >
                                    {r.title}
                                  </div>
                                  <div
                                    className="ms-request-note"
                                    style={{ marginTop: "2px" }}
                                  >
                                    {r.note}
                                  </div>
                                </div>

                                <div className="ms-attachment-tag">
                                  {r.attachments?.length > 0 ? (
                                    <>
                                      <IconPaperclip size={13} stroke={1.75} />
                                      {r.attachments.length} file
                                      {r.attachments.length !== 1 ? "s" : ""}
                                    </>
                                  ) : (
                                    <span style={{ opacity: 0.35 }}>—</span>
                                  )}
                                </div>
                              </div>
                            )
                          })}
                        </div>
                        {/* Pagination */}
                        <div className="adv-pagination">
                          <div className="adv-pagination-info">
                            Showing{" "}
                            {filteredPending.length === 0
                              ? 0
                              : (pendingPage - 1) * pendingPageSize + 1}
                            –
                            {Math.min(
                              pendingPage * pendingPageSize,
                              filteredPending.length
                            )}{" "}
                            of {filteredPending.length}
                          </div>
                          <div className="adv-pagination-controls">
                            <button
                              className="adv-page-btn adv-page-btn-nav"
                              disabled={pendingPage === 1}
                              onClick={() => setPendingPage((p) => Math.max(1, p - 1))}
                            >
                              &#8249;
                            </button>
                            {getPageNumbers(pendingPage, totalPendingPages).map((p, idx) =>
                              p === "..." ? (
                                <span
                                  key={`ellipsis-${idx}`}
                                  style={{
                                    width: 28,
                                    height: 28,
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "center",
                                    fontSize: 12,
                                    color: "var(--muted)",
                                  }}
                                >
                                  &#8230;
                                </span>
                              ) : (
                                <button
                                  key={p}
                                  className={`adv-page-btn${p === pendingPage ? " adv-page-btn-active" : ""}`}
                                  onClick={() => setPendingPage(p)}
                                >
                                  {p}
                                </button>
                              )
                            )}
                            <button
                              className="adv-page-btn adv-page-btn-nav"
                              disabled={pendingPage === totalPendingPages}
                              onClick={() => setPendingPage((p) => Math.min(totalPendingPages, p + 1))}
                            >
                              &#8250;
                            </button>
                          </div>
                          <div
                            style={{
                              display: "flex",
                              alignItems: "center",
                              gap: 6,
                              fontSize: 12.5,
                              color: "var(--muted)",
                            }}
                          >
                            <span>Rows per page:</span>
                            <select
                              value={pendingPageSize}
                              onChange={(e) => {
                                setPendingPageSize(Number(e.target.value))
                                setPendingPage(1)
                              }}
                              style={{
                                border: "1.5px solid var(--border)",
                                borderRadius: 10,
                                padding: "4px 8px",
                                fontSize: 12.5,
                                fontFamily: "var(--font)",
                                color: "var(--text)",
                                background: "var(--white)",
                                cursor: "pointer",
                                outline: "none",
                                appearance: "auto",
                              }}
                            >
                              {[5, 10, 20, 50].map((n) => (
                                <option key={n} value={n}>
                                  {n}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
          </main>
        </div>

        <NstpModal
          open={!!selectedStudent}
          onClose={() => setSelectedStudentKey(null)}
          title={selectedStudent?.student_name ?? ""}
          subtitle={
            selectedStudent
              ? `${selectedStudent.section_name} · ${
                  selectedStudent.site_location
                    ? selectedStudent.site_location
                    : "Not Assigned to a Location Yet"
                }`
              : ""
          }
          initials={selectedStudent?.student_name
            .split(" ")
            .slice(0, 2)
            .map((w: string) => w[0])
            .join("")
            .toUpperCase()}
          avatarUrl={selectedStudent?.student_avatar_url ?? null}
          // Grows with the colored ⚑ counts in the Daily Time Record (dtr-layout.ts)
          width={DTR_WIDTHS[dtrLayout].modal}
          rightWidth={DTR_WIDTHS[dtrLayout].right}
          twoCol
          leftContent={
            selectedStudent && (
              <>
                <ModalRow>
                  <ModalField
                    label="Student No."
                    value={selectedStudent.student_number}
                  />
                  <ModalField
                    label="Sais ID"
                    value={String(selectedStudent.sais_id)}
                  />
                </ModalRow>
                <ModalRow>
                  <ModalField label="Email" value={selectedStudent.student_email} />
                  <ModalField label="Role">
                    <div className="flex flex-row gap-1">
                    <button
                      id="leader-toggle"
                      title={selectedStudent.is_student_leader ? "Revert to Student" : "Assign as Leader"}
                      type="button"
                      role="switch"
                      aria-checked={selectedStudent.is_student_leader}
                      onClick={handleRoleChange}
                      style={{
                        position: "relative",
                        display: "inline-flex",
                        alignItems: "center",
                        height: 28,
                        width: 85,
                        borderRadius: 999,
                        border: "none",
                        cursor: "pointer",
                        padding: 0,
                        margin: 0,
                        background: selectedStudent.is_student_leader ? "#EDE9FE" : "#E0F2FE",
                        transition: "background 0.4s ease",
                      }}
                    >
                      <span
                        style={{
                          position: "absolute",
                          left: selectedStudent.is_student_leader ? 8 : "auto",
                          right: selectedStudent.is_student_leader ? "auto" : 8,
                          fontSize: 11,
                          fontWeight: 700,
                          color: selectedStudent.is_student_leader ? "#5B21B6" : "#075985",
                          transition: "opacity 0.15s ease",
                        }}
                      >
                        {selectedStudent.is_student_leader ? "Leader" : "Student"}
                      </span>
                      <span
                        aria-hidden="true"
                        style={{
                          position: "absolute",
                          top: 3,
                          left: selectedStudent.is_student_leader ? 60 : 3,
                          width: 22,
                          height: 22,
                          borderRadius: "50%",
                          background: "#fff",
                          boxShadow: "0 1px 3px rgba(0,0,0,0.25)",
                          transition: "left 0.2s ease",
                        }}
                      />
                    </button>
                    <InfoCircle tooltip="Please note that Leader role assignments are valid for the duration of the current semester. However, facilitators may manually revert the user to a Student role at any time."/>
                    </div>
                  </ModalField>
                </ModalRow>
                <ModalRow>
                  <ModalField label="Program" value={selectedStudent.program} />
                  <ModalField
                    label="Classification"
                    value={selectedStudent.classification}
                  />
                </ModalRow>
                <ModalRow>
                  <ModalField
                    label="Site Location"
                    value={
                      selectedStudent.site_location
                        ? selectedStudent.site_location
                        : "Not Assigned to a Location Yet"
                    }
                  />
                  <ModalField label="Status">
                    <span
                      className="ms-status-badge"
                      style={{
                        background: statusConfig[selectedStudent.status].bg,
                        color: statusConfig[selectedStudent.status].color,
                      }}
                    >
                      {statusConfig[selectedStudent.status].label}
                    </span>
                  </ModalField>
                </ModalRow>
                <ModalField label="Progress">
                  <div className="ms-hours-label" style={{ marginTop: 6 }}>
                    <span>
                      {selectedStudent.hours_logged} /{" "}
                      {selectedStudent.total_hours} hrs
                    </span>
                    <span>{selectedStudent.completion_percentage}%</span>
                  </div>
                  <div className="ms-hours-track">
                    <div
                      className="ms-hours-fill"
                      style={{
                        width: `${selectedStudent.completion_percentage}%`,
                        background: progressColor(selectedStudent.status),
                      }}
                    />
                  </div>
                </ModalField>
              </>
            )
          }
          rightContent={
            selectedStudent && (
              <div>
                <div
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 8,
                    marginBottom: 10,
                  }}
                >
                  <div className="ms-modal-right-title">Daily Time Record</div>
                  {flaggedSessionCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setDtrFlaggedOnly(!dtrShowFlaggedOnly)}
                      aria-pressed={dtrShowFlaggedOnly}
                      title="Show only sessions with active flags"
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 4,
                        marginLeft: "auto",
                        padding: "4px 11px",
                        borderRadius: 999,
                        border: `1.5px solid ${dtrShowFlaggedOnly ? FLAG_TONES.flagged.border : "#E5E7EB"}`,
                        background: dtrShowFlaggedOnly ? FLAG_TONES.flagged.bg : "#FFFFFF",
                        color: dtrShowFlaggedOnly ? FLAG_TONES.flagged.text : "#374151",
                        fontSize: 11.5,
                        fontWeight: 600,
                        fontFamily: "var(--font)",
                        cursor: "pointer",
                        whiteSpace: "nowrap",
                      }}
                    >
                      <IconFlag size={13} stroke={2.2} aria-hidden="true" />
                      Flagged only ({flaggedSessionCount})
                    </button>
                  )}
                  <button
                    className="ms-session-add-btn"
                    style={flaggedSessionCount > 0 ? { marginLeft: 0 } : undefined}
                    onClick={async () => {
                      setNewSessionDate("")
                      setNewSessionTimeIn("")
                      setNewSessionTimeOut("")
                      setNewSessionError("")
                      setEditTermRange(null)
                      const { data, error } = await supabase.rpc(
                        "get_section_term_range",
                        { p_section_id: selectedStudent.section_id }
                      )
                      if (!error && data && data.length > 0)
                        setEditTermRange(data[0])
                      setAddingSession(true)
                    }}
                  >
                    <IconPlus size={14} stroke={1.75} />
                    Add Session
                  </button>
                </div>

                {selectedStudent.sessions.length === 0 ? (
                  <div className="ms-session-empty">
                    No sessions logged yet.
                  </div>
                ) : dtrSessions.length === 0 ? (
                  <div className="ms-session-empty">No flagged sessions.</div>
                ) : (
                  <div className="ms-session-table-wrapper">
                    <table
                      className={
                        dtrLayout === "compact"
                          ? "ms-session-table"
                          : "ms-session-table ms-session-table-wide"
                      }
                    >
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th>Time In</th>
                          <th>Time Out</th>
                          <th>Hours</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {dtrSessions.map((sess) => (
                          <SessionRow
                            key={sess.id}
                            session={sess}
                            onOpenDetails={() =>
                              openSessionDetails(selectedStudent.enrollment_id, sess.id)
                            }
                          />
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )
          }
        />

        <NstpModal
          open={!!selectedRequest}
          onClose={() => setSelectedRequest(null)}
          title={selectedRequest?.student_name ?? ""}
          subtitle={
            selectedRequest
              ? `${selectedRequest.student_number} · ${selectedRequest.section_name}`
              : ""
          }
          initials={selectedRequest?.student_name
            .split(" ")
            .slice(0, 2)
            .map((w: string) => w[0])
            .join("")
            .toUpperCase()}
          avatarUrl={selectedRequest?.student_avatar_url ?? null}
          size="md"
        >
          {selectedRequest && (
            <>
              <ModalRow>
                <ModalField label="Request Type">
                  <span
                    className="ms-request-type"
                    style={{
                      background: requestTypeStyle(
                        selectedRequest.appeal_type_name
                      ).bg,
                      color: requestTypeStyle(selectedRequest.appeal_type_name)
                        .color,
                      padding: "4px 12px",
                    }}
                  >
                    {selectedRequest.appeal_type_name}
                  </span>
                </ModalField>
                <ModalField
                  label="Date Submitted"
                  value={selectedRequest.date}
                />
              </ModalRow>
              <div>
                <div
                  style={{
                    fontWeight: 700,
                    color: "var(--text)",
                    fontSize: 14,
                    marginBottom: 6,
                    overflowWrap: "anywhere",
                    wordBreak: "break-word",
                  }}
                >
                  {selectedRequest.title}
                </div>
                <div className="nstp-modal-label">Details</div>
                <div className="ms-req-modal-note">{selectedRequest.note}</div>
              </div>
              {selectedRequest.attachments &&
                selectedRequest.attachments.length > 0 && (
                  <ModalField
                    label={`Attachment${
                      selectedRequest.attachments.length > 1 ? "s" : ""
                    }`}
                  >
                    {selectedRequest.attachments.map((a, i) => (
                      <button
                        key={a.storage_path || i}
                        onClick={() => handleViewAttachment(a.storage_path)}
                        className="ms-req-modal-attachment hover:underline"
                      >
                        <IconPaperclip size={16} stroke={1.75} /> {a.file_name}
                      </button>
                    ))}
                  </ModalField>
                )}
             {selectedRequest.appeal_type_name === "Leader Role Transfer" && (() => {
                const requestStudent = students.find((s) => s.enrollment_id === selectedRequest.enrollment_id)
                const alreadyLeader = !!requestStudent?.is_student_leader

                if (isDecisionDisabled && selectedRequest.status === "Approved") {
                  return (
                    <div>
                    <label className="nstp-modal-label">
                      valid until
                    </label>
                      <div className="ms-req-modal-note">
                        {selectedRequest.leaderRoleExpiresAt ? formatDateReadable(selectedRequest.leaderRoleExpiresAt) : "End of Semester"}
                      </div>
                    </div>
                  )
                }

                return (
                  <div
                    style={{
                      padding: 12,
                      borderRadius: 8,
                      border: "1px solid var(--border)",
                      background: "rgba(0,0,0,0.02)",
                    }}
                  >
                    <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 4 }}>
                      Leader role transfer
                    </div>
                    <div style={{ fontSize: 12, color: "var(--muted, #666)", marginBottom: alreadyLeader ? 0 : 10 }}>
                      {alreadyLeader
                        ? "This student is already a student leader. Approving will not change their role."
                        : "Approving this request will assign the student as student leader."}
                    </div>

                    {!alreadyLeader && (
                      <div>
                        <label className="nstp-modal-label">
                          Valid Until{" "}
                          <span style={{ fontWeight: 400, textTransform: "none" }}>
                            (leave blank for end of semester)
                          </span>
                        </label>
                        <input
                          type="date"
                          min={today}
                          max={validUntilTermRange?.end_date}
                          value={leaderValidUntil}
                          onChange={(e) => {
                            const value = e.target.value
                            setLeaderValidUntil(value)
                            setLeaderValidUntilError(getLeaderValidUntilError(value, validUntilTermRange, today))
                          }}
                          style={{
                            width: "100%",
                            boxSizing: "border-box",
                            padding: 8,
                            border: "1px solid var(--border)",
                            borderRadius: 8,
                            fontSize: 13,
                          }}
                        />
                        {leaderValidUntilError && (
                          <div style={{ fontSize: 11.5, color: "#B91C1C", marginTop: 4 }}>
                            {leaderValidUntilError}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )
              })()}
              {applyPlan.isTimeRequest && (
                <div
                  style={{
                    padding: 12,
                    borderRadius: 8,
                    border: "1px solid var(--border)",
                    background: "rgba(0,0,0,0.02)",
                  }}
                >
                  <div
                    style={{ fontWeight: 700, fontSize: 13, marginBottom: 4 }}
                  >
                    {applyPlan.isFlagCase ? "Flag explanation" : "Attendance correction"}
                  </div>
                  <div
                    style={{
                      fontSize: 12,
                      color: "var(--muted, #666)",
                      marginBottom: 10,
                    }}
                  >
                    {applyPlan.summary}
                  </div>
                  {requestSession(selectedRequest) && (
                    <button
                      type="button"
                      onClick={() =>
                        openSessionDetails(
                          selectedRequest.enrollment_id,
                          selectedRequest.attendanceSessionId!,
                          selectedRequest.appeal_id
                        )
                      }
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 5,
                        marginBottom: 10,
                        padding: "5px 12px",
                        borderRadius: 999,
                        border: "1.5px solid var(--border)",
                        background: "var(--white)",
                        color: "var(--green)",
                        fontSize: 12,
                        fontWeight: 600,
                        fontFamily: "var(--font)",
                        cursor: "pointer",
                      }}
                    >
                      <IconListDetails size={14} stroke={1.75} aria-hidden="true" />
                      View session details
                    </button>
                  )}
                  {applyPlan.isFlagCase ? (
                    !isDecisionDisabled && activeFlagCount > 0 ? (
                      // Deciding: tick which flags approving clears (the ones
                      // this request explains start ticked); history below.
                      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                        <FlagClearChecklist
                          flags={activeFlags}
                          selected={flagCodesToClear}
                          onChange={setClearCodes}
                          label="Flags to clear when you approve"
                          tags={Object.fromEntries(
                            requestExplainedCodes.map((c) => [c, "explained in this request"])
                          )}
                          disabled={isApproving || isRejecting}
                        />
                        <div style={{ fontSize: 11.5, color: "var(--muted, #666)" }}>
                          Cleared flags stay in the session&apos;s flag history. Unticked flags stay on the session.
                        </div>
                        {keepHint && (
                          <div
                            role="note"
                            style={{
                              background: FLAG_TONES.kept.bg,
                              border: `1px solid ${FLAG_TONES.kept.border}`,
                              borderRadius: 8,
                              padding: "8px 10px",
                              fontSize: 12,
                              lineHeight: 1.45,
                              color: FLAG_TONES.kept.dark,
                            }}
                          >
                            {keepHint}
                          </div>
                        )}
                        <StaffFlagSummary
                          activeFlags={activeFlags}
                          clearances={selectedRequest.flagClearances ?? []}
                          currentAppealId={selectedRequest.appeal_id}
                          hideActive
                        />
                      </div>
                    ) : (
                      <StaffFlagSummary
                        activeFlags={activeFlags}
                        clearances={selectedRequest.flagClearances ?? []}
                        currentAppealId={selectedRequest.appeal_id}
                      />
                    )
                  ) : (
                    <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                      <div style={{ flex: "1 1 120px" }}>
                        <label className="nstp-modal-label">Date</label>
                        <input
                          type="date"
                          value={applyDate}
                          onChange={(e) => setApplyDate(e.target.value)}
                          style={{
                            width: "100%",
                            boxSizing: "border-box",
                            padding: 8,
                            border: "1px solid var(--border)",
                            borderRadius: 8,
                            fontSize: 13,
                          }}
                        />
                      </div>
                      <div style={{ flex: "1 1 100px" }}>
                        <label className="nstp-modal-label">Time In</label>
                        <input
                          type="time"
                          value={
                            applyPlan.timeInLocked
                              ? applyPlan.timeIn
                              : applyTimeIn
                          }
                          disabled={applyPlan.timeInLocked}
                          onChange={(e) => setApplyTimeIn(e.target.value)}
                          style={{
                            width: "100%",
                            boxSizing: "border-box",
                            padding: 8,
                            border: "1px solid var(--border)",
                            borderRadius: 8,
                            fontSize: 13,
                            background: applyPlan.timeInLocked
                              ? "#F3F4F6"
                              : "#fff",
                          }}
                        />
                      </div>
                      <div style={{ flex: "1 1 100px" }}>
                        <label className="nstp-modal-label">Time Out</label>
                        <input
                          type="time"
                          value={applyTimeOut}
                          onChange={(e) => setApplyTimeOut(e.target.value)}
                          style={{
                            width: "100%",
                            boxSizing: "border-box",
                            padding: 8,
                            border: "1px solid var(--border)",
                            borderRadius: 8,
                            fontSize: 13,
                          }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}
              <div>
                <label className="nstp-modal-label">
                  Review Comment / Notes
                  {keepHint && !isDecisionDisabled ? " (required)" : ""}
                </label>
                {selectedRequest?.status === "Canceled" ? (
                  <div className="ms-req-modal-note" style={{ color: "var(--muted)" }}>
                    Request has been withdrawn.
                  </div>
                 ) : isDecisionDisabled ? (
                  selectedRequest.resolution_note ? (
                    <div className="ms-req-modal-note">
                      {selectedRequest.resolution_note}
                    </div>
                  ) : (
                    <div className="ms-req-modal-note" style={{ color: "var(--muted)" }}>
                      No comment provided.
                    </div>
                  )
                ) : (
                  <textarea
                    value={resolutionNote}
                    onChange={(e) => setResolutionNote(e.target.value)}
                    placeholder="Provide context or a reason for the student regarding this evaluation..."
                    rows={3}
                    style={{
                      width: "100%",
                      boxSizing: "border-box",
                      marginTop: 6,
                      padding: 10,
                      border: "1px solid var(--border)",
                      borderRadius: 8,
                      outline: "none",
                      resize: "none",
                      fontSize: 13,
                    }}
                  />
                )}
              </div>
              {!isDecisionDisabled && (
                <div style={{ display: "flex", gap: 10 }}>
                  <button
                    disabled={isPending || isDecisionDisabled || isRejecting}
                    onClick={async () => {
                      setIsRejecting(true)
                      const res = await resolveStudentRequest(
                        selectedRequest.appeal_id,
                        "rejected",
                        resolutionNote
                      )
                      if (res.ok) {
                        await refreshRequests()
                        setSelectedRequest(null)
                        setResolutionNote("")
                      } else {
                        alert(res.error)
                      }
                      setIsRejecting(false)
                    }}
                    className="nstp-modal-btn nstp-modal-btn-danger"
                    style={{ opacity: isPending || isDecisionDisabled || isRejecting ? 0.6 : 1, flex: 1 }}
                  >
                    {isRejecting ? "Rejecting Request..." : "Reject Request"}
                  </button>
                  <button
                    disabled={isPending || isDecisionDisabled || isApproving || !!leaderValidUntilError || !!keepError}
                    title={keepError ?? undefined}
                    onClick={async () => {
                      const requestStudent = students.find((s) => s.enrollment_id === selectedRequest.enrollment_id)
                      if (isLeaderRoleTransfer) {
                        if (requestStudent && !requestStudent.is_student_leader) {
                          const err = getLeaderValidUntilError(leaderValidUntil, validUntilTermRange, today)
                          if (err) {
                            setLeaderValidUntilError(err)
                            return
                          }
                        }
                      }

                      setIsApproving(true)

                      if (isLeaderRoleTransfer) {
                        if (requestStudent && !requestStudent.is_student_leader) {
                          await handleRoleChangeFor(requestStudent, leaderValidUntil || null)
                        }
                      }

                      const res = applyPlan.isTimeRequest
                        ? await approveRequestWithCorrection(
                            selectedRequest.appeal_id,
                            {
                              action: applyPlan.isFlagCase
                                ? flagCodesToClear.length > 0
                                  ? "clear_flag"
                                  : "none"
                                : applyPlan.action,
                              flagCodes: applyPlan.isFlagCase ? flagCodesToClear : undefined,
                              attendanceSessionId:
                                selectedRequest.attendanceSessionId,
                              sessionDate: applyDate,
                              timeIn: applyPlan.timeInLocked
                                ? applyPlan.timeIn
                                : applyTimeIn,
                              timeOut: applyTimeOut,
                              resolutionNote,
                            }
                          )
                        : await resolveStudentRequest(
                            selectedRequest.appeal_id,
                            "approved",
                            resolutionNote
                          )
                      if (res.ok) {
                        // The Daily Time Record too: a correction or cleared flag
                        // changes the session (the live update can lag).
                        await Promise.all([
                          refreshRequests(),
                          userId ? fetchStudents(userId) : Promise.resolve(),
                        ])
                        setSelectedRequest(null)
                        setResolutionNote("")
                      } else {
                        alert(res.error)
                      }
                      setIsApproving(false)
                    }}
                    className="nstp-modal-btn nstp-modal-btn-primary"
                    style={{ opacity: isPending || isDecisionDisabled || isApproving  || !!leaderValidUntilError || !!keepError ? 0.6 : 1, flex: 1 }}
                  >
                    {isApproving
                      ? applyPlan.isTimeRequest && !applyPlan.isFlagCase
                        ? "Applying..."
                        : isLeaderRoleTransfer
                          ? "Assigning..."
                          : "Approving..."
                      : applyPlan.isTimeRequest && !applyPlan.isFlagCase
                        ? "Approve & Apply"
                        : isLeaderRoleTransfer
                          ? "Approve & Assign Leader"
                          : (applyPlan.isFlagCase &&
                              approveFlagsLabel(flagsToClearCount, activeFlagCount)) ||
                            "Approve Request"}
                  </button>
                </div>
              )}
            </>
          )}
        </NstpModal>

        <NstpModal
          open={addingSession}
          onClose={() => setAddingSession(false)}
          title="Add Session"
          size="sm"
        >
          <ModalField label="Date">
            <input
              type="date"
              className="ms-edit-input"
              value={newSessionDate}
              max={today}
              onChange={(e) => setNewSessionDate(e.target.value)}
            />
          </ModalField>
          <ModalRow>
            <ModalField label="Time In">
              <input
                type="time"
                className="ms-edit-input"
                value={newSessionTimeIn}
                onChange={(e) => setNewSessionTimeIn(e.target.value)}
              />
            </ModalField>
            <ModalField label="Time Out">
              <input
                type="time"
                className="ms-edit-input"
                value={newSessionTimeOut}
                onChange={(e) => setNewSessionTimeOut(e.target.value)}
              />
            </ModalField>
          </ModalRow>
          {newSessionError && (
            <div
              style={{
                fontSize: 12.5,
                color: "#991B1B",
                background: "#FEE2E2",
                borderRadius: 8,
                padding: "8px 12px",
              }}
            >
              {newSessionError}
            </div>
          )}
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
            <button
              className="ms-edit-cancel-btn"
              onClick={() => setAddingSession(false)}
            >
              Cancel
            </button>
            <button
              className="ms-edit-save-btn"
              onClick={handleAddSession}
              disabled={isAddSaveDisabled || isAdding}
              style={{
                opacity: isAddSaveDisabled || isAdding ? 0.4 : 1,
                cursor: isAddSaveDisabled || isAdding? "not-allowed" : "pointer",
              }}
            >
              {isAdding ? "Adding..." : "Add"}
            </button>
          </div>
        </NstpModal>

        <NstpModal
          open={exportStudent}
          onClose={() => setExportStudent(false)}
          title="Export Students"
          size="md"
        >
          {/* <ModalField label="Section">
            <select className="ms-edit-input" value={exportSection} onChange={(e) => setExportSection(e.target.value)}>
              {sections.map((s) => <option key={s.id} value={s.name}>{s.name}</option>)}
            </select>
          </ModalField> */}
          <ModalField label="Choose Columns">
            <button
              onClick={() =>
                exportColumns.length > 0
                  ? setExportColumns([])
                  : setExportColumns(EXPORT_COLUMNS.map((col) => col.key))
              }
              style={{
                marginLeft: "auto",
                background: "none",
                border: "none",
                cursor: "pointer",
                fontSize: 11.5,
                color: "var(--maroon)",
                fontWeight: 600,
                fontFamily: "var(--font)",
                padding: 0,
              }}
            >
              {exportColumns.length > 0 ? "Deselect All" : "Select All"}
            </button>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: 8,
                marginTop: 4,
              }}
            >
              {EXPORT_COLUMNS.map((c) => (
                <label
                  key={c.key}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 8,
                    fontSize: 13,
                    cursor: "pointer",
                  }}
                >
                  <input
                    type="checkbox"
                    checked={exportColumns.includes(c.key)}
                    onChange={() => toggleExportColumn(c.key)}
                    style={{
                      accentColor: "var(--maroon)",
                      width: 14,
                      height: 14,
                      cursor: "pointer",
                    }}
                  />
                  {c.label}
                </label>
              ))}
            </div>
          </ModalField>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
            <button
              className="ms-edit-cancel-btn"
              onClick={() => setExportStudent(false)}
            >
              Cancel
            </button>
            <button
              className="ms-edit-save-btn"
              onClick={handleExportCSV}
              disabled={exportColumns.length === 0 || isExporting}
              style={{
                opacity: exportColumns.length === 0 || isExporting ? 0.4 : 1,
                cursor: exportColumns.length === 0 || isExporting ? "not-allowed" : "pointer",
              }}
            >
              {isExporting ? "Exporting...": "Export"}
            </button>
          </div>
        </NstpModal>

        <NstpModal
          open={!!editingSession}
          onClose={() => {
            setEditingSession(null)
            setEditTermRange(null)
            setEditStatus("")
            setVoidReason("")
          }}
          title="Edit Session"
          size="sm"
        >
          <ModalField label="Date">
            <input
              type="date"
              max={today}
              className="ms-edit-input"
              value={editDate}
              onChange={(e) => setEditDate(e.target.value)}
            />
          </ModalField>
          <ModalRow>
            <ModalField label="Time In">
              <input
                type="time"
                className="ms-edit-input"
                value={editTimeIn}
                onChange={(e) => setEditTimeIn(e.target.value)}
              />
            </ModalField>
            <ModalField label="Time Out">
              <input
                type="time"
                className="ms-edit-input"
                value={editTimeOut}
                onChange={(e) => setEditTimeOut(e.target.value)}
              />
            </ModalField>
          </ModalRow>
          <ModalField label="Status">
            <select
              className="ms-edit-input"
              value={editStatus}
              onChange={(e) => setEditStatus(e.target.value)}
            >
              {sessionStatusOptions
                .filter(
                  (opt) =>
                    !["open", "corrected"].includes(opt.code) ||
                    opt.attendance_session_status_id === editStatus
                )
                .map((opt) => (
                  <option
                    key={opt.attendance_session_status_id}
                    value={opt.attendance_session_status_id}
                  >
                    {opt.name}
                  </option>
                ))}
            </select>
          </ModalField>

          {isVoidedSelected && (
            <ModalField label="Reason for Voided Reason (Optional)">
              <textarea
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="Provide the student a justification for voiding this session..."
                rows={3}
                style={{
                  width: "100%",
                  boxSizing: "border-box",
                  marginTop: 6,
                  padding: 10,
                  border: "1px solid var(--border)",
                  borderRadius: 8,
                  outline: "none",
                  resize: "none",
                  fontSize: 13,
                }}
              />
            </ModalField>
          )}

          {editTimeError && (
            <div
              style={{
                fontSize: 12.5,
                color: "#991B1B",
                background: "#FEE2E2",
                borderRadius: 8,
                padding: "8px 12px",
              }}
            >
              {editTimeError}
            </div>
          )}
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
            <button
              className="ms-edit-cancel-btn"
              onClick={() => {
                setEditingSession(null)
                setEditTermRange(null)
                setEditStatus("")
                setVoidReason("")
              }}
            >
              Cancel
            </button>
            <button
              className="ms-edit-save-btn"
              onClick={handleSaveSession}
              disabled={isSaveDisabled || isEditing}
              style={{
                opacity: isSaveDisabled || isEditing ? 0.4 : 1,
                cursor: isSaveDisabled || isEditing ? "not-allowed" : "pointer",
              }}
            >
              {isEditing ? "Saving" : "Save"}
            </button>
          </div>
        </NstpModal>

        {/* Last, so it stacks above the student and request pop-ups it opens from. */}
        <StaffSessionDetails
          open={!!detailsSession}
          onClose={() => setSessionDetails(null)}
          session={detailsSession}
          studentName={detailsStudent?.student_name ?? ""}
          onEditSession={() => {
            if (!detailsSession) return
            const sess = detailsSession
            setSessionDetails(null)
            openEditSession(sess)
          }}
          canOpenRequest={(appealId) =>
            appealId !== sessionDetails?.fromRequestId &&
            pendingRequests.some((p) => p.appeal_id === appealId)
          }
          onOpenRequest={(appealId) => {
            const r = pendingRequests.find((p) => p.appeal_id === appealId)
            if (!r) return
            setSessionDetails(null)
            openRequest(r)
          }}
          onClearFlags={async (codes, note) => {
            if (!detailsSession || !userId) return { ok: false, error: "Reload the page and try again." }
            const res = await clearSessionFlags(detailsSession.id, codes, note)
            // Refresh either way: on "already cleared" the box should show it.
            // Requests too: each request's review shows its session's flags
            // and flag history, and only request changes refresh that list.
            await Promise.all([fetchStudents(userId), refreshRequests()])
            return res
          }}
        />
      </div>
    </>
  )
}

export default function MyStudentsPage() {
  return (
    <Suspense>
      <MyStudentsContent />
    </Suspense>
  )
}
