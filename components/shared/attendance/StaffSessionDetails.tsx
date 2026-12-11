"use client"

// "Session details" pop-up for staff (Concern 1, Step 9; the admin view reuses
// it in Step 13). Same layout and pins as the student's pop-up, plus what only
// staff see: the scanner's phone (a SCAN pin and a line on the card), short
// device tags, the full flag messages, who cleared earlier flags, and buttons
// to open a request about the session or edit the session. The class's own
// facilitator can also clear chosen flags right in the flag box, with a note
// the student sees (Step 11a; `onClearFlags`).
//
// Staff wording: "assigned site", the Daily Time Record's status names, and
// the name of whoever entered a manual session.

import { useEffect, useId, useRef, useState, type ReactNode } from "react"
import { IconFlag, IconFlagOff } from "@tabler/icons-react"
import { NstpModal, type ModalAction } from "@/components/shared/Modal"
import type { EventDetail, SessionRequest } from "@/lib/attendance/session-detail"
import {
  CLEAR_NOTE_MAX,
  clearFlagsLabel,
  codesInOpenRequests,
  countFlagsWithCodes,
  flagGroups,
  openExplanations,
  validateClearInput,
} from "@/lib/attendance/flag-clear"
// Type-only: erased at build, so the server action module isn't pulled in here.
import type { ClearFlagsResult } from "@/lib/facilitator/flag-actions"
import FlagClearChecklist from "@/components/shared/attendance/FlagClearChecklist"
import {
  accuracyLabel,
  proximityLabel,
  siteSummary,
  sourceLabel,
  staffDeviceLabel,
  staffHoursLabel,
  statusInfo,
  timeOutFallback,
  wasAdjusted,
} from "@/lib/attendance/session-format"
import { scannerLine, sessionMarkers, type StaffSession } from "@/lib/attendance/staff-session"
import { manilaClock } from "@/lib/student/leader/scan-history"
import { FLAG_TONES } from "@/lib/attendance/flag-tones"
import { StaffFlagSummary, flagWord } from "@/components/shared/attendance/StaffFlagSummary"
import {
  EventCard,
  FONT,
  LINK_STYLE,
  SessionMapBlock,
  SessionRequestList,
  StatusRow,
  T,
} from "@/components/shared/attendance/SessionDetailParts"

interface StaffSessionDetailsProps {
  open: boolean
  onClose: () => void
  session: StaffSession | null
  studentName: string
  isMobile?: boolean
  /** Shows an "Edit session" button. */
  onEditSession?: () => void
  /** Shows "Open →" on each request it returns true for in `canOpenRequest`. */
  onOpenRequest?: (appealId: string) => void
  canOpenRequest?: (appealId: string) => boolean
  /**
   * Shows "Clear flags" on a flagged session (the class's facilitator only;
   * admins can't clear flags directly). Resolves once the page has fresh data.
   */
  onClearFlags?: (codes: string[], note: string) => Promise<ClearFlagsResult>
}

export default function StaffSessionDetails({
  open,
  onClose,
  session,
  studentName,
  isMobile = false,
  onEditSession,
  onOpenRequest,
  canOpenRequest,
  onClearFlags,
}: StaffSessionDetailsProps) {
  if (!session) return null

  const subtitle = [session.date || null, studentName || null].filter(Boolean).join(" · ")
  const actions: ModalAction[] | undefined = onEditSession
    ? [{ label: "Edit session", variant: "primary", onClick: onEditSession }]
    : undefined

  return (
    <NstpModal
      open={open}
      onClose={onClose}
      title="Session details"
      subtitle={subtitle}
      size="lg"
      actions={actions}
    >
      <StaffSessionBody
        session={session}
        studentName={studentName}
        isMobile={isMobile}
        onOpenRequest={onOpenRequest}
        canOpenRequest={canOpenRequest}
        onClearFlags={onClearFlags}
      />
    </NstpModal>
  )
}

