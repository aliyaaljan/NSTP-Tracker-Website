"use client"

// Map of one attendance session (Concern 1, Step 7): labelled IN / OUT pins
// for where the device was, and every class site as a circle — the student's
// own (assigned) site solid green and labelled "Your site", the rest grey and
// dashed. Load it with next/dynamic and ssr: false (Leaflet needs `window`).
//
// Markers are generic, so the facilitator view (Step 9) can add a scanner pin.

import { useEffect, useMemo, useState } from "react"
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
import {
  PIN_HEIGHT,
  PIN_SIZE,
  PIN_TIP_Y,
  PinGlyph,
  SITE_STYLE,
  type PinKind,
} from "@/components/shared/attendance/PinGlyph"

export type SessionMapMarker = {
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
}

// When the IN and OUT pins would overlap on screen at the current zoom, they
// lean apart (rotated around their tips, so each still points at its spot).
const LEAN_DEG = 40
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

// Reports whether two pins are closer on screen than a pin is wide; re-checked
// after every zoom / move (including the initial fit).
function PinOverlapWatcher({
  a,
  b,
  onChange,
}: {
  a: SessionMapMarker | undefined
  b: SessionMapMarker | undefined
  onChange: (overlap: boolean) => void
}) {
  const map = useMap()
  const aLat = a?.lat, aLng = a?.lng, bLat = b?.lat, bLng = b?.lng
  useEffect(() => {
    if (aLat == null || aLng == null || bLat == null || bLng == null) {
      onChange(false)
      return
    }
    const check = () => {
      const pa = map.latLngToContainerPoint([aLat, aLng])
      const pb = map.latLngToContainerPoint([bLat, bLng])
      onChange(pa.distanceTo(pb) < PIN_SIZE)
    }
    check()
    map.on("zoomend moveend", check)
    return () => {
      map.off("zoomend moveend", check)
    }
  }, [map, aLat, aLng, bLat, bLng, onChange])
  return null
}

export default function SessionMap({
  markers,
  sites,
  height,
  zoomControl = true,
}: SessionMapProps) {
  const hasAssigned = sites.some((s) => s.is_assigned)

  const inPin = markers.find((m) => m.kind === "in")
  const outPin = markers.find((m) => m.kind === "out")
  const [overlap, setOverlap] = useState(false)
  const leanByKind: Record<PinKind, number> = {
    in: overlap ? -LEAN_DEG : 0,
    out: overlap ? LEAN_DEG : 0,
  }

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
      <PinOverlapWatcher a={inPin} b={outPin} onChange={setOverlap} />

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
                {site.is_assigned ? "Your site" : "Class site"} · {site.radius_m} m radius
              </span>
            </Popup>
          </Circle>
        )
      })}

      {/* "Your site" label at the top edge of the student's site, clear of the pins. */}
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
                Your site · {site.label ?? "Assigned site"}
              </Tooltip>
            </CircleMarker>
          )
        })}

      {markers.map((m) => (
        <Marker key={m.kind} position={[m.lat, m.lng]} icon={pinIcon(m.kind, leanByKind[m.kind])}>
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
