"use client"

// Map of one attendance session (Concern 1, Step 7): labelled IN / OUT pins
// for where the device was, and every class site as a circle — the student's
// own (assigned) site solid green and labelled "Your site", the rest grey and
// dashed. Load it with next/dynamic and ssr: false (Leaflet needs `window`).
//
// Markers are generic: the facilitator view (Step 9) adds SCAN pins (the
// scanner's phone) and calls the student's site the "Assigned site".

import { useCallback, useEffect, useMemo, useState } from "react"
import { renderToStaticMarkup } from "react-dom/server"
import {
  Circle,
  CircleMarker,
  MapContainer,
  Marker,
  Popup,
  TileLayer,
  Tooltip,
  useMap,
} from "react-leaflet"
import "leaflet/dist/leaflet.css"
import { divIcon, latLng, latLngBounds, type LatLngBounds } from "leaflet"
import type { SessionSite } from "@/lib/attendance/session-detail"
import { pinLeans } from "@/lib/attendance/staff-session"
import {
  PIN_HEIGHT,
  PIN_SIZE,
  PIN_TIP_Y,
  PinGlyph,
  SITE_STYLE,
  type PinKind,
} from "@/components/shared/attendance/PinGlyph"

export type SessionMapMarker = {
  /** Unique per map (e.g. "scan-in"); defaults to `kind`. */
  id?: string
  kind: PinKind
  lat: number
  lng: number
  title: string // e.g. "Time in"
  lines: string[] // e.g. ["12:19 PM", "~750 m away from UP Baguio Social Hall"]
}

type SessionMapProps = {
  markers: SessionMapMarker[]
  sites: SessionSite[]
  height: number
  /** Show the +/- buttons (off on phones: pinch-zoom instead, and they cover labels). */
  zoomControl?: boolean
  /** What the student's own site is called: "Your site" (student) / "Assigned site" (staff). */
  assignedLabel?: string
}

const markerId = (m: SessionMapMarker) => m.id ?? m.kind

// Pins that would overlap on screen at the current zoom lean apart (rotated
// around their tips, so each still points at its spot): see pinLeans.
const FIT_OPTIONS = { padding: [30, 30] as [number, number], maxZoom: 18 }

function pinIcon(kind: PinKind, leanDeg: number) {
  return divIcon({
    html: renderToStaticMarkup(<PinGlyph kind={kind} leanDeg={leanDeg} />),
    // Replaces Leaflet's default white square. The class makes only the visible
    // pin head tappable (app/globals.css): when the pins lean apart, each
    // marker's square box would otherwise cover the other pin's head.
    className: "nstp-session-pin",
    iconSize: [PIN_SIZE, PIN_HEIGHT],
    iconAnchor: [PIN_SIZE / 2, PIN_TIP_Y],
    popupAnchor: [0, -PIN_TIP_Y + 2],
  })
}

