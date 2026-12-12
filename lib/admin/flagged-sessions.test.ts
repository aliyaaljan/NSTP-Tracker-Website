import { describe, expect, it } from "vitest"
import {
  clearedChips,
  clearedSummary,
  explainBuckets,
  filterClearedRows,
  filterFlaggedRows,
  flagChips,
  flagTypeOptions,
  flaggedSummary,
  pageOf,
  rangeStart,
  sortFlaggedRows,
  type ClearedFlagRow,
  type FlagChip,
  type FlaggedSessionRow,
} from "@/lib/admin/flagged-sessions"
import { flagLabel, type FlagReason } from "@/lib/attendance/flag-reasons"
import type { ExplainRequest } from "@/lib/student/flag-explain"

const flag = (code: string, at = "2026-12-10T04:20:00Z"): FlagReason => ({
  code: code as FlagReason["code"],
  message: "m",
  at,
})
const req = (p: Partial<ExplainRequest>): ExplainRequest => ({
  appeal_id: "a1",
  status: "pending",
  has_requested_times: false,
  created_at: "2026-12-10T05:00:00Z",
  resolved_at: null,
  resolution_note: null,
  flag_codes: null,
  ...p,
})
const chip = (code: string, tone: FlagChip["tone"], count = 1): FlagChip => ({
  code,
  label: flagLabel(code),
  count,
  tone,
})

function row(p: Partial<FlaggedSessionRow> = {}): FlaggedSessionRow {
  return {
    sessionId: "s1",
    enrollmentId: "e1",
    studentName: "Ana Cruz",
    email: "ana@up.edu.ph",
    studentNumber: "202400001",
    avatarUrl: null,
    classLabel: "NSTP 2 CWTS — Reyes · A.Y. 2025-2026",
    courseCode: "NSTP 2 CWTS",
    adviserUserId: "adv-1",
    adviserName: "Maria Reyes",
    schoolYear: "2025-2026",
    startedAt: "2026-12-10T04:00:00Z",
    date: "Dec 10, 2026",
    timeIn: "12:00 PM",
    timeOut: "12:20 PM",
    status: "closed",
    flags: [chip("offsite_time_out", "flagged")],
    ...p,
  }
}

function clearedRow(p: Partial<ClearedFlagRow> = {}): ClearedFlagRow {
  return {
    ...row(),
    clearanceId: "c1",
    clearedAt: "2026-12-11T05:00:00Z",
    clearedDate: "Dec 11, 2026",
    clearedTime: "01:00 PM",
    clearedBy: "Maria Reyes",
    clearedByRole: "adviser",
    viaRequest: false,
    note: "Checked with the site coordinator",
    flags: [chip("offsite_time_out", "cleared")],
    stillFlagged: 0,
    ...p,
  }
}

const NOW = new Date("2026-12-12T02:00:00Z") // Dec 12, 10:00 AM in Manila

describe("flagChips", () => {
  it("makes one chip per flag type, in order, counting repeats", () => {
    expect(flagChips([flag("shared_device"), flag("offsite_time_out"), flag("shared_device")], [])).toEqual([
      { code: "shared_device", label: "Shared device", count: 2, tone: "flagged" },
      { code: "offsite_time_out", label: "Timed out away from site", count: 1, tone: "flagged" },
    ])
  })

  it("colors each chip by where its explanation stands", () => {
    const chips = flagChips(
      [flag("device_changed"), flag("offsite_time_out"), flag("shared_device"), flag("scan_distance")],
      [
        req({ appeal_id: "p", status: "pending", flag_codes: ["device_changed"] }),
        req({ appeal_id: "r", status: "rejected", flag_codes: ["offsite_time_out"] }),
        req({ appeal_id: "k", status: "approved", flag_codes: ["shared_device"] }),
      ]
    )
    expect(chips.map((c) => [c.code, c.tone])).toEqual([
      ["device_changed", "pending"],
      ["offsite_time_out", "declined"],
      ["shared_device", "kept"],
      ["scan_distance", "flagged"],
    ])
  })

  it("ignores time-change requests, which don't explain flags", () => {
    const chips = flagChips([flag("offsite_time_out")], [req({ status: "rejected", has_requested_times: true })])
    expect(chips[0].tone).toBe("flagged")
  })
})

describe("clearedChips", () => {
  it("makes grey chips for cleared flags", () => {
    expect(clearedChips([flag("scan_distance"), flag("scan_distance")])).toEqual([
      { code: "scan_distance", label: "QR generated far from scanner", count: 2, tone: "cleared" },
    ])
  })
})

