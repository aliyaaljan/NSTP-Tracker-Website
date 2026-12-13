"use server"

import { manilaDate } from "@/lib/time/manila"
import { createSupabaseServerClient } from "@/lib/supabase/server-client"
import { lookupId } from "@/lib/lookups"
import { createSupabaseServiceClient } from "@/lib/supabase/service-client"
import type { StructuredCorrection } from "@/lib/student/time-correction"
import {
  EXPLAIN_APPEAL_SELECT,
  checkExplainCodes,
  toExplainRequests,
  type EmbeddedExplainAppeal,
} from "@/lib/student/flag-explain"
import type { FlagReason } from "@/lib/attendance/flag-reasons"
import {
  notifyAdviserOnAppeal,
  notifyAdviserOnAppealCanceled,
} from "@/lib/email/notifications"
import { notifyAdviserOnAppealPush, notifyAdviserOnAppealCanceledPush } from "../push/notifications"
import { revalidatePath } from "next/cache"
import {
  REQUEST_ATTACHMENTS_BUCKET,
  isOwnAttachmentPath,
} from "@/lib/student/request-attachment-path"
import { notifyAfterResponse } from "@/lib/notifications/after-response"

const MAX_NUM_ATTACHMENT = 1
const BAD_ATTACHMENT = "That attachment couldn't be used. Remove it and attach the file again."

type ActionResult<T = void> =
  | { ok: true; data: T }
  | { ok: false; error: string }

type RequestAttachment = {
  storage_path: string
  file_name: string
  content_type: string
  file_size_byte: number
}


/** Removes uploaded files no request points to (a failed submit or edit). Own folder only. */
async function removeUnattachedFiles(userId: string, paths: string[]): Promise<void> {
  const own = paths.filter((p) => isOwnAttachmentPath(userId, p))
  if (own.length === 0) return
  const service = createSupabaseServiceClient()
  const { data, error: lookupError } = await service
    .from("appeal_attachment")
    .select("storage_path")
    .in("storage_path", own)
  // without the lookup we can't tell what is attached, so delete nothing
  if (lookupError) return console.error("[removeUnattachedFiles] lookup", lookupError)
  const attached = new Set((data ?? []).map((r: { storage_path: string }) => r.storage_path))
  const orphans = own.filter((p) => !attached.has(p))
  if (orphans.length === 0) return
  const { error } = await service.storage.from(REQUEST_ATTACHMENTS_BUCKET).remove(orphans)
  if (error) console.error("[removeUnattachedFiles]", error)
}

/**
 * The flag codes to store on a request (Step 11b). null unless it explains a
 * flagged session (a linked session, no new times). An explanation must name at
 * least one flag still on the session, and none already in another request
 * waiting for review (`excludeAppealId` is the request being edited). flag_reasons
 * is a staff-only column for signed-in users (0002_rls.sql column lockdown), so this
 * reads with the service role and checks that the session is the caller's (`userId`).
 */
async function flagCodesToStore(
  userId: string,
  enrollmentId: string,
  structured: StructuredCorrection,
  excludeAppealId: string | null
): Promise<{ ok: true; flagCodes: string[] | null } | { ok: false; error: string }> {
  const sessionId = structured.attendanceSessionId
  if (!sessionId || structured.requestedTimeIn || structured.requestedTimeOut) {
    return { ok: true, flagCodes: null }
  }

  const { data, error } = await createSupabaseServiceClient()
    .from("attendance_session")
    .select(`enrollment_id, flag_reasons, enrollment:enrollment_id!inner ( student_user_id ), ${EXPLAIN_APPEAL_SELECT}`)
    .eq("attendance_session_id", sessionId)
    .maybeSingle()
  if (error) throw error

  const session = data as unknown as {
    enrollment_id: string
    flag_reasons: FlagReason[] | null
    enrollment: { student_user_id: string } | null
    appeal: EmbeddedExplainAppeal[] | null
  } | null
  if (!session || session.enrollment_id !== enrollmentId || session.enrollment?.student_user_id !== userId) {
    return { ok: false, error: "That session couldn't be found. Reload and try again." }
  }

  const check = checkExplainCodes(
    structured.flagCodes,
    session.flag_reasons ?? [],
    toExplainRequests(session.appeal),
    excludeAppealId
  )
  return check.ok ? { ok: true, flagCodes: check.codes } : check
}

