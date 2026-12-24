"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { AgencyShell } from "@/components/agency-layout"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { createClient } from "@/lib/supabase/client"
import { sayError } from "@/lib/say-error"

export default function AgencyUserProfilePage() {
  const router = useRouter()
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [saveSuccess, setSaveSuccess] = useState(false)
  const [passwordSaving, setPasswordSaving] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)
  const [userId, setUserId] = useState("")
  const [email, setEmail] = useState("")
  const [fullName, setFullName] = useState("")
  const [displayName, setDisplayName] = useState("")
  const [initialFullName, setInitialFullName] = useState("")
  const [initialDisplayName, setInitialDisplayName] = useState("")
  const [personalLinkedin, setPersonalLinkedin] = useState("")
  // 086. A per-user job title. Identity, never authority - it gates nothing and must not
  // start. titleAvailable is false until migration 086 adds profiles.title, and the field
  // is hidden rather than shown as a control that silently discards what is typed into it.
  const [title, setTitle] = useState("")
  const [initialTitle, setInitialTitle] = useState("")
  const [titleAvailable, setTitleAvailable] = useState(true)
  const [initialPersonalLinkedin, setInitialPersonalLinkedin] = useState("")
  const [currentPassword, setCurrentPassword] = useState("")
  const [newPassword, setNewPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [notificationPrefs, setNotificationPrefs] = useState({
    newBidReceived: true,
    partnerInvitationAccepted: true,
    projectUpdate: true,
    platformAnnouncements: true,
  })

  useEffect(() => {
    const load = async () => {
      const supabase = createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (!user) {
        router.push("/auth/login?redirect=%2Fagency%2Fsettings%2Fuser")
        return
      }
      const { data: profile } = await supabase
        .from("profiles")
        .select("id, role, full_name, display_name, personal_linkedin_url, notification_preferences")
        .eq("id", user.id)
        .maybeSingle()
      setUserId(user.id)
      setEmail(user.email || "")
      setFullName(profile?.full_name || (user.user_metadata?.full_name as string) || "")
      setDisplayName((profile as any)?.display_name || profile?.full_name || (user.user_metadata?.full_name as string) || "")
      setInitialFullName(profile?.full_name || (user.user_metadata?.full_name as string) || "")
      setInitialDisplayName((profile as any)?.display_name || profile?.full_name || (user.user_metadata?.full_name as string) || "")
      setPersonalLinkedin((profile as any)?.personal_linkedin_url || "")
      // 086 GUARD, AND WHY IT IS A SEPARATE QUERY. `title` cannot be added to the select
      // above: PostgREST fails the WHOLE statement with 42703 for one unknown column, so
      // naming it there would blank this entire page until the migration is applied. Asked
      // for on its own instead, where a 42703 costs only the title.
      const titleRead = await supabase.from("profiles").select("title").eq("id", user.id).maybeSingle()
      if (titleRead.error?.code === "42703") {
        setTitleAvailable(false)
      } else {
        const loadedTitle = ((titleRead.data as { title?: string | null } | null)?.title || "").trim()
        setTitle(loadedTitle)
        setInitialTitle(loadedTitle)
      }
      setInitialPersonalLinkedin((profile as any)?.personal_linkedin_url || "")
      const storedPrefs = localStorage.getItem(`notification-prefs-${user.id}`)
      const dbPrefs = (profile as any)?.notification_preferences
      if (dbPrefs && typeof dbPrefs === "object") {
        setNotificationPrefs((prev) => ({ ...prev, ...dbPrefs }))
      } else if (storedPrefs) {
        setNotificationPrefs((prev) => ({ ...prev, ...JSON.parse(storedPrefs) }))
      }
      setLoading(false)
    }
    load()
  }, [router])

  const saveAccountInformation = async () => {
    setSaving(true)
    setErrorMessage(null)
    setMessage(null)
    const supabase = createClient()
    const payload = {
      full_name: fullName,
      display_name: displayName,
      notification_preferences: notificationPrefs,
      updated_at: new Date().toISOString(),
    }
    const { error: profileErr } = await supabase.from("profiles").update(payload as any).eq("id", userId)
    if (profileErr) {
      const { error: fallbackErr } = await supabase
        .from("profiles")
        .update({ full_name: fullName, updated_at: new Date().toISOString() })
        .eq("id", userId)
      if (fallbackErr) {
        setErrorMessage(fallbackErr.message)
        setSaving(false)
        return
      }
    }
    localStorage.setItem(`notification-prefs-${userId}`, JSON.stringify(notificationPrefs))
    setMessage("Account information and notification preferences saved.")
    setSaving(false)
  }

  const savePassword = async () => {
    setPasswordSaving(true)
    setErrorMessage(null)
    setMessage(null)
    if (!currentPassword || !newPassword || !confirmPassword) {
      setErrorMessage("Please complete all password fields.")
      setPasswordSaving(false)
      return
    }
    if (newPassword.length < 8) {
      setErrorMessage("New password must be at least 8 characters.")
      setPasswordSaving(false)
      return
    }
    if (newPassword !== confirmPassword) {
      setErrorMessage("New password and confirmation must match.")
      setPasswordSaving(false)
      return
    }
    const supabase = createClient()
    const { error: authErr } = await supabase.auth.signInWithPassword({ email, password: currentPassword })
    if (authErr) {
      setErrorMessage("Current password is incorrect.")
      setPasswordSaving(false)
      return
    }
    const { error: passErr } = await supabase.auth.updateUser({ password: newPassword })
    if (passErr) {
      setErrorMessage(passErr.message)
      setPasswordSaving(false)
      return
    }
    setMessage("Password updated successfully.")
    setCurrentPassword("")
    setPasswordSaving(false)
    setNewPassword("")
    setConfirmPassword("")
  }

  const saveProfileSettings = async () => {
    setSaving(true)
    setSaveSuccess(false)
    setErrorMessage(null)
    setMessage(null)
    try {
      const response = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          full_name: fullName.trim(),
          display_name: displayName.trim(),
          personal_linkedin_url: personalLinkedin.trim() || null,
          ...(titleAvailable ? { title: title.trim() || null } : {}),
        }),
      })
      const payload = await response.json().catch(() => ({}))
      if (!response.ok) {
        throw new Error(payload?.error || "Failed to update settings.")
      }
      const nextProfile = payload?.profile
      const nextFullName = String(nextProfile?.full_name || fullName).trim()
      const nextDisplayName = String(nextProfile?.display_name || displayName).trim()
      setFullName(nextFullName)
      setDisplayName(nextDisplayName)
      setInitialFullName(nextFullName)
      setInitialDisplayName(nextDisplayName)
      // The route reports titleUnavailable when it had to retry without the column rather
      // than reporting a success that discarded the value. Told, not hidden.
      if (payload?.titleUnavailable === true) {
        setTitleAvailable(false)
      } else if (titleAvailable) {
        const nextTitle = String(nextProfile?.title ?? title).trim()
        setTitle(nextTitle)
        setInitialTitle(nextTitle)
      }
      if (typeof window !== "undefined" && (window as any).__ligamentRefreshAvatar) {
        ;(window as any).__ligamentRefreshAvatar()
      }
      setSaveSuccess(true)
      setTimeout(() => setSaveSuccess(false), 3000)
    } catch (error) {
      setErrorMessage(sayError(error, "Failed to update settings."))
    } finally {
      setSaving(false)
    }
  }

  const hasSettingsChanges =
    fullName.trim() !== initialFullName.trim() ||
    displayName.trim() !== initialDisplayName.trim() ||
    personalLinkedin.trim() !== initialPersonalLinkedin.trim() ||
    (titleAvailable && title.trim() !== initialTitle.trim())

  if (loading) {
    return (
      <AgencyShell>
        <div className="p-8 text-foreground-muted">Loading user profile...</div>
      </AgencyShell>
    )
  }

  return (
    <AgencyShell>
      <div className="p-8 max-w-3xl space-y-6">
        <div>
          <h1 className="font-display font-bold text-3xl text-foreground">User Profile</h1>
          <p className="text-foreground-muted mt-1">Manage your personal account information.</p>
        </div>

        <div className="bg-white/5 border border-border/40 rounded-xl p-6 space-y-4">
          <h2 className="font-display font-bold text-lg text-foreground">Account information</h2>
          <div>
            <label className="font-mono text-2xs uppercase text-foreground-muted block mb-2">Full Name</label>
            <Input value={fullName} onChange={(e) => setFullName(e.target.value)} className="bg-white/5 border-border text-foreground" />
          </div>
          <div>
            <label className="font-mono text-2xs uppercase text-foreground-muted block mb-2">Display Name</label>
            <Input
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              className="bg-white/5 border-border text-foreground"
            />
          </div>
          {titleAvailable && (
            <div>
              <label className="font-mono text-2xs uppercase text-foreground-muted block mb-2">Job Title <span className="text-foreground-muted">(optional)</span></label>
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Senior Producer"
                className="bg-white/5 border-border text-foreground"
              />
              <p className="mt-1 text-xs text-foreground-muted">Shown next to your name on your team roster. It does not change what you can do.</p>
            </div>
          )}
          <div>
            <label className="font-mono text-2xs uppercase text-foreground-muted block mb-2">Email</label>
            <Input value={email} readOnly className="bg-white/10 border-border/50 text-foreground/60 cursor-not-allowed" />
            <p className="mt-1 text-xs text-foreground-muted">Read-only, email changes are managed through account auth.</p>
          </div>
          <div>
            <label className="font-mono text-2xs uppercase text-foreground-muted block mb-2">Personal LinkedIn URL <span className="text-foreground-muted">(optional)</span></label>
            <Input
              type="url"
              value={personalLinkedin}
              onChange={(e) => setPersonalLinkedin(e.target.value)}
              placeholder="https://linkedin.com/in/your-name"
              className="bg-white/5 border-border text-foreground"
            />
          </div>
          <div className="flex flex-col items-end">
            <Button
              onClick={saveProfileSettings}
              disabled={saving || !hasSettingsChanges}
              className="bg-accent text-accent-foreground hover:bg-accent/90"
            >
              {saving ? "Saving..." : "Save Changes"}
            </Button>
            {saveSuccess && (
              <p className="text-sm mt-2 text-accent">
                Settings saved
              </p>
            )}
          </div>
        </div>

        <div className="bg-white/5 border border-border/40 rounded-xl p-6 space-y-4">
          <h2 className="font-display font-bold text-lg text-foreground">Password & security</h2>
          <div>
            <label className="font-mono text-2xs uppercase text-foreground-muted block mb-2">Current Password</label>
            <Input
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              className="bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
            />
          </div>
          <div>
            <label className="font-mono text-2xs uppercase text-foreground-muted block mb-2">New Password</label>
            <Input
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="Minimum 8 characters"
              className="bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
            />
          </div>
          <div>
            <label className="font-mono text-2xs uppercase text-foreground-muted block mb-2">Confirm New Password</label>
            <Input
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Re-enter new password"
              className="bg-white/5 border-border text-foreground placeholder:text-foreground-muted/50"
            />
          </div>
          <div className="flex justify-end">
            <Button
              onClick={savePassword}
              disabled={passwordSaving}
              className="bg-accent text-accent-foreground hover:bg-accent/90"
            >
              {passwordSaving ? "Updating..." : "Update Password"}
            </Button>
          </div>
        </div>

        <div className="bg-white/5 border border-border/40 rounded-xl p-6 space-y-4">
          <h2 className="font-display font-bold text-lg text-foreground">Notification preferences</h2>
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm text-foreground">Email me when a new bid is received</span>
              <Switch
                checked={notificationPrefs.newBidReceived}
                onCheckedChange={(checked) => setNotificationPrefs((prev) => ({ ...prev, newBidReceived: checked }))}
              />
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-foreground">Email me when a vendor invitation is accepted</span>
              <Switch
                checked={notificationPrefs.partnerInvitationAccepted}
                onCheckedChange={(checked) =>
                  setNotificationPrefs((prev) => ({ ...prev, partnerInvitationAccepted: checked }))
                }
              />
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-foreground">Email me on project updates</span>
              <Switch
                checked={notificationPrefs.projectUpdate}
                onCheckedChange={(checked) => setNotificationPrefs((prev) => ({ ...prev, projectUpdate: checked }))}
              />
            </div>
            <div className="flex items-center justify-between">
              <span className="text-sm text-foreground">Email me platform announcements</span>
              <Switch
                checked={notificationPrefs.platformAnnouncements}
                onCheckedChange={(checked) =>
                  setNotificationPrefs((prev) => ({ ...prev, platformAnnouncements: checked }))
                }
              />
            </div>
          </div>
          <div className="flex justify-end">
            <Button onClick={saveAccountInformation} disabled={saving} className="bg-accent text-accent-foreground hover:bg-accent/90">
              {saving ? "Saving..." : "Save Preferences"}
            </Button>
          </div>
        </div>

        <div className="bg-white/5 border border-red-300/30 rounded-xl p-6 space-y-4">
          <h2 className="font-display font-bold text-lg text-foreground">Danger zone</h2>
          <p className="text-sm text-foreground-muted">Account deletion is handled manually by support for security purposes.</p>
          <Button disabled variant="destructive-outline" title="Contact support to delete your account">
            Delete account
          </Button>
        </div>

        {message && <p className="text-sm text-success">{message}</p>}
        {errorMessage && <p className="text-sm text-red-600">{errorMessage}</p>}
      </div>
    </AgencyShell>
  )
}