function StaffSessionBody({
  session,
  studentName,
  isMobile,
  onOpenRequest,
  canOpenRequest,
  onClearFlags,
}: {
  session: StaffSession
  studentName: string
  isMobile: boolean
  onOpenRequest?: (appealId: string) => void
  canOpenRequest?: (appealId: string) => boolean
  onClearFlags?: (codes: string[], note: string) => Promise<ClearFlagsResult>
}) {
  const summary = siteSummary(session.sites, session.timeInDetail, session.timeOutDetail)
  const requests = session.requests ?? []

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14, fontFamily: FONT }}>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <StatusRow
          status={statusInfo(session.status, "staff")}
          hoursText={staffHoursLabel(session.status, session.hours)}
          voidReason={session.status === "voided" ? session.voidReason : null}
        />
        <div style={{ fontSize: 12.5, color: "#374151", lineHeight: 1.5, wordBreak: "break-word" }}>
          <div style={{ fontWeight: 600 }}>{summary.site}</div>
          {summary.location && <div style={{ color: T.muted }}>{summary.location}</div>}
        </div>
      </div>

      {/* Keyed so a half-written clear never carries over to another session. */}
      <StaffFlags
        key={session.id}
        session={session}
        studentName={studentName}
        onClearFlags={onClearFlags}
        onOpenRequest={onOpenRequest}
        canOpenRequest={canOpenRequest}
      />

      <SessionMapBlock
        markers={sessionMarkers(session)}
        sites={session.sites}
        isMobile={isMobile}
        assignedLabel="Assigned site"
      />

      <StaffEventCard kind="in" event={session.timeInDetail} status={session.status} />
      <StaffEventCard kind="out" event={session.timeOutDetail} status={session.status} />

      <SessionRequestList
        requests={requests}
        statusLabel={(r: SessionRequest) => r.status_name || r.status}
        action={(r) =>
          onOpenRequest && (canOpenRequest?.(r.appeal_id) ?? true) ? (
            <button
              type="button"
              onClick={() => onOpenRequest(r.appeal_id)}
              aria-label={`Open request: ${r.title}`}
              style={{ ...LINK_STYLE, background: "none", border: "none", padding: 0, cursor: "pointer" }}
            >
              Open →
            </button>
          ) : null
        }
      />
    </div>
  )
}

/**
 * Active flags (staff messages) and earlier clears; nothing when neither
 * exists. With `onClearFlags`, "Clear flags" turns the box into a tick list
 * (every flag ticked), a required note and Cancel / "Clear N flags".
 */