describe("explainBuckets and flaggedSummary", () => {
  const rows = [
    row({ sessionId: "a", enrollmentId: "e1", flags: [chip("offsite_time_out", "flagged")] }),
    row({ sessionId: "b", enrollmentId: "e2", flags: [chip("device_changed", "pending"), chip("offsite_time_out", "flagged")] }),
    row({ sessionId: "c", enrollmentId: "e2", flags: [chip("shared_device", "kept")] }),
    row({ sessionId: "d", enrollmentId: "e3", flags: [chip("offsite_time_out", "declined")] }),
  ]

  it("puts a session in every bucket one of its flags is in", () => {
    expect(rows.map((r) => explainBuckets(r))).toEqual([
      ["not_explained"],
      ["not_explained", "pending"],
      ["reviewed"],
      ["reviewed"],
    ])
  })

  it("counts sessions per bucket and distinct students", () => {
    expect(flaggedSummary(rows)).toEqual({ total: 4, students: 3, notExplained: 2, pending: 1, reviewed: 2 })
  })
})

describe("clearedSummary", () => {
  it("counts clears, sessions, direct clears and approved requests", () => {
    expect(
      clearedSummary([
        clearedRow({ clearanceId: "c1", sessionId: "s1" }),
        clearedRow({ clearanceId: "c2", sessionId: "s1", viaRequest: true }),
        clearedRow({ clearanceId: "c3", sessionId: "s2", viaRequest: true }),
      ])
    ).toEqual({ total: 3, sessions: 2, direct: 1, viaRequest: 2 })
  })
})

describe("rangeStart", () => {
  it("starts at Manila midnight N days back", () => {
    expect(rangeStart("7d", NOW)).toBe("2026-12-04T16:00:00.000Z")
    expect(rangeStart("30d", NOW)).toBe("2026-11-11T16:00:00.000Z")
    expect(rangeStart("90d", NOW)).toBe("2026-09-12T16:00:00.000Z")
  })

  it("has no limit for All Time or no choice", () => {
    expect(rangeStart("all", NOW)).toBeNull()
    expect(rangeStart(undefined, NOW)).toBeNull()
  })
})

describe("filterFlaggedRows", () => {
  const rows = [
    row({ sessionId: "a", flags: [chip("offsite_time_out", "flagged")] }),
    row({
      sessionId: "b",
      studentName: "Ben Lim",
      email: "ben@up.edu.ph",
      courseCode: "NSTP 2 LTS",
      classLabel: "NSTP 2 LTS — Lopez · A.Y. 2025-2026",
      adviserUserId: "adv-2",
      adviserName: "Rhona Lopez",
      flags: [chip("device_changed", "pending"), chip("offsite_time_out", "flagged")],
    }),
    row({ sessionId: "c", startedAt: "2026-11-01T04:00:00Z", flags: [chip("shared_device", "kept", 2)] }),
  ]
  const ids = (out: FlaggedSessionRow[]) => out.map((r) => r.sessionId)

  it("returns everything with no search or filters", () => {
    expect(ids(filterFlaggedRows(rows, "", {}, NOW))).toEqual(["a", "b", "c"])
  })

  it("searches the name, email, class, facilitator and flag names", () => {
    expect(ids(filterFlaggedRows(rows, "  BEN ", {}, NOW))).toEqual(["b"])
    expect(ids(filterFlaggedRows(rows, "lopez", {}, NOW))).toEqual(["b"])
    expect(ids(filterFlaggedRows(rows, "shared device", {}, NOW))).toEqual(["c"])
    expect(ids(filterFlaggedRows(rows, "202400001", {}, NOW))).toEqual(["a", "b", "c"])
  })

  it("filters by explanation", () => {
    expect(ids(filterFlaggedRows(rows, "", { explain: ["not_explained"] }, NOW))).toEqual(["a", "b"])
    expect(ids(filterFlaggedRows(rows, "", { explain: ["pending"] }, NOW))).toEqual(["b"])
    expect(ids(filterFlaggedRows(rows, "", { explain: ["reviewed"] }, NOW))).toEqual(["c"])
  })

  it("keeps a session with any ticked flag type", () => {
    expect(ids(filterFlaggedRows(rows, "", { flagCode: ["device_changed", "shared_device"] }, NOW))).toEqual(["b", "c"])
  })

  it("filters by session date", () => {
    expect(ids(filterFlaggedRows(rows, "", { dateRange: ["7d"] }, NOW))).toEqual(["a", "b"])
    expect(ids(filterFlaggedRows(rows, "", { dateRange: ["all"] }, NOW))).toEqual(["a", "b", "c"])
    expect(ids(filterFlaggedRows([row({ startedAt: null })], "", { dateRange: ["7d"] }, NOW))).toEqual([])
  })

  it("filters by class type and facilitator", () => {
    expect(ids(filterFlaggedRows(rows, "", { nstpType: ["LTS"] }, NOW))).toEqual(["b"])
    expect(ids(filterFlaggedRows(rows, "", { adviserUserId: ["adv-1"] }, NOW))).toEqual(["a", "c"])
  })
})

