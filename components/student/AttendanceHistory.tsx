"use client"

// Attendance history card: the full list on /student/attendance/history ("full")
// and the 5-latest preview on Profile ("recent"). Moved out of
// components/student/Profile.tsx in Concern 1 Step 5.
// Step 7: every session (open / closed / voided / corrected) with its status,
// where the device was at time in / time out vs the student's site, the device
// used and who recorded it, plus a Details pop-up with a map.
// Step 8b: a flag marker + amber edge on flagged sessions (an amber ⚑ count,
// the same as the facilitator's Daily Time Record; a grey crossed-out flag once
// cleared), an "Explain flag"
// shortcut while an explanation is still needed, and (full variant) a
// "Flagged only" filter.
// The table's Explain link may wrap in the narrow last column.

import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { IconChevronUp, IconChevronDown, IconFlag } from "@tabler/icons-react"
import type { AttendanceHistoryRow } from "@/lib/student/attendance-history-actions"
import type { StudentEventDetail } from "@/lib/attendance/session-detail"
import { formatDateKeyLong } from "@/lib/student/rendered-calendar"
import { manilaClock } from "@/lib/time/manila"
import {
  deviceLabel,
  isCounted,
  proximityLabel,
  sessionHours,
  sourceLabel,
  statusInfo,
  timeOutFallback,
} from "@/lib/attendance/session-format"
import SessionDetailsModal from "@/components/shared/attendance/SessionDetailsModal"
import { FlagCount, uniqueFlags } from "@/components/shared/attendance/SessionFlags"
import { FLAG_TONES } from "@/lib/attendance/flag-tones"
import {
  explainButtonLabel,
  explainHref,
  flagMarkerLabel,
  flagToneCounts,
  sessionExplainSummary,
} from "@/lib/student/flag-explain"

// ?date= highlight (calendar "View sessions for this day" link)
const HL_BG = "#FFF4D6"
const HL_BORDER = "#D4A840"

function isFlagged(row: AttendanceHistoryRow): boolean {
  return row.flag_reasons.length > 0
}

/**
 * One colored ⚑ + count per flag status, so the student sees at a glance what
 * each flag waits on. Counts distinct flags, like the flag panel in Details.
 */
function FlagMarker({ row, small = false }: { row: AttendanceHistoryRow; small?: boolean }) {
  const parts = flagToneCounts(row.flag_reasons, row.requests ?? [], uniqueFlags(row.flag_reasons))
  const cleared = (row.flag_history ?? []).length > 0
  return <FlagCount parts={parts} cleared={cleared} label={flagMarkerLabel(parts, "student", cleared)} small={small} />
}

/**
 * How many of the session's flags still wait on the student (nothing sent,
 * withdrawn, declined, or raised again since), per flag (Step 11b).
 */
function flagsToExplain(row: AttendanceHistoryRow): number {
  return sessionExplainSummary(row.flag_reasons, row.requests ?? []).toExplain.length
}

const FONT = "'Montserrat', 'Fallback Montserrat'"

const C = {
  maroon: "#6B1A1A",
  cardBg: "#FFFFFF",
  cardShadow: "0 2px 6px rgba(0,0,0,0.07)",
  border: "#ECECEA",
  textDark: "#2C2C2A",
  textSub: "#5A5A58",
}

type SortField = "date" | null
type SortDirection = "asc" | "desc" | null

export const ATTENDANCE_HISTORY_HREF = "/student/attendance/history"
const PAGE_SIZE_OPTIONS = [5, 10, 20, 50]
const DEFAULT_PAGE_SIZE = 10
const RECENT_COUNT = 5

interface AttendanceHistoryCardProps {
  rows: AttendanceHistoryRow[]
  loading: boolean
  error?: string | null
  /** "full" = History page (sort + pagination); "recent" = Profile preview (5 latest + View all). */
  variant: "full" | "recent"
  isMobile: boolean
  isSmallMobile: boolean
  isTablet: boolean
  /**
   * "YYYY-MM-DD" (full variant only): open the page holding that day, scroll to
   * it and highlight its row(s) until the user sorts or changes page.
   */
  highlightDate?: string | null
  /** Class label for the Details pop-up header, e.g. "NSTP 2 CWTS — Paglingayen". */
  classLabel?: string
  /** Full variant: list only sessions with active flags (?flagged=1). */
  flaggedOnly?: boolean
  /** Full variant: the "Flagged only" toggle; omit to hide it. */
  onFlaggedOnlyChange?: (on: boolean) => void
}

