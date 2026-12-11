"use client"

// A tick list of a session's active flags, one row per flag code, for staff
// choosing which flags to clear (Concern 1, Step 11a). Used by Session details
// → "Clear flags", and when approving a flag explanation (the facilitator's
// request review and the admin's Student Requests). Staff wording: the stored
// flag messages. Inline styles only, so it also works outside NstpModal.

import { flagGroups } from "@/lib/attendance/flag-clear"
import type { FlagReason } from "@/lib/attendance/flag-reasons"
import { FLAG_AMBER } from "@/components/shared/attendance/SessionFlags"

const GREEN = "var(--green, #14532D)"

export default function FlagClearChecklist({
  flags,
  selected,
  onChange,
  label,
  tags,
  disabled = false,
}: {
  /** The session's active flags (every stored reason; grouped by code here). */
  flags: FlagReason[]
  /** Ticked flag codes. */
  selected: string[]
  onChange: (codes: string[]) => void
  label: string
  /** A small note beside a flag, by code (e.g. "explained in this request"). */
  tags?: Record<string, string>
  disabled?: boolean
}) {
  const groups = flagGroups(flags)
  const ticked = new Set(selected)

  // Keeps the session's flag order whatever order the ticks happen in.
  function toggle(code: string, on: boolean) {
    onChange(groups.map((g) => g.code).filter((c) => (c === code ? on : ticked.has(c))))
  }

  return (
    <fieldset disabled={disabled} style={{ border: "none", margin: 0, padding: 0, minWidth: 0 }}>
      <legend style={{ padding: 0, marginBottom: 6, fontSize: 12.5, fontWeight: 700, color: "#374151" }}>
        {label}
      </legend>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {groups.map((g) => {
          const on = ticked.has(g.code)
          const tag = tags?.[g.code]
          return (
            <label
              key={g.code}
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: 9,
                padding: "8px 10px",
                background: "#fff",
                border: `1px solid ${on ? FLAG_AMBER.border : "#E5E7EB"}`,
                borderRadius: 8,
                cursor: disabled ? "default" : "pointer",
                opacity: disabled ? 0.7 : 1,
              }}
            >
              <input
                type="checkbox"
                checked={on}
                onChange={(e) => toggle(g.code, e.target.checked)}
                style={{ marginTop: 2, width: 15, height: 15, flexShrink: 0, accentColor: GREEN }}
              />
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                  <strong style={{ fontSize: 12.5, color: "#92400E" }}>{g.label}</strong>
                  {tag && (
                    <span
                      style={{
                        fontSize: 10.5,
                        fontWeight: 600,
                        color: FLAG_AMBER.text,
                        background: FLAG_AMBER.bg,
                        border: `1px solid ${FLAG_AMBER.border}`,
                        borderRadius: 999,
                        padding: "1px 7px",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {tag}
                    </span>
                  )}
                </span>
                {g.messages.map((m, i) => (
                  <span
                    key={i}
                    style={{
                      display: "block",
                      marginTop: 2,
                      fontSize: 12,
                      lineHeight: 1.45,
                      color: "#4B5563",
                      overflowWrap: "anywhere",
                    }}
                  >
                    {m}
                  </span>
                ))}
              </span>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}
