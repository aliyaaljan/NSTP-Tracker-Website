import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  auditLogRangeStart,
  buildAuditLogSubtitle,
  describeCreatedOrDeleted,
  formatAuditLogTimestamp,
  mapAuditLogDbRow,
  sanitizeLogSummary,
} from "@/lib/admin/audit-log"

// These run on the server too (audit page, admin dashboard, export route),
// where the clock zone is UTC: they must come out in Manila time anyway.
const realTz = process.env.TZ

beforeEach(() => {
  process.env.TZ = "UTC"
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  if (realTz === undefined) delete process.env.TZ
  else process.env.TZ = realTz
})

describe("formatAuditLogTimestamp (Manila)", () => {
  it("calls a change from 1:30 AM Manila today 'Today', with the Manila time", () => {
    vi.setSystemTime(new Date("2026-12-11T01:00:00Z")) // 9 AM Dec 11, Manila
    // 1:30 AM Dec 11 in Manila is still Dec 10 in UTC
    expect(formatAuditLogTimestamp("2026-12-10T17:30:00Z")).toBe("Today at 1:30 AM")
  })

  it("calls yesterday (Manila) 'Yesterday'", () => {
    vi.setSystemTime(new Date("2026-12-11T09:00:00Z")) // 5 PM Dec 11, Manila
    expect(formatAuditLogTimestamp("2026-12-10T06:05:00Z")).toBe("Yesterday at 2:05 PM")
  })

  it("older changes show the Manila date", () => {
    vi.setSystemTime(new Date("2026-12-11T09:00:00Z"))
    // 1:30 AM Dec 5, Manila (Dec 4 in UTC)
    expect(formatAuditLogTimestamp("2026-12-04T17:30:00Z")).toBe("December 5, 2026 · 1:30 AM")
  })
})

describe("auditLogRangeStart (Manila)", () => {
  it("starts at midnight Manila, N days back from today in Manila", () => {
    vi.setSystemTime(new Date("2026-12-10T17:30:00Z")) // 1:30 AM Dec 11, Manila
    expect(auditLogRangeStart("7d")).toBe("2026-12-03T16:00:00.000Z") // Dec 4 00:00 Manila
    expect(auditLogRangeStart("30d")).toBe("2026-11-10T16:00:00.000Z") // Nov 11 00:00 Manila
    expect(auditLogRangeStart("all")).toBeNull()
  })
})

describe("sanitizeLogSummary timestamps (Manila)", () => {
  it("shows a changed time-in in Manila time", () => {
    const summary = sanitizeLogSummary({
      summary: "",
      changed_fields: ["started_at"],
      old_data: { started_at: "2026-12-10T17:30:00+00:00" },
      new_data: { started_at: "2026-12-11T00:00:00+00:00" },
      tableLabel: "Attendance Session",
      uuidMap: {},
    })
    expect(summary).toBe("Attendance Session updated (started at: 'Dec 11, 1:30 AM' → 'Dec 11, 8:00 AM')")
  })
})

describe("class audit entries", () => {
  const run = (field: string, a: string, b: string, uuidMap: Record<string, string> = {}) =>
    sanitizeLogSummary({
      summary: "",
      changed_fields: [field],
      old_data: { [field]: a },
      new_data: { [field]: b },
      tableLabel: "class",
      tableName: "section",
      uuidMap,
    })

  it("shows the cutoff in 12-hour time", () => {
    expect(run("daily_cutoff_time", "23:59:00", "15:00:00")).toBe(
      "class updated (daily cutoff: '11:59 PM' → '3:00 PM')"
    )
  })

  it("names statuses and facilitators", () => {
    expect(run("section_status_id", "a", "b", { a: "Active", b: "Archived" })).toBe(
      "class updated (status: 'Active' → 'Archived')"
    )
    expect(run("adviser_user_id", "x", "y", { x: "Ana Reyes", y: "Ben Santos" })).toBe(
      "class updated (facilitator: 'Ana Reyes' → 'Ben Santos')"
    )
  })

  it("names the real actor in the subtitle", () => {
    expect(buildAuditLogSubtitle("Adviser Test Account", "class", "UPDATE")).toBe(
      "Adviser Test Account | class · Updated"
    )
    expect(buildAuditLogSubtitle("System", "class", "UPDATE")).toBe("System | class")
  })
})

describe("calendar date columns", () => {
  it("shows a leader Valid Until as a date, not a time", () => {
    expect(
      sanitizeLogSummary({
        summary: "",
        changed_fields: ["is_student_leader", "leader_role_expires_at"],
        old_data: { is_student_leader: false, leader_role_expires_at: null },
        new_data: { is_student_leader: true, leader_role_expires_at: "2026-12-14" },
        tableLabel: "enrollment",
        tableName: "enrollment",
        uuidMap: {},
      })
    ).toBe("enrollment updated (student leader: 'no' → 'yes', leader role valid until: 'none' → 'Dec 14, 2026')")
  })

  it("shows a form due date as a date", () => {
    expect(
      sanitizeLogSummary({
        summary: "",
        changed_fields: ["due_date"],
        old_data: { due_date: "2026-12-20" },
        new_data: { due_date: "2026-12-21" },
        tableLabel: "form requirement",
        tableName: "form_requirement",
        uuidMap: {},
      })
    ).toContain("'Dec 20, 2026' → 'Dec 21, 2026'")
  })
})