// fetch all the requests for a student
export async function getStudentRequests(
  enrollmentId: string
): Promise<ActionResult<any[]>> {
  try {
    const supabase = await createSupabaseServerClient()

    const { data: appeals, error } = await supabase
      .from("appeal")
      .select(
        `
          appeal_id,
          title,
          details,
          attendance_session_id,
          requested_time_in,
          requested_time_out,
          flag_codes,
          leader_role_expires_at,
          resolution_note,
          created_at,
          updated_at,
          appeal_status:appeal_status_id ( code, name ),
          appeal_type:appeal_type_id ( name ),
          appeal_attachment ( storage_path, file_name )
        `
      )
      .eq("enrollment_id", enrollmentId)
      .order("created_at", { ascending: false })

    if (error) throw error

    const mappedRequests = (appeals ?? []).map((app: any) => {
      const uiStatus = app.appeal_status?.name || "Under Review"

      return {
        id: app.appeal_id,
        type: app.appeal_type?.name || "Others",
        title: app.title || "Request",
        body: app.details || "",
        status: uiStatus,
        statusCode: app.appeal_status?.code ?? "",
        resolutionNote: app.resolution_note?.trim() || null,
        date: manilaDate(app.created_at, "en-US", {
          month: "long",
          day: "numeric",
          year: "numeric",
        }),
        // ISO; the request view shows it as a Manila date
        lastEdited: app.updated_at !== app.created_at ? app.updated_at : null,
        attachments: app.appeal_attachment ?? [],
        attendanceSessionId: app.attendance_session_id ?? null,
        requestedTimeIn: app.requested_time_in ?? null,
        requestedTimeOut: app.requested_time_out ?? null,
        // flag explanations: the flags it explains; null = every flag (older requests)
        flagCodes: (app.flag_codes as string[] | null) ?? null,
        leaderRoleExpiresAt: app.leader_role_expires_at ?? null,
      }
    })
    return { ok: true, data: mappedRequests }
  } catch (err: any) {
    return { ok: false, error: err.message }
  }
}

// submit a new request
export async function submitStudentRequest(
  enrollmentId: string,
  appealTypeId: string,
  title: string,
  body: string,
  attachments: RequestAttachment[] = [],
  structured: StructuredCorrection = {},
  leaderRoleExpiresAt?: string | null
): Promise<ActionResult<any>> {
  const uploaded = attachments.map((a) => a.storage_path)
  let userId: string | null = null
  try {
    const supabase = await createSupabaseServerClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return { ok: false, error: "Not authenticated" }
    userId = user.id
    if (uploaded.some((p) => !isOwnAttachmentPath(user.id, p))) {
      return { ok: false, error: BAD_ATTACHMENT }
    }
    if (attachments.length > MAX_NUM_ATTACHMENT) {
      await removeUnattachedFiles(user.id, uploaded)
      return {
        ok: false,
        error: `You can attach at most ${MAX_NUM_ATTACHMENT} files per request`,
      }
    }

    const flags = await flagCodesToStore(user.id, enrollmentId, structured, null)
    if (!flags.ok) {
      await removeUnattachedFiles(user.id, uploaded)
      return { ok: false, error: flags.error }
    }

    const openStatusId = await lookupId("appeal_status", "pending")

    const { data, error } = await supabase
      .from("appeal")
      .insert({
        enrollment_id: enrollmentId,
        requester_user_id: user.id,
        appeal_status_id: openStatusId,
        appeal_type_id: appealTypeId,
        title: title.trim(),
        details: body.trim(),
        attendance_session_id: structured.attendanceSessionId ?? null,
        requested_time_in: structured.requestedTimeIn ?? null,
        requested_time_out: structured.requestedTimeOut ?? null,
        flag_codes: flags.flagCodes,
        leader_role_expires_at: leaderRoleExpiresAt ?? null,
      })
      .select("appeal_id")
      .single()

    if (error) throw error

    // insert attachments into the appeal_attachment table
    if (attachments.length > 0) {
      const rows = attachments.map((a) => ({
        appeal_id: data.appeal_id,
        storage_path: a.storage_path,
        file_name: a.file_name,
        content_type: a.content_type,
        file_size_byte: a.file_size_byte,
      }))

      const { error: attachmentError } = await supabase
        .from("appeal_attachment")
        .insert(rows)

      if (attachmentError) {
        // service role: students have no DELETE policy on appeal
        await createSupabaseServiceClient(user.id).from("appeal").delete().eq("appeal_id", data.appeal_id)
        throw attachmentError
      }
    }

    notifyAfterResponse(
      "new request",
      () => notifyAdviserOnAppeal(data.appeal_id),
      () => notifyAdviserOnAppealPush(data.appeal_id)
    )

    return { ok: true, data: null }
  } catch (err: any) {
    if (userId) await removeUnattachedFiles(userId, uploaded)
    return { ok: false, error: err.message }
  }
}

