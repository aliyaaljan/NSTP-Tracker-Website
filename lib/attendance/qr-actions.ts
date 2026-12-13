"use server"

import { randomBytes } from "crypto"
import { headers } from "next/headers"
import { createSupabaseServerClient } from "@/lib/supabase/server-client"
import { createSupabaseServiceClient } from "@/lib/supabase/service-client"
import { getActiveLeaderEnrollment } from "@/lib/auth/leader"
import { resolveActiveStudentEnrollment, type ActiveStudentEnrollment } from "@/lib/student/enrollment"
import { parseUserAgent } from "@/lib/user-agent"
import { encryptQrBinary, decryptQrToken, type DecryptedQr } from "@/lib/attendance/qr-crypto"
import { lookupId } from "@/lib/lookups"
import { getOrCreateDeviceId } from "@/lib/attendance/device-id"
import { isValidGeo, LOCATION_REQUIRED, type GeoInput } from "@/lib/attendance/geo-validate"
import { toStudentFlag, type FlagReason, type StudentFlag } from "@/lib/attendance/flag-reasons"
import { cutoffHmFromVoidReason, isPastCutoffToday, pastCutoffMessage, voidedNotice } from "@/lib/attendance/cutoff"
import { cutoffInstant, isOverdueUnder } from "@/lib/attendance/cutoff-preview"
import { manilaDayStart, manilaTodayKey } from "@/lib/time/manila"
import { formatSectionCutoffTime } from "@/lib/shared/cutoff-time"

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type QrDisplayInfo = {
  generatedAt: string
  expiresAt: string
  latitude: number
  longitude: number
}

export type AttendanceResult = {
  event_type: "time_in" | "time_out"
  session_id: string
  effective_at: string
}

export type ScanErrorCode =
  | "not_authenticated"
  | "location_required"
  | "invalid"
  | "expired"
  | "not_found"
  | "unauthorized"
  | "already_open"
  | "replay"
  | "past_cutoff"
  | "unknown"

type SelfOk = { ok: true; result: AttendanceResult; flags: StudentFlag[] }
export type SelfActionError = { ok: false; error: string; code?: "location_required" | "past_cutoff" }
/** Today's latest session, when the system voided it at the cutoff (Attendance page notice). */
export type VoidedToday = { sessionId: string; cutoffAt: string; requestPending: boolean }
/** A time-out after the cutoff: the session was voided instead (Business Rule #1). */
export type TimeOutVoided = { ok: false; code: "voided"; error: string; sessionId: string; cutoffAt: string }

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

async function getRequestClientMeta() {
  const h = await headers()
  const ua = h.get("user-agent")
  const ip =
    h.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    h.get("x-real-ip") ??
    null
  const { device_type, browser, os } = parseUserAgent(ua)
  return { device_type, browser, os, ip_address: ip }
}

// The flags on the caller's own session right after a self time-in / time-out, in
// student wording (Concern 1 Step 8b heads-up). Never fails the action: on a read
// error the student just doesn't see the heads-up.
async function readStudentFlags(
  service: ReturnType<typeof createSupabaseServiceClient>,
  sessionId: string | null | undefined,
  enrollmentId: string
): Promise<StudentFlag[]> {
  if (!sessionId) return []
  const { data, error } = await service
    .from("attendance_session")
    .select("flag_reasons")
    .eq("attendance_session_id", sessionId)
    .eq("enrollment_id", enrollmentId)
    .maybeSingle()
  if (error) {
    console.error("[readStudentFlags] query failed", error)
    return []
  }
  return ((data?.flag_reasons ?? []) as FlagReason[]).map(toStudentFlag)
}

// Location is mandatory (Concern 1, Decision 2), enforced by the RPCs. A null
// geo is passed through so the RPC can apply the daily cutoff first: after it,
// a time-in is refused and a time-out voids, neither of which needs GPS.
async function buildScannerMeta(geo: GeoInput | null) {
  const dev = await getOrCreateDeviceId()
  return {
    latitude: geo?.latitude ?? null,
    longitude: geo?.longitude ?? null,
    accuracy_meter: geo?.accuracy_meter ?? null,
    device_id: dev.deviceId,
    device_id_is_new: dev.isNew,
    ...(await getRequestClientMeta()),
  }
}

function todayCutoff(enrollment: ActiveStudentEnrollment | null): string | null {
  return enrollment ? formatSectionCutoffTime(enrollment.section.daily_cutoff_time) : null
}

