import { describe, expect, it } from "vitest"
import { getStudentDeleteImpact, getUserAccountBlockers } from "./dependent-checks"
import type { ServiceClient } from "@/lib/admin/user-provision"

/** Fake Supabase client: one dropped enrollment being deleted, plus `others` more. */
function fakeService(others: number): ServiceClient {
  const from = (table: string) => {
    let excludesCurrent = false
    let head = false
    const q = {
      select: (_: string, opts?: { head?: boolean }) => ((head = !!opts?.head), q),
      eq: () => q,
      in: () => q,
      neq: () => ((excludesCurrent = true), q),
      maybeSingle: async () =>
        table === "enrollment"
          ? { data: { enrollment_id: "e1", student_user_id: "u1", status: { code: "dropped" } } }
          : { data: { role: { code: "student" } } },
      then: (resolve: (v: { count: number; error: null }) => unknown) => {
        // the student's own enrollment rows: the one being deleted + the others
        const count = head && table === "enrollment" ? others + (excludesCurrent ? 0 : 1) : 0
        return resolve({ count, error: null })
      },
    }
    return q
  }
  return { from } as unknown as ServiceClient
}

describe("getStudentDeleteImpact", () => {
  it("deletes the account when the deleted enrollment is the only thing it has", async () => {
    const res = await getStudentDeleteImpact(fakeService(0), "e1")
    expect(res.impact.state).toBe("clear")
    expect(res.willDeleteAccount).toBe(true)
  })

  it("keeps the account when the student has another enrollment", async () => {
    const res = await getStudentDeleteImpact(fakeService(1), "e1")
    expect(res.willDeleteAccount).toBe(false)
  })
})

describe("getUserAccountBlockers", () => {
  it("blocks deleting someone who cleared session flags", async () => {
    const service = {
      from: (table: string) => ({
        select: () => ({
          eq: async () => ({ count: table === "attendance_flag_clearance" ? 2 : 0, error: null }),
        }),
      }),
    } as unknown as ServiceClient
    expect(await getUserAccountBlockers(service, "u1")).toEqual([
      expect.objectContaining({ key: "flag_clearances", count: 2 }),
    ])
  })
})
