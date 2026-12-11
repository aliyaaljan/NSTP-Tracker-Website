"use client"

// "Session details" pop-up for a student's own session (Concern 1, Step 7):
// status + hours, a map of where their device was at time in / time out against
// the class sites, and a card per event (time, distance from their site, device,
// who recorded it). Step 8b adds the session's flags (how to clear them, where the
// explanation stands), the flags cleared earlier, and the requests about it.
// Facilitator/admin variants come in Steps 9 and 13.

import dynamic from "next/dynamic"
import Link from "next/link"
import type { ReactNode } from "react"
import { NstpModal } from "@/components/shared/Modal"
import type {
  SessionRequest,
  StudentEventDetail,
  StudentSessionDetail,
} from "@/lib/attendance/session-detail"
import { FlagHistory, FlagPanel } from "@/components/shared/attendance/SessionFlags"
import { requestHref } from "@/lib/student/flag-explain"
import { manilaDateKey } from "@/lib/student/leader/scan-history"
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
import { PIN, PinGlyph, SITE_STYLE, type PinKind } from "@/components/shared/attendance/PinGlyph"
import type { SessionMapMarker } from "@/components/shared/attendance/SessionMap"

// Leaflet touches `window` on import, so the map only loads in the browser.
const SessionMap = dynamic(() => import("@/components/shared/attendance/SessionMap"), {
  ssr: false,
})

const FONT = "'Montserrat', 'Fallback Montserrat', sans-serif"
const T = {
  maroon: "#7B1D1D",
  text: "#111827",
  textDark: "#2C2C2A",
  muted: "#6B7280",
  border: "#ECECEA",
  soft: "#FAFAFA",
}

const MAP_HEIGHT = { desktop: 340, phone: 260 }

interface SessionDetailsModalProps {
  open: boolean
  onClose: () => void
  session: StudentSessionDetail | null
  /** e.g. "NSTP 2 CWTS — Paglingayen"; shown after the date in the header. */
  classLabel?: string
  isMobile: boolean
}

function eventMarker(
  kind: PinKind,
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
  const status = statusInfo(session.status)
  const markers = [
    eventMarker("in", session.time_in),
    eventMarker("out", session.time_out),
  ].filter((m): m is SessionMapMarker => m !== null)

  const hasAssigned = session.sites.some((s) => s.is_assigned)
  const hasOtherSites = hasAssigned && session.sites.some((s) => !s.is_assigned)
  const mapHeight = isMobile ? MAP_HEIGHT.phone : MAP_HEIGHT.desktop

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14, fontFamily: FONT }}>
      {/* Status + hours */}
      <div>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <span
            style={{
              background: status.bg,
              color: status.color,
              padding: "4px 12px",
              borderRadius: 999,
              fontSize: 12,
              fontWeight: 700,
              fontFamily: FONT,
            }}
          >
            {status.label}
          </span>
          <span style={{ fontSize: 14, fontWeight: 700, color: T.maroon, fontFamily: FONT }}>
            {hoursLabel(session)}
          </span>
        </div>
        {session.status === "voided" && session.void_reason && (
          <div style={{ marginTop: 8, fontSize: 12.5, color: "#374151", fontFamily: FONT }}>
            <span style={{ fontWeight: 700 }}>Reason:</span> {session.void_reason}
          </div>
        )}
      </div>

      {/* Flags: active ones (with how to clear them), then the ones cleared earlier */}
      <FlagPanel
        sessionId={session.session_id}
        status={session.status}
        flags={session.flag_reasons}
        requests={session.requests ?? []}
      />
      <FlagHistory clearances={session.flag_history ?? []} />

      {/* Map, or why there is none */}
      {markers.length > 0 ? (
        <>
          <div
            style={{
              height: mapHeight,
              borderRadius: 12,
              background: "#F3F4F6",
              overflow: "hidden",
              flexShrink: 0,
            }}
          >
            <SessionMap
              markers={markers}
              sites={session.sites}
              height={mapHeight}
              zoomControl={!isMobile}
            />
          </div>

          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              columnGap: 16,
              rowGap: 8,
              fontSize: 12,
              color: T.muted,
              fontFamily: FONT,
            }}
          >
            {markers.map((m) => (
              <LegendItem key={m.kind} icon={<PinGlyph kind={m.kind} size={18} />}>
                {PIN[m.kind].legend}
              </LegendItem>
            ))}
            {session.sites.length > 0 && (
              <LegendItem icon={<SiteSwatch kind="assigned" />}>
                {hasAssigned ? "Your site" : "Class sites"}
              </LegendItem>
            )}
            {hasOtherSites && (
              <LegendItem icon={<SiteSwatch kind="other" />}>Other class sites</LegendItem>
            )}
          </div>
        </>
      ) : (
        <div
          style={{
            padding: "18px 16px",
            borderRadius: 12,
            border: "1px dashed #E5E7EB",
            background: "#F9FAFB",
            textAlign: "center",
            fontSize: 13,
            color: T.muted,
            fontFamily: FONT,
          }}
        >
          No location was recorded for this session.
        </div>
      )}

      <EventCard kind="in" event={session.time_in} status={session.status} />
      <EventCard kind="out" event={session.time_out} status={session.status} />

      <SessionRequests requests={session.requests ?? []} />
    </div>
  )
}

