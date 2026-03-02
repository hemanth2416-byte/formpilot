import { LayoutDashboard } from 'lucide-react'

function StatCard({ label, value, sub, color }) {
  return (
    <div className="rounded-2xl border border-white/10 bg-white/5 p-6">
      <p className="mb-1 text-sm text-white/50">{label}</p>
      <p className={`mb-1 text-3xl font-bold ${color}`}>{value}</p>
      {sub && <p className="text-xs text-white/30">{sub}</p>}
    </div>
  )
}

export default function Overview() {
  return (
    <div className="max-w-5xl p-6">
      <div className="mb-8">
        <h1 className="mb-1 text-2xl font-bold">Overview</h1>
        <p className="text-sm text-white/50">Your job search at a glance.</p>
      </div>

      <div className="mb-8 grid grid-cols-2 gap-4 md:grid-cols-4">
        <StatCard label="Total Applied" value="-" sub="all time" color="text-white" />
        <StatCard label="This Week" value="-" sub="applications" color="text-violet-400" />
        <StatCard label="Interviewing" value="-" sub="active" color="text-amber-400" />
        <StatCard label="Response Rate" value="-" sub="of applications" color="text-green-400" />
      </div>

      <div className="mb-8 rounded-2xl border border-violet-500/20 bg-violet-900/20 p-6">
        <div className="flex items-start gap-4">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-violet-600/20">
            <LayoutDashboard size={20} className="text-violet-400" />
          </div>
          <div>
            <h3 className="mb-1 font-semibold">Connect your extension</h3>
            <p className="mb-3 text-sm text-white/50">
              Open the FormPilot Chrome extension to sync your applications and profile data here.
            </p>
            <a
              href="https://chrome.google.com/webstore"
              target="_blank"
              rel="noreferrer"
              className="text-sm font-medium text-violet-400 transition hover:text-violet-300"
            >
              Install extension ?
            </a>
          </div>
        </div>
      </div>

      <div className="rounded-2xl border border-white/10 bg-white/5 p-6">
        <h2 className="mb-4 font-semibold">Recent Applications</h2>
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="flex items-center justify-between border-b border-white/5 py-3 last:border-0">
              <div className="flex items-center gap-3">
                <div className="h-8 w-8 animate-pulse rounded-lg bg-white/10" />
                <div>
                  <div className="mb-1.5 h-3 w-32 animate-pulse rounded bg-white/10" />
                  <div className="h-2.5 w-20 animate-pulse rounded bg-white/5" />
                </div>
              </div>
              <div className="h-6 w-16 animate-pulse rounded-full bg-white/5" />
            </div>
          ))}
        </div>
        <p className="mt-4 text-center text-sm text-white/30">Connect extension to see your applications</p>
      </div>
    </div>
  )
}