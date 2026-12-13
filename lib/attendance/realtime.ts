import { createClient } from "@/lib/client"
import { subscribePrivateChannel, type PrivateChannelClient } from "@/lib/realtime/private-channel"

/** Events on the student's channel; each means "re-read your attendance status". */
const STUDENT_SIGNAL_EVENTS = ["session_changed", "cutoff_changed"] as const
/** A cutoff change can send cutoff_changed + session_changed together: re-read once. */
const SIGNAL_COALESCE_MS = 250

/**
 * The student's private channel `attendance-user:<uid>`:
 * - "session_changed": trg_attendance_session_student_signal, on every time-in,
 *   time-out, void, edit or flag change;
 * - "cutoff_changed": trg_section_cutoff_signal.
 * Also fires after every (re)join, because Realtime doesn't replay missed messages.
 */
export function subscribeToAttendanceSignal(
  onSignal: () => void,
  client: PrivateChannelClient = createClient()
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null
  const fire = () => {
    if (timer) return
    timer = setTimeout(() => {
      timer = null
      onSignal()
    }, SIGNAL_COALESCE_MS)
  }

  const stop = subscribePrivateChannel(client, {
    topic: (uid) => `attendance-user:${uid}`,
    events: STUDENT_SIGNAL_EVENTS,
    onMessage: fire,
    onResync: fire,
  })

  return () => {
    if (timer) clearTimeout(timer)
    timer = null
    stop()
  }
}
