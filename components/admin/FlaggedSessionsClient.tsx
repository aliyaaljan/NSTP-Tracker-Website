"use client"

// Admin → Flagged Sessions (Concern 1, Step 14; Charles 2026-12-12). Every
// current student's session with active flags, across all classes, and a
// Cleared tab with each clear of a session's flags (who, how, when).
// Read-only: admins never clear flags directly (plan Decision 8). Facilitators
// clear them; a facilitator or an admin clears them by approving a student's
// explanation (Student Requests).
//
// Laid out like the Student List: title + profile pill, tab pills, clickable
// summary cards, then the table card (toolbar, legend, table, pagination). A
// row opens the student's Daily Time Record with that session's details on
// top (Step 13's StudentSessionsModal). Phone: like the other admin lists.

import Link from "next/link"
import { useEffect, useMemo, useState } from "react"
import { ChartStyles, KpiStatCard, KpiStatCardGrid, type KpiStatCardProps } from "@/components/shared/ChartModule"
import ListPagination from "@/components/shared/ListPagination"
import { AdminSortHeader } from "@/components/shared/AdminSortHeader"
import { AdminTableToolbar } from "@/components/shared/AdminTableToolbar"
import AdminProfilePill from "@/components/admin/AdminProfilePill"
import StudentSessionsModal, { type SessionsStudent } from "@/components/admin/StudentSessionsModal"
import { adminClickableRowProps } from "@/components/admin/admin-list-row"
import { ToneFlag } from "@/components/shared/attendance/FlagStatusTag"
import { buildClassDimensionFilterGroups, type ActiveFilters, type FilterGroupDef } from "@/lib/admin/filter-utils"
import {
  CHIP_STATUS_LABELS,
  CLEARED_VIA_OPTIONS,
  DATE_RANGE_OPTIONS,
  EXPLAIN_OPTIONS,
  LEGEND_TONES,
  clearedSummary,
  filterClearedRows,
  filterFlaggedRows,
  flagTypeOptions,
  flaggedSummary,
  pageOf,
  sortFlaggedRows,
  type ClearedFlagRow,
  type FlagChip,
  type FlaggedRowBase,
  type FlaggedSessionRow,
  type FlaggedSortKey,
  type SortDir,
} from "@/lib/admin/flagged-sessions"
import { statusInfo } from "@/lib/attendance/session-format"
import { FLAG_TONES, type FlagTone } from "@/lib/attendance/flag-tones"
import type { AdminCurrentUser } from "@/lib/admin/student-list"
import { PAGE_TITLE, TYPE } from "@/lib/admin-typography"
import { ADMIN_COLORS as COLORS } from "@/lib/admin-theme"

type View = "flagged" | "cleared"
type Sort = { key: FlaggedSortKey; dir: SortDir }

const PAGE_SIZE = 10 // as the Student List
const ROLE_NAMES: Record<string, string> = { adviser: "Facilitator", admin: "Admin" }

// Read by screen readers, hidden on screen (the chip's status is its color).
const SR_ONLY: React.CSSProperties = {
  position: "absolute",
  width: 1,
  height: 1,
  overflow: "hidden",
  clip: "rect(0 0 0 0)",
  whiteSpace: "nowrap",
}

