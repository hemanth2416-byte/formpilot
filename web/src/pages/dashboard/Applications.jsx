import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { fetchApplications, updateApplicationStatus } from '../../api/dashboard'
import {
  STATUS_OPTIONS,
  formatRelativeAge,
  formatShortDate,
  formatStatus,
  statusTone
} from '../../utils/dashboard'
import { EmptyPanel, ErrorPanel, LoadingPanel, PageHeader, Panel, StatCard, StatusPill } from '../../components/dashboard/ui'

export default function Applications() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [savingId, setSavingId] = useState('')

  async function loadApplications() {
    try {
      setLoading(true)
      setError('')
      setNotice('')
      const next = await fetchApplications()
      setData(next)
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Could not load applications.')
    } finally {
      setLoading(false)
    }
  }

  async function handleStatusChange(id, status) {
    try {
      setSavingId(id)
      setError('')
      const next = await updateApplicationStatus(id, status)
      setData((current) =>
        current
          ? {
              ...current,
              jobs: next.jobs,
              stats: next.stats,
              syncedAt: next.syncedAt,
              extensionConnected: next.queued ? false : current.extensionConnected
            }
          : current
      )
      setNotice(
        next.queued
          ? next.message || 'Status queued. It will sync when the extension reconnects.'
          : 'Status updated successfully.'
      )
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Could not update status.')
    } finally {
      setSavingId('')
    }
  }

  useEffect(() => {
    loadApplications()
  }, [])

  if (loading) {
    return <LoadingPanel label="Loading application tracker..." />
  }

  if (error) {
    return <ErrorPanel message={error} onRetry={loadApplications} />
  }

  const jobs = Array.isArray(data?.jobs) ? data.jobs : []
  const stats = data?.stats || {}
  const filteredJobs = statusFilter === 'all'
    ? jobs
    : jobs.filter((job) => String(job.status || '') === statusFilter)

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Tracker"
        title="Applications"
        description="Review the tracker snapshot coming from the extension and update statuses immediately or queue them for replay if the extension is offline."
        action={
          <button type="button" className="fp-button fp-button-secondary" onClick={loadApplications}>
            <RefreshCw size={16} />
            Refresh tracker
          </button>
        }
      />

      {notice ? (
        <Panel className="border-amber-300/18 bg-amber-300/10 p-4">
          <p className="text-sm text-white/78">{notice}</p>
        </Panel>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Total" value={stats.totalApplied ?? 0} note="All synced jobs" />
        <StatCard label="This Week" value={stats.thisWeek ?? 0} note="Recent submissions" tone="warning" />
        <StatCard label="Interviewing" value={stats.interviewing ?? 0} note="Pipeline still moving" tone="success" />
        <StatCard label="Response Rate" value={`${stats.responseRate ?? 0}%`} note={`Last sync ${data?.syncedAt ? formatShortDate(data.syncedAt) : 'not available'}`} />
      </div>

      <Panel className="p-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <p className="fp-eyebrow mb-3">Filters</p>
            <h2 className="text-xl font-semibold text-white">Pipeline view</h2>
          </div>

          <div className="flex flex-col gap-3 md:flex-row md:items-center">
            <StatusPill tone={data?.extensionConnected ? 'success' : 'warning'}>
              {data?.extensionConnected ? 'Extension online' : 'Extension offline'}
            </StatusPill>
            <select className="fp-select md:w-[220px]" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
              <option value="all">All statuses</option>
              {STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {filteredJobs.length > 0 ? (
          <div className="mt-6 overflow-hidden rounded-3xl border border-white/8">
            <table className="min-w-full divide-y divide-white/8 text-left text-sm">
              <thead className="bg-white/[0.04] text-xs uppercase tracking-[0.18em] text-white/38">
                <tr>
                  <th className="px-4 py-3 font-medium">Company</th>
                  <th className="px-4 py-3 font-medium">Role</th>
                  <th className="px-4 py-3 font-medium">Applied</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Update</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/6">
                {filteredJobs.map((job) => (
                  <tr key={job.id} className="bg-black/10 align-top">
                    <td className="px-4 py-4">
                      <p className="font-medium text-white">{job.company || 'Unknown company'}</p>
                      <p className="mt-1 text-xs text-white/45">{job.platform || 'Generic form'}</p>
                      {job.url ? (
                        <a href={job.url} target="_blank" rel="noreferrer" className="mt-2 inline-block text-xs text-amber-200 hover:text-amber-100">
                          Open posting
                        </a>
                      ) : null}
                    </td>
                    <td className="px-4 py-4 text-white/72">{job.role || 'Unknown role'}</td>
                    <td className="px-4 py-4 text-white/55">
                      <p>{formatShortDate(job.appliedAt)}</p>
                      <p className="mt-1 text-xs text-white/35">{formatRelativeAge(job.appliedAt)}</p>
                    </td>
                    <td className="px-4 py-4">
                      <StatusPill tone={statusTone(job.status)}>{formatStatus(job.status)}</StatusPill>
                    </td>
                    <td className="px-4 py-4">
                      <select
                        className="fp-select min-w-[170px]"
                        value={job.status || 'applied'}
                        disabled={savingId === job.id}
                        onChange={(event) => handleStatusChange(job.id, event.target.value)}
                      >
                        {STATUS_OPTIONS.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyPanel
            title="No applications matched this filter"
            description={
              jobs.length === 0
                ? 'Complete at least one tracked application in the extension, then refresh this page.'
                : 'Try switching to a different status filter.'
            }
          />
        )}
      </Panel>
    </div>
  )
}
