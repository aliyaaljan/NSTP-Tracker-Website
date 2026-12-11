import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { formatDate } from "@/lib/student/leader/scan-history"

// formatDate also runs in a server action (History's session picker), where the
// clock zone is UTC; "Today" / "Yesterday" must follow the Manila day anyway.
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

describe("formatDate", () => {
  it("labels today and yesterday by the Manila day in the evening", () => {
    vi.setSystemTime(new Date("2026-12-11T09:00:00Z")) // 5 PM Dec 11, Manila
    expect(formatDate("2026-12-11")).toBe("Today")
    expect(formatDate("2026-12-10")).toBe("Yesterday")
  })

  it("labels today and yesterday by the Manila day after midnight", () => {
    vi.setSystemTime(new Date("2026-12-10T17:30:00Z")) // 1:30 AM Dec 11, Manila
    expect(formatDate("2026-12-11")).toBe("Today")
    expect(formatDate("2026-12-10")).toBe("Yesterday")
  })

  it("shows other days as a short date, and '—' when empty", () => {
    vi.setSystemTime(new Date("2026-12-11T09:00:00Z"))
    expect(formatDate("2026-12-07")).toBe("Mon, Dec 7")
    expect(formatDate("")).toBe("—")
  })
})
