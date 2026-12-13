import { describe, expect, it } from "vitest"
import { timeAgo } from "@/lib/shared/time-ago"

describe("timeAgo", () => {
  const now = new Date("2026-12-13T12:00:00Z")
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString()
  const MIN = 60_000
  const HOUR = 60 * MIN
  const DAY = 24 * HOUR

  it("says 'just now' under a minute, and for a future time", () => {
    expect(timeAgo(ago(30_000), now)).toBe("just now")
    expect(timeAgo(ago(-5 * MIN), now)).toBe("just now")
  })

  it("counts minutes, hours and days, singular and plural", () => {
    expect(timeAgo(ago(MIN), now)).toBe("1 min ago")
    expect(timeAgo(ago(59 * MIN), now)).toBe("59 mins ago")
    expect(timeAgo(ago(60 * MIN), now)).toBe("1 hour ago")
    expect(timeAgo(ago(23 * HOUR), now)).toBe("23 hours ago")
    expect(timeAgo(ago(DAY), now)).toBe("1 day ago")
    expect(timeAgo(ago(3 * DAY), now)).toBe("3 days ago")
  })
})