// edit an existing request (only while still 'pending')
/**
 * Update an existing pending request using the service client to bypass RLS
 * after manually verifying the caller owns the record and it is still editable.
 * When `structured` is omitted the time-correction columns are left untouched.
 */
export async function updateStudentRequest(
  appealId: string,
  appealTypeId: string,
  title: string,
  body: string,
  structured?: StructuredCorrection,
  attachments?: { toInsert: RequestAttachment[]; removePaths: string[] },
  leaderRoleExpiresAt?: string | null
): Promise<ActionResult<any>> {
  const uploaded = attachments?.toInsert?.map((a) => a.storage_path) ?? []
  let userId: string | null = null
  try {
    const supabase = await createSupabaseServerClient()

    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return { ok: false, error: "Not authenticated" }
    userId = user.id
    const service = createSupabaseServiceClient(user.id)
    if (uploaded.some((p) => !isOwnAttachmentPath(user.id, p))) {
      return { ok: false, error: BAD_ATTACHMENT }
    }
    // a refused edit must not leave the newly uploaded file behind
    const refuse = async (error: string): Promise<ActionResult<any>> => {
      await removeUnattachedFiles(user.id, uploaded)
      return { ok: false, error }
    }

    const { data: existingAppeal, error: fetchError } = await service
      .from("appeal")
      .select("requester_user_id, appeal_status_id, enrollment_id")
      .eq("appeal_id", appealId)
      .maybeSingle()

    if (fetchError || !existingAppeal) {
      return refuse("Request record not found")
    }
    if (existingAppeal.requester_user_id !== user.id) {
      return refuse("Unauthorized access: You do not own this record")
    }

    const openStatusId = await lookupId("appeal_status", "pending")
    if (existingAppeal.appeal_status_id !== openStatusId) {
      return refuse("This request is already being processed and cannot be modified")
    }

    const updatePayload: Record<string, unknown> = {
      appeal_type_id: appealTypeId,
      title: title.trim(),
      details: body.trim(),
      updated_at: new Date().toISOString(),
    }
    if (structured) {
      const flags = await flagCodesToStore(
        user.id,
        existingAppeal.enrollment_id,
        structured,
        appealId
      )
      if (!flags.ok) return refuse(flags.error)

      updatePayload.attendance_session_id =
        structured.attendanceSessionId ?? null
      updatePayload.requested_time_in = structured.requestedTimeIn ?? null
      updatePayload.requested_time_out = structured.requestedTimeOut ?? null
      updatePayload.flag_codes = flags.flagCodes
    }
    if (leaderRoleExpiresAt !== undefined) {
      updatePayload.leader_role_expires_at = leaderRoleExpiresAt
    }

    const { error: updateError } = await service
      .from("appeal")
      .update(updatePayload)
      .eq("appeal_id", appealId)

    if (updateError) throw updateError

    // Reconcile attachments (add / remove / replace). Runs on the service client,
    // consistent with the ownership-checked update above.
    if (attachments) {
      const removePaths = attachments.removePaths ?? []
      const toInsert = attachments.toInsert ?? []

      if (removePaths.length > 0) {
        // only this request's own rows decide which files go
        const { data: removedRows, error: deleteRowError } = await service
          .from("appeal_attachment")
          .delete()
          .eq("appeal_id", appealId)
          .in("storage_path", removePaths)
          .select("storage_path")
        if (deleteRowError) throw deleteRowError

        const removed = (removedRows ?? []).map((r: { storage_path: string }) => r.storage_path)
        if (removed.length > 0) {
          const { error: storageError } = await service.storage
            .from(REQUEST_ATTACHMENTS_BUCKET)
            .remove(removed)
          // the row is gone and the edit is saved; a leftover file is harmless
          if (storageError) console.error("[updateStudentRequest] file remove failed", storageError)
        }
      }

      if (toInsert.length > 0) {
        const rows = toInsert.map((a) => ({
          appeal_id: appealId,
          storage_path: a.storage_path,
          file_name: a.file_name,
          content_type: a.content_type,
          file_size_byte: a.file_size_byte,
        }))
        const { error: insertError } = await service
          .from("appeal_attachment")
          .insert(rows)
        if (insertError) throw insertError
      }

      // Defense-in-depth: a request may never hold more than MAX_NUM_ATTACHMENT.
      const { count } = await service
        .from("appeal_attachment")
        .select("appeal_attachment_id", { count: "exact", head: true })
        .eq("appeal_id", appealId)
      if ((count ?? 0) > MAX_NUM_ATTACHMENT) {
        return {
          ok: false,
          error: `You can attach at most ${MAX_NUM_ATTACHMENT} file per request`,
        }
      }
    }

    return { ok: true, data: null }
  } catch (err: any) {
    console.error("[updateStudentRequest] Error: ", err)
    if (userId) await removeUnattachedFiles(userId, uploaded)
    return { ok: false, error: err.message }
  }
}

