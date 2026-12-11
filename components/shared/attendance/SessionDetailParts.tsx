"use client"

// Building blocks shared by the student's Session details pop-up
// (SessionDetailsModal) and the staff one (StaffSessionDetails, Concern 1
// Step 9): the status row, the map with its legend, a time-in / time-out card
// and the "Requests about this session" list. Each pop-up decides the wording;
// these only lay it out, so both look the same.

import dynamic from "next/dynamic"
import type { ReactNode } from "react"
import type { SessionRequest, SessionSite } from "@/lib/attendance/session-detail"
import type { StatusInfo } from "@/lib/attendance/session-format"
import { manilaDateKey } from "@/lib/student/leader/scan-history"
import { formatDateKeyLong } from "@/lib/student/rendered-calendar"
import { PinGlyph, SITE_STYLE, type PinKind } from "@/components/shared/attendance/PinGlyph"
import type { SessionMapMarker } from "@/components/shared/attendance/SessionMap"

// Leaflet touches `window` on import, so the map only loads in the browser.
const SessionMap = dynamic(() => import("@/components/shared/attendance/SessionMap"), {
  ssr: false,
})

export const FONT = "'Montserrat', 'Fallback Montserrat', sans-serif"
export const T = {
  maroon: "#7B1D1D",
  text: "#111827",
  textDark: "#2C2C2A",
  muted: "#6B7280",
  border: "#ECECEA",
  soft: "#FAFAFA",
}

const MAP_HEIGHT = { desktop: 340, phone: 260 }

/** Small maroon uppercase heading ("Requests about this session"). */
export function SectionLabel({ children }: { children: ReactNode }) {
  return (
    <div
      style={{
        fontSize: 11,
        fontWeight: 700,
        color: T.maroon,
        textTransform: "uppercase",
        letterSpacing: "0.6px",
        marginBottom: 6,
        fontFamily: FONT,
      }}
    >
      {children}
    </div>
  )
}

/** Status badge + hours, and the void reason under them. */
export function StatusRow({
  status,
  hoursText,
  voidReason,
}: {
  status: StatusInfo
  hoursText: string
  voidReason?: string | null
}) {
  return (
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
          {hoursText}
        </span>
      </div>
      {voidReason && (
        <div style={{ marginTop: 8, fontSize: 12.5, color: "#374151", fontFamily: FONT }}>
          <span style={{ fontWeight: 700 }}>Reason:</span> {voidReason}
        </div>
      )}
    </div>
  )
}

/**
 * The session map and its legend, or a note when nothing has a location.
 * `assignedLabel` names the student's own site: "Your site" / "Assigned site".
 */
export function SessionMapBlock({
  markers,
  sites,
  isMobile,
  assignedLabel,
}: {
  markers: SessionMapMarker[]
  sites: SessionSite[]
  isMobile: boolean
  assignedLabel: string
}) {
  if (markers.length === 0) {
    return (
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
    )
  }

  const hasAssigned = sites.some((s) => s.is_assigned)
  const hasOtherSites = hasAssigned && sites.some((s) => !s.is_assigned)
  const mapHeight = isMobile ? MAP_HEIGHT.phone : MAP_HEIGHT.desktop

  return (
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
          sites={sites}
          height={mapHeight}
          zoomControl={!isMobile}
          assignedLabel={assignedLabel}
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
          <LegendItem key={m.id ?? m.kind} icon={<PinGlyph kind={m.kind} size={18} />}>
            {m.title}
          </LegendItem>
        ))}
        {sites.length > 0 && (
          <LegendItem icon={<SiteSwatch kind="assigned" />}>
            {hasAssigned ? assignedLabel : "Class sites"}
          </LegendItem>
        )}
        {hasOtherSites && (
          <LegendItem icon={<SiteSwatch kind="other" />}>Other class sites</LegendItem>
        )}
      </div>
    </>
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

/**
 * A time-in / time-out card: pin + label and the time on top, then a bold
 * headline (where the phone was) and grey detail lines. With no event, only the
 * header shows, with `time` as the fallback text ("Not timed out yet").
 */
export function EventCard({
  kind,
  time,
  hasEvent,
  headline,
  lines,
}: {
  kind: Extract<PinKind, "in" | "out">
  time: string
  hasEvent: boolean
  headline?: string | null
  lines: string[]
}) {
  const label = kind === "in" ? "Time in" : "Time out"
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
          marginBottom: hasEvent ? 6 : 0,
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
        <span style={{ fontSize: 14, fontWeight: 700, color: hasEvent ? T.text : T.muted }}>
          {time}
        </span>
      </div>

      {hasEvent && (
        <>
          {headline && (
            <div style={{ fontSize: 13, fontWeight: 600, color: T.textDark, wordBreak: "break-word" }}>
              {headline}
            </div>
          )}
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

/**
 * "Requests about this session", newest first. `statusLabel` words each status
 * for the audience; `action` renders the row's link or button (or nothing).
 */
export function SessionRequestList({
  requests,
  statusLabel,
  action,
}: {
  requests: SessionRequest[]
  statusLabel: (r: SessionRequest) => string
  action: (r: SessionRequest) => ReactNode
}) {
  if (requests.length === 0) return null
  return (
    <div style={{ fontFamily: FONT }}>
      <SectionLabel>Requests about this session</SectionLabel>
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
                {statusLabel(r)} · Sent {formatDateKeyLong(manilaDateKey(r.created_at))}
              </div>
            </div>
            {action(r)}
          </div>
        ))}
      </div>
    </div>
  )
}

/** Maroon text link style used for "View →" / "Open →". */
export const LINK_STYLE: React.CSSProperties = {
  fontSize: 12.5,
  fontWeight: 700,
  color: T.maroon,
  textDecoration: "none",
  whiteSpace: "nowrap",
  fontFamily: FONT,
}
