/**
 * "Time out after time in" for facilitator-entered sessions. Mirrors the raise
 * in create_attendance_session / update_attendance_session, plus the date range
 * the Add/Edit Session pickers allow. Client-safe.
 */

export const TIME_ORDER_ERROR = "Time out must be later than time in."

/** "" when fine or incomplete. Times are "HH:MM". */
export function timeOrderError(timeIn: string, timeOut: string): string {
  if (!timeIn || !timeOut) return ""
  return timeOut <= timeIn ? TIME_ORDER_ERROR : ""
}

/** True for the RPC's 'time out must be after time in' raise. */
export function isTimeOrderRpcError(message: string | null | undefined): boolean {
  return (message ?? "").toLowerCase().includes("time out must be after time in")
}

/**
 * Dates the Add/Edit Session pickers offer: inside the class's term and never
 * after today. `max` is the earlier of term end and today. Dates are "YYYY-MM-DD".
 * Without a term range (not loaded yet / no term) only the future is blocked.
 */
export function sessionDateRange(
  termRange: { start_date: string; end_date: string } | null,
  today: string
): { min: string | undefined; max: string } {
  if (!termRange) return { min: undefined, max: today }
  return {
    min: termRange.start_date,
    max: termRange.end_date < today ? termRange.end_date : today,
  }
}
