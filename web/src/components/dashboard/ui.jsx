import { AlertTriangle, Loader2 } from 'lucide-react'

export function Panel({ className = '', children }) {
  return <section className={`fp-panel ${className}`.trim()}>{children}</section>
}

export function PageHeader({ eyebrow, title, description, action = null }) {
  return (
    <div className="mb-8 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
      <div>
        {eyebrow ? <p className="fp-eyebrow mb-3">{eyebrow}</p> : null}
        <h1 className="text-3xl font-semibold tracking-tight text-white md:text-4xl">{title}</h1>
        {description ? <p className="mt-3 max-w-2xl text-sm text-white/60">{description}</p> : null}
      </div>
      {action}
    </div>
  )
}

export function StatCard({ label, value, note, tone = 'default' }) {
  return (
    <Panel className="relative overflow-hidden">
      <div className={`fp-stat-glow fp-stat-${tone}`} />
      <p className="text-xs uppercase tracking-[0.22em] text-white/45">{label}</p>
      <p className="mt-4 text-3xl font-semibold text-white">{value}</p>
      {note ? <p className="mt-2 text-sm text-white/50">{note}</p> : null}
    </Panel>
  )
}

export function StatusPill({ tone = 'default', children }) {
  return <span className={`fp-pill fp-pill-${tone}`}>{children}</span>
}

export function LoadingPanel({ label = 'Loading dashboard data...' }) {
  return (
    <Panel className="flex min-h-[220px] items-center justify-center">
      <div className="flex items-center gap-3 text-sm text-white/55">
        <Loader2 size={18} className="animate-spin" />
        <span>{label}</span>
      </div>
    </Panel>
  )
}

export function ErrorPanel({ message, onRetry }) {
  return (
    <Panel className="border-amber-400/20 bg-amber-500/10">
      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="flex items-start gap-3">
          <div className="rounded-full border border-amber-300/30 bg-amber-300/10 p-2 text-amber-200">
            <AlertTriangle size={18} />
          </div>
          <div>
            <p className="text-sm font-medium text-white">Dashboard request failed</p>
            <p className="mt-1 text-sm text-white/65">{message}</p>
          </div>
        </div>
        {onRetry ? (
          <button type="button" className="fp-button fp-button-secondary" onClick={onRetry}>
            Retry
          </button>
        ) : null}
      </div>
    </Panel>
  )
}

export function EmptyPanel({ title, description, action = null }) {
  return (
    <Panel className="min-h-[180px]">
      <div className="flex h-full flex-col justify-center">
        <p className="text-lg font-medium text-white">{title}</p>
        <p className="mt-2 max-w-xl text-sm text-white/58">{description}</p>
        {action ? <div className="mt-5">{action}</div> : null}
      </div>
    </Panel>
  )
}
