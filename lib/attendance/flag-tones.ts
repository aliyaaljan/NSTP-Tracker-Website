// The one set of colors for flag statuses (Charles 2026-12-11), used wherever a
// flag or what became of it shows: the student's flag box, request form and
// request view, the flag history, the staff flag box and tick lists, ⚑ counts.
//
//   flagged  amber   a flag on the session (nothing sent about it yet)
//   pending  blue    an explanation of it is waiting for review
//   declined red     the explanation was declined (same red as a declined request)
//   kept     purple  the explanation was approved but the flag kept on record
//   cleared  grey    the flag was cleared (it lives on in the flag history)
//
// Client-safe constants only.

export type FlagTone = "flagged" | "pending" | "declined" | "kept" | "cleared"

export type FlagToneColors = {
  bg: string
  border: string
  /** Body text and tag text on `bg`. */
  text: string
  /** Headings on `bg`. */
  dark: string
  icon: string
}

export const FLAG_TONES: Record<FlagTone, FlagToneColors> = {
  flagged: { bg: "#FFF4D6", border: "#D4A840", text: "#8B5E1A", dark: "#5C3D0E", icon: "#C8963C" },
  pending: { bg: "#E8F0FB", border: "#9DB9E0", text: "#1E4D8C", dark: "#163A69", icon: "#2F6DB5" },
  declined: { bg: "#F4E3E3", border: "#B08080", text: "#7B1113", dark: "#5A0C0E", icon: "#8B3A3A" },
  kept: { bg: "#F1EAFB", border: "#B9A2DE", text: "#5B2D8E", dark: "#432068", icon: "#7A4BB5" },
  cleared: { bg: "#F9FAFB", border: "#E5E7EB", text: "#6B7280", dark: "#374151", icon: "#6B7280" },
}