function StaffFlags({
  session,
  studentName,
  onClearFlags,
  onOpenRequest,
  canOpenRequest,
}: {
  session: StaffSession
  studentName: string
  onClearFlags?: (codes: string[], note: string) => Promise<ClearFlagsResult>
  onOpenRequest?: (appealId: string) => void
  canOpenRequest?: (appealId: string) => boolean
}) {
  const active = session.flagReasons ?? []
  const history = session.flagHistory ?? []
  const isActive = active.length > 0
  const codes = flagGroups(active).map((g) => g.code)

  const [clearing, setClearing] = useState(false)
  const [selected, setSelected] = useState<string[]>([])
  const [note, setNote] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const noteRef = useRef<HTMLTextAreaElement>(null)
  const noteId = useId()

  // The note is the one thing left to do once every flag starts ticked.
  useEffect(() => {
    if (clearing) noteRef.current?.focus()
  }, [clearing])

  if (!isActive && history.length === 0) return null
  const inClearMode = clearing && isActive && !!onClearFlags

  // Flags can change while the form is open (a live update): only current ones count.
  const chosen = selected.filter((c) => codes.includes(c))
  const clearCount = countFlagsWithCodes(active, chosen)

  const requests = session.requests ?? []
  const waiting = openExplanations(requests)
  const latestWaiting = waiting[waiting.length - 1] ?? null // oldest first
  const covered = codesInOpenRequests(requests, codes)
  const tags = Object.fromEntries(covered.map((c) => [c, "in a pending request"]))
  const canOpenWaiting =
    !!latestWaiting && !!onOpenRequest && (canOpenRequest?.(latestWaiting.appeal_id) ?? true)

  function startClearing() {
    setSelected(codes)
    setNote("")
    setError(null)
    setClearing(true)
  }

  async function submit() {
    if (!onClearFlags) return
    const input = validateClearInput(chosen, note)
    if (!input.ok) {
      setError(input.error)
      return
    }
    setSaving(true)
    setError(null)
    const res = await onClearFlags(input.codes, input.note)
    setSaving(false)
    if (res.ok) {
      setClearing(false)
      setNote("")
    } else {
      setError(res.error)
    }
  }

  return (
    <div
      style={{
        background: isActive ? FLAG_TONES.flagged.bg : FLAG_TONES.cleared.bg,
        border: `1px solid ${isActive ? FLAG_TONES.flagged.border : FLAG_TONES.cleared.border}`,
        borderRadius: 12,
        padding: "12px 14px",
        fontFamily: FONT,
      }}
    >
      <FlagHeading
        active={isActive}
        action={
          isActive && onClearFlags && !inClearMode ? (
            <button
              type="button"
              onClick={startClearing}
              style={{
                padding: "4px 11px",
                borderRadius: 999,
                border: `1px solid ${FLAG_TONES.flagged.border}`,
                background: "#fff",
                color: FLAG_TONES.flagged.text,
                fontSize: 12,
                fontWeight: 700,
                fontFamily: "inherit",
                cursor: "pointer",
                whiteSpace: "nowrap",
              }}
            >
              Clear flags
            </button>
          ) : null
        }
      >
        {isActive ? `${active.length} ${flagWord(active.length)}` : "Flags cleared"}
      </FlagHeading>

      {inClearMode ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          {latestWaiting && (
            <div
              role="note"
              style={{
                background: FLAG_TONES.pending.bg,
                border: `1px solid ${FLAG_TONES.pending.border}`,
                borderRadius: 8,
                padding: "8px 10px",
                fontSize: 12,
                lineHeight: 1.45,
                color: FLAG_TONES.pending.dark,
              }}
            >
              <strong>{studentName || "This student"}</strong> has a pending request about these
              flags. Approving it clears them and answers the student.
              {canOpenWaiting && (
                <>
                  {" "}
                  <button
                    type="button"
                    onClick={() => onOpenRequest!(latestWaiting.appeal_id)}
                    style={{ ...LINK_STYLE, background: "none", border: "none", padding: 0, cursor: "pointer" }}
                  >
                    Open request →
                  </button>
                </>
              )}
            </div>
          )}

          <FlagClearChecklist
            flags={active}
            selected={chosen}
            onChange={setSelected}
            label="Which flags are you clearing?"
            tags={tags}
            disabled={saving}
          />

          <div>
            <label
              htmlFor={noteId}
              style={{ display: "block", marginBottom: 6, fontSize: 12.5, fontWeight: 700, color: "#374151" }}
            >
              Why are you clearing {chosen.length === 1 && clearCount === 1 ? "this flag" : "these flags"}?
            </label>
            <textarea
              id={noteId}
              ref={noteRef}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={CLEAR_NOTE_MAX}
              rows={3}
              disabled={saving}
              placeholder="e.g. Checked with the site coordinator; the student was on duty there."
              style={{
                width: "100%",
                boxSizing: "border-box",
                padding: "8px 10px",
                border: "1px solid #D1D5DB",
                borderRadius: 8,
                background: "#fff",
                fontSize: 13,
                fontFamily: "inherit",
                lineHeight: 1.45,
                resize: "vertical",
              }}
            />
            <div style={{ marginTop: 4, fontSize: 11.5, color: T.muted }}>The student will see this note.</div>
          </div>

          {error && (
            <div role="alert" style={{ fontSize: 12.5, color: "#B91C1C" }}>
              {error}
            </div>
          )}

          <div style={{ display: "flex", justifyContent: "flex-end", flexWrap: "wrap", gap: 8 }}>
            <button
              type="button"
              className="nstp-modal-btn nstp-modal-btn-secondary"
              onClick={() => setClearing(false)}
              disabled={saving}
            >
              Cancel
            </button>
            <button
              type="button"
              className="nstp-modal-btn nstp-modal-btn-primary"
              onClick={submit}
              disabled={saving || chosen.length === 0 || !note.trim()}
            >
              {saving ? "Clearing…" : clearFlagsLabel(clearCount)}
            </button>
          </div>

          <StaffFlagSummary activeFlags={active} clearances={history} hideActive />
        </div>
      ) : (
        <StaffFlagSummary activeFlags={active} clearances={history} requests={requests} />
      )}
    </div>
  )
}

function FlagHeading({
  active,
  action,
  children,
}: {
  active: boolean
  action?: ReactNode
  children: ReactNode
}) {
  const Icon = active ? IconFlag : IconFlagOff
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 8,
        marginBottom: 6,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          gap: 6,
          fontSize: 13,
          fontWeight: 700,
          color: active ? FLAG_TONES.flagged.text : FLAG_TONES.cleared.dark,
        }}
      >
        <Icon size={15} stroke={2.2} color={active ? FLAG_TONES.flagged.icon : FLAG_TONES.cleared.icon} aria-hidden="true" />
        {children}
      </div>
      {action}
    </div>
  )
}

function StaffEventCard({
  kind,
  event,
  status,
}: {
  kind: "in" | "out"
  event: EventDetail | null
  status: string
}) {
  const lines: string[] = []
  if (event) {
    const device = staffDeviceLabel(event.device)
    const source = sourceLabel(event, kind, "staff")
    const scanner = scannerLine(event)
    const accuracy = accuracyLabel(event)
    if (device) lines.push(device)
    if (source) lines.push(source)
    if (scanner) lines.push(scanner)
    if (accuracy) lines.push(accuracy)
    if (wasAdjusted(event)) lines.push(`Originally recorded ${manilaClock(event.event_at)}`)
  }
  return (
    <EventCard
      kind={kind}
      time={event ? manilaClock(event.at) : timeOutFallback(status)}
      hasEvent={!!event}
      headline={event ? proximityLabel(event, "staff") : null}
      lines={lines}
    />
  )
}
