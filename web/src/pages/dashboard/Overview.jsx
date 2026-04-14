import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Activity, Bot, Briefcase, FileText, PlugZap } from 'lucide-react'
import { fetchOverview } from '../../api/dashboard'
import { formatDateTime, formatRelativeAge, formatShortDate, formatStatus, statusTone } from '../../utils/dashboard'
import { EmptyPanel, ErrorPanel, LoadingPanel, PageHeader, Panel, StatCard, StatusPill } from '../../components/dashboard/ui'

function ConnectionCard({ icon: Icon, label, active, note }) {
  return (
    <div className="rounded-3xl border border-white/8 bg-black/10 p-4">
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="rounded-2xl border border-white/10 bg-white/[0.05] p-3 text-amber-200">
            <Icon size={18} />
          </div>
          <div>
            <p className="text-sm font-medium text-white">{label}</p>
            <p className="text-xs text-white/45">{note}</p>
          </div>
        </div>
        <StatusPill tone={active ? 'success' : 'muted'}>{active ? 'Online' : 'Needs attention'}</StatusPill>
      </div>
    </div>
  )
}

export default function Overview() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  async function loadOverview() {
    try {
      setLoading(true)
      setError('')
      const next = await fetchOverview()
      setData(next)
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Could not load dashboard overview.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadOverview()
  }, [])

  if (loading) {
    return <LoadingPanel label="Loading command deck..." />
  }

  if (error) {
    return <ErrorPanel message={error} onRetry={loadOverview} />
  }

  const stats = data?.stats || {}
  const connections = data?.connections || {}
  const recentApplications = Array.isArray(data?.recentApplications) ? data.recentApplications : []
  const profileStrength = data?.profileStrength || { score: 0, missing: [], partial: [] }

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Mission Control"
        title={data?.user?.name ? `Welcome back, ${data.user.name}` : 'Overview'}
        description="This is the live control surface for your extension, Telegram workflow, profile readiness, and recent application activity."
        action={
          <button type="button" className="fp-button fp-button-secondary" onClick={loadOverview}>
            <Activity size={16} />
            Refresh telemetry
          </button>
        }
      />

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Total Applied" value={stats.totalApplied ?? 0} note="All recorded applications" />
        <StatCard label="This Week" value={stats.thisWeek ?? 0} note="Applications sent in the last 7 days" tone="warning" />
        <StatCard label="Interviewing" value={stats.interviewing ?? 0} note="Active response pipeline" tone="success" />
        <StatCard label="Response Rate" value={`${stats.responseRate ?? 0}%`} note={`${stats.hoursSaved ?? 0} hours saved`} />
      </div>

      <div className="grid gap-4 xl:grid-cols-[1.2fr_0.8fr]">
        <Panel className="p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="fp-eyebrow mb-3">Readiness</p>
              <h2 className="text-xl font-semibold text-white">Profile strength</h2>
              <p className="mt-2 text-sm text-white/58">
                Stronger profiles reduce the number of manual prompts before each fill.
              </p>
            </div>
            <StatusPill tone={profileStrength.score >= 70 ? 'success' : 'warning'}>
              {profileStrength.score}% ready
            </StatusPill>
          </div>

          <div className="mt-6 h-3 overflow-hidden rounded-full bg-white/10">
            <div
              className="h-full rounded-full bg-gradient-to-r from-amber-300 via-amber-400 to-purple-400"
              style={{ width: `${Math.max(profileStrength.score || 0, 8)}%` }}
            />
          </div>

          <div className="mt-6 grid gap-4 md:grid-cols-2">
            <div>
              <p className="text-xs uppercase tracking-[0.22em] text-white/35">Missing</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {(profileStrength.missing || []).length > 0 ? (
                  profileStrength.missing.slice(0, 8).map((field) => (
                    <StatusPill key={field} tone="danger">
                      {field}
                    </StatusPill>
                  ))
                ) : (
                  <StatusPill tone="success">Core fields covered</StatusPill>
                )}
              </div>
            </div>
            <div>
              <p className="text-xs uppercase tracking-[0.22em] text-white/35">Partial</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {(profileStrength.partial || []).length > 0 ? (
                  profileStrength.partial.slice(0, 8).map((field) => (
                    <StatusPill key={field} tone="default">
                      {field}
                    </StatusPill>
                  ))
                ) : (
                  <StatusPill tone="success">No weak spots detected</StatusPill>
                )}
              </div>
            </div>
          </div>
        </Panel>

        <Panel className="p-6">
          <p className="fp-eyebrow mb-3">Connections</p>
          <h2 className="text-xl font-semibold text-white">Surface health</h2>
          <p className="mt-2 text-sm text-white/58">
            Each live surface extends what the product can do end to end.
          </p>

          <div className="mt-6 space-y-3">
            <ConnectionCard icon={PlugZap} label="Extension bridge" active={connections.extension} note="Required for live form fill and tracker sync." />
            <ConnectionCard icon={Bot} label="Telegram bot" active={connections.telegram} note="Available for mobile commands and pairing." />
            <ConnectionCard icon={FileText} label="Resume vault" active={connections.resume} note="Used for uploads and AI-assisted resume tailoring." />
            <ConnectionCard icon={Briefcase} label="Gmail and Calendar" active={connections.gmail} note="Needed for follow-ups, scheduling, and reply workflows." />
          </div>

          <div className="mt-6 rounded-3xl border border-white/8 bg-black/10 p-4">
            <p className="text-xs uppercase tracking-[0.22em] text-white/35">Last sync</p>
            <p className="mt-2 text-sm text-white/75">{formatDateTime(data?.sync?.jobsSyncedAt || data?.sync?.profileUpdatedAt)}</p>
          </div>
        </Panel>
      </div>

      {recentApplications.length > 0 ? (
        <Panel className="p-6">
          <div className="flex items-end justify-between gap-4">
            <div>
              <p className="fp-eyebrow mb-3">Recent activity</p>
              <h2 className="text-xl font-semibold text-white">Latest applications</h2>
              <p className="mt-2 text-sm text-white/58">Pulled from the extension tracker snapshot.</p>
            </div>
            <Link to="/dashboard/applications" className="fp-button fp-button-secondary">
              Open tracker
            </Link>
          </div>

          <div className="mt-6 overflow-hidden rounded-3xl border border-white/8">
            <table className="min-w-full divide-y divide-white/8 text-left text-sm">
              <thead className="bg-white/[0.04] text-xs uppercase tracking-[0.18em] text-white/38">
                <tr>
                  <th className="px-4 py-3 font-medium">Company</th>
                  <th className="px-4 py-3 font-medium">Role</th>
                  <th className="px-4 py-3 font-medium">Applied</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/6">
                {recentApplications.map((job) => (
                  <tr key={job.id} className="bg-black/10">
                    <td className="px-4 py-4">
                      <p className="font-medium text-white">{job.company || 'Unknown company'}</p>
                      <p className="mt-1 text-xs text-white/45">{job.platform || 'Generic form'}</p>
                    </td>
                    <td className="px-4 py-4 text-white/72">{job.role || 'Unknown role'}</td>
                    <td className="px-4 py-4 text-white/55">
                      <p>{formatShortDate(job.appliedAt)}</p>
                      <p className="mt-1 text-xs text-white/35">{formatRelativeAge(job.appliedAt)}</p>
                    </td>
                    <td className="px-4 py-4">
                      <StatusPill tone={statusTone(job.status)}>{formatStatus(job.status)}</StatusPill>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Panel>
      ) : (
        <EmptyPanel
          title="No applications synced yet"
          description="Open the Chrome extension, run at least one fill, then refresh this dashboard. The tracker data is served from the extension bridge."
          action={
            <Link to="/dashboard/settings" className="fp-button fp-button-primary">
              Check connections
            </Link>
          }
        />
      )}
    </div>
  )
}
