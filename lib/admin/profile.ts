import { manilaDate } from "@/lib/time/manila"
import type { AdminCurrentUser } from "@/lib/admin/settings"

export interface AdminProfile {
  fullName: string
  email: string
  roleName: string
  roleCode: string
  avatarUrl: string | null
  isActive: boolean
  createdAt: string | null
  updatedAt: string | null
  signInMethod: string
  lastSignInAt: string | null
}

export interface AdminProfilePageData {
  profile: AdminProfile
  currentUser: AdminCurrentUser
}

export function formatProfileDate(iso: string | null): string {
  if (!iso) return "—"
  return (
    manilaDate(iso, "en-PH", {
      year: "numeric",
      month: "long",
      day: "numeric",
    }) || "—"
  )
}