// Student wording for a request status (RequestsView shows "Rejected" as "Declined").
function requestStatusLabel(r: SessionRequest): string {
  if (r.status === "rejected") return "Declined"
  return r.status_name || r.status
}

/** "Requests about this session": the student's own requests linked to it. */
function SessionRequests({ requests }: { requests: SessionRequest[] }) {
  if (requests.length === 0) return null
  return (
    <div style={{ fontFamily: FONT }}>
      <div
        style={{
          fontSize: 11,
          fontWeight: 700,
          color: T.maroon,
          textTransform: "uppercase",
          letterSpacing: "0.6px",
          marginBottom: 6,
        }}
      >
        Requests about this session
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {[...requests].reverse().map((r) => (
          <div
            key={r.appeal_id}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "4px 12px",
              flexWrap: "wrap",
              background: T.soft,
              border: `1px solid ${T.border}`,
              borderRadius: 10,
              padding: "8px 12px",
            }}
          >
            <div style={{ minWidth: 0, flex: "1 1 180px" }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: T.text, wordBreak: "break-word" }}>
                {r.title}
              </div>
              <div style={{ fontSize: 11.5, color: T.muted, marginTop: 1 }}>
                {requestStatusLabel(r)} · Sent {formatDateKeyLong(manilaDateKey(r.created_at))}
              </div>
            </div>
            <Link
              href={requestHref(r.appeal_id)}
              aria-label={`View request: ${r.title}`}
              style={{
                fontSize: 12.5,
                fontWeight: 700,
                color: T.maroon,
                textDecoration: "none",
                whiteSpace: "nowrap",
              }}
            >
              View →
            </Link>
          </div>
        ))}
      </div>
    </div>
  )
}

function LegendItem({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
      {icon}
      <span>{children}</span>
    </span>
  )
}

function SiteSwatch({ kind }: { kind: keyof typeof SITE_STYLE }) {
  const s = SITE_STYLE[kind]
  return (
    <span
      aria-hidden="true"
      style={{
        width: 16,
        height: 16,
        borderRadius: "50%",
        border: `2px ${s.dashArray ? "dashed" : "solid"} ${s.color}`,
        background: kind === "assigned" ? "rgba(20, 83, 45, 0.15)" : "rgba(107, 114, 128, 0.05)",
        boxSizing: "border-box",
        flexShrink: 0,
      }}
    />
  )
}

function EventCard({
  kind,
  event,
  status,
}: {
  kind: PinKind
  event: StudentEventDetail | null
  status: string
}) {
  const label = kind === "in" ? "Time in" : "Time out"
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
    <div
      style={{
        background: T.soft,
        border: `1px solid ${T.border}`,
        borderRadius: 12,
        padding: "12px 14px",
        fontFamily: FONT,
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
          marginBottom: event ? 6 : 0,
        }}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
          <PinGlyph kind={kind} size={16} />
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              color: T.maroon,
              textTransform: "uppercase",
              letterSpacing: "0.6px",
            }}
          >
            {label}
          </span>
        </span>
        <span style={{ fontSize: 14, fontWeight: 700, color: event ? T.text : T.muted }}>
          {event ? manilaClock(event.at) : timeOutFallback(status)}
        </span>
      </div>

      {event && (
        <>
          <div style={{ fontSize: 13, fontWeight: 600, color: T.textDark, wordBreak: "break-word" }}>
            {proximityLabel(event)}
          </div>
          {lines.map((line, i) => (
            <div key={i} style={{ fontSize: 12, color: T.muted, marginTop: 2, wordBreak: "break-word" }}>
              {line}
            </div>
          ))}
        </>
      )}
    </div>
  )
}