function rowDate(row: AttendanceHistoryRow): string {
  return row.date ? formatDateKeyLong(row.date) : "—"
}

function startedMs(row: AttendanceHistoryRow): number {
  const t = row.started_at ? new Date(row.started_at).getTime() : NaN
  return Number.isFinite(t) ? t : 0
}

/** "Windows · Chrome (desktop) · Self time-in" — the small grey line under a time. */
function eventMeta(e: StudentEventDetail, kind: "in" | "out"): string {
  return [deviceLabel(e.device), sourceLabel(e, kind)].filter(Boolean).join(" · ")
}

function StatusBadge({ status, small }: { status: string; small: boolean }) {
  const s = statusInfo(status)
  return (
    <span
      style={{
        display: "inline-block",
        background: s.bg,
        color: s.color,
        padding: small ? "2px 8px" : "3px 10px",
        borderRadius: 10,
        fontSize: small ? "10.5px" : "11.5px",
        fontWeight: 700,
        lineHeight: 1.35,
        fontFamily: FONT,
      }}
    >
      {s.label}
    </span>
  )
}

/** Time, then where the device was, then device · who recorded it. */
function EventSummary({
  event,
  kind,
  status,
  size,
}: {
  event: StudentEventDetail | null
  kind: "in" | "out"
  status: string
  size: "table" | "card" | "smallCard"
}) {
  const fs = {
    table: { time: "13px", place: "12.5px", meta: "11.5px" },
    card: { time: "13px", place: "12px", meta: "11px" },
    smallCard: { time: "12px", place: "11.5px", meta: "10.5px" },
  }[size]

  if (!event) {
    return (
      <div style={{ fontSize: fs.place, color: "#6B7280", fontFamily: FONT }}>
        {timeOutFallback(status)}
      </div>
    )
  }
  const meta = eventMeta(event, kind)
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 2, fontFamily: FONT, minWidth: 0 }}>
      <span style={{ fontSize: fs.time, fontWeight: 600, color: "#111827" }}>
        {manilaClock(event.at)}
      </span>
      <span style={{ fontSize: fs.place, color: "#374151", wordBreak: "break-word" }}>
        {proximityLabel(event)}
      </span>
      {meta && (
        <span style={{ fontSize: fs.meta, color: "#6B7280", wordBreak: "break-word" }}>
          {meta}
        </span>
      )}
    </div>
  )
}