describe("filterClearedRows", () => {
  const rows = [
    clearedRow({ clearanceId: "c1" }),
    clearedRow({ clearanceId: "c2", viaRequest: true, clearedBy: "Admin Test Account", clearedByRole: "admin", note: null }),
    clearedRow({ clearanceId: "c3", clearedAt: "2026-10-01T05:00:00Z" }),
  ]
  const ids = (out: ClearedFlagRow[]) => out.map((r) => r.clearanceId)

  it("filters by how the flags were cleared", () => {
    expect(ids(filterClearedRows(rows, "", { via: ["direct"] }, NOW))).toEqual(["c1", "c3"])
    expect(ids(filterClearedRows(rows, "", { via: ["request"] }, NOW))).toEqual(["c2"])
  })

  it("filters by the date the flags were cleared", () => {
    expect(ids(filterClearedRows(rows, "", { dateRange: ["30d"] }, NOW))).toEqual(["c1", "c2"])
  })

  it("also searches who cleared and their note", () => {
    expect(ids(filterClearedRows(rows, "admin test", {}, NOW))).toEqual(["c2"])
    expect(ids(filterClearedRows(rows, "coordinator", {}, NOW))).toEqual(["c1", "c3"])
  })
})

describe("sortFlaggedRows", () => {
  const rows = [
    row({ sessionId: "old", studentName: "Ben", classLabel: "B", startedAt: "2026-07-01T00:00:00Z" }),
    row({ sessionId: "new", studentName: "Ana", classLabel: "C", startedAt: "2026-12-01T00:00:00Z" }),
    row({ sessionId: "mid", studentName: "Ana", classLabel: "A", startedAt: "2026-09-01T00:00:00Z" }),
  ]
  const ids = (out: FlaggedSessionRow[]) => out.map((r) => r.sessionId)

  it("sorts by session date", () => {
    expect(ids(sortFlaggedRows(rows, "session", "desc"))).toEqual(["new", "mid", "old"])
    expect(ids(sortFlaggedRows(rows, "session", "asc"))).toEqual(["old", "mid", "new"])
  })

  it("sorts by student or class, newest session first on ties", () => {
    expect(ids(sortFlaggedRows(rows, "student", "asc"))).toEqual(["new", "mid", "old"])
    expect(ids(sortFlaggedRows(rows, "class", "asc"))).toEqual(["mid", "old", "new"])
  })

  it("sorts clears by when they happened", () => {
    const clears = [
      clearedRow({ clearanceId: "x", clearedAt: "2026-12-01T00:00:00Z" }),
      clearedRow({ clearanceId: "y", clearedAt: "2026-12-11T00:00:00Z" }),
    ]
    expect(sortFlaggedRows(clears, "cleared", "desc").map((r) => r.clearanceId)).toEqual(["y", "x"])
  })
})

describe("flagTypeOptions", () => {
  it("lists each flag type in the rows once, by label", () => {
    expect(
      flagTypeOptions([
        row({ flags: [chip("shared_device", "flagged"), chip("device_changed", "pending")] }),
        row({ flags: [chip("device_changed", "flagged")] }),
      ])
    ).toEqual([
      { value: "device_changed", label: "New device" },
      { value: "shared_device", label: "Shared device" },
    ])
  })
})

describe("pageOf", () => {
  it("slices a page and keeps the page in range", () => {
    const list = Array.from({ length: 23 }, (_, i) => i)
    expect(pageOf(list, 3, 10)).toEqual({ rows: [20, 21, 22], page: 3, totalPages: 3 })
    expect(pageOf(list, 9, 10).page).toBe(3)
    expect(pageOf([], 1, 10)).toEqual({ rows: [], page: 1, totalPages: 1 })
  })
})