type SelfTimeOutRow =
  | { event_type: "time_out"; session_id: string; effective_at: string }
  | { event_type: "voided"; session_id: string; cutoff_at: string }

// record_self_time_out's two outcomes: a credited time-out, or a voided session.
async function finishTimeOut(
  service: ReturnType<typeof createSupabaseServiceClient>,
  enrollmentId: string,
  data: unknown
): Promise<SelfOk | TimeOutVoided> {
  const row = data as SelfTimeOutRow
  if (row?.event_type === "voided") {
    return {
      ok: false,
      code: "voided",
      sessionId: row.session_id,
      cutoffAt: row.cutoff_at,
      error: voidedNotice(row.cutoff_at).title,
    }
  }
  const result = row as AttendanceResult
  return { ok: true, result, flags: await readStudentFlags(service, result?.session_id, enrollmentId) }
}

// ---------------------------------------------------------------------------
// generateQrToken
// Called by the student on their attendance page.
// Requires the student's geolocation — generation is blocked without it.
// Returns an AES-256-GCM encrypted token (opaque) + display-only metadata.
// ---------------------------------------------------------------------------
export async function generateQrToken(
  geo: GeoInput | null
): Promise<
  | { ok: true; token: string; display: QrDisplayInfo }
  | { ok: false; error: string; code?: "past_cutoff" }
> {
  const supabase = await createSupabaseServerClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: "Not authenticated" }
  const service = createSupabaseServiceClient(user.id)

  const enrollment = await resolveActiveStudentEnrollment(service, user.id)
  if (!enrollment) return { ok: false, error: "No active enrollment found" }
  const enrollmentId = enrollment.enrollmentId

  // Daily cutoff first (Concern 2 Step 4): no QR after today's cutoff, since its
  // scan would be refused.
  const { daily_cutoff_time: cutoff } = enrollment.section
  if (isPastCutoffToday(cutoff)) {
    return { ok: false, code: "past_cutoff", error: pastCutoffMessage(cutoff) }
  }
  if (!isValidGeo(geo)) {
    return { ok: false, error: "Location is required to generate a QR." }
  }

  const nonce = randomBytes(32).toString("hex")
  const generatedAt = new Date()
  const expiresAt = new Date(generatedAt.getTime() + 60_000)

  const { device_type, browser, os, ip_address: ip } = await getRequestClientMeta()
  const dev = await getOrCreateDeviceId()

  // Everything the old QR payload carried now lives server-side; the scan RPC
  // reads these exact keys back out of qr_current_token.generated_meta.
  const generatedMeta = {
    signature: null,
    generated_at: generatedAt.toISOString(),
    latitude: geo.latitude,
    longitude: geo.longitude,
    accuracy_meter: geo.accuracy_meter ?? 0,
    device_type,
    browser,
    os,
    ip_address: ip,
    device_id: dev.deviceId,
    device_id_is_new: dev.isNew,
  }

  let token: string
  try {
    token = encryptQrBinary({
      enrollmentId,
      nonceHex: nonce,
      expiresAtMs: expiresAt.getTime(),
    })
  } catch (e) {
    console.error("[generateQrToken] encryption failed", e)
    return {
      ok: false,
      error: "QR is not configured on the server (encryption key missing). Contact the administrator.",
    }
  }

  const { error } = await service
    .from("qr_current_token")
    .upsert(
      {
        enrollment_id: enrollmentId,
        current_nonce: nonce,
        generated_at: generatedAt.toISOString(),
        expires_at: expiresAt.toISOString(),
        is_consumed: false,
        consumed_at: null,
        generated_meta: generatedMeta,
      },
      { onConflict: "enrollment_id" }
    )

  if (error) {
    console.error("[generateQrToken] upsert failed", error)
    return { ok: false, error: "Failed to generate QR token" }
  }

  return {
    ok: true,
    token,
    display: {
      generatedAt: generatedAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
      latitude: geo.latitude,
      longitude: geo.longitude,
    },
  }
}

// ---------------------------------------------------------------------------
// recordScan
// Called by the student leader (or adviser) after decoding the student's QR.
// token: the opaque AES-256-GCM encrypted string from the QR code.
// scannerGeo: the scanner's GPS coordinates (captured on the scanner device).
// Required — a scan without the scanner's location is refused.
// ---------------------------------------------------------------------------
export async function recordScan(
  token: string,
  scannerGeo: GeoInput
): Promise<
  | { ok: true; result: AttendanceResult; studentName: string | null }
  | { ok: false; error: string; code: ScanErrorCode }