// Fit once the pop-up has finished opening; Leaflet measures its container on
// mount, which is mid-animation inside the modal (grey tiles otherwise).
function FitToContent({ bounds, boundsKey }: { bounds: LatLngBounds; boundsKey: string }) {
  const map = useMap()
  useEffect(() => {
    const fit = () => {
      map.invalidateSize()
      if (bounds.isValid()) map.fitBounds(bounds, FIT_OPTIONS)
    }
    const t = window.setTimeout(fit, 260)
    return () => window.clearTimeout(t)
    // boundsKey stands in for `bounds` (a new object every render)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, boundsKey])
  return null
}

// Works out each pin's lean from where the pins are on screen; re-checked after
// every zoom / move (including the initial fit).
function PinOverlapWatcher({
  markers,
  onChange,
}: {
  markers: SessionMapMarker[]
  onChange: (leans: Record<string, number>) => void
}) {
  const map = useMap()
  // Stands in for `markers` (a new array every render).
  const key = markers.map((m) => `${markerId(m)}:${m.lat},${m.lng}`).join("|")
  useEffect(() => {
    const check = () => {
      const points = markers.map((m) => {
        const p = map.latLngToContainerPoint([m.lat, m.lng])
        return { id: markerId(m), kind: m.kind, x: p.x, y: p.y }
      })
      onChange(pinLeans(points, PIN_SIZE))
    }
    check()
    map.on("zoomend moveend", check)
    return () => {
      map.off("zoomend moveend", check)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, key, onChange])
  return null
}

export default function SessionMap({
  markers,
  sites,
  height,
  zoomControl = true,
  assignedLabel = "Your site",
}: SessionMapProps) {
  const hasAssigned = sites.some((s) => s.is_assigned)

  const [leans, setLeansState] = useState<Record<string, number>>({})
  // Skip identical results so a pan doesn't re-render every pin.
  const setLeans = useCallback((next: Record<string, number>) => {
    setLeansState((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
  }, [])

  // Frame the pins plus the student's own site (all sites when none is assigned).
  const { bounds, boundsKey } = useMemo(() => {
    const b = latLngBounds([])
    for (const m of markers) b.extend([m.lat, m.lng])
    for (const s of sites) {
      if (hasAssigned && !s.is_assigned) continue
      b.extend(latLng(s.lat, s.lng).toBounds(s.radius_m * 2))
    }
    const key = b.isValid() ? b.toBBoxString() : "empty"
    return { bounds: b, boundsKey: key }
  }, [markers, sites, hasAssigned])

  if (!bounds.isValid()) return null

  return (
    <MapContainer
      bounds={bounds}
      boundsOptions={FIT_OPTIONS}
      scrollWheelZoom={false}
      zoomControl={zoomControl}
      style={{ height, width: "100%", borderRadius: 12 }}
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <FitToContent bounds={bounds} boundsKey={boundsKey} />
      <PinOverlapWatcher markers={markers} onChange={setLeans} />

      {sites.map((site) => {
        const own = hasAssigned ? site.is_assigned : true
        const style = own ? SITE_STYLE.assigned : SITE_STYLE.other
        return (
          <Circle
            key={site.site_id}
            center={[site.lat, site.lng]}
            radius={site.radius_m}
            pathOptions={{
              color: style.color,
              weight: style.weight,
              fillColor: style.color,
              fillOpacity: style.fillOpacity,
              dashArray: style.dashArray,
            }}
          >
            <Popup>
              <strong style={{ display: "block" }}>{site.label ?? "Class site"}</strong>
              <span style={{ fontSize: 12, color: "#555" }}>
                {site.is_assigned ? assignedLabel : "Class site"} · {site.radius_m} m radius
              </span>
            </Popup>
          </Circle>
        )
      })}

      {/* "Your site" / "Assigned site" label at the top edge of the student's site, clear of the pins. */}
      {sites
        .filter((s) => s.is_assigned)
        .map((site) => {
          const northEdge = latLng(site.lat, site.lng).toBounds(site.radius_m * 2).getNorth()
          return (
            <CircleMarker
              key={`label-${site.site_id}`}
              center={[northEdge, site.lng]}
              radius={0}
              pathOptions={{ opacity: 0, fillOpacity: 0 }}
              interactive={false}
            >
              <Tooltip permanent direction="top" offset={[0, -2]}>
                {assignedLabel} · {site.label ?? "Assigned site"}
              </Tooltip>
            </CircleMarker>
          )
        })}

      {markers.map((m) => (
        <Marker
          key={markerId(m)}
          position={[m.lat, m.lng]}
          icon={pinIcon(m.kind, leans[markerId(m)] ?? 0)}
        >
          <Popup>
            <strong style={{ display: "block", marginBottom: 2 }}>{m.title}</strong>
            {m.lines.map((line, i) => (
              <span key={i} style={{ display: "block", fontSize: 12, color: "#555" }}>
                {line}
              </span>
            ))}
          </Popup>
        </Marker>
      ))}
    </MapContainer>
  )
}
