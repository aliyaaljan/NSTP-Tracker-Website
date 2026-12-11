// Labelled map pin ("IN" / "OUT") shared by SessionMap's Leaflet markers
// (rendered to static HTML) and the Details pop-up's legend. No Leaflet import
// here, so the legend stays server-render safe.
//
// "SCAN" (Step 9, staff only): where the scanner's phone was at a QR scan. Same
// pin, its own colour, because it marks a different phone from the student's.

export type PinKind = "in" | "out" | "scan"

export const PIN: Record<PinKind, { color: string; label: string; legend: string }> = {
  in: { color: "#7B1D1D", label: "IN", legend: "Time in" },
  out: { color: "#1D4ED8", label: "OUT", legend: "Time out" },
  scan: { color: "#6D28D9", label: "SCAN", legend: "Scanner" },
}

// Site circles on the map (and their legend chips).
export const SITE_STYLE = {
  assigned: { color: "#14532D", weight: 2, fillOpacity: 0.15, dashArray: undefined },
  other: { color: "#6B7280", weight: 2, fillOpacity: 0.05, dashArray: "6 6" },
} as const

// Pin geometry at size 30: a 30×30 box with one square corner, turned -45° so
// the corner points down; its tip sits 36 px below the top, centred.
export const PIN_SIZE = 30
export const PIN_HEIGHT = 37
export const PIN_TIP_Y = 36

export function PinGlyph({
  kind,
  size = PIN_SIZE,
  leanDeg = 0,
}: {
  kind: PinKind
  size?: number
  /** Rotate the whole pin around its tip (used to separate IN/OUT at one spot). */
  leanDeg?: number
}) {
  const { color, label } = PIN[kind]
  const scale = size / PIN_SIZE
  return (
    <div
      aria-hidden="true"
      style={{
        position: "relative",
        width: PIN_SIZE * scale,
        height: PIN_HEIGHT * scale,
        transform: `rotate(${leanDeg}deg)`,
        transformOrigin: `${(PIN_SIZE / 2) * scale}px ${PIN_TIP_Y * scale}px`,
        flexShrink: 0,
      }}
    >
      <div
        className="nstp-pin-head"
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: PIN_SIZE * scale,
          height: PIN_SIZE * scale,
          background: color,
          border: `${Math.max(1.5, 2 * scale)}px solid #FFFFFF`,
          borderRadius: "50% 50% 50% 0",
          transform: "rotate(-45deg)",
          boxShadow: "0 2px 6px rgba(0,0,0,0.35)",
          boxSizing: "border-box",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <span
          style={{
            transform: `rotate(${45 - leanDeg}deg)`,
            color: "#FFFFFF",
            // 4-letter labels ("SCAN") a point smaller, to fit inside the head.
            fontSize: Math.round((label.length > 3 ? 8 : 9) * scale * 10) / 10,
            fontWeight: 700,
            letterSpacing: "0.3px",
            lineHeight: 1,
            fontFamily: "'Montserrat', 'Fallback Montserrat', sans-serif",
          }}
        >
          {label}
        </span>
      </div>
    </div>
  )
}