> {
  const supabase = await createSupabaseServerClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: "Not authenticated", code: "not_authenticated" }
  const service = createSupabaseServiceClient(user.id)

  if (!isValidGeo(scannerGeo)) {
    return { ok: false, error: LOCATION_REQUIRED.scan, code: "location_required" }
  }

  let decrypted: DecryptedQr
  try {
    decrypted = decryptQrToken(token)
  } catch (e) {
    console.error("[recordScan] QR key misconfigured", e)
    return {
      ok: false,
      error: "QR scanning is not configured on the server. Contact the administrator.",
      code: "unknown",
    }
  }
  if (!decrypted) return { ok: false, error: "Invalid or tampered QR", code: "invalid" }

  // v1 = legacy JSON tokens, valid for ~60s after this deploy; remove this
  // mapping once no pre-deploy tokens can still be in flight.
  const enrollmentId =
    decrypted.v === 2 ? decrypted.enrollmentId : String(decrypted.legacy.enrollmentId ?? "")
  const nonce = decrypted.v === 2 ? decrypted.nonceHex : String(decrypted.legacy.nonce ?? "")
  const expiresAtMs =
    decrypted.v === 2
      ? decrypted.expiresAtMs
      : new Date(String(decrypted.legacy.expiresAt)).getTime()

  if (!enrollmentId || !nonce) {
    return { ok: false, error: "Invalid or tampered QR", code: "invalid" }
  }
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= Date.now()) {
    return { ok: false, error: "QR code has expired", code: "expired" }
  }

  const scannerMeta = await buildScannerMeta(scannerGeo)

  const { data, error } = await service.rpc("record_attendance_scan", {
    p_enrollment_id: enrollmentId,
    p_nonce: nonce,
    p_recorded_by: user.id,
    p_scan_meta: scannerMeta,
  })

  if (error) {
    console.error("[recordScan] rpc failed", error)
    const msg = (error.message ?? "").toLowerCase()
    if (msg.includes("past daily cutoff")) {
      return { ok: false, error: pastCutoffMessage(error.details), code: "past_cutoff" }
    }
    if (msg.includes("location required")) {
      return { ok: false, error: LOCATION_REQUIRED.scan, code: "location_required" }
    }
    if (msg.includes("qr location missing")) {
      return {
        ok: false,
        error: "This QR has no location. Ask the student to generate a new QR.",
        code: "invalid",
      }
    }
    if (msg.includes("not authorised")) {
      return { ok: false, error: "Not authorised to scan for this section", code: "unauthorized" }
    }
    if (msg.includes("enrollment not found")) {
      return { ok: false, error: "Enrollment not found", code: "not_found" }
    }
    if (msg.includes("already has an open")) {
      return { ok: false, error: "This student is already timed in.", code: "already_open" }
    }
    if (msg.includes("invalid, expired, or already used")) {
      return { ok: false, error: "QR is invalid, expired, or already used.", code: "invalid" }
    }
    if (msg.includes("replay") || msg.includes("already recorded")) {
      return { ok: false, error: "This QR was already scanned.", code: "replay" }
    }
    return {
      ok: false,
      error: "Could not record the scan. The QR may be invalid, expired, or already used.",
      code: "unknown",
    }
  }

  const row = data as {
    event_type: AttendanceResult["event_type"]
    session_id: string
    effective_at: string
    student_name: string | null
    student_user_id: string
  }

  return {
    ok: true,
    result: {
      event_type: row.event_type,
      session_id: row.session_id,
      effective_at: row.effective_at,
    },
    studentName: row.student_name ?? null,
  }
}

// ---------------------------------------------------------------------------
// getMyOpenSession
// Returns the caller's current open attendance session (if any), voiding it first
// when today's cutoff has passed. With no open session, also reports a session the
// system voided today. Used by the Attendance page and the dashboard QR pop-up.
// ---------------------------------------------------------------------------
export async function getMyOpenSession(): Promise<
  | {
      ok: true
      session: { sessionId: string; startedAt: string; flags: StudentFlag[]; cutoffAt: string | null } | null
      /** Today's class cutoff "HH:MM" (null without an enrollment) and the server's clock. */
      cutoff: string | null
      serverNow: string
      voidedToday: VoidedToday | null
    }
  | { ok: false; error: string }
