import { useEffect, useState } from 'react'
import { ExternalLink, RefreshCw } from 'lucide-react'
import { fetchSettings } from '../../api/dashboard'
import { formatDateTime } from '../../utils/dashboard'
import { ErrorPanel, LoadingPanel, PageHeader, Panel, StatusPill } from '../../components/dashboard/ui'

function SettingRow({ label, value, tone = 'default', note, action = null }) {
  return (
    <div className="rounded-3xl border border-white/8 bg-black/10 p-4">
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div>
          <p className="text-sm font-medium text-white">{label}</p>
          <p className="mt-1 text-sm text-white/50">{note}</p>
        </div>
        <div className="flex items-center gap-3">
          {value ? <StatusPill tone={tone}>{value}</StatusPill> : null}
          {action}
        </div>
      </div>
    </div>
  )
}

export default function Settings() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  async function loadSettings() {
    try {
      setLoading(true)
      setError('')
      const next = await fetchSettings()
      setData(next)
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Could not load settings.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadSettings()
  }, [])

  if (loading) {
    return <LoadingPanel label="Loading settings..." />
  }

  if (error) {
    return <ErrorPanel message={error} onRetry={loadSettings} />
  }

  const connections = data?.connections || {}
  const sync = data?.sync || {}

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Connections"
        title="Settings"
        description="This page shows the surfaces and integrations the product currently depends on, plus the most recent server-side sync timestamps."
        action={
          <button type="button" className="fp-button fp-button-secondary" onClick={loadSettings}>
            <RefreshCw size={16} />
            Refresh status
          </button>
        }
      />

      <div className="grid gap-6 xl:grid-cols-[1fr_1fr]">
        <Panel className="p-6">
          <p className="fp-eyebrow mb-3">Integrations</p>
          <h2 className="text-xl font-semibold text-white">Surface status</h2>
          <div className="mt-6 space-y-3">
            <SettingRow label="Dashboard" value={connections.dashboard ? 'Connected' : 'Offline'} tone={connections.dashboard ? 'success' : 'muted'} note="Authenticated with your Telegram-issued dashboard token." />
            <SettingRow label="Telegram bot" value={connections.telegram ? 'Connected' : 'Offline'} tone={connections.telegram ? 'success' : 'muted'} note="Required for pairing, mobile commands, and bot-driven workflows." />
            <SettingRow label="Extension bridge" value={connections.extension ? 'Connected' : 'Offline'} tone={connections.extension ? 'success' : 'warning'} note="Required for live autofill, application tracker sync, and resume upload reuse." />
            <SettingRow label="Resume vault" value={connections.resume ? 'Ready' : 'Missing'} tone={connections.resume ? 'success' : 'warning'} note="Required for parser output and tailored resume generation." />
            <SettingRow
              label="Google integrations"
              value={connections.gmail ? 'Connected' : 'Not linked'}
              tone={connections.gmail ? 'success' : 'warning'}
              note="Used for Gmail read/send flows and Google Calendar scheduling."
              action={
                data?.googleAuthUrl ? (
                  <a href={data.googleAuthUrl} target="_blank" rel="noreferrer" className="fp-button fp-button-primary">
                    <ExternalLink size={15} />
                    {connections.gmail ? 'Reconnect' : 'Connect Google'}
                  </a>
                ) : null
              }
            />
          </div>
        </Panel>

        <Panel className="p-6">
          <p className="fp-eyebrow mb-3">Sync timings</p>
          <h2 className="text-xl font-semibold text-white">Server timeline</h2>
          <div className="mt-6 space-y-3">
            <SettingRow label="Profile updated" value={formatDateTime(sync.profileUpdatedAt)} note="Latest profile change accepted by the server." />
            <SettingRow label="Resume updated" value={formatDateTime(sync.resumeUpdatedAt)} note="Latest resume upload processed by the parser." />
            <SettingRow label="Jobs snapshot" value={formatDateTime(sync.jobsSyncedAt)} note="Most recent tracker snapshot received from the extension." />
            <SettingRow label="Google connected" value={formatDateTime(sync.googleConnectedAt)} note="When Gmail and Calendar credentials were last stored." />
          </div>

          <div className="mt-6 rounded-3xl border border-white/8 bg-black/10 p-4">
            <p className="text-xs uppercase tracking-[0.22em] text-white/35">Dashboard code</p>
            <p className="mt-3 text-2xl font-semibold tracking-[0.32em] text-white">{data?.pairCode || 'Request from Telegram'}</p>
            <p className="mt-2 text-sm text-white/52">
              Type <code>/code</code> in Telegram if you need a fresh dashboard sign-in code.
            </p>
          </div>
        </Panel>
      </div>
    </div>
  )
}
