"use client"

// Profile & Settings → Class settings (Concern 2 Step 3). Loads its own data,
// like the notification rows below it.

import { useEffect, useRef, useState } from "react"
import { NstpModal } from "@/components/shared/Modal"
import { CutoffVoidWarning } from "@/components/shared/CutoffVoidWarning"
import { getMyClassSettings, saveDailyCutoff, type ClassSettings } from "@/lib/facilitator/class-settings-actions"
import { previewCutoffChange } from "@/lib/attendance/cutoff-actions"
import { cutoffSavedMessage, type TimedInStudent } from "@/lib/attendance/cutoff-preview"
import { formatSectionCutoffDisplay, isValidCutoff } from "@/lib/shared/cutoff-time"

const STYLES = `
  .cs-card { background: var(--white); border-radius: 12px; border: 1px solid var(--border); overflow: hidden; }
  .cs-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 18px; border-bottom: 0.5px solid var(--border); }
  .cs-head-label { font-size: 12px; font-weight: 600; color: var(--muted); letter-spacing: 0.4px; text-transform: uppercase; flex-shrink: 0; }
  .cs-head-class { font-size: 12.5px; font-weight: 600; color: var(--text); min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .cs-row { display: flex; align-items: flex-start; gap: 12px; padding: 14px 18px; }
  .cs-row + .cs-row { border-top: 0.5px solid var(--border); }
  .cs-icon { width: 34px; height: 34px; border-radius: 8px; background: #F3F4F6; display: flex; align-items: center; justify-content: center; flex-shrink: 0; }
  .cs-title { font-size: 14px; font-weight: 600; margin: 0; }
  .cs-sub { font-size: 12.5px; color: var(--muted); margin: 2px 0 0; }
  .cs-value { font-size: 14px; font-weight: 700; color: var(--text); white-space: nowrap; }
  .cs-input { width: 150px; border: 1.5px solid var(--border); border-radius: 8px; padding: 7px 10px; font-size: 13px; font-family: var(--font); color: var(--text); outline: none; transition: border-color 0.13s; }
  .cs-input:focus { border-color: var(--green); }
  .cs-btn { padding: 7px 14px; border-radius: 8px; border: 1.5px solid var(--border); background: var(--white); font-size: 13px; font-weight: 600; font-family: var(--font); color: var(--text); cursor: pointer; }
  .cs-btn:hover:not(:disabled) { background: #F9FAFB; }
  .cs-btn-primary { border-color: var(--green); background: var(--green); color: #fff; }
  .cs-btn-primary:hover:not(:disabled) { background: var(--green); opacity: 0.9; }
  .cs-btn:disabled { opacity: 0.4; cursor: not-allowed; }
  .cs-error { margin-top: 8px; font-size: 12.5px; color: #991B1B; background: #FEE2E2; border-radius: 8px; padding: 8px 12px; }
  .cs-success { margin-top: 8px; font-size: 12.5px; color: #166534; background: #F0FDF4; border: 1px solid #86EFAC; border-radius: 8px; padding: 8px 12px; }
`

type Phase = "view" | "edit" | "checking" | "confirm" | "saving"