> {
  const supabase = await createSupabaseServerClient()
  // no actor: its void_overdue_sessions call is the system's cutoff auto-void (System in the Audit Log)
  const service = createSupabaseServiceClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: "Not authenticated" }

  const enrollment = await resolveActiveStudentEnrollment(service, user.id)
  const cutoff = todayCutoff(enrollment)
  if (!enrollment) {
    return { ok: true, session: null, cutoff, serverNow: new Date().toISOString(), voidedToday: null }
  }

  const openStatusId = await lookupId("attendance_session_status", "open")

  let { data, error } = await readOpenSession(service, enrollment.enrollmentId, openStatusId)

  // Void-first (Business Rule #1): an open session past its cutoff is voided here,
  // so the page's re-check at the cutoff never waits on the per-minute cron.
  if (!error && data && cutoff && isOverdueUnder(data.started_at, cutoff)) {
    const { error: voidError } = await service.rpc("void_overdue_sessions", {
      p_enrollment_id: enrollment.enrollmentId,
    })
    if (voidError) console.error("[getMyOpenSession] void_overdue_sessions failed", voidError)
    ;({ data, error } = await readOpenSession(service, enrollment.enrollmentId, openStatusId))
  }

  if (error) {
    console.error("[getMyOpenSession] query failed", error)
    return { ok: false, error: "Could not check session status." }
  }

  const serverNow = new Date().toISOString()
  if (!data) {
    return {
      ok: true,
      session: null,
      cutoff,
      serverNow,
      voidedToday: await readVoidedToday(service, enrollment.enrollmentId, cutoff),
    }
  }

  return {
    ok: true,
    cutoff,
    serverNow,
    voidedToday: null,
    session: {
      sessionId: data.attendance_session_id,
      startedAt: data.started_at,
      // student wording only (no staff message / meta)
      flags: ((data.flag_reasons ?? []) as FlagReason[]).map(toStudentFlag),
      // the cutoff instant of the day this session started
      cutoffAt: cutoff ? cutoffInstant(data.started_at, cutoff) : null,
    },
  }
}

function readOpenSession(
  service: ReturnType<typeof createSupabaseServiceClient>,
  enrollmentId: string,
  openStatusId: string
) {
  return service
    .from("attendance_session")
    .select("attendance_session_id, started_at, flag_reasons")
    .eq("enrollment_id", enrollmentId)
    .eq("attendance_session_status_id", openStatusId)
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle()
}

// Today's latest session, if the system voided it at the cutoff. Both the cron and a
// late time-out write a 'void'/'system_auto' event; a facilitator's void doesn't.
// The cutoff comes from the void reason, because the class cutoff may have changed since.
async function readVoidedToday(
  service: ReturnType<typeof createSupabaseServiceClient>,
  enrollmentId: string,
  cutoff: string | null
): Promise<VoidedToday | null> {
  const { data, error } = await service
    .from("attendance_session")
    .select(
      `attendance_session_id, started_at, void_reason,
       status:attendance_session_status_id ( code ),
       attendance_event ( type:attendance_event_type_id ( code ), source:attendance_event_source_id ( code ) ),
       appeal ( status:appeal_status_id ( code ) )`
    )
    .eq("enrollment_id", enrollmentId)
    .gte("started_at", manilaDayStart(manilaTodayKey()))
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) {
    console.error("[readVoidedToday] query failed", error)
    return null
  }

  const row = data as unknown as {
    attendance_session_id: string
    started_at: string
    void_reason: string | null
    status: { code: string } | null
    attendance_event: { type: { code: string } | null; source: { code: string } | null }[] | null
    appeal: { status: { code: string } | null }[] | null
  } | null
  if (!row || row.status?.code !== "voided") return null
  const systemVoid = (row.attendance_event ?? []).some(
    (e) => e.type?.code === "void" && e.source?.code === "system_auto"
  )
  if (!systemVoid) return null

  const hm = cutoffHmFromVoidReason(row.void_reason) ?? cutoff
  const cutoffAt = hm ? cutoffInstant(row.started_at, hm) : null
  if (!cutoffAt) return null

  return {
    sessionId: row.attendance_session_id,
    cutoffAt,
    requestPending: (row.appeal ?? []).some(
      (a) => a.status?.code === "pending" || a.status?.code === "under_review"
    ),
  }
}

