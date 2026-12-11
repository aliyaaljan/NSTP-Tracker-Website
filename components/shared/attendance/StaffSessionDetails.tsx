"use client"

// "Session details" pop-up for staff (Concern 1, Step 9; the admin view reuses
// it in Step 13). Same layout and pins as the student's pop-up, plus what only
// staff see: the scanner's phone (a SCAN pin and a line on the card), short
// device tags, the full flag messages, who cleared earlier flags, and buttons
// to open a request about the session or edit the session.
//
// Staff wording: "assigned site", the Daily Time Record's status names, and
// the name of whoever entered a manual session.

import type { ReactNode } from "react"
import { IconFlag, IconFlagOff } from "@tabler/icons-react"
import { NstpModal, type ModalAction } from "@/components/shared/Modal"
import type { EventDetail, SessionRequest } from "@/lib/attendance/session-detail"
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
import { FLAG_AMBER } from "@/components/shared/attendance/SessionFlags"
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
        isMobile={isMobile}
        onOpenRequest={onOpenRequest}
        canOpenRequest={canOpenRequest}
      />
    </NstpModal>
  )
}

function StaffSessionBody({
  session,
  isMobile,
  onOpenRequest,
  canOpenRequest,
}: {
  session: StaffSession
  isMobile: boolean
  onOpenRequest?: (appealId: string) => void
  canOpenRequest?: (appealId: string) => boolean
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

      <StaffFlags session={session} />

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

/** Active flags (staff messages) and earlier clears; nothing when neither exists. */
function StaffFlags({ session }: { session: StaffSession }) {
  const active = session.flagReasons ?? []
  const history = session.flagHistory ?? []
  if (active.length === 0 && history.length === 0) return null
  const isActive = active.length > 0
  return (
    <div
      style={{
        background: isActive ? FLAG_AMBER.bg : "#F9FAFB",
        border: `1px solid ${isActive ? FLAG_AMBER.border : "#E5E7EB"}`,
        borderRadius: 12,
        padding: "12px 14px",
        fontFamily: FONT,
      }}
    >
      <FlagHeading active={isActive}>
        {isActive ? `${active.length} ${flagWord(active.length)}` : "Flags cleared"}
      </FlagHeading>
      <StaffFlagSummary activeFlags={active} clearances={history} />
    </div>
  )
}

function FlagHeading({ active, children }: { active: boolean; children: ReactNode }) {
  const Icon = active ? IconFlag : IconFlagOff
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 6,
        marginBottom: 6,
        fontSize: 13,
        fontWeight: 700,
        color: active ? FLAG_AMBER.text : "#374151",
      }}
    >
      <Icon size={15} stroke={2.2} color={active ? FLAG_AMBER.icon : "#6B7280"} aria-hidden="true" />
      {children}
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