describe("flag and attendance wording", () => {
  const reason = (code: string, message = "m") => ({ at: "2026-12-12T12:23:10Z", code, message, meta: {} })
  const session = (fields: string[], old_data: Record<string, unknown>, new_data: Record<string, unknown>) =>
    sanitizeLogSummary({
      summary: "",
      changed_fields: fields,
      old_data,
      new_data,
      tableLabel: "attendance",
      tableName: "attendance_session",
      uuidMap: {},
    })

  it("names an added flag instead of [object Object]", () => {
    expect(
      session(
        ["flag_reasons"],
        { flag_reasons: [reason("offsite_time_in")] },
        { flag_reasons: [reason("offsite_time_in"), reason("offsite_time_out")] }
      )
    ).toBe("attendance updated (flag added: 'Timed out away from site')")
  })

  it("names cleared flags, with flagged as yes/no", () => {
    expect(
      session(
        ["is_flagged", "flag_reasons"],
        { is_flagged: true, flag_reasons: [reason("device_changed"), reason("shared_device")] },
        { is_flagged: false, flag_reasons: [] }
      )
    ).toBe("attendance updated (flagged: 'yes' → 'no', flags cleared: 'New device', 'Shared device')")
  })

  it("shows a swap between two single flags (hidden before the fix)", () => {
    expect(
      session(["flag_reasons"], { flag_reasons: [reason("device_changed")] }, { flag_reasons: [reason("shared_device")] })
    ).toBe("attendance updated (flag added: 'Shared device', flag cleared: 'New device')")
  })

  it("says a flag was updated when only its details changed", () => {
    expect(
      session(
        ["flag_reasons"],
        { flag_reasons: [reason("shared_device", "a")] },
        { flag_reasons: [reason("shared_device", "b")] }
      )
    ).toBe("attendance updated (flag updated: 'Shared device')")
  })

  it("uses time-out and duration wording", () => {
    expect(
      session(
        ["ended_at", "duration_minute"],
        { ended_at: null, duration_minute: null },
        { ended_at: "2026-12-12T12:23:19+00:00", duration_minute: 0 }
      )
    ).toBe("attendance updated (time-out: 'none' → 'Dec 12, 8:23 PM', duration: 'none' → '0m')")
  })

  it("names the flags a request explains (null = all flags)", () => {
    expect(
      sanitizeLogSummary({
        summary: "",
        changed_fields: ["flag_codes"],
        old_data: { flag_codes: null },
        new_data: { flag_codes: ["device_changed"] },
        tableLabel: "appeal",
        tableName: "appeal",
        uuidMap: {},
      })
    ).toBe("appeal updated (flags explained: 'all flags' → 'New device')")
  })

  it("shows booleans as yes/no without the 'is' prefix", () => {
    expect(
      sanitizeLogSummary({
        summary: "",
        changed_fields: ["is_student_leader"],
        old_data: { is_student_leader: false },
        new_data: { is_student_leader: true },
        tableLabel: "enrollment",
        tableName: "enrollment",
        uuidMap: {},
      })
    ).toBe("enrollment updated (student leader: 'no' → 'yes')")
  })
})

describe("describeCreatedOrDeleted", () => {
  it("shows the time-in of an attendance session, in Manila time", () => {
    expect(
      describeCreatedOrDeleted("INSERT", "attendance_session", "attendance session", { started_at: "2026-12-13T01:05:00Z" }, {})
    ).toBe("Created attendance session · time-in Dec 13, 9:05 AM")
  })

  it("names a deleted request by its title", () => {
    expect(describeCreatedOrDeleted("DELETE", "appeal", "request", { title: "Fix my time" }, {})).toBe(
      "Deleted request: Fix my time"
    )
  })

  it("names a new account", () => {
    expect(describeCreatedOrDeleted("INSERT", "app_user", "user account", { full_name: "Juan Dela Cruz" }, {})).toBe(
      "Created user account: Juan Dela Cruz"
    )
  })

  it("shows an enrollment's status", () => {
    expect(
      describeCreatedOrDeleted("INSERT", "enrollment", "enrollment", { enrollment_status_id: "id" }, { id: "Active" })
    ).toBe("Created enrollment (active)")
  })

  it("falls back to the label alone", () => {
    expect(describeCreatedOrDeleted("DELETE", "thing", "Thing", { title: "x" }, {})).toBe("Deleted thing")
    expect(describeCreatedOrDeleted("INSERT", "appeal", "request", null, {})).toBe("Created request")
  })

  it("is used for created rows instead of the view's wording", () => {
    const row = mapAuditLogDbRow(
      {
        audit_log_id: "a",
        created_at: "2026-12-13T01:05:00Z",
        app_user_id: null,
        actor_name: "System",
        table_name: "appeal",
        table_label: "request",
        record_id: "r",
        action: "INSERT",
        summary: "Created a new request: Fix my time",
        old_data: null,
        new_data: { title: "Fix my time" },
        changed_fields: null,
      },
      {}
    )
    expect(row?.title).toBe("Created request: Fix my time")
  })
})