// ---------------------------------------------------------------------------
// recordStudentTimeOut
// Called by the student to close their own open session (no scan needed).
// studentGeo: the student's GPS at the moment of time-out. Required.
// ---------------------------------------------------------------------------
export async function recordStudentTimeOut(
  studentGeo: GeoInput | null
): Promise<SelfOk | SelfActionError | TimeOutVoided> {
  const supabase = await createSupabaseServerClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: "Not authenticated" }
  const service = createSupabaseServiceClient(user.id)

  const enrollment = await resolveActiveStudentEnrollment(service, user.id)
  if (!enrollment) return { ok: false, error: "No active enrollment found" }
  const enrollmentId = enrollment.enrollmentId

  const meta = await buildScannerMeta(isValidGeo(studentGeo) ? studentGeo : null)

  const { data, error } = await service.rpc("record_self_time_out", {
    p_enrollment_id: enrollmentId,
    p_actor: user.id,
    p_source_code: "self_student",
    p_meta: meta,
  })

  if (error) {
    console.error("[recordStudentTimeOut] rpc failed", error)
    if ((error.message ?? "").toLowerCase().includes("location required")) {
      return { ok: false, code: "location_required", error: LOCATION_REQUIRED.time_out }
    }
    return { ok: false, error: "Could not record time-out. You may not have an open session." }
  }

  return finishTimeOut(service, enrollmentId, data)
}

// ---------------------------------------------------------------------------
// recordLeaderTimeIn
// Called by the student leader to open their own session (no scan).
// leaderGeo: the leader's GPS at the moment of time-in. Required.
// ---------------------------------------------------------------------------
export async function recordLeaderTimeIn(
  leaderGeo: GeoInput | null
): Promise<SelfOk | SelfActionError> {
  const supabase = await createSupabaseServerClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: "Not authenticated" }
  const service = createSupabaseServiceClient(user.id)

  const leaderEnrollment = await getActiveLeaderEnrollment(supabase, user.id)
  if (!leaderEnrollment) return { ok: false, error: "No active leader enrollment found" }

  const meta = await buildScannerMeta(isValidGeo(leaderGeo) ? leaderGeo : null)

  const { data, error } = await service.rpc("record_leader_time_in", {
    p_enrollment_id: leaderEnrollment.enrollmentId,
    p_actor: user.id,
    p_meta: meta,
  })

  if (error) {
    console.error("[recordLeaderTimeIn] rpc failed", error)
    const msg = (error.message ?? "").toLowerCase()
    if (msg.includes("past daily cutoff")) {
      return { ok: false, code: "past_cutoff", error: pastCutoffMessage(error.details) }
    }
    if (msg.includes("location required")) {
      return { ok: false, code: "location_required", error: LOCATION_REQUIRED.time_in }
    }
    return { ok: false, error: "Could not record time-in. You may already have an open session." }
  }

  const result = data as AttendanceResult
  const flags = await readStudentFlags(service, result?.session_id, leaderEnrollment.enrollmentId)
  return { ok: true, result, flags }
}

// ---------------------------------------------------------------------------
// recordLeaderTimeOut
// Called by the student leader to close their own open session.
// leaderGeo: the leader's GPS at the moment of time-out. Required.
// ---------------------------------------------------------------------------
export async function recordLeaderTimeOut(
  leaderGeo: GeoInput | null
): Promise<SelfOk | SelfActionError | TimeOutVoided> {
  const supabase = await createSupabaseServerClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: "Not authenticated" }
  const service = createSupabaseServiceClient(user.id)

  const leaderEnrollment = await getActiveLeaderEnrollment(supabase, user.id)
  if (!leaderEnrollment) return { ok: false, error: "No active leader enrollment found" }

  const meta = await buildScannerMeta(isValidGeo(leaderGeo) ? leaderGeo : null)

  const { data, error } = await service.rpc("record_self_time_out", {
    p_enrollment_id: leaderEnrollment.enrollmentId,
    p_actor: user.id,
    p_source_code: "self_leader",
    p_meta: meta,
  })

  if (error) {
    console.error("[recordLeaderTimeOut] rpc failed", error)
    if ((error.message ?? "").toLowerCase().includes("location required")) {
      return { ok: false, code: "location_required", error: LOCATION_REQUIRED.time_out }
    }
    return { ok: false, error: "Could not record time-out. You may not have an open session." }
  }

  return finishTimeOut(service, leaderEnrollment.enrollmentId, data)
}
