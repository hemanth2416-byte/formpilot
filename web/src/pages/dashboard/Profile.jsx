import { useEffect, useState } from 'react'
import { Save } from 'lucide-react'
import { fetchProfile, saveProfile } from '../../api/dashboard'
import { buildProfilePatchPayload, createProfileDraft } from '../../utils/dashboard'
import { ErrorPanel, LoadingPanel, PageHeader, Panel, StatusPill } from '../../components/dashboard/ui'

function Field({ label, children }) {
  return (
    <label>
      <span className="fp-label">{label}</span>
      {children}
    </label>
  )
}

export default function Profile() {
  const [data, setData] = useState(null)
  const [draft, setDraft] = useState(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function loadProfile() {
    try {
      setLoading(true)
      setError('')
      const next = await fetchProfile()
      setData(next)
      setDraft(createProfileDraft(next.profile))
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Could not load profile.')
    } finally {
      setLoading(false)
    }
  }

  async function handleSubmit(event) {
    event.preventDefault()
    try {
      setSaving(true)
      setError('')
      setNotice('')
      const patch = buildProfilePatchPayload(draft, data?.profile || {})
      if (Object.keys(patch).length === 0) {
        setNotice('No profile changes to save.')
        return
      }
      const next = await saveProfile(patch)
      setData(next)
      setDraft(createProfileDraft(next.profile))
      setNotice(next.connections?.extension ? 'Profile saved and pushed to the extension.' : 'Profile saved on the server. It will sync when the extension reconnects.')
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Could not save profile.')
    } finally {
      setSaving(false)
    }
  }

  function updateField(key, value) {
    setDraft((current) => ({
      ...current,
      [key]: value
    }))
  }

  useEffect(() => {
    loadProfile()
  }, [])

  if (loading || !draft) {
    return <LoadingPanel label="Loading profile..." />
  }

  if (error && !data) {
    return <ErrorPanel message={error} onRetry={loadProfile} />
  }

  const strength = data?.strength || { score: 0, missing: [], partial: [] }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Identity"
        title="Profile"
        description="This is the core profile the extension and Telegram bot use when they resolve application fields."
        action={
          <StatusPill tone={data?.connections?.extension ? 'success' : 'warning'}>
            {data?.connections?.extension ? 'Extension sync live' : 'Sync queued on server'}
          </StatusPill>
        }
      />

      {error ? <ErrorPanel message={error} onRetry={loadProfile} /> : null}

      <div className="grid gap-6 xl:grid-cols-[1.2fr_0.8fr]">
        <Panel className="p-6">
          <form className="space-y-6" onSubmit={handleSubmit}>
            <div className="grid gap-4 md:grid-cols-2">
              <Field label="First name">
                <input className="fp-input" value={draft.firstName} onChange={(event) => updateField('firstName', event.target.value)} />
              </Field>
              <Field label="Last name">
                <input className="fp-input" value={draft.lastName} onChange={(event) => updateField('lastName', event.target.value)} />
              </Field>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Email">
                <input className="fp-input" type="email" value={draft.email} onChange={(event) => updateField('email', event.target.value)} />
              </Field>
              <Field label="Phone">
                <input className="fp-input" value={draft.phone} onChange={(event) => updateField('phone', event.target.value)} />
              </Field>
            </div>

            <div className="grid gap-4 md:grid-cols-3">
              <Field label="City">
                <input className="fp-input" value={draft.locationCity} onChange={(event) => updateField('locationCity', event.target.value)} />
              </Field>
              <Field label="State">
                <input className="fp-input" value={draft.locationState} onChange={(event) => updateField('locationState', event.target.value)} />
              </Field>
              <Field label="Country">
                <input className="fp-input" value={draft.country} onChange={(event) => updateField('country', event.target.value)} />
              </Field>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <Field label="Current title">
                <input className="fp-input" value={draft.currentTitle} onChange={(event) => updateField('currentTitle', event.target.value)} />
              </Field>
              <Field label="Current company">
                <input className="fp-input" value={draft.currentCompany} onChange={(event) => updateField('currentCompany', event.target.value)} />
              </Field>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <Field label="LinkedIn URL">
                <input className="fp-input" value={draft.linkedin} onChange={(event) => updateField('linkedin', event.target.value)} />
              </Field>
              <Field label="Website or portfolio">
                <input className="fp-input" value={draft.website} onChange={(event) => updateField('website', event.target.value)} />
              </Field>
            </div>

            <div className="grid gap-4 md:grid-cols-3">
              <Field label="Work authorization">
                <input className="fp-input" value={draft.workAuthUS} onChange={(event) => updateField('workAuthUS', event.target.value)} placeholder="yes / no" />
              </Field>
              <Field label="Desired salary">
                <input className="fp-input" value={draft.desiredSalary} onChange={(event) => updateField('desiredSalary', event.target.value)} placeholder="120000" />
              </Field>
              <Field label="Start date">
                <input className="fp-input" value={draft.availableStartDate} onChange={(event) => updateField('availableStartDate', event.target.value)} placeholder="2 weeks" />
              </Field>
            </div>

            <Field label="Work mode preference">
              <input className="fp-input" value={draft.workModePreference} onChange={(event) => updateField('workModePreference', event.target.value)} placeholder="remote / hybrid / onsite" />
            </Field>

            <Field label="Skills">
              <input
                className="fp-input"
                value={draft.skillsText}
                onChange={(event) => updateField('skillsText', event.target.value)}
                placeholder="React, Node.js, Workday, Product design"
              />
            </Field>

            <Field label="Experience entries">
              <textarea
                className="fp-textarea min-h-[150px]"
                value={draft.experienceText}
                onChange={(event) => updateField('experienceText', event.target.value)}
                placeholder="One entry per line"
              />
            </Field>

            <Field label="Education entries">
              <textarea
                className="fp-textarea min-h-[120px]"
                value={draft.educationText}
                onChange={(event) => updateField('educationText', event.target.value)}
                placeholder="One entry per line"
              />
            </Field>

            <Field label="Professional summary">
              <textarea
                className="fp-textarea min-h-[140px]"
                value={draft.summary}
                onChange={(event) => updateField('summary', event.target.value)}
                placeholder="Short summary used for cover letters and profile answers"
              />
            </Field>

            <div className="flex flex-col gap-3 border-t border-white/8 pt-4 md:flex-row md:items-center md:justify-between">
              <p className="text-sm text-white/50">{notice || 'Save here to keep the dashboard and extension aligned.'}</p>
              <button type="submit" className="fp-button fp-button-primary" disabled={saving}>
                <Save size={16} />
                {saving ? 'Saving profile...' : 'Save profile'}
              </button>
            </div>
          </form>
        </Panel>

        <Panel className="p-6">
          <p className="fp-eyebrow mb-3">Readiness</p>
          <h2 className="text-xl font-semibold text-white">Profile coverage</h2>
          <p className="mt-2 text-sm text-white/58">
            These signals come from the same strength model used in Telegram.
          </p>

          <div className="mt-6 h-3 overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full bg-gradient-to-r from-amber-300 via-amber-400 to-purple-400"
              style={{ width: `${Math.max(strength.score || 0, 8)}%` }}
            />
          </div>

          <div className="mt-4 flex items-center justify-between">
            <p className="text-sm text-white/55">Overall strength</p>
            <StatusPill tone={strength.score >= 70 ? 'success' : 'warning'}>{strength.score}%</StatusPill>
          </div>

          <div className="mt-8">
            <p className="text-xs uppercase tracking-[0.22em] text-white/35">Missing core fields</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {(strength.missing || []).length > 0 ? (
                strength.missing.map((field) => (
                  <StatusPill key={field} tone="danger">
                    {field}
                  </StatusPill>
                ))
              ) : (
                <StatusPill tone="success">No core gaps</StatusPill>
              )}
            </div>
          </div>

          <div className="mt-8">
            <p className="text-xs uppercase tracking-[0.22em] text-white/35">Partial coverage</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {(strength.partial || []).length > 0 ? (
                strength.partial.map((field) => (
                  <StatusPill key={field} tone="default">
                    {field}
                  </StatusPill>
                ))
              ) : (
                <StatusPill tone="success">No partial warnings</StatusPill>
              )}
            </div>
          </div>
        </Panel>
      </div>
    </div>
  )
}
