import { describe, expect, it } from "vitest"
import {
  TIME_ORDER_ERROR,
  isTimeOrderRpcError,
  sessionDateRange,
  timeOrderError,
} from "@/lib/attendance/session-time-order"

describe("timeOrderError", () => {
  it("flags a time out at or before the time in", () => {
    expect(timeOrderError("10:00", "09:00")).toBe(TIME_ORDER_ERROR)
    expect(timeOrderError("10:00", "10:00")).toBe(TIME_ORDER_ERROR)
  })

  it("is quiet when the order is right or a time is missing", () => {
    expect(timeOrderError("09:00", "10:00")).toBe("")
    expect(timeOrderError("", "10:00")).toBe("")
    expect(timeOrderError("10:00", "")).toBe("")
  })
})

describe("isTimeOrderRpcError", () => {
  it("recognises the RPC raise only", () => {
    expect(isTimeOrderRpcError("time out must be after time in")).toBe(true)
    expect(isTimeOrderRpcError("Time out must be after time in")).toBe(true)
    expect(isTimeOrderRpcError("not authorized to edit this session")).toBe(false)
    expect(isTimeOrderRpcError(null)).toBe(false)
    expect(isTimeOrderRpcError(undefined)).toBe(false)
  })
})

describe("sessionDateRange", () => {
  const today = "2026-12-12"

  it("only blocks the future without a term range", () => {
    expect(sessionDateRange(null, today)).toEqual({ min: undefined, max: today })
  })

  it("stops at today while the term is running", () => {
    expect(sessionDateRange({ start_date: "2026-01-12", end_date: "2027-06-30" }, today)).toEqual({
      min: "2026-01-12",
      max: today,
    })
  })

  it("stops at the term end once the term is over", () => {
    expect(sessionDateRange({ start_date: "2026-01-12", end_date: "2026-07-27" }, today)).toEqual({
      min: "2026-01-12",
      max: "2026-07-27",
    })
  })
})
