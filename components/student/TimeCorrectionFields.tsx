"use client"

import { manilaTodayKey } from "@/lib/time/manila"
import { useId } from "react"
import Link from "next/link"
import {
  IconClockHour4,
  IconCalendarExclamation,
  IconRotateClockwise2,
  IconFlag,
  IconArrowRight,
} from "@tabler/icons-react"
import type { RequestSessionOption } from "@/lib/student/attendance-history-actions"
import {
  SCENARIO_LABELS,
  sessionsForScenario,
  type TimeCorrectionState,
  type TimeScenario,
} from "@/lib/student/time-correction"
import {
  defaultExplainCodes,
  explainPickerLabel,
  sessionExplainSummary,
} from "@/lib/student/flag-explain"
import { ATTENDANCE_HISTORY_HREF } from "@/components/student/AttendanceHistory"
import FlagExplainChecklist from "@/components/student/FlagExplainChecklist"

const P = {
  green: "#1A3C2D",
  greenSoft: "#E8EDE5",
  greenBg: "#F3F7F1",
  gold: "#C8963C",
  ink: "#2C2C2A",
  muted: "#6B7280",
  border: "#E5E7EB",
  panelBg: "#FAFAF7",
}

const labelStyle: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 700,
  color: P.muted,
  textTransform: "uppercase",
  letterSpacing: "0.6px",
  display: "block",
  marginBottom: 8,
}

const inputStyle: React.CSSProperties = {
  width: "100%",
  minWidth: 0, // lets the From/To time boxes shrink inside the panel on phones
  padding: "10px 14px",
  borderRadius: 8,
  border: `1.5px solid ${P.border}`,
  fontSize: 14,
  boxSizing: "border-box",
  fontFamily: "inherit",
  color: P.ink,
  background: "#fff",
}

const historyLinkStyle: React.CSSProperties = {
  fontSize: 11.5,
  fontWeight: 600,
  color: "#7B1D1D",
  textDecoration: "none",
}

const SCENARIO_META: Record<
  Exclude<TimeScenario, "">,
  { icon: React.ElementType; hint: string }
> = {
  wrong_time: {
    icon: IconClockHour4,
    hint: "Your time in or time out was logged incorrectly",
  },
  missing: {
    icon: IconCalendarExclamation,
    hint: "You attended but no session was recorded",
  },
  restore: {
    icon: IconRotateClockwise2,
    hint: "Voided sessions count 0 hours, e.g. you didn't time out before the daily cutoff. Give your real time-out.",
  },
  flag: {
    icon: IconFlag,
    hint: "A session was flagged for your facilitator to review",
  },
}

const SCENARIOS: Exclude<TimeScenario, "">[] = [
  "wrong_time",
  "missing",
  "restore",
  "flag",
]