export default function ClassSettingsCard() {
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [settings, setSettings] = useState<ClassSettings | null>(null)
  const [phase, setPhase] = useState<Phase>("view")
  const [draft, setDraft] = useState("")
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)
  const [toVoid, setToVoid] = useState<TimedInStudent[]>([])
  const timedInNowRef = useRef(0)

  useEffect(() => {
    let cancelled = false
    getMyClassSettings().then((res) => {
      if (cancelled) return
      if (res.ok) setSettings(res.data)
      else setLoadError(res.error)
      setLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!success) return
    const t = setTimeout(() => setSuccess(null), 6000)
    return () => clearTimeout(t)
  }, [success])

  const busy = phase === "checking" || phase === "saving"
  const canSave = !!settings && isValidCutoff(draft) && draft !== settings.dailyCutoffTime && !busy

  function startEdit() {
    if (!settings) return
    setDraft(settings.dailyCutoffTime)
    setError(null)
    setSuccess(null)
    setPhase("edit")
  }

  function cancelEdit() {
    if (busy) return
    setPhase("view")
    setError(null)
  }

  async function handleSave() {
    if (!settings || !canSave) return
    setError(null)
    setPhase("checking")
    const preview = await previewCutoffChange(settings.sectionId, draft)
    if (!preview.ok) {
      setError(preview.error)
      setPhase("edit")
      return
    }
    timedInNowRef.current = preview.data.timedInNow
    if (preview.data.wouldBeVoided.length > 0) {
      setToVoid(preview.data.wouldBeVoided)
      setPhase("confirm")
      return
    }
    await commit()
  }

  async function commit() {
    if (!settings) return
    setPhase("saving")
    const res = await saveDailyCutoff(settings.sectionId, draft)
    if (!res.ok) {
      setError(res.error)
      setPhase("edit")
      return
    }
    setSettings({ ...settings, dailyCutoffTime: res.cutoff })
    setSuccess(cutoffSavedMessage(res.cutoff, res.voided, Math.max(0, timedInNowRef.current - res.voided)))
    setToVoid([])
    setPhase("view")
  }

  return (
    <>
      <style>{STYLES}</style>
      <section className="cs-card" aria-labelledby="cs-title">
        <div className="cs-head">
          <span id="cs-title" className="cs-head-label">Class settings</span>
          {settings && <span className="cs-head-class" title={settings.label}>{settings.label}</span>}
        </div>

        {loading ? (
          <div className="cs-row">
            <p className="cs-sub" style={{ margin: 0 }}>Loading class settings…</p>
          </div>
        ) : loadError ? (
          <div className="cs-row">
            <p className="cs-sub" style={{ margin: 0, color: "#991B1B" }}>{loadError}</p>
          </div>
        ) : !settings ? (
          <div className="cs-row">
            <div className="cs-icon"><i className="ti ti-school" style={{ fontSize: 18, color: "var(--muted)" }} /></div>
            <div style={{ flex: 1, minWidth: 0 }}>
              <p className="cs-title">No active class</p>
              <p className="cs-sub">You don't have a class this term. Its settings appear here once the NSTP office assigns one.</p>
            </div>
          </div>
        ) : (
          <>
            <div className="cs-row">
              <div className="cs-icon"><i className="ti ti-clock" style={{ fontSize: 18, color: "var(--muted)" }} /></div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <p className="cs-title">Daily cutoff</p>
                <p className="cs-sub">Students must time out before this time each day, or their session is voided.</p>
                {phase !== "view" && (
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
                    <input
                      type="time"
                      className="cs-input"
                      aria-label="Daily cutoff"
                      autoFocus
                      value={draft}
                      disabled={busy}
                      onChange={(e) => {
                        setDraft(e.target.value)
                        setError(null)
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") handleSave()
                        if (e.key === "Escape") cancelEdit()
                      }}
                    />
                    <button type="button" className="cs-btn" onClick={cancelEdit} disabled={busy}>Cancel</button>
                    <button type="button" className="cs-btn cs-btn-primary" onClick={handleSave} disabled={!canSave}>
                      {phase === "checking" ? "Checking…" : phase === "saving" ? "Saving…" : "Save"}
                    </button>
                  </div>
                )}
                {error && <div className="cs-error" role="alert">{error}</div>}
                {success && <div className="cs-success" role="status">{success}</div>}
              </div>
              {phase === "view" && (
                <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
                  <span className="cs-value">{formatSectionCutoffDisplay(settings.dailyCutoffTime)}</span>
                  <button type="button" className="cs-btn" onClick={startEdit}>Edit</button>
                </div>
              )}
            </div>
            <div className="cs-row">
              <div className="cs-icon"><i className="ti ti-hourglass" style={{ fontSize: 18, color: "var(--muted)" }} /></div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <p className="cs-title">Required hours</p>
                <p className="cs-sub">Set by the NSTP office.</p>
              </div>
              <span className="cs-value">{settings.requiredHourTotal} hours</span>
            </div>
          </>
        )}
      </section>

      <NstpModal
        open={phase === "confirm"}
        onClose={() => setPhase("edit")}
        title="Change the daily cutoff?"
        size="md"
        actions={[
          { label: "Cancel", variant: "secondary", onClick: () => setPhase("edit") },
          { label: `Change and void (${toVoid.length})`, variant: "danger", onClick: commit },
        ]}
      >
        <CutoffVoidWarning students={toVoid} newCutoffHm={draft} />
      </NstpModal>
    </>
  )
}
