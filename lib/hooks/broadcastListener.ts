import { useEffect, useRef } from "react"
import type { SupabaseClient } from "@supabase/supabase-js"
import { subscribePrivateChannel } from "@/lib/realtime/private-channel"

type BroadcastPayload = {
  operation: "INSERT" | "UPDATE" | "DELETE"
  table: string
  schema: string
  record: Record<string, any> | null
  old_record: Record<string, any> | null
}

type UseAdviserBroadcastOptions = {
  adviserUserId: string | null | undefined
  onChange: (payload: BroadcastPayload) => void
  debounceMs?: number
  tables?: string[] 
  /** Refetch after a dropped or rebuilt channel: missed events are never replayed. */
  onResync?: () => void
}

export function useAdviserBroadcast(
  supabase: SupabaseClient,
  { adviserUserId, onChange, debounceMs = 400, tables, onResync }: UseAdviserBroadcastOptions
) {
  const onChangeRef = useRef(onChange)
  onChangeRef.current = onChange

  const onResyncRef = useRef(onResync)
  onResyncRef.current = onResync

  const tablesRef = useRef(tables)
  tablesRef.current = tables

  useEffect(() => {
    if (!adviserUserId) return

    let timer: ReturnType<typeof setTimeout> | undefined
    let queuedPayloads: BroadcastPayload[] = []

    const flush = () => {
      const payloads = queuedPayloads
      queuedPayloads = []
      payloads.forEach((p) => onChangeRef.current(p))
    }

    const stop = subscribePrivateChannel(supabase, {
      topic: `adviser:${adviserUserId}`,
      events: ["INSERT", "UPDATE", "DELETE"],
      onMessage: (_event, payload) => {
        const p = payload as BroadcastPayload
        if (tablesRef.current && !tablesRef.current.includes(p.table)) return
        queuedPayloads.push(p)
        clearTimeout(timer)
        timer = setTimeout(flush, debounceMs)
      },
      // The page already fetched on mount; only a drop or rebuild can have missed events.
      onResync: (reason) => {
        if (reason === "rejoined") onResyncRef.current?.()
      },
    })

    return () => {
      clearTimeout(timer)
      stop()
    }
  }, [supabase, adviserUserId, debounceMs])
}
