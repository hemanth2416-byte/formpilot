import { Outlet, NavLink, useNavigate } from 'react-router-dom'
import { useState } from 'react'
import { useAuth } from '../hooks/useAuth'
import {
  Bot,
  Briefcase,
  FileText,
  LayoutDashboard,
  LogOut,
  Menu,
  Settings,
  User,
  X
} from 'lucide-react'

const navItems = [
  { to: '/dashboard/overview', icon: LayoutDashboard, label: 'Overview' },
  { to: '/dashboard/applications', icon: Briefcase, label: 'Applications' },
  { to: '/dashboard/profile', icon: User, label: 'Profile' },
  { to: '/dashboard/resume', icon: FileText, label: 'Resume' },
  { to: '/dashboard/assistant', icon: Bot, label: 'Command Desk' },
  { to: '/dashboard/settings', icon: Settings, label: 'Settings' }
]

function BrandMark() {
  return (
    <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-amber-300/25 bg-gradient-to-br from-amber-300/80 to-amber-500 text-sm font-black tracking-[0.22em] text-[#111227] shadow-[0_12px_32px_rgba(245,166,35,0.18)]">
      FP
    </div>
  )
}

function NavItems({ onNavigate }) {
  return (
    <nav className="space-y-2">
      {navItems.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          onClick={onNavigate}
          className={({ isActive }) =>
            [
              'group flex items-center gap-3 rounded-2xl border px-3 py-3 text-sm transition',
              isActive
                ? 'border-amber-300/30 bg-amber-300/12 text-white shadow-[0_12px_30px_rgba(245,166,35,0.1)]'
                : 'border-transparent bg-white/[0.03] text-white/55 hover:border-white/10 hover:bg-white/[0.05] hover:text-white'
            ].join(' ')
          }
        >
          <item.icon size={18} className="text-amber-200/90" />
          <span className="font-medium">{item.label}</span>
        </NavLink>
      ))}
    </nav>
  )
}

export default function DashboardLayout() {
  const { logout } = useAuth()
  const navigate = useNavigate()
  const [mobileOpen, setMobileOpen] = useState(false)

  function handleLogout() {
    logout()
    navigate('/')
  }

  return (
    <div className="min-h-screen px-4 py-4 text-white md:px-6 md:py-6">
      <div className="mx-auto flex min-h-[calc(100vh-2rem)] max-w-[1480px] gap-4 md:min-h-[calc(100vh-3rem)]">
        <aside className="hidden w-[290px] shrink-0 md:block">
          <div className="fp-panel flex h-full flex-col overflow-hidden p-5">
            <div className="flex items-center gap-4 border-b border-white/8 pb-5">
              <BrandMark />
              <div>
                <p className="fp-eyebrow mb-2">Operator Console</p>
                <p className="text-lg font-semibold text-white">FormPilot</p>
                <p className="text-sm text-white/45">Job application control deck</p>
              </div>
            </div>

            <div className="mt-6">
              <p className="mb-3 text-xs uppercase tracking-[0.26em] text-white/28">Navigation</p>
              <NavItems />
            </div>

            <div className="mt-auto rounded-3xl border border-white/8 bg-white/[0.04] p-4">
              <p className="text-xs uppercase tracking-[0.24em] text-amber-200/80">Mission</p>
              <p className="mt-3 text-sm leading-6 text-white/60">
                Keep your profile, resume, extension, and Telegram workflow aligned while you apply.
              </p>
              <button type="button" onClick={handleLogout} className="fp-button fp-button-secondary mt-5 w-full">
                <LogOut size={16} />
                Sign out
              </button>
            </div>
          </div>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col gap-4">
          <header className="fp-panel sticky top-4 z-30 px-4 py-4 md:px-6">
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  className="inline-flex h-11 w-11 items-center justify-center rounded-2xl border border-white/10 bg-white/[0.05] text-white/70 md:hidden"
                  onClick={() => setMobileOpen((value) => !value)}
                >
                  {mobileOpen ? <X size={19} /> : <Menu size={19} />}
                </button>
                <BrandMark />
                <div>
                  <p className="fp-eyebrow mb-2">Application Ops</p>
                  <p className="text-lg font-semibold text-white">Command deck</p>
                </div>
              </div>

              <div className="hidden items-center gap-3 md:flex">
                <span className="fp-pill fp-pill-default">Telegram linked</span>
                <span className="fp-pill fp-pill-warning">Dashboard live</span>
              </div>
            </div>
          </header>

          {mobileOpen ? (
            <div className="fp-panel p-4 md:hidden">
              <NavItems onNavigate={() => setMobileOpen(false)} />
              <button type="button" onClick={handleLogout} className="fp-button fp-button-secondary mt-4 w-full">
                <LogOut size={16} />
                Sign out
              </button>
            </div>
          ) : null}

          <main className="min-w-0 flex-1 pb-8">
            <Outlet />
          </main>
        </div>
      </div>
    </div>
  )
}
