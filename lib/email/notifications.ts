import "server-only"
import nodemailer from "nodemailer"
import { createSupabaseServiceClient } from "@/lib/supabase/service-client"
import { escapeHtml, isDevTestEmail } from "@/lib/email/email-format"
import { wantsNotification } from "@/lib/notifications/preferences"

// SMTP congiguration
const transporter = nodemailer.createTransport({
  host: "smtp.gmail.com",
  port: 465,
  secure: true, // true for 465, false for other ports
  auth: {
    user: process.env.EMAIL_USER,
    pass: process.env.EMAIL_APP_PASSWORD,
  },
})

const senderString = `"NSTP System" <${process.env.EMAIL_USER}>`

/**
 * email fetcher with error logging
 */
async function getUserEmail(userId: string): Promise<string | null> {
  try {
    const service = createSupabaseServiceClient()
    const { data, error } = await service.auth.admin.getUserById(userId)

    if (error) {
      console.error(`[Email Service] No sign-in account for ${userId}: ${error.message}`)
      return null
    }
    if (!data.user?.email) {
      console.error(`[Email Service] User ${userId} has no email on file.`)
      return null
    }
    return data.user.email
  } catch (err: any) {
    console.error(`[Email Service] Exception fetching email:`, err.message)
    return null
  }
}

/** False for the fake dev accounts (isDevTestEmail); everyone else gets mail. */
function isDeliverable(email: string): boolean {
  if (isDevTestEmail(email)) {
    console.log(`[Email Service] Skipped dev test account: ${email}`)
    return false
  }
  return true
}

/**
 * 4. Centralized mail sender
 */
async function sendMailSafe(to: string, subject: string, html: string) {
  if (!isDeliverable(to)) return

  try {
    const info = await transporter.sendMail({
      from: senderString,
      to,
      subject,
      html,
    })
    console.log(
      `[Email Service] Sent "${subject}" to ${to} (MessageID: ${info.messageId})`
    )
  } catch (error: any) {
    console.error(
      `[Email Service] Nodemailer failed to send to ${to}:`,
      error.message
    )
  }
}

// ---------------------------------------------------------------------------
// Notification Triggers
// ---------------------------------------------------------------------------

export async function notifyAdviserOnAppeal(appealId: string) {
  const service = createSupabaseServiceClient()

  const { data: appeal } = await service
    .from("appeal")
    .select(
      `
      title,
      enrollment!inner (
        app_user!inner (full_name),
        section!inner (adviser_user_id)
      )
    `
    )
    .eq("appeal_id", appealId)
    .single()

  if (!appeal) return

  const studentName = (appeal.enrollment as any).app_user.full_name
  const adviserId = (appeal.enrollment as any).section.adviser_user_id

  if (!(await wantsNotification(adviserId, "email"))) return

  const adviserEmail = await getUserEmail(adviserId)
  if (!adviserEmail) return

  await sendMailSafe(
    adviserEmail,
    `New request from ${studentName}`,
    `
      <h3>New Request</h3>
      <p><strong>Student:</strong> ${escapeHtml(studentName)}</p>
      <p><strong>Request:</strong> ${escapeHtml(appeal.title)}</p>
      <p>Please log in to the NSTP portal to review it.</p>
    `
  )
}

export async function notifyStudentOnAppealResolved(
  appealId: string,
  status: string
) {
  const service = createSupabaseServiceClient()

  const { data: appeal } = await service
    .from("appeal")
    .select("title, requester_user_id")
    .eq("appeal_id", appealId)
    .single()

  if (!appeal) return

  if (!(await wantsNotification(appeal.requester_user_id, "email"))) return

  const studentEmail = await getUserEmail(appeal.requester_user_id)
  if (!studentEmail) return

  await sendMailSafe(
    studentEmail,
    `Update on your request: ${appeal.title}`,
    `
      <h3>Request Status Updated</h3>
      <p>Your request titled "<strong>${escapeHtml(appeal.title)}</strong>" has been <strong>${escapeHtml(status.toUpperCase())}</strong> by your facilitator.</p>
      <p>Open Requests in the NSTP portal to see your facilitator's note.</p>
    `
  )
}

export async function notifyAdviserOnSubmission(submissionId: string) {
  const service = createSupabaseServiceClient()

  const { data: sub } = await service
    .from("form_submission")
    .select(
      `
      form_requirement!inner (title),
      enrollment!inner (
        app_user!inner (full_name),
        section!inner (adviser_user_id)
      )
    `
    )
    .eq("form_submission_id", submissionId)
    .single()

  if (!sub) return

  const formTitle = (sub.form_requirement as any).title
  const studentName = (sub.enrollment as any).app_user.full_name
  const adviserId = (sub.enrollment as any).section.adviser_user_id

  if (!(await wantsNotification(adviserId, "email"))) return

  const adviserEmail = await getUserEmail(adviserId)
  if (!adviserEmail) return

  await sendMailSafe(
    adviserEmail,
    `New Document Submission: ${formTitle}`,
    `
      <h3>New Form Submission</h3>
      <p><strong>Student:</strong> ${escapeHtml(studentName)}</p>
      <p><strong>Document:</strong> ${escapeHtml(formTitle)}</p>
      <p>Log in to your facilitator dashboard to review this submission.</p>
    `
  )
}

export async function notifyStudentOnSubmissionReviewed(
  submissionId: string,
  status: string
) {
  const service = createSupabaseServiceClient()

  const { data: sub } = await service
    .from("form_submission")
    .select(
      `
      form_requirement!inner (title),
      enrollment!inner (student_user_id)
    `
    )
    .eq("form_submission_id", submissionId)
    .single()

  if (!sub) return

  const formTitle = (sub.form_requirement as any).title
  const studentId = (sub.enrollment as any).student_user_id

  if (!(await wantsNotification(studentId, "email"))) return

  const studentEmail = await getUserEmail(studentId)
  if (!studentEmail) return

  await sendMailSafe(
    studentEmail,
    `Document Review: ${formTitle}`,
    `
      <h3>Document Reviewed</h3>
      <p>Your submission for "<strong>${escapeHtml(formTitle)}</strong>" has been marked as <strong>${escapeHtml(status.toUpperCase())}</strong>.</p>
      <p>Please check your student dashboard for any comments from your facilitator.</p>
    `
  )
}

export async function notifyAdviserOnAppealCanceled(appealId: string) {
  try {
    const service = createSupabaseServiceClient()

    const { data: appeal, error } = await service
      .from("appeal")
      .select(
        `
        title,
        enrollment!inner (
          app_user!inner (full_name),
          section!inner (adviser_user_id)
        )
        `
      )
      .eq("appeal_id", appealId)
      .single()

    if (error || !appeal) return
    const studentName = (appeal.enrollment as any).app_user.full_name
    const adviserId = (appeal.enrollment as any).section.adviser_user_id

    if (!(await wantsNotification(adviserId, "email"))) return

    const adviserEmail = await getUserEmail(adviserId)
    if (!adviserEmail) return

    await sendMailSafe(
      adviserEmail,
      `Withdrawn request: ${appeal.title} (${studentName})`,
      `
        <h3>Request Withdrawn</h3>
        <p>This is to inform you that <strong>${escapeHtml(studentName)}</strong> has withdrawn their submitted request titled "<strong>${escapeHtml(appeal.title)}</strong>".</p>
        <p>The record has been updated automatically and removed from your active review queue. No action is required on your part.</p>
      `
    )
  } catch (err) {
    console.error(
      `[Email Service] Exception triggering withdrawal notification:`,
      err
    )
  }
}
