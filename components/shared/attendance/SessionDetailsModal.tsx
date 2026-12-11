"use client"

// "Session details" pop-up for a student's own session (Concern 1, Step 7):
// status + hours, a map of where their device was at time in / time out against
// the class sites, and a card per event (time, distance from their site, device,
// who recorded it). Step 8b adds the session's flags (how to clear them, where the
// explanation stands), the flags cleared earlier, and the requests about it.
// The staff version is StaffSessionDetails (Step 9); both lay out with
// SessionDetailParts.

import Link from "next/link"
import { NstpModal } from "@/components/shared/Modal"
import type {
  SessionRequest,
  StudentEventDetail,
  StudentSessionDetail,
} from "@/lib/attendance/session-detail"
import { FlagHistory, FlagPanel } from "@/components/shared/attendance/SessionFlags"
import { requestHref } from "@/lib/student/flag-explain"
import {
  accuracyLabel,
  deviceLabel,
  hoursLabel,
  proximityLabel,
  sourceLabel,
  statusInfo,
  timeOutFallback,
  wasAdjusted,
} from "@/lib/attendance/session-format"
import { manilaClock } from "@/lib/student/leader/scan-history"
import { formatDateKeyLong } from "@/lib/student/rendered-calendar"
import { PIN } from "@/components/shared/attendance/PinGlyph"
import type { SessionMapMarker } from "@/components/shared/attendance/SessionMap"
import {
  EventCard,
  FONT,
  LINK_STYLE,
  SessionMapBlock,
  SessionRequestList,
  StatusRow,
} from "@/components/shared/attendance/SessionDetailParts"

interface SessionDetailsModalProps {
  open: boolean
  onClose: () => void
  session: StudentSessionDetail | null
  /** e.g. "NSTP 2 CWTS — Paglingayen"; shown after the date in the header. */
  classLabel?: string
  isMobile: boolean
}

function eventMarker(
  kind: "in" | "out",
  e: StudentEventDetail | null
): SessionMapMarker | null {
  if (!e || e.lat == null || e.lng == null) return null
  return {
    kind,
    lat: e.lat,
    lng: e.lng,
    title: PIN[kind].legend,
    lines: [manilaClock(e.at), proximityLabel(e)],
  }
}

export default function SessionDetailsModal({
  open,
  onClose,
  session,
  classLabel,
  isMobile,
}: SessionDetailsModalProps) {
  if (!session) return null

  const subtitle = [session.date ? formatDateKeyLong(session.date) : null, classLabel || null]
    .filter(Boolean)
    .join(" · ")

  return (
    <NstpModal open={open} onClose={onClose} title="Session details" subtitle={subtitle} size="lg">
      <SessionDetailsBody session={session} isMobile={isMobile} />
    </NstpModal>
  )
}

function SessionDetailsBody({
  session,
  isMobile,
}: {
  session: StudentSessionDetail
  isMobile: boolean
}) {
  const markers = [
    eventMarker("in", session.time_in),
    eventMarker("out", session.time_out),
  ].filter((m): m is SessionMapMarker => m !== null)

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14, fontFamily: FONT }}>
      <StatusRow
        status={statusInfo(session.status)}
        hoursText={hoursLabel(session)}
        voidReason={session.status === "voided" ? session.void_reason : null}
      />

      {/* Flags: active ones (with how to clear them), then the ones cleared earlier */}
      <FlagPanel
        sessionId={session.session_id}
        status={session.status}
        flags={session.flag_reasons}
        requests={session.requests ?? []}
      />
      <FlagHistory clearances={session.flag_history ?? []} />

      <SessionMapBlock
        markers={markers}
        sites={session.sites}
        isMobile={isMobile}
        assignedLabel="Your site"
      />

      <StudentEventCard kind="in" event={session.time_in} status={session.status} />
      <StudentEventCard kind="out" event={session.time_out} status={session.status} />

      <SessionRequestList
        requests={session.requests ?? []}
        statusLabel={requestStatusLabel}
        action={(r) => (
          <Link href={requestHref(r.appeal_id)} aria-label={`View request: ${r.title}`} style={LINK_STYLE}>
            View →
          </Link>
        )}
      />
    </div>
  )
}

// Student wording for a request status (RequestsView shows "Rejected" as "Declined").
function requestStatusLabel(r: SessionRequest): string {
  if (r.status === "rejected") return "Declined"
  return r.status_name || r.status
}

function StudentEventCard({
  kind,
  event,
  status,
}: {
  kind: "in" | "out"
  event: StudentEventDetail | null
  status: string
}) {
  const lines: string[] = []
  if (event) {
    const device = deviceLabel(event.device)
    const source = sourceLabel(event, kind)
    const accuracy = accuracyLabel(event)
    if (device) lines.push(device)
    if (source) lines.push(source)
    if (accuracy) lines.push(accuracy)
    if (wasAdjusted(event)) lines.push(`Originally recorded ${manilaClock(event.event_at)}`)
  }
  return (
    <EventCard
      kind={kind}
      time={event ? manilaClock(event.at) : timeOutFallback(status)}
      hasEvent={!!event}
      headline={event ? proximityLabel(event) : null}
      lines={lines}
    />
  )
}
