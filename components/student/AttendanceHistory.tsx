"use client"

// Attendance history card: the full list on /student/attendance/history ("full")
// and the 5-latest preview on Profile ("recent"). Moved out of
// components/student/Profile.tsx in Concern 1 Step 5; styles are unchanged.

import { useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { IconChevronUp, IconChevronDown } from "@tabler/icons-react"
import type { AttendanceHistoryRow } from "@/lib/student/attendance-history-actions"
import { formatDateKeyLong } from "@/lib/student/rendered-calendar"

// ?date= highlight (calendar "View sessions for this day" link)
const HL_BG = "#FFF4D6"
const HL_BORDER = "#D4A840"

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
}

function formatDate(dateStr: string) {
  const date = new Date(dateStr)
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  })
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
}: AttendanceHistoryCardProps) {
  const isFull = variant === "full"
  const [currentPage, setCurrentPage] = useState(1)
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE)
  const [sortField, setSortField] = useState<SortField>(null)
  const [sortDirection, setSortDirection] = useState<SortDirection>(null)

  // ?date= highlight: on until the user sorts / changes page for that date.
  const [dismissedFor, setDismissedFor] = useState<string | null>(null)
  const highlightOn = isFull && !!highlightDate && dismissedFor !== highlightDate
  const dismissHighlight = () => {
    if (highlightDate) setDismissedFor(highlightDate)
  }
  const cardRef = useRef<HTMLDivElement>(null)
  const jumpedForRef = useRef<string | null>(null)
  const pendingScrollRef = useRef(false)

  // Sort then paginate
  const sortedData = useMemo(() => {
    if (!sortField || !sortDirection) {
      return [...rows]
    }

    return [...rows].sort((a, b) => {
      let comparison = 0
      if (sortField === "date") {
        comparison = new Date(a.date).getTime() - new Date(b.date).getTime()
      }
      return sortDirection === "asc" ? comparison : -comparison
    })
  }, [rows, sortField, sortDirection])

  // Pagination calculations (the "recent" variant shows the newest RECENT_COUNT rows, unpaginated)
  const totalEntries = rows.length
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
    !rows.some((r) => r.date === highlightDate)

  const subtitle = loading
    ? "Loading…"
    : error
      ? null
      : isFull
        ? `${totalEntries} ${totalEntries === 1 ? "entry" : "entries"}`
        : totalEntries === 0
          ? "No sessions yet"
          : `Latest ${Math.min(RECENT_COUNT, totalEntries)} of ${totalEntries}`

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
      fontFamily: "'Montserrat', 'Fallback Montserrat'",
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
            fontFamily: "'Montserrat', 'Fallback Montserrat'",
          }}>
            {isFull ? "All sessions" : "Recent sessions"}
          </div>
          {subtitle && (
            <div style={{
              fontSize: isSmallMobile ? "10px" : isMobile ? "11px" : "12px",
              color: "#6B7280",
              marginTop: 1,
              fontFamily: "'Montserrat', 'Fallback Montserrat'",
            }}>
              {subtitle}
            </div>
          )}
        </div>

        {!isFull && (
          <Link
            href={ATTENDANCE_HISTORY_HREF}
            style={{
              fontSize: isSmallMobile ? "12px" : "13px",
              fontWeight: 600,
              color: "#7B1D1D",
              textDecoration: "none",
              whiteSpace: "nowrap",
              fontFamily: "'Montserrat', 'Fallback Montserrat'",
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
            fontFamily: "'Montserrat', 'Fallback Montserrat'",
          }}
        >
          No counted sessions on {formatDateKeyLong(highlightDate)}.
        </div>
      )}

      {/* Table */}
      <div style={{
        flex: 1,
        overflow: "visible",
        minHeight: 0,
      }}>
        {isMobile ? (
          <div style={{ padding: isSmallMobile ? "6px" : "8px" }}>
            {loading ? (
              <div style={{ padding: "20px", textAlign: "center", color: "#6B7280", fontSize: isSmallMobile ? "12px" : "13px", fontFamily: "'Montserrat', 'Fallback Montserrat'" }}>
                Loading attendance history…
              </div>
            ) : error ? (
              <div role="alert" style={{ padding: "20px", textAlign: "center", color: "#7B1D1D", fontSize: isSmallMobile ? "12px" : "13px", fontFamily: "'Montserrat', 'Fallback Montserrat'" }}>
                {error}
              </div>
            ) : currentEntries.length === 0 ? (
              <div style={{ padding: "20px", textAlign: "center", color: "#6B7280", fontSize: isSmallMobile ? "12px" : "13px", fontFamily: "'Montserrat', 'Fallback Montserrat'" }}>
                No attendance records yet.
              </div>
            ) : currentEntries.map((row) => (
              <div
                key={row.attendanceSessionId}
                data-date={row.date}
                data-highlight={isHighlighted(row) ? "true" : undefined}
                style={{
                  background: isHighlighted(row) ? HL_BG : "#FAFAFA",
                  borderRadius: 8,
                  padding: isSmallMobile ? "10px" : "12px",
                  marginBottom: "6px",
                  border: `1px solid ${isHighlighted(row) ? HL_BORDER : C.border}`,
                  fontFamily: "'Montserrat', 'Fallback Montserrat'",
                }}
              >
                <div style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: 6,
                }}>
                  <div>
                    <span style={{ fontWeight: 700, color: C.textDark, fontSize: isSmallMobile ? "12px" : "13px", fontFamily: "'Montserrat', 'Fallback Montserrat'" }}>
                      {formatDate(row.date)}
                    </span>
                  </div>
                  <span style={{
                    fontWeight: 700,
                    color: C.maroon,
                    fontSize: isSmallMobile ? "13px" : "14px",
                    fontFamily: "'Montserrat', 'Fallback Montserrat'",
                  }}>
                    {row.hours} hrs
                  </span>
                </div>
                <div style={{
                  display: "grid",
                  gridTemplateColumns: isSmallMobile ? "1fr 1fr" : "1fr 1fr",
                  gap: "2px 8px",
                  fontSize: isSmallMobile ? "11px" : "12px",
                  color: C.textSub,
                }}>
                  <div>
                    <span style={{ fontWeight: 600, color: C.textDark, fontSize: isSmallMobile ? "10px" : "11px", fontFamily: "'Montserrat', 'Fallback Montserrat'" }}>QR Generated:</span>
                    <span style={{ marginLeft: 3, fontFamily: "'Montserrat', 'Fallback Montserrat'" }}>{row.qrGen}</span>
                  </div>
                  <div>
                    <span style={{ fontWeight: 600, color: C.textDark, fontSize: isSmallMobile ? "10px" : "11px", fontFamily: "'Montserrat', 'Fallback Montserrat'" }}>QR Scanned:</span>
                    <span style={{ marginLeft: 3, fontFamily: "'Montserrat', 'Fallback Montserrat'" }}>{row.qrScan}</span>
                  </div>
                  <div>
                    <span style={{ fontWeight: 600, color: C.textDark, fontSize: isSmallMobile ? "10px" : "11px", fontFamily: "'Montserrat', 'Fallback Montserrat'" }}>Time Out:</span>
                    <span style={{ marginLeft: 3, fontFamily: "'Montserrat', 'Fallback Montserrat'" }}>{row.timeOut}</span>
                  </div>
                  <div>
                    <span style={{ fontWeight: 600, color: C.textDark, fontSize: isSmallMobile ? "10px" : "11px", fontFamily: "'Montserrat', 'Fallback Montserrat'" }}>Site:</span>
                    <span style={{
                      display: "inline",
                      color: C.textDark,
                      fontSize: isSmallMobile ? "11px" : "12px",
                      marginLeft: 3,
                      fontFamily: "'Montserrat', 'Fallback Montserrat'",
                      wordBreak: "break-word",
                    }}>
                      {row.site}
                    </span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <table style={{
            width: "100%",
            borderCollapse: "collapse",
            fontSize: isTablet ? "12px" : "13px",
            tableLayout: "fixed",
            fontFamily: "'Montserrat', 'Fallback Montserrat'",
          }}>
            <thead>
              <tr style={{
                borderBottom: `1px solid #E5E7EB`,
                background: "#F9FAFB",
              }}>
                <th 
                  style={{
                    textAlign: "left",
                    padding: isTablet ? "8px 14px" : "10px 20px",
                    fontWeight: 700,
                    fontSize: isTablet ? "10px" : "11px",
                    textTransform: "uppercase",
                    letterSpacing: "0.8px",
                    color: "#7B1D1D",
                    width: "15%",
                    fontFamily: "'Montserrat', 'Fallback Montserrat'",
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
                <th style={{
                  textAlign: "center",
                  padding: isTablet ? "8px 14px" : "10px 20px",
                  fontWeight: 700,
                  fontSize: isTablet ? "10px" : "11px",
                  textTransform: "uppercase",
                  letterSpacing: "0.8px",
                  color: "#7B1D1D",
                  width: "25%",
                  fontFamily: "'Montserrat', 'Fallback Montserrat'",
                }}>
                  QR Code
                </th>
                <th style={{
                  textAlign: "center",
                  padding: isTablet ? "8px 14px" : "10px 20px",
                  fontWeight: 700,
                  fontSize: isTablet ? "10px" : "11px",
                  textTransform: "uppercase",
                  letterSpacing: "0.8px",
                  color: "#7B1D1D",
                  width: "15%",
                  fontFamily: "'Montserrat', 'Fallback Montserrat'",
                }}>
                  Time Out
                </th>
                <th style={{
                  textAlign: "center",
                  padding: isTablet ? "8px 14px" : "10px 20px",
                  fontWeight: 700,
                  fontSize: isTablet ? "10px" : "11px",
                  textTransform: "uppercase",
                  letterSpacing: "0.8px",
                  color: "#7B1D1D",
                  width: "15%",
                  fontFamily: "'Montserrat', 'Fallback Montserrat'",
                }}>
                  Hours
                </th>
                <th style={{
                  textAlign: "center",
                  padding: isTablet ? "8px 14px" : "10px 20px",
                  fontWeight: 700,
                  fontSize: isTablet ? "10px" : "11px",
                  textTransform: "uppercase",
                  letterSpacing: "0.8px",
                  color: "#7B1D1D",
                  width: "30%",
                  fontFamily: "'Montserrat', 'Fallback Montserrat'",
                }}>
                  Site
                </th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={5} style={{ padding: "20px", textAlign: "center", color: "#6B7280", fontSize: isTablet ? "12px" : "13px", fontFamily: "'Montserrat', 'Fallback Montserrat'" }}>
                    Loading attendance history…
                  </td>
                </tr>
              ) : error ? (
                <tr>
                  <td colSpan={5} role="alert" style={{ padding: "20px", textAlign: "center", color: "#7B1D1D", fontSize: isTablet ? "12px" : "13px", fontFamily: "'Montserrat', 'Fallback Montserrat'" }}>
                    {error}
                  </td>
                </tr>
              ) : currentEntries.length === 0 ? (
                <tr>
                  <td colSpan={5} style={{ padding: "20px", textAlign: "center", color: "#6B7280", fontSize: isTablet ? "12px" : "13px", fontFamily: "'Montserrat', 'Fallback Montserrat'" }}>
                    No attendance records yet.
                  </td>
                </tr>
              ) : currentEntries.map((row, index) => (
                <tr
                  key={row.attendanceSessionId}
                  data-date={row.date}
                  data-highlight={isHighlighted(row) ? "true" : undefined}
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
                    padding: isTablet ? "10px 14px" : "14px 20px",
                    fontWeight: 600,
                    color: "#111827",
                    fontSize: isTablet ? "12px" : "13px",
                    fontFamily: "'Montserrat', 'Fallback Montserrat'",
                    boxShadow: isHighlighted(row) ? `inset 3px 0 0 ${HL_BORDER}` : undefined,
                  }}>
                    {formatDate(row.date)}
                  </td>
                  <td style={{
                    padding: isTablet ? "10px 14px" : "14px 20px",
                    color: "#6B7280",
                    textAlign: "center",
                    fontSize: isTablet ? "12px" : "13px",
                    fontFamily: "'Montserrat', 'Fallback Montserrat'",
                  }}>
                    <div style={{ display: "flex", flexDirection: "column", gap: 1 }}>
                      <div>
                        <span style={{ fontFamily: "'Montserrat', 'Fallback Montserrat'" }}>Generated: {row.qrGen}</span>
                      </div>
                      <div>
                        <span style={{ fontFamily: "'Montserrat', 'Fallback Montserrat'" }}>Scanned: {row.qrScan}</span>
                      </div>
                    </div>
                  </td>
                  <td style={{
                    padding: isTablet ? "10px 14px" : "14px 20px",
                    color: "#6B7280",
                    textAlign: "center",
                    fontSize: isTablet ? "12px" : "13px",
                    fontFamily: "'Montserrat', 'Fallback Montserrat'",
                  }}>
                    {row.timeOut}
                  </td>
                  <td style={{
                    padding: isTablet ? "10px 14px" : "14px 20px",
                    fontWeight: 700,
                    color: "#7B1D1D",
                    textAlign: "center",
                    fontSize: isTablet ? "12px" : "13px",
                    fontFamily: "'Montserrat', 'Fallback Montserrat'",
                  }}>
                    {row.hours}
                    <span style={{
                      fontSize: isTablet ? "10px" : "11px",
                      fontWeight: 400,
                      color: "#6B7280",
                      marginLeft: 2,
                      fontFamily: "'Montserrat', 'Fallback Montserrat'",
                    }}>
                      hrs
                    </span>
                  </td>
                  <td style={{
                    padding: isTablet ? "10px 14px" : "14px 20px",
                    textAlign: "center",
                    fontSize: isTablet ? "12px" : "13px",
                    color: "#6B7280",
                    fontFamily: "'Montserrat', 'Fallback Montserrat'",
                    wordBreak: "break-word",
                  }}>
                    {row.site}
                  </td>
                </tr>
              ))}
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
        fontFamily: "'Montserrat', 'Fallback Montserrat'",
        // Wraps instead of clipping when the one-line footer doesn't fit;
        // under 480px it is always two rows (page buttons on their own line).
        flexWrap: "wrap",
        overflow: "hidden",
      }}>
        {/* Showing entries */}
        <div style={{
          fontSize: isSmallMobile ? "8px" : isMobile ? "10px" : "12px",
          color: "#6B7280",
          fontFamily: "'Montserrat', 'Fallback Montserrat'",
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
              fontFamily: "'Montserrat', 'Fallback Montserrat'",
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
                    fontFamily: "'Montserrat', 'Fallback Montserrat'", 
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
                    fontFamily: "'Montserrat', 'Fallback Montserrat'",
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
              fontFamily: "'Montserrat', 'Fallback Montserrat'",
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
          fontFamily: "'Montserrat', 'Fallback Montserrat'",
          flexShrink: 0,
          whiteSpace: "nowrap",
          order: isSmallMobile ? 2 : 3,
        }}>
          <span style={{
            fontSize: isSmallMobile ? "7px" : isMobile ? "9px" : "12px",
            fontFamily: "'Montserrat', 'Fallback Montserrat'",
          }}>Rows per page:</span>
          <select
            style={{
              border: "1.5px solid #E5E7EB",
              borderRadius: 4,
              padding: isSmallMobile ? "1px 4px" : "4px 8px",
              fontSize: isSmallMobile ? "8px" : isMobile ? "10px" : "12px",
              fontFamily: "'Montserrat', 'Fallback Montserrat'",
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
    </div>
  )
}
