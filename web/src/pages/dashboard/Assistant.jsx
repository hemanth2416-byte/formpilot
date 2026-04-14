import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Bot, MessageSquareText, ShieldAlert, Zap } from 'lucide-react'
import { fetchOverview, fetchSettings } from '../../api/dashboard'
import { ErrorPanel, LoadingPanel, PageHeader, Panel, StatusPill } from '../../components/dashboard/ui'

function ActionCard({ icon: Icon, title, description, tone = 'default', linkTo, linkLabel }) {
  return (
    <Panel className="p-6">
      <div className="flex items-start gap-4">
        <div className="rounded-2xl border border-white/10 bg-white/[0.05] p-3 text-amber-200">
          <Icon size={18} />
        </div>
        <div className="flex-1">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-semibold text-white">{title}</h2>
            <StatusPill tone={tone}>{tone === 'success' ? 'Ready' : tone === 'warning' ? 'Action needed' : 'Watch'}</StatusPill>
          </div>
          <p className="mt-3 text-sm leading-6 text-white/58">{description}</p>
          {linkTo ? (
            <Link to={linkTo} className="fp-button fp-button-secondary mt-5">
              {linkLabel}
            </Link>
          ) : null}
        </div>
      </div>
    </Panel>
  )
}

export default function Assistant() {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [overview, setOverview] = useState(null)
  const [settings, setSettings] = useState(null)

  async function loadDesk() {
    try {
      setLoading(true)
      setError('')
      const [nextOverview, nextSettings] = await Promise.all([
        fetchOverview(),
        fetchSettings()
      ])
      setOverview(nextOverview)
      setSettings(nextSettings)
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Could not load command desk.')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadDesk()
  }, [])

  if (loading) {
    return <LoadingPanel label="Loading command desk..." />
  }

  if (error) {
    return <ErrorPanel message={error} onRetry={loadDesk} />
  }

  const profileStrength = overview?.profileStrength?.score || 0
  const connections = settings?.connections || {}

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Command Desk"
        title="Operator actions"
        description="This page turns the current system state into the next actions you should take to keep end-to-end application automation moving."
        action={<StatusPill tone="default">Telegram-first workflow</StatusPill>}
      />

      <div className="grid gap-6 xl:grid-cols-2">
        <ActionCard
          icon={Zap}
          title="Fill pipeline readiness"
          tone={connections.extension && connections.resume ? 'success' : 'warning'}
          description={
            connections.extension && connections.resume
              ? 'Your extension bridge and resume vault are live. Open a supported job application page, refresh it once, and trigger Fill This Form from the extension.'
              : 'The extension bridge or resume vault is missing. Without both, the dashboard can track, but it cannot drive live autofill reliably.'
          }
          linkTo={connections.resume ? '/dashboard/settings' : '/dashboard/resume'}
          linkLabel={connections.resume ? 'Check connections' : 'Upload resume'}
        />

        <ActionCard
          icon={Bot}
          title="Profile answer quality"
          tone={profileStrength >= 70 ? 'success' : 'warning'}
          description={
            profileStrength >= 70
              ? `Your current profile strength is ${profileStrength}%. The bot should need fewer manual answers during fill sessions.`
              : `Your current profile strength is ${profileStrength}%. Tighten your core fields so Telegram and the extension stop asking the same questions repeatedly.`
          }
          linkTo="/dashboard/profile"
          linkLabel="Tune profile"
        />

        <ActionCard
          icon={ShieldAlert}
          title="CAPTCHA boundary"
          tone="default"
          description="FormPilot should detect CAPTCHA blockers, pause fill, and wait for your manual solve. It should not try to bypass or automate CAPTCHA challenges."
          linkTo="/dashboard/settings"
          linkLabel="Review system state"
        />

        <ActionCard
          icon={MessageSquareText}
          title="Telegram command deck"
          tone={connections.telegram ? 'success' : 'warning'}
          description='Use Telegram for mobile-side actions: /fill, /status, /resume, /profile, /connect, "followup Adobe", or "prep Stripe". This dashboard is now the visual control deck for the same account state.'
          linkTo="/dashboard/settings"
          linkLabel="Check integrations"
        />
      </div>

      <Panel className="p-6">
        <p className="fp-eyebrow mb-3">Recommended loop</p>
        <h2 className="text-xl font-semibold text-white">Daily operator flow</h2>
        <div className="mt-6 grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          {[
            'Open a job page in Chrome and confirm the extension is connected.',
            'If the form pauses on CAPTCHA, solve it manually, then resume fill.',
            'Review tracker updates here and move job statuses as replies come in.',
            'Use Telegram for follow-ups, interview prep, and on-the-go updates.'
          ].map((step) => (
            <div key={step} className="rounded-3xl border border-white/8 bg-black/10 p-4 text-sm leading-6 text-white/58">
              {step}
            </div>
          ))}
        </div>
      </Panel>
    </div>
  )
}
