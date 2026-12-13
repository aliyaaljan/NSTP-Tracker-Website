import "server-only"
import { after } from "next/server"

/**
 * Sends notifications after the response is sent, so the user's button doesn't
 * wait on Gmail or web push. Every task runs even if another fails; failures
 * are logged. Tasks must not need the request's cookies (they use the service role).
 */
export function notifyAfterResponse(label: string, ...tasks: Array<() => Promise<unknown>>): void {
  after(async () => {
    const results = await Promise.allSettled(tasks.map((task) => task()))
    for (const r of results) {
      if (r.status === "rejected") console.error(`[notify] ${label} failed`, r.reason)
    }
  })
}