export async function cancelStudentRequest(
  appealId: string
): Promise<ActionResult<any>> {
  try {
    const supabase = await createSupabaseServerClient()
    const {
      data: { user },
    } = await supabase.auth.getUser()
    if (!user) return { ok: false, error: "Not authenticated" }

    const service = createSupabaseServiceClient(user.id)

    // Get exact status IDs
    const pendingStatusId = await lookupId("appeal_status", "pending")
    const canceledStatusId = await lookupId("appeal_status", "canceled")

    //Fetch request to verify ownership and state
    const { data: existingAppeal, error: fetchError } = await service
      .from("appeal")
      .select("requester_user_id, appeal_status_id")
      .eq("appeal_id", appealId)
      .single()

    if (fetchError || !existingAppeal)
      return { ok: false, error: "Request not found" }
    if (existingAppeal.requester_user_id !== user.id)
      return { ok: false, error: "Unauthorized access" }

    // Prevent canceling if adviser has already opened it
    if (existingAppeal.appeal_status_id !== pendingStatusId) {
      return {
        ok: false,
        error:
          "You cannot cancel a request that is already under review or resolved.",
      }
    }

    // Soft Cancel (Status Transition)
    const { error: updateError } = await service
      .from("appeal")
      .update({
        appeal_status_id: canceledStatusId,
      })
      .eq("appeal_id", appealId)

    if (updateError) throw updateError

    revalidatePath("/student/request")
    revalidatePath("/student/leader/request")
    revalidatePath("/facilitator/my-students")

    // trigger email for withdrawn/canceled student request
    notifyAfterResponse(
      "withdrawn request",
      () => notifyAdviserOnAppealCanceled(appealId),
      () => notifyAdviserOnAppealCanceledPush(appealId)
    )
    
    return { ok: true, data: null }
  } catch (err: any) {
    return { ok: false, error: err.message }
  }
}