export default function TimeCorrectionFields({
  sessions,
  value,
  onChange,
  loading = false,
  onHistoryLinkClick,
  keepSessionId = null,
  editingRequestId = null,
  onOpenRequest,
  showFlagChecklist = true,
}: {
  sessions: RequestSessionOption[]
  value: TimeCorrectionState
  onChange: (next: TimeCorrectionState) => void
  loading?: boolean
  /**
   * When set, a "View history →" link shows beside the session/date label.
   * Called before navigating, so the caller can save a draft of the form.
   */
  onHistoryLinkClick?: () => void
  /** A saved request's own session: always listed, even if it no longer matches. */
  keepSessionId?: string | null
  /** The request being edited: its own flags aren't shown as already sent. */
  editingRequestId?: string | null
  /** Opens one of the student's requests (a flag's "View request →"). */
  onOpenRequest?: (appealId: string) => void
  /** Off for a request that can no longer be edited (its view lists the flags instead). */
  showFlagChecklist?: boolean
}) {
  const groupName = useId()
  const set = (patch: Partial<TimeCorrectionState>) =>
    onChange({ ...value, ...patch })

  const needsSession = value.scenario && value.scenario !== "missing"
  const pickable = sessionsForScenario(value.scenario, sessions, { keepSessionId })
  const selected = sessions.find((s) => s.sessionId === value.sessionId)
  const summaryOf = (s: RequestSessionOption) =>
    sessionExplainSummary(s.flags, s.requests ?? [], { excludeAppealId: editingRequestId })
  // The picker's note per session: "· 2 flags to explain" (flag) or "· flagged" (others).
  const optionNote = (s: RequestSessionOption) => {
    if (value.scenario !== "flag") return s.isFlagged ? " · flagged" : ""
    const note = explainPickerLabel(summaryOf(s))
    return note ? ` · ${note}` : ""
  }
  // The flag scenario's "View history" link opens History on flagged sessions only.
  const historyHref =
    value.scenario === "flag" ? `${ATTENDANCE_HISTORY_HREF}?flagged=1` : ATTENDANCE_HISTORY_HREF

  const fieldLabel = (text: string, linkText: string) =>
    onHistoryLinkClick ? (
      <div
        style={{
          display: "flex",
          alignItems: "baseline",
          justifyContent: "space-between",
          flexWrap: "wrap",
          gap: "2px 10px",
          marginBottom: 8,
        }}
      >
        <label style={{ ...labelStyle, marginBottom: 0 }}>{text}</label>
        <Link href={historyHref} onClick={onHistoryLinkClick} style={historyLinkStyle}>
          {linkText}
        </Link>
      </div>
    ) : (
      <label style={labelStyle}>{text}</label>
    )

  return (
    <div
      style={{
        marginBottom: 24,
        padding: 18,
        borderRadius: 14,
        border: `1.5px solid ${P.border}`,
        background: P.panelBg,
      }}
    >
      {/* From → To side by side; stacked on narrow phones so each time box
          is full width and the time stays readable. */}
      <style>{`
        .tc-time-row { display: flex; align-items: center; gap: 10px; }
        .tc-time-col { flex: 1; min-width: 0; }
        @media (max-width: 420px) {
          .tc-time-row { flex-direction: column; align-items: stretch; gap: 8px; }
          .tc-time-arrow { display: none; }
        }
      `}</style>
      <label style={labelStyle}>What&apos;s the time problem?</label>

      <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 16 }}>
        {SCENARIOS.map((s) => {
          const meta = SCENARIO_META[s]
          const Icon = meta.icon
          const isSelected = value.scenario === s
          return (
            <label
              key={s}
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 10,
                padding: "10px 12px",
                borderRadius: 10,
                border: `1.5px solid ${isSelected ? P.green : P.border}`,
                background: isSelected ? P.greenBg : "#fff",
                cursor: "pointer",
                transition: "border-color .15s, background .15s",
              }}
            >
              <input
                type="radio"
                name={groupName}
                checked={isSelected}
                onChange={() =>
                  set({ scenario: s, sessionId: "", date: "", timeIn: "", timeOut: "", flagCodes: [] })
                }
                style={{ accentColor: P.green, width: 15, height: 15, margin: "3px 0 0" }}
              />
              <Icon
                size={16}
                stroke={1.8}
                color={isSelected ? P.green : P.muted}
                style={{ flexShrink: 0, marginTop: 2 }}
              />
              <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                <span
                  style={{
                    fontSize: 13,
                    fontWeight: 700,
                    color: isSelected ? P.green : P.ink,
                  }}
                >
                  {SCENARIO_LABELS[s]}
                </span>
                <span style={{ fontSize: 11.5, color: P.muted, lineHeight: 1.4 }}>
                  {meta.hint}
                </span>
              </div>
            </label>
          )
        })}
      </div>

      {needsSession && (
        <div style={{ marginBottom: 14 }}>
          {fieldLabel("Which session?", "Not sure which session? View history →")}
          <select
            value={value.sessionId}
            onChange={(e) => {
              const sess = sessions.find((s) => s.sessionId === e.target.value)
              set({
                sessionId: e.target.value,
                // pre-fill the requested times from the existing session
                timeIn: sess?.timeIn ?? "",
                timeOut: sess?.timeOut ?? "",
                // explaining flags: tick every flag that still needs explaining
                flagCodes:
                  value.scenario === "flag" && sess ? defaultExplainCodes(summaryOf(sess)) : [],
              })
            }}
            style={inputStyle}
          >
            <option value="">
              {loading
                ? "Loading your sessions…"
                : pickable.length === 0
                ? "No matching sessions"
                : "Select a session…"}
            </option>
            {pickable.map((s) => (
              <option key={s.sessionId} value={s.sessionId}>
                {s.dateLabel} · {s.timeInLabel}
                {s.timeOut ? `–${s.timeOutLabel}` : ""} · {s.statusLabel || s.statusCode}
                {optionNote(s)}
              </option>
            ))}
          </select>

          {selected && (
            <div
              style={{
                marginTop: 8,
                padding: "8px 12px",
                borderRadius: 8,
                background: P.greenSoft,
                fontSize: 12,
                color: P.green,
                fontWeight: 600,
              }}
            >
              {selected.dateLabel} · logged {selected.timeInLabel}
              {selected.timeOut ? `–${selected.timeOutLabel}` : " (no time out)"}
            </div>
          )}
        </div>
      )}

      {value.scenario === "missing" && (
        <div style={{ marginBottom: 14 }}>
          {fieldLabel("Date to be adjusted", "Not sure which date? View history →")}
          <input
            type="date"
            value={value.date}
            max={manilaTodayKey()}
            onChange={(e) => set({ date: e.target.value })}
            style={inputStyle}
          />
        </div>
      )}

      {/* Requested times — which inputs show depends on the scenario */}
      {(value.scenario === "wrong_time" || value.scenario === "missing") && (
        <div>
          <label style={labelStyle}>
            {value.scenario === "missing" ? "Time attended" : "Corrected time"}
          </label>
          <div className="tc-time-row">
            <div className="tc-time-col">
              <span style={{ fontSize: 11, color: P.muted, display: "block", marginBottom: 4 }}>
                From
              </span>
              <input
                type="time"
                value={value.timeIn}
                onChange={(e) => set({ timeIn: e.target.value })}
                style={inputStyle}
              />
            </div>
            <IconArrowRight className="tc-time-arrow" size={16} stroke={2} color={P.muted} style={{ marginTop: 14, flexShrink: 0 }} />
            <div className="tc-time-col">
              <span style={{ fontSize: 11, color: P.muted, display: "block", marginBottom: 4 }}>
                To
              </span>
              <input
                type="time"
                value={value.timeOut}
                onChange={(e) => set({ timeOut: e.target.value })}
                style={inputStyle}
              />
            </div>
          </div>
        </div>
      )}

      {value.scenario === "restore" && selected && (
        <div>
          <label style={labelStyle}>Corrected time</label>
          <div className="tc-time-row">
            <div className="tc-time-col">
              <span style={{ fontSize: 11, color: P.muted, display: "block", marginBottom: 4 }}>
                From (on record)
              </span>
              <input
                value={selected.timeInLabel}
                disabled
                style={{ ...inputStyle, background: "#F3F4F6", color: P.muted }}
              />
            </div>
            <IconArrowRight className="tc-time-arrow" size={16} stroke={2} color={P.muted} style={{ marginTop: 14, flexShrink: 0 }} />
            <div className="tc-time-col">
              <span style={{ fontSize: 11, color: P.muted, display: "block", marginBottom: 4 }}>
                To
              </span>
              <input
                type="time"
                value={value.timeOut}
                onChange={(e) => set({ timeOut: e.target.value })}
                style={inputStyle}
              />
            </div>
          </div>
        </div>
      )}

      {/* Pick which of the session's flags to explain; sent ones are locked (Step 11b) */}
      {value.scenario === "flag" && selected && showFlagChecklist && (
        <FlagExplainChecklist
          session={selected}
          ticked={value.flagCodes ?? []}
          onChange={(flagCodes) => set({ flagCodes })}
          excludeAppealId={editingRequestId}
          onOpenRequest={onOpenRequest}
        />
      )}
    </div>
  )
}