function defaultSort(view: View): Sort {
  return { key: view === "cleared" ? "cleared" : "session", dir: "desc" }
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? "" : "s"}`
}

// Same as StudentListClient's.
function initialsFromName(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return "?"
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

function classSources(rows: FlaggedRowBase[]) {
  return rows.map((r) => ({
    courseCode: r.courseCode,
    adviserUserId: r.adviserUserId,
    adviserName: r.adviserName,
    schoolYear: r.schoolYear,
  }))
}

export default function FlaggedSessionsClient({
  flagged,
  cleared,
  truncated,
  error,
  meta,
  currentUser,
  initialView,
}: {
  flagged: FlaggedSessionRow[]
  cleared: ClearedFlagRow[]
  truncated: boolean
  error: string | null
  meta: { academicYear: string; semester: string }
  currentUser: AdminCurrentUser
  initialView: View
}) {
  const [view, setView] = useState<View>(initialView)
  const [search, setSearch] = useState("")
  const [flaggedFilters, setFlaggedFilters] = useState<ActiveFilters>({})
  const [clearedFilters, setClearedFilters] = useState<ActiveFilters>({})
  const [sort, setSort] = useState<Sort>(() => defaultSort(initialView))
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(PAGE_SIZE)
  const [animKey, setAnimKey] = useState(0)
  const [opened, setOpened] = useState<{
    student: SessionsStudent
    sessionId: string
    flaggedOnly: boolean
  } | null>(null)

  const isCleared = view === "cleared"
  const filters = isCleared ? clearedFilters : flaggedFilters
  const setFilters = isCleared ? setClearedFilters : setFlaggedFilters

  useEffect(() => {
    setAnimKey((k) => k + 1)
  }, [view, search, flaggedFilters, clearedFilters, sort, page, pageSize])

  function switchView(next: View) {
    if (next === view) return
    setView(next)
    setSort(defaultSort(next))
    setPage(1)
    // Keeps ?view= in the address bar without a reload (both tabs' data is here).
    window.history.replaceState(null, "", next === "cleared" ? "?view=cleared" : window.location.pathname)
  }

  function changeFilters(next: ActiveFilters) {
    setFilters(next)
    setPage(1)
  }

  // A card sets or clears one single-choice filter (as the Student List's cards).
  function setCardFilter(field: "explain" | "via", value: string | null) {
    const { [field]: _, ...rest } = filters
    changeFilters(value ? { ...rest, [field]: [value] } : rest)
  }

  function toggleSort(key: FlaggedSortKey) {
    setSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "asc" ? "desc" : "asc" }
        : { key, dir: key === "session" || key === "cleared" ? "desc" : "asc" }
    )
    setPage(1)
  }

  function open(row: FlaggedRowBase, flaggedOnly: boolean) {
    setOpened({
      student: {
        enrollmentId: row.enrollmentId,
        fullName: row.studentName,
        classLabel: row.classLabel,
        avatarUrl: row.avatarUrl,
      },
      sessionId: row.sessionId,
      flaggedOnly,
    })
  }

  const flaggedRows = useMemo(
    () => sortFlaggedRows(filterFlaggedRows(flagged, search, flaggedFilters), sort.key, sort.dir),
    [flagged, search, flaggedFilters, sort]
  )
  const clearedRows = useMemo(
    () => sortFlaggedRows(filterClearedRows(cleared, search, clearedFilters), sort.key, sort.dir),
    [cleared, search, clearedFilters, sort]
  )
  const flaggedPage = pageOf(flaggedRows, page, pageSize)
  const clearedPage = pageOf(clearedRows, page, pageSize)
  const current = isCleared ? clearedPage : flaggedPage
  const visibleCount = isCleared ? clearedRows.length : flaggedRows.length

  const filterGroups: FilterGroupDef[] = useMemo(() => {
    // One school year in scope (current students), so no School Year group.
    // Adviser: a multi-select dropdown, so it copes with many facilitators.
    const classGroups = buildClassDimensionFilterGroups(classSources(isCleared ? cleared : flagged))
      .filter((g) => g.field !== "schoolYear")
      .map((g) => (g.field === "adviserUserId" ? { ...g, singleSelect: false, dropdown: true } : g))
    return isCleared
      ? [
          { label: "Cleared", field: "via", singleSelect: true, options: CLEARED_VIA_OPTIONS },
          { label: "Flag Type", field: "flagCode", options: flagTypeOptions(cleared) },
          { label: "Cleared On", field: "dateRange", singleSelect: true, options: DATE_RANGE_OPTIONS },
          ...classGroups,
        ]
      : [
          { label: "Explanation", field: "explain", singleSelect: true, options: EXPLAIN_OPTIONS },
          { label: "Flag Type", field: "flagCode", options: flagTypeOptions(flagged) },
          { label: "Session Date", field: "dateRange", singleSelect: true, options: DATE_RANGE_OPTIONS },
          ...classGroups,
        ]
  }, [isCleared, flagged, cleared])

  const pct = (n: number, total: number) => (total > 0 ? `${Math.round((n / total) * 100)}%` : "0%")
  const toneBadge = (tone: FlagTone, text: string) => ({ text, bg: FLAG_TONES[tone].bg, color: FLAG_TONES[tone].text })

  const fs = flaggedSummary(flagged)
  const explainOn = flaggedFilters.explain?.[0] ?? null
  const flaggedCards: KpiStatCardProps[] = [
    {
      icon: "ti-flag",
      label: "Flagged Sessions",
      value: fs.total,
      note: plural(fs.students, "student"),
      onClick: () => setCardFilter("explain", null),
      isActive: !explainOn,
    },
    {
      icon: "ti-alert-triangle",
      label: "Not Explained Yet",
      value: fs.notExplained,
      badge: toneBadge("flagged", pct(fs.notExplained, fs.total)),
      note: "waiting on the student",
      onClick: () => setCardFilter("explain", "not_explained"),
      isActive: explainOn === "not_explained",
    },
    {
      icon: "ti-clock",
      label: "Explanation Pending",
      value: fs.pending,
      badge: toneBadge("pending", pct(fs.pending, fs.total)),
      note: "waiting for review",
      onClick: () => setCardFilter("explain", "pending"),
      isActive: explainOn === "pending",
    },
    {
      icon: "ti-checks",
      label: "Reviewed, Still Flagged",
      value: fs.reviewed,
      badge: toneBadge("kept", pct(fs.reviewed, fs.total)),
      note: "declined or kept after review",
      onClick: () => setCardFilter("explain", "reviewed"),
      isActive: explainOn === "reviewed",
    },
  ]

  const cs = clearedSummary(cleared)
  const viaOn = clearedFilters.via?.[0] ?? null
  const greenBadge = (text: string) => ({ text, bg: COLORS.greenBgLight, color: COLORS.green })
  const clearedCards: KpiStatCardProps[] = [
    {
      icon: "ti-flag-off",
      label: "All Clears",
      value: cs.total,
      note: plural(cs.sessions, "session"),
      onClick: () => setCardFilter("via", null),
      isActive: !viaOn,
    },
    {
      icon: "ti-user-check",
      label: "Cleared Directly",
      value: cs.direct,
      badge: greenBadge(pct(cs.direct, cs.total)),
      note: "by the facilitator",
      onClick: () => setCardFilter("via", "direct"),
      isActive: viaOn === "direct",
    },
    {
      icon: "ti-inbox",
      label: "By Approving a Request",
      value: cs.viaRequest,
      badge: greenBadge(pct(cs.viaRequest, cs.total)),
      note: "by a facilitator or admin",
      onClick: () => setCardFilter("via", "request"),
      isActive: viaOn === "request",
    },
  ]

  const count = isCleared
    ? `${plural(visibleCount, "clear")} found`
    : `${plural(visibleCount, "session")} found${truncated ? " · newest 1,000 shown" : ""}`

  const emptyText = error
    ? error
    : isCleared
      ? cleared.length === 0
        ? "No flags have been cleared yet."
        : "No clears match your filters."
      : flagged.length === 0
        ? "No sessions are flagged right now."
        : "No flagged sessions match your filters."

  const sortHeader = (label: string, key: FlaggedSortKey) => (
    <AdminSortHeader
      label={label}
      sortable
      sortActive={sort.key === key}
      sortDirection={sort.dir}
      onSort={() => toggleSort(key)}
    />
  )

  return (
    <>
      <ChartStyles />

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 16, marginBottom: 12 }}>
        <div>
          <h1 style={{ ...PAGE_TITLE, color: COLORS.maroon, margin: 0 }}>Flagged Sessions</h1>
          <p style={{ ...TYPE.caption, color: COLORS.textGray, margin: "6px 0 0" }}>
            Academic Year {meta.academicYear} | {meta.semester}
          </p>
        </div>
        <AdminProfilePill user={currentUser} />
      </div>

      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        {(["flagged", "cleared"] as const).map((v) => {
          const active = view === v
          return (
            <button
              key={v}
              type="button"
              aria-pressed={active}
              onClick={() => switchView(v)}
              style={{
                ...TYPE.bodyBold,
                padding: "8px 18px",
                borderRadius: 999,
                border: "none",
                cursor: "pointer",
                background: active ? COLORS.maroon : COLORS.iconBg,
                color: active ? "#fff" : COLORS.textGray,
              }}
            >
              {v === "flagged" ? "Flagged" : "Cleared"}
            </button>
          )
        })}
      </div>

      <div className="admin-list-kpi-sticky" style={{ marginBottom: 16 }}>
        <KpiStatCardGrid columns={isCleared ? 3 : 4}>
          {(isCleared ? clearedCards : flaggedCards).map((card) => (
            <KpiStatCard key={card.label} {...card} />
          ))}
        </KpiStatCardGrid>
      </div>

      <div className="admin-table-card">
        <AdminTableToolbar
          title={isCleared ? "Cleared Flags" : "Flagged Sessions"}
          count={count}
          searchValue={search}
          onSearchChange={(value) => {
            setSearch(value)
            setPage(1)
          }}
          searchPlaceholder="Search students, classes, flags"
          filterGroups={filterGroups}
          activeFilters={filters}
          onFiltersChange={changeFilters}
          onClearFilters={() => changeFilters({})}
        />

        {!isCleared && (
          // The chips' colors (decision 9: status is color-only, so it's spelled out here).
          <div
            style={{
              ...TYPE.caption,
              color: COLORS.textGray,
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              gap: "8px 16px",
              padding: "10px 20px",
              borderBottom: `1px solid ${COLORS.border}`,
            }}
          >
            {LEGEND_TONES.map((tone) => (
              <span key={tone} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                <ToneFlag tone={tone} size={12} />
                {CHIP_STATUS_LABELS[tone]}
              </span>
            ))}
            <span style={{ marginLeft: "auto" }}>
              Facilitators clear flags. Approve explanations in{" "}
              <Link href="/admin/requests" style={{ color: COLORS.maroon, fontWeight: 600 }}>
                Student Requests
              </Link>
              .
            </span>
          </div>
        )}

        <div className="admin-table-wrapper">
          {isCleared ? (
            <table className="admin-table" style={{ minWidth: 1000 }}>
              <thead>
                <tr>
                  <th style={{ width: "19%" }}>{sortHeader("Student", "student")}</th>
                  <th style={{ width: "16%" }}>{sortHeader("Class", "class")}</th>
                  <th style={{ width: "15%" }}>{sortHeader("Session", "session")}</th>
                  <th style={{ width: "19%" }}>Flags Cleared</th>
                  <th style={{ width: "19%" }}>Cleared By</th>
                  <th style={{ width: "12%" }}>{sortHeader("Cleared On", "cleared")}</th>
                </tr>
              </thead>
              <tbody key={animKey}>
                {clearedPage.rows.length === 0 ? (
                  <EmptyRow colSpan={6} text={emptyText} isError={!!error} />
                ) : (
                  clearedPage.rows.map((row) => (
                    <tr key={row.clearanceId} {...adminClickableRowProps(() => open(row, false))}>
                      <StudentCell row={row} />
                      <ClassCell row={row} />
                      <SessionCell row={row} />
                      <td>
                        <FlagChips chips={row.flags} />
                        {row.stillFlagged > 0 && (
                          <div style={{ marginTop: 6, fontSize: 12, fontWeight: 600, color: FLAG_TONES.flagged.text }}>
                            {plural(row.stillFlagged, "flag")} still on this session
                          </div>
                        )}
                      </td>
                      <td>
                        <div style={{ fontWeight: 600, color: COLORS.textDark }}>{row.clearedBy}</div>
                        <div style={{ fontSize: 12, color: COLORS.textGray, marginTop: 2 }}>
                          {ROLE_NAMES[row.clearedByRole ?? ""] ?? "Staff"} ·{" "}
                          {row.viaRequest ? "approved a request" : "cleared directly"}
                        </div>
                        {row.note && (
                          <div
                            title={row.note}
                            style={{
                              fontSize: 12,
                              fontStyle: "italic",
                              color: COLORS.textGray,
                              marginTop: 4,
                              display: "-webkit-box",
                              WebkitLineClamp: 2,
                              WebkitBoxOrient: "vertical",
                              overflow: "hidden",
                              wordBreak: "break-word",
                            }}
                          >
                            “{row.note}”
                          </div>
                        )}
                      </td>
                      <td>
                        <div style={{ color: COLORS.textDark }}>{row.clearedDate}</div>
                        <div style={{ fontSize: 12, color: COLORS.textGray, marginTop: 2 }}>{row.clearedTime}</div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table className="admin-table" style={{ minWidth: 1000 }}>
              <thead>
                <tr>
                  <th style={{ width: "24%" }}>{sortHeader("Student", "student")}</th>
                  <th style={{ width: "22%" }}>{sortHeader("Class", "class")}</th>
                  <th style={{ width: "18%" }}>{sortHeader("Session", "session")}</th>
                  <th style={{ width: "36%" }}>Flags</th>
                </tr>
              </thead>
              <tbody key={animKey}>
                {flaggedPage.rows.length === 0 ? (
                  <EmptyRow colSpan={4} text={emptyText} isError={!!error} />
                ) : (
                  flaggedPage.rows.map((row) => (
                    <tr key={row.sessionId} {...adminClickableRowProps(() => open(row, true))}>
                      <StudentCell row={row} />
                      <ClassCell row={row} />
                      <SessionCell row={row} />
                      <td>
                        <FlagChips chips={row.flags} />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </div>

        <ListPagination
          page={current.page}
          totalPages={current.totalPages}
          totalCount={visibleCount}
          pageSize={pageSize}
          onPageChange={setPage}
          onPageSizeChange={(n) => {
            setPageSize(n)
            setPage(1)
          }}
          containerStyle={{ paddingLeft: 20, paddingRight: 20 }}
        />
      </div>

      {opened && (
        <StudentSessionsModal
          key={`${opened.student.enrollmentId}:${opened.sessionId}`}
          student={opened.student}
          initials={initialsFromName(opened.student.fullName)}
          initialSessionId={opened.sessionId}
          initialFlaggedOnly={opened.flaggedOnly}
          onClose={() => setOpened(null)}
        />
      )}
    </>
  )
}

function EmptyRow({ colSpan, text, isError }: { colSpan: number; text: string; isError: boolean }) {
  return (
    <tr>
      <td colSpan={colSpan} className="admin-table-empty" style={isError ? { color: "#991B1B" } : undefined}>
        {text}
      </td>
    </tr>
  )
}

function StudentCell({ row }: { row: FlaggedRowBase }) {
  return (
    <td>
      <div style={{ fontWeight: 700, color: COLORS.textDark }}>{row.studentName}</div>
      <div style={{ fontSize: 12, color: COLORS.textGray, marginTop: 2, wordBreak: "break-word" }}>
        {row.email || row.studentNumber || "—"}
      </div>
    </td>
  )
}

function ClassCell({ row }: { row: FlaggedRowBase }) {
  return (
    <td>
      <div style={{ color: COLORS.textDark }}>{row.classLabel}</div>
    </td>
  )
}

/** Date, times and status, in the Daily Time Record's text and badge colors. */
function SessionCell({ row }: { row: FlaggedRowBase }) {
  const status = statusInfo(row.status, "staff")
  return (
    <td>
      <div style={{ fontWeight: 600, color: COLORS.textDark }}>{row.date || "—"}</div>
      <div style={{ fontSize: 12, color: COLORS.textGray, marginTop: 2 }}>
        {row.timeIn ?? "—"} – {row.timeOut ?? "—"}
      </div>
      {row.status && (
        <span
          style={{
            display: "inline-block",
            marginTop: 6,
            padding: "2px 10px",
            borderRadius: 999,
            fontSize: 11,
            fontWeight: 600,
            background: status.bg,
            color: status.color,
          }}
        >
          {status.label}
        </span>
      )}
    </td>
  )
}

/** One chip per flag type, colored by its status (decision 9). */
function FlagChips({ chips }: { chips: FlagChip[] }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
      {chips.map((chip) => {
        const t = FLAG_TONES[chip.tone]
        const text = chip.count > 1 ? `${chip.label} ×${chip.count}` : chip.label
        const status = CHIP_STATUS_LABELS[chip.tone]
        return (
          <span
            key={chip.code}
            title={`${text}: ${status}`}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 5,
              padding: "3px 10px",
              borderRadius: 999,
              background: t.bg,
              border: `1px solid ${t.border}`,
              color: t.text,
              fontSize: 12,
              fontWeight: 600,
              lineHeight: 1.4,
              whiteSpace: "nowrap",
            }}
          >
            <ToneFlag tone={chip.tone} size={12} />
            {text}
            <span style={SR_ONLY}>: {status}</span>
          </span>
        )
      })}
    </div>
  )
}
