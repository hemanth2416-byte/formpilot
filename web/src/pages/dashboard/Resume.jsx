import { useEffect, useState } from 'react'
import { Upload } from 'lucide-react'
import { fetchResume, uploadResume } from '../../api/dashboard'
import { formatDateTime } from '../../utils/dashboard'
import { ErrorPanel, LoadingPanel, PageHeader, Panel, StatusPill } from '../../components/dashboard/ui'

export default function Resume() {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  async function loadResume() {
    try {
      setLoading(true)
      setError('')
      const next = await fetchResume()
      setData(next)
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Could not load resume data.')
    } finally {
      setLoading(false)
    }
  }

  async function handleUpload(event) {
    const file = event.target.files?.[0]
    if (!file) return

    try {
      setUploading(true)
      setError('')
      setNotice('')
      const next = await uploadResume(file)
      setData((current) => ({
        ...current,
        resume: next.resume
      }))
      setNotice(next.parsedSummary || 'Resume uploaded successfully.')
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Could not upload resume.')
    } finally {
      setUploading(false)
      event.target.value = ''
    }
  }

  useEffect(() => {
    loadResume()
  }, [])

  if (loading) {
    return <LoadingPanel label="Loading resume vault..." />
  }

  if (error && !data) {
    return <ErrorPanel message={error} onRetry={loadResume} />
  }

  const resume = data?.resume || { hasResume: false }
  const parsed = resume.parsed || {}
  const sectionEntries = Object.entries(parsed).filter(([, value]) => {
    if (Array.isArray(value)) return value.length > 0
    return Boolean(value)
  })

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Documents"
        title="Resume"
        description="Upload the master resume that the server and Telegram workflow use for parsing and tailored resume generation."
        action={
          <StatusPill tone={resume.hasResume ? 'success' : 'warning'}>
            {resume.hasResume ? 'Resume on file' : 'Resume missing'}
          </StatusPill>
        }
      />

      {error ? <ErrorPanel message={error} onRetry={loadResume} /> : null}

      <div className="grid gap-6 xl:grid-cols-[0.95fr_1.05fr]">
        <Panel className="p-6">
          <p className="fp-eyebrow mb-3">Upload</p>
          <h2 className="text-xl font-semibold text-white">Resume vault</h2>
          <p className="mt-2 text-sm text-white/58">
            Supported formats: PDF, DOCX, DOC, TXT, and ODT. Files are converted into a durable server-side DOCX copy.
          </p>

          <label className="mt-6 flex cursor-pointer flex-col items-center justify-center rounded-[28px] border border-dashed border-amber-300/28 bg-black/10 px-6 py-10 text-center transition hover:border-amber-300/45 hover:bg-white/[0.04]">
            <div className="rounded-2xl border border-white/10 bg-white/[0.05] p-4 text-amber-200">
              <Upload size={22} />
            </div>
            <p className="mt-4 text-lg font-medium text-white">Drop in a fresh resume</p>
            <p className="mt-2 max-w-sm text-sm text-white/50">
              This updates the resume stored for dashboard use, Telegram automation, and tailored resume generation.
            </p>
            <span className="fp-button fp-button-primary mt-6">{uploading ? 'Uploading...' : 'Choose file'}</span>
            <input type="file" className="hidden" accept=".pdf,.docx,.doc,.txt,.odt" onChange={handleUpload} />
          </label>

          <div className="mt-6 rounded-3xl border border-white/8 bg-black/10 p-4">
            <p className="text-xs uppercase tracking-[0.22em] text-white/35">Current file</p>
            <p className="mt-3 text-lg font-medium text-white">{resume.originalName || 'No resume uploaded'}</p>
            <p className="mt-2 text-sm text-white/52">
              {resume.uploadedAt ? `Uploaded ${formatDateTime(resume.uploadedAt)}` : 'Upload a resume to unlock resume parsing and tailoring.'}
            </p>
          </div>
        </Panel>

        <Panel className="p-6">
          <p className="fp-eyebrow mb-3">Parser output</p>
          <h2 className="text-xl font-semibold text-white">Detected sections</h2>
          <p className="mt-2 text-sm text-white/58">
            This is the structured snapshot currently available to resume tailoring and question answering.
          </p>

          <div className="mt-6 rounded-3xl border border-white/8 bg-black/10 p-4">
            <p className="text-sm text-white/75">{notice || resume.parsedSummary || 'No parsed summary available yet.'}</p>
          </div>

          <div className="mt-6 space-y-3">
            {sectionEntries.length > 0 ? (
              sectionEntries.map(([key, value]) => (
                <div key={key} className="rounded-3xl border border-white/8 bg-black/10 p-4">
                  <div className="flex items-center justify-between gap-4">
                    <p className="text-sm font-medium capitalize text-white">{key}</p>
                    <StatusPill tone="default">{Array.isArray(value) ? `${value.length} item${value.length === 1 ? '' : 's'}` : 'Loaded'}</StatusPill>
                  </div>
                  <p className="mt-3 text-sm leading-6 text-white/55">
                    {Array.isArray(value) ? value.slice(0, 3).join(' | ') : String(value)}
                  </p>
                </div>
              ))
            ) : (
              <div className="rounded-3xl border border-white/8 bg-black/10 p-6 text-sm text-white/55">
                Upload a resume to see parsed sections here.
              </div>
            )}
          </div>
        </Panel>
      </div>
    </div>
  )
}
