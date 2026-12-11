// A small colored tag for a flag's status (lib/attendance/flag-tones.ts):
// "Pending review", "Declined", "Kept on record", "Cleared", ... and the
// filled ⚑ in a status's color that marks each flag in the flag boxes.

import type { ReactNode } from "react"
import { IconBookmark, IconClock, IconFlag, IconFlagFilled, IconFlagOff, IconX } from "@tabler/icons-react"
import { FLAG_TONES, type FlagTone } from "@/lib/attendance/flag-tones"

const ICONS = {
  flagged: IconFlag,
  pending: IconClock,
  declined: IconX,
  kept: IconBookmark,
  cleared: IconFlagOff,
} satisfies Record<FlagTone, unknown>

/** A filled ⚑ in a flag status's color. */
export function ToneFlag({ tone, size = 13 }: { tone: FlagTone; size?: number }) {
  return <IconFlagFilled size={size} color={FLAG_TONES[tone].icon} style={{ flexShrink: 0 }} aria-hidden="true" />
}

export function FlagStatusTag({ tone, children }: { tone: FlagTone; children: ReactNode }) {
  const t = FLAG_TONES[tone]
  const Icon = ICONS[tone]
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 4,
        padding: "1px 8px",
        borderRadius: 999,
        background: t.bg,
        border: `1px solid ${t.border}`,
        color: t.text,
        fontSize: 11,
        fontWeight: 700,
        lineHeight: 1.5,
        whiteSpace: "nowrap",
        verticalAlign: "middle",
      }}
    >
      <Icon size={12} stroke={2.4} color={t.icon} aria-hidden="true" />
      {children}
    </span>
  )
}