export default function AttendanceHistoryCard({
  rows,
  loading,
  error = null,
  variant,
  isMobile,
  isSmallMobile,
  isTablet,
  highlightDate = null,
  classLabel,
  flaggedOnly = false,
  onFlaggedOnlyChange,
}: AttendanceHistoryCardProps) {
  const isFull = variant === "full"
  const filterOn = isFull && flaggedOnly
  // Cards on phones and tablets; the table needs desktop width for its
  // multi-line Time in / Time out cells.
  const useCards = isMobile || isTablet
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE)
  const [sortField, setSortField] = useState<SortField>(null)
  const [sortDirection, setSortDirection] = useState<SortDirection>(null)
  const [selected, setSelected] = useState<AttendanceHistoryRow | null>(null)

  // ?date= highlight: on until the user sorts / changes page for that date.
  const [dismissedFor, setDismissedFor] = useState<string | null>(null)
  const highlightOn = isFull && !!highlightDate && dismissedFor !== highlightDate
  const dismissHighlight = () => {
    if (highlightDate) setDismissedFor(highlightDate)
  }
  const cardRef = useRef<HTMLDivElement>(null)
  const jumpedForRef = useRef<string | null>(null)
  const pendingScrollRef = useRef(false)

  // Filter, sort, then paginate (rows arrive newest first)
  const visibleRows = useMemo(
    () => (filterOn ? rows.filter(isFlagged) : rows),
    [rows, filterOn]
  )
  const sortedData = useMemo(() => {
    if (!sortField || !sortDirection) {
      return [...visibleRows]
    }

    return [...visibleRows].sort((a, b) => {
      let comparison = 0
      if (sortField === "date") {
        comparison = startedMs(a) - startedMs(b)
      }
      return sortDirection === "asc" ? comparison : -comparison
    })
  }, [visibleRows, sortField, sortDirection])

  // Pagination calculations (the "recent" variant shows the newest RECENT_COUNT rows, unpaginated)
  const totalEntries = visibleRows.length
  const allEntries = rows.length
  const countedEntries = rows.filter((r) => isCounted(r.status)).length
  const flaggedEntries = rows.filter(isFlagged).length
  const totalPages = Math.max(1, Math.ceil(totalEntries / pageSize))
  const startIndex = (currentPage - 1) * pageSize
  const endIndex = Math.min(startIndex + pageSize, totalEntries)
  const currentEntries = isFull
    ? sortedData.slice(startIndex, endIndex)
    : rows.slice(0, RECENT_COUNT)

  // Jump once per date: open the page holding the first matching row.
  useEffect(() => {
    if (!isFull || !highlightDate || loading || error) return
    if (jumpedForRef.current === highlightDate) return
    jumpedForRef.current = highlightDate
    const idx = sortedData.findIndex((r) => r.date === highlightDate)
    if (idx < 0) return
    setCurrentPage(Math.floor(idx / pageSize) + 1)
    pendingScrollRef.current = true
  }, [isFull, highlightDate, loading, error, sortedData, pageSize])

  // After that page renders, scroll the first highlighted row/card into view.
  useEffect(() => {
    if (!pendingScrollRef.current) return
    const el = cardRef.current?.querySelector<HTMLElement>('[data-highlight="true"]')
    if (!el) return
    pendingScrollRef.current = false
    el.scrollIntoView({ block: "center", behavior: "smooth" })
  })

  const noMatchForDate =
    isFull &&
    !!highlightDate &&
    !loading &&
    !error &&
    !visibleRows.some((r) => r.date === highlightDate)

  // A filter change (toggle or ?flagged=) starts from page 1.
  useEffect(() => {
    setCurrentPage(1)
  }, [filterOn])

  const subtitle = loading
    ? "Loading…"
    : error
      ? null
      : isFull
        ? `${allEntries} ${allEntries === 1 ? "session" : "sessions"} · ${countedEntries} counted` +
          (flaggedEntries > 0 ? ` · ${flaggedEntries} flagged` : "")
        : totalEntries === 0
          ? "No sessions yet"
          : `Latest ${Math.min(RECENT_COUNT, totalEntries)} of ${totalEntries}`

  const toggleFlaggedOnly = () => {
    dismissHighlight()
    onFlaggedOnlyChange?.(!flaggedOnly)
  }
  const showFlagToggle = isFull && !!onFlaggedOnlyChange && (flaggedEntries > 0 || flaggedOnly)
  const emptyText = filterOn ? "No flagged sessions." : "No attendance records yet."

  // Sort function
  const handleSort = (field: SortField) => {
    if (sortField === field) {
      if (sortDirection === "asc") {
        setSortDirection("desc")
      } else if (sortDirection === "desc") {
        setSortField(null)
        setSortDirection(null)
      }
    } else {
      setSortField(field)
      setSortDirection("asc")
    }
    setCurrentPage(1)
    dismissHighlight()
  }

  const getSortIcons = (field: SortField) => {
    const isActive = sortField === field
    const isAsc = isActive && sortDirection === "asc"
    const isDesc = isActive && sortDirection === "desc"

    return (
      <span style={{
        display: "inline-flex",
        flexDirection: "column",
        alignItems: "center",
        marginLeft: 4,
        verticalAlign: "middle",
        lineHeight: 1,
      }}>
        <IconChevronUp
          size={12}
          stroke={2}
          style={{
            display: "block",
            transition: "all 0.2s ease",
            opacity: isAsc ? 1 : 0.35,
            color: isAsc ? "#7B1D1D" : "#4A4A4A",
            marginBottom: -2
          }}
        />
        <IconChevronDown
          size={12}
          stroke={2}
          style={{
            display: "block",
            transition: "all 0.2s ease",
            opacity: isDesc ? 1 : 0.35,
            color: isDesc ? "#7B1D1D" : "#4A4A4A",
            marginTop: -2
          }}
        />
      </span>
    )
  }

  const handlePageChange = (page: number) => {
    setCurrentPage(Math.max(1, Math.min(page, totalPages)))
    dismissHighlight()
  }

  const handlePageSizeChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    setPageSize(Number(e.target.value))
    setCurrentPage(1)
    dismissHighlight()
  }

  const isHighlighted = (row: AttendanceHistoryRow) =>
    highlightOn && row.date === highlightDate

  const thStyle = (width: string, align: "left" | "center"): React.CSSProperties => ({
    textAlign: align,
    padding: "10px 16px",
    fontWeight: 700,
    fontSize: "11px",
    textTransform: "uppercase",
    letterSpacing: "0.8px",
    color: "#7B1D1D",
    width,
    fontFamily: FONT,
  })

  const tdStyle: React.CSSProperties = {
    padding: "14px 16px",
    fontSize: "13px",
    fontFamily: FONT,
    verticalAlign: "top",
  }

  const cardWide = isTablet // tablets: Time in / Time out side by side
  const cardSize = isSmallMobile ? "smallCard" : "card"
  const eventLabelStyle: React.CSSProperties = {
    fontSize: isSmallMobile ? "9.5px" : "10px",
    fontWeight: 700,
    color: "#7B1D1D",
    textTransform: "uppercase",
    letterSpacing: "0.6px",
    marginBottom: 3,
    fontFamily: FONT,
  }

  const emptyState = (text: string, role?: "alert") => (
    <div
      role={role}
      style={{
        padding: "20px",
        textAlign: "center",
        color: role === "alert" ? "#7B1D1D" : "#6B7280",
        fontSize: isSmallMobile ? "12px" : "13px",
        fontFamily: FONT,
      }}
    >
      {text}
    </div>
  )

  return (
    <div ref={cardRef} style={{
      background: C.cardBg,
      borderRadius: 14,
      border: `1px solid ${C.border}`,
      boxShadow: C.cardShadow,
      display: "flex",
      flexDirection: "column",
      overflow: "hidden",
      height: "auto",
      fontFamily: FONT,
      width: "100%",
      alignSelf: "start",
    }}>
      {/* Header */}
      <div
        style={{
          padding: isSmallMobile ? "10px 12px" : isMobile ? "12px 16px" : "16px 20px",
          borderBottom: `1px solid #E5E7EB`,
          background: "#FFFFFF",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: 6,
          flexShrink: 0,
        }}
      >
        <div>
          <div style={{
            fontSize: isSmallMobile ? "13px" : isMobile ? "14px" : "15px",
            fontWeight: 700,
            color: "#111827",
            fontFamily: FONT,
          }}>
            {isFull ? "All sessions" : "Recent sessions"}
          </div>
          {subtitle && (
            <div style={{
              fontSize: isSmallMobile ? "10px" : isMobile ? "11px" : "12px",
              color: "#6B7280",
              marginTop: 1,
              fontFamily: FONT,
            }}>
              {subtitle}
            </div>
          )}
        </div>

        {showFlagToggle && (
          <button
            type="button"
            onClick={toggleFlaggedOnly}
            aria-pressed={flaggedOnly}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              padding: isSmallMobile ? "5px 10px" : "6px 12px",
              borderRadius: 999,
              border: `1.5px solid ${flaggedOnly ? FLAG_TONES.flagged.border : "#E5E7EB"}`,
              background: flaggedOnly ? FLAG_TONES.flagged.bg : "#FFFFFF",
              color: flaggedOnly ? FLAG_TONES.flagged.text : "#374151",
              fontSize: isSmallMobile ? "11.5px" : "12.5px",
              fontWeight: 700,
              fontFamily: FONT,
              cursor: "pointer",
              whiteSpace: "nowrap",
            }}
          >
            <IconFlag size={13} stroke={2.2} aria-hidden="true" />
            Flagged only
          </button>
        )}

        {!isFull && (
          <Link
            href={ATTENDANCE_HISTORY_HREF}
            style={{
              fontSize: isSmallMobile ? "12px" : "13px",
              fontWeight: 600,
              color: "#7B1D1D",
              textDecoration: "none",
              whiteSpace: "nowrap",
              fontFamily: FONT,
            }}
          >
            View all →
          </Link>
        )}
      </div>

      {noMatchForDate && highlightDate && (
        <div
          role="status"
          style={{
            margin: isSmallMobile ? "8px 8px 2px" : isMobile ? "10px 10px 2px" : "14px 20px",
            padding: "8px 12px",
            borderRadius: 8,
            background: HL_BG,
            border: `1px solid ${HL_BORDER}`,
            color: "#8B5E1A",
            fontSize: isSmallMobile ? "11px" : "12px",
            fontWeight: 600,
            fontFamily: FONT,
          }}
        >
          No {filterOn ? "flagged " : ""}sessions on {formatDateKeyLong(highlightDate)}.
        </div>
      )}

      {/* Sessions */}
      <div style={{
        flex: 1,
        overflow: "visible",
        minHeight: 0,
      }}>
        {useCards ? (
          <div style={{ padding: isSmallMobile ? "6px" : "8px" }}>
            {loading ? (
              emptyState("Loading attendance history…")
            ) : error ? (
              emptyState(error, "alert")
            ) : currentEntries.length === 0 ? (
              emptyState(emptyText)
            ) : currentEntries.map((row) => {
              const hours = sessionHours(row)
              const flagged = isFlagged(row)
              return (
                <div
                  key={row.session_id}
                  data-date={row.date ?? undefined}
                  data-highlight={isHighlighted(row) ? "true" : undefined}
                  data-flagged={flagged ? "true" : undefined}
                  style={{
                    background: isHighlighted(row) ? HL_BG : "#FAFAFA",
                    borderRadius: 8,
                    padding: isSmallMobile ? "10px" : "12px",
                    marginBottom: "6px",
                    border: `1px solid ${isHighlighted(row) ? HL_BORDER : C.border}`,
                    // amber left edge on flagged sessions
                    boxShadow: flagged ? `inset 3px 0 0 ${FLAG_TONES.flagged.border}` : undefined,
                    fontFamily: FONT,
                  }}
                >
                  {/* Date · status · hours */}
                  <div style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    flexWrap: "wrap",
                    gap: "4px 8px",
                    marginBottom: 8,
                  }}>
                    <span style={{ fontWeight: 700, color: C.textDark, fontSize: isSmallMobile ? "12px" : "13px" }}>
                      {rowDate(row)}
                    </span>
                    <span style={{ display: "inline-flex", alignItems: "center", flexWrap: "wrap", gap: 6, marginLeft: "auto" }}>
                      <FlagMarker row={row} small={isSmallMobile} />
                      <StatusBadge status={row.status} small={isSmallMobile} />
                      <span style={{
                        fontWeight: 700,
                        color: C.maroon,
                        fontSize: isSmallMobile ? "13px" : "14px",
                        whiteSpace: "nowrap",
                      }}>
                        {hours === null ? "—" : `${hours} hrs`}
                      </span>
                    </span>
                  </div>

                  {row.status === "voided" && (
                    <div style={{ fontSize: isSmallMobile ? "11px" : "12px", color: "#374151", marginBottom: 8, wordBreak: "break-word" }}>
                      <span style={{ fontWeight: 700 }}>Not counted.</span>
                      {row.void_reason ? ` Reason: ${row.void_reason}` : ""}
                    </div>
                  )}

                  {/* Time in / Time out */}
                  <div style={{
                    display: "grid",
                    gridTemplateColumns: cardWide ? "1fr 1fr" : "1fr",
                    gap: cardWide ? "8px 16px" : "8px",
                  }}>
                    {(["in", "out"] as const).map((kind) => (
                      <div key={kind} style={{ minWidth: 0 }}>
                        <div style={eventLabelStyle}>{kind === "in" ? "Time in" : "Time out"}</div>
                        <EventSummary
                          event={kind === "in" ? row.time_in : row.time_out}
                          kind={kind}
                          status={row.status}
                          size={cardSize}
                        />
                      </div>
                    ))}
                  </div>

                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 10 }}>
                    <button
                      type="button"
                      onClick={() => setSelected(row)}
                      aria-label={`View details for the session on ${rowDate(row)}`}
                      style={{
                        flex: "1 1 130px",
                        padding: isSmallMobile ? "7px" : "8px",
                        borderRadius: 8,
                        border: "1px solid #E5E7EB",
                        background: "#FFFFFF",
                        color: "#7B1D1D",
                        fontSize: isSmallMobile ? "11.5px" : "12px",
                        fontWeight: 600,
                        fontFamily: FONT,
                        cursor: "pointer",
                      }}
                    >
                      View details
                    </button>
                    {flagsToExplain(row) > 0 && (
                      <Link
                        href={explainHref(row.session_id)}
                        aria-label={`${explainButtonLabel(flagsToExplain(row))} on the session on ${rowDate(row)}`}
                        style={{
                          flex: "1 1 130px",
                          display: "inline-flex",
                          alignItems: "center",
                          justifyContent: "center",
                          gap: 5,
                          padding: isSmallMobile ? "7px" : "8px",
                          borderRadius: 8,
                          border: `1px solid ${FLAG_TONES.flagged.border}`,
                          background: FLAG_TONES.flagged.bg,
                          color: FLAG_TONES.flagged.text,
                          fontSize: isSmallMobile ? "11.5px" : "12px",
                          fontWeight: 700,
                          fontFamily: FONT,
                          textDecoration: "none",
                          boxSizing: "border-box",
                        }}
                      >
                        <IconFlag size={13} stroke={2.2} aria-hidden="true" />
                        {explainButtonLabel(flagsToExplain(row))}
                      </Link>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        ) : (
          <table style={{
            width: "100%",
            borderCollapse: "collapse",
            fontSize: "13px",
            tableLayout: "fixed",
            fontFamily: FONT,
          }}>
            <thead>
              <tr style={{
                borderBottom: `1px solid #E5E7EB`,
                background: "#F9FAFB",
              }}>
                <th
                  style={{
                    ...thStyle("12%", "left"),
                    cursor: isFull ? "pointer" : "default",
                    userSelect: "none",
                    transition: "background 0.2s ease",
                  }}
                  onClick={isFull ? () => handleSort("date") : undefined}
                  onMouseEnter={isFull ? (e) => {
                    e.currentTarget.style.background = "#F5F5F7"
                  } : undefined}
                  onMouseLeave={isFull ? (e) => {
                    e.currentTarget.style.background = "#F9FAFB"
                  } : undefined}
                >
                  Date
                  {isFull && getSortIcons("date")}
                </th>
                <th style={thStyle("17%", "left")}>Status</th>
                <th style={thStyle("27%", "left")}>Time In</th>
                <th style={thStyle("27%", "left")}>Time Out</th>
                <th style={{ ...thStyle("8%", "center"), padding: "10px 6px" }}>Hours</th>
                <th style={{ ...thStyle("9%", "center"), padding: "10px 6px" }}>
                  <span style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)" }}>
                    Details
                  </span>
                </th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={6}>{emptyState("Loading attendance history…")}</td>
                </tr>
              ) : error ? (
                <tr>
                  <td colSpan={6}>{emptyState(error, "alert")}</td>
                </tr>
              ) : currentEntries.length === 0 ? (
                <tr>
                  <td colSpan={6}>{emptyState(emptyText)}</td>
                </tr>
              ) : currentEntries.map((row, index) => {
                const hours = sessionHours(row)
                const flagged = isFlagged(row)
                return (
                  <tr
                    key={row.session_id}
                    data-date={row.date ?? undefined}
                    data-highlight={isHighlighted(row) ? "true" : undefined}
                    data-flagged={flagged ? "true" : undefined}
                    style={{
                      borderBottom: index < currentEntries.length - 1 ? `1px solid #F3F4F6` : "none",
                      transition: "background 0.12s ease",
                      cursor: "default",
                      background: isHighlighted(row) ? HL_BG : "transparent",
                    }}
                    onMouseEnter={(e) => {
                      if (!isHighlighted(row)) e.currentTarget.style.background = "#FAFAFA"
                    }}
                    onMouseLeave={(e) => {
                      if (!isHighlighted(row)) e.currentTarget.style.background = "transparent"
                    }}
                  >
                    <td style={{
                      ...tdStyle,
                      fontWeight: 600,
                      color: "#111827",
                      // amber left edge on flagged (or ?date= highlighted) rows
                      boxShadow:
                        isHighlighted(row) || flagged ? `inset 3px 0 0 ${HL_BORDER}` : undefined,
                    }}>
                      {rowDate(row)}
                    </td>
                    <td style={tdStyle}>
                      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 6 }}>
                        <StatusBadge status={row.status} small={false} />
                        <FlagMarker row={row} />
                      </div>
                      {row.status === "voided" && row.void_reason && (
                        <div style={{ marginTop: 6, fontSize: "11.5px", color: "#6B7280", wordBreak: "break-word" }}>
                          Reason: {row.void_reason}
                        </div>
                      )}
                    </td>
                    <td style={tdStyle}>
                      <EventSummary event={row.time_in} kind="in" status={row.status} size="table" />
                    </td>
                    <td style={tdStyle}>
                      <EventSummary event={row.time_out} kind="out" status={row.status} size="table" />
                    </td>
                    <td style={{
                      ...tdStyle,
                      padding: "14px 6px",
                      fontWeight: 700,
                      color: "#7B1D1D",
                      textAlign: "center",
                    }}>
                      {hours === null ? (
                        <span style={{ color: "#6B7280", fontWeight: 600 }}>—</span>
                      ) : (
                        <>
                          {hours}
                          <span style={{
                            fontSize: "11px",
                            fontWeight: 400,
                            color: "#6B7280",
                            marginLeft: 2,
                            fontFamily: FONT,
                          }}>
                            hrs
                          </span>
                          {row.status === "voided" && (
                            <div style={{ fontSize: "10.5px", fontWeight: 500, color: "#6B7280", marginTop: 2 }}>
                              (not counted)
                            </div>
                          )}
                        </>
                      )}
                    </td>
                    <td style={{ ...tdStyle, padding: "14px 6px", textAlign: "center" }}>
                      <button
                        type="button"
                        onClick={() => setSelected(row)}
                        aria-label={`Details for the session on ${rowDate(row)}`}
                        style={{
                          background: "none",
                          border: "none",
                          padding: "2px 0",
                          whiteSpace: "nowrap",
                          color: "#7B1D1D",
                          fontSize: "13px",
                          fontWeight: 600,
                          fontFamily: FONT,
                          cursor: "pointer",
                        }}
                      >
                        Details
                      </button>
                      {flagsToExplain(row) > 0 && (
                        <Link
                          href={explainHref(row.session_id)}
                          aria-label={`${explainButtonLabel(flagsToExplain(row))} on the session on ${rowDate(row)}`}
                          style={{
                            display: "block",
                            marginTop: 6,
                            whiteSpace: "normal",
                            lineHeight: 1.3,
                            color: FLAG_TONES.flagged.text,
                            fontSize: "12.5px",
                            fontWeight: 700,
                            fontFamily: FONT,
                            textDecoration: "none",
                          }}
                        >
                          {explainButtonLabel(flagsToExplain(row))}
                        </Link>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination (History page only) */}
      {isFull && !error && (
      <div style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        padding: isSmallMobile ? "8px 10px" : isMobile ? "10px 14px" : "14px 20px",
        borderTop: `1px solid #E5E7EB`,
        columnGap: isSmallMobile ? "4px" : "8px",
        rowGap: "8px",
        flexShrink: 0,
        background: "#FFFFFF",
        fontFamily: FONT,
        // Wraps instead of clipping when the one-line footer doesn't fit;
        // under 480px it is always two rows (page buttons on their own line).
        flexWrap: "wrap",
        overflow: "hidden",
      }}>
        {/* Showing entries */}
        <div style={{
          fontSize: isSmallMobile ? "8px" : isMobile ? "10px" : "12px",
          color: "#6B7280",
          fontFamily: FONT,
          flexShrink: 0,
          whiteSpace: "nowrap",
          order: 1,
        }}>
          Showing {totalEntries === 0 ? "0" : `${startIndex + 1}–${endIndex}`} of {totalEntries}
        </div>

        {/* Pagination */}
        <div style={{
          display: "flex",
          alignItems: "center",
          gap: isSmallMobile ? "1px" : "2px",
          flexShrink: 0,
          justifyContent: "center",
          order: isSmallMobile ? 3 : 2,
          flexBasis: isSmallMobile ? "100%" : "auto",
        }}>
          <button
            style={{
              minWidth: isSmallMobile ? "20px" : "28px",
              height: isSmallMobile ? "20px" : "28px",
              borderRadius: "4px",
              border: "1px solid #E5E7EB",
              background: "#FFFFFF",
              fontSize: isSmallMobile ? "9px" : "12px",
              fontFamily: FONT,
              fontWeight: 500,
              color: "#111827",
              cursor: currentPage === 1 ? "not-allowed" : "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              transition: "background 0.12s, border-color 0.12s",
              opacity: currentPage === 1 ? 0.35 : 1,
              padding: 0,
            }}
            disabled={currentPage === 1}
            onClick={() => handlePageChange(currentPage - 1)}
          >
            &#8249;
          </button>
          
          {(() => {
            const maxVisible = isSmallMobile ? 3 : 5;
            let pages = [];
            
            if (totalPages <= maxVisible + 2) {
              for (let i = 1; i <= totalPages; i++) {
                pages.push(i);
              }
            } else {
              pages.push(1);
              
              let start = Math.max(2, currentPage - Math.floor(maxVisible / 2));
              let end = Math.min(totalPages - 1, currentPage + Math.floor(maxVisible / 2));
              
              if (currentPage <= Math.floor(maxVisible / 2) + 1) {
                end = maxVisible;
              }
              if (currentPage >= totalPages - Math.floor(maxVisible / 2)) {
                start = totalPages - maxVisible + 1;
              }
              
              if (start > 2) {
                pages.push(-1); 
              }
              
              for (let i = start; i <= end; i++) {
                if (i > 1 && i < totalPages) {
                  pages.push(i);
                }
              }
              
              if (end < totalPages - 1) {
                pages.push(-2); 
              }
              
              if (totalPages > 1) {
                pages.push(totalPages);
              }
            }
            
            return pages.map((p, index) => {
              if (p === -1 || p === -2) {
                return (
                  <span key={`ellipsis-${index}`} style={{ 
                    color: "#6B7280", 
                    fontSize: isSmallMobile ? 8 : 12, 
                    fontFamily: FONT, 
                    padding: "0 2px" 
                  }}>
                    …
                  </span>
                );
              }
              return (
                <button
                  key={p}
                  style={{
                    minWidth: isSmallMobile ? "20px" : "28px",
                    height: isSmallMobile ? "20px" : "28px",
                    borderRadius: "4px",
                    border: p === currentPage ? "1px solid #7B1D1D" : "1px solid #E5E7EB",
                    background: p === currentPage ? "#7B1D1D" : "#FFFFFF",
                    fontSize: isSmallMobile ? "9px" : "12px",
                    fontFamily: FONT,
                    fontWeight: p === currentPage ? 700 : 500,
                    color: p === currentPage ? "#FFFFFF" : "#111827",
                    cursor: "pointer",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    transition: "background 0.12s, border-color 0.12s",
                    padding: 0,
                  }}
                  onClick={() => handlePageChange(p)}
                >
                  {p}
                </button>
              );
            });
          })()}
          
          <button
            style={{
              minWidth: isSmallMobile ? "20px" : "28px",
              height: isSmallMobile ? "20px" : "28px",
              borderRadius: "4px",
              border: "1px solid #E5E7EB",
              background: "#FFFFFF",
              fontSize: isSmallMobile ? "9px" : "12px",
              fontFamily: FONT,
              fontWeight: 500,
              color: "#111827",
              cursor: currentPage === totalPages ? "not-allowed" : "pointer",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              transition: "background 0.12s, border-color 0.12s",
              opacity: currentPage === totalPages ? 0.35 : 1,
              padding: 0,
            }}
            disabled={currentPage === totalPages}
            onClick={() => handlePageChange(currentPage + 1)}
          >
            &#8250;
          </button>
        </div>

        {/* Rows per page */}
        <div style={{
          display: "flex",
          alignItems: "center",
          gap: isSmallMobile ? "2px" : "4px",
          fontSize: isSmallMobile ? "8px" : isMobile ? "10px" : "12px",
          color: "#6B7280",
          fontFamily: FONT,
          flexShrink: 0,
          whiteSpace: "nowrap",
          order: isSmallMobile ? 2 : 3,
        }}>
          <span style={{
            fontSize: isSmallMobile ? "7px" : isMobile ? "9px" : "12px",
            fontFamily: FONT,
          }}>Rows per page:</span>
          <select
            style={{
              border: "1.5px solid #E5E7EB",
              borderRadius: 4,
              padding: isSmallMobile ? "1px 4px" : "4px 8px",
              fontSize: isSmallMobile ? "8px" : isMobile ? "10px" : "12px",
              fontFamily: FONT,
              color: "#111827",
              background: "#FFFFFF",
              cursor: "pointer",
              outline: "none",
              minWidth: isSmallMobile ? "32px" : "auto",
            }}
            value={pageSize}
            onChange={handlePageSizeChange}
          >
            {PAGE_SIZE_OPTIONS.map(n => (
              <option key={n} value={n}>{n}</option>
            ))}
          </select>
        </div>
      </div>
      )}

      <SessionDetailsModal
        open={selected !== null}
        onClose={() => setSelected(null)}
        session={selected}
        classLabel={classLabel}
        isMobile={isMobile}
      />
    </div>
  )
}
