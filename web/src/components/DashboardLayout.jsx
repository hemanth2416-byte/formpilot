import { Outlet, NavLink, useNavigate } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import {
  LayoutDashboard,
  Briefcase,
  User,
  FileText,
  Bot,
  Settings,
  LogOut,
  Menu,
  X
} from 'lucide-react'
import { useState } from 'react'

const NAV_ITEMS = [
  { to: '/dashboard/overview', icon: LayoutDashboard, label: 'Overview' },
  { to: '/dashboard/applications', icon: Briefcase, label: 'Applications' },
  { to: '/dashboard/profile', icon: User, label: 'Profile' },
  { to: '/dashboard/resume', icon: FileText, label: 'Resume' },
  { to: '/dashboard/assistant', icon: Bot, label: 'AI Assistant' },
  { to: '/dashboard/settings', icon: Settings, label: 'Settings' }
]

export default function DashboardLayout() {
  const { logout } = useAuth()
  const navigate = useNavigate()
  const [mobileOpen, setMobileOpen] = useState(false)

  function handleLogout() {
    logout()
    navigate('/')
  }

  return (
    <div className="flex min-h-screen bg-[#0f0a1e] text-white">
      <aside className="hidden w-56 shrink-0 flex-col border-r border-white/10 bg-[#1a1035] md:flex">
        <div className="flex items-center gap-2 border-b border-white/10 px-5 py-5">
          <span className="text-xl">??</span>
          <span className="font-bold">FormPilot</span>
        </div>

        <nav className="flex-1 space-y-1 px-3 py-4">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition ${
                  isActive
                    ? 'bg-violet-600/20 text-violet-300'
                    : 'text-white/50 hover:bg-white/5 hover:text-white'
                }`
              }
            >
              <item.icon size={17} />
              {item.label}
            </NavLink>
          ))}
        </nav>

        <div className="border-t border-white/10 px-3 py-4">
          <button
            onClick={handleLogout}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm text-white/40 transition hover:bg-white/5 hover:text-white"
          >
            <LogOut size={17} />
            Sign out
          </button>
        </div>
      </aside>

      <div className="fixed left-0 right-0 top-0 z-50 flex items-center justify-between border-b border-white/10 bg-[#1a1035] px-4 py-3 md:hidden">
        <div className="flex items-center gap-2">
          <span>??</span>
          <span className="font-bold">FormPilot</span>
        </div>
        <button onClick={() => setMobileOpen(!mobileOpen)} className="text-white/60 hover:text-white">
          {mobileOpen ? <X size={22} /> : <Menu size={22} />}
        </button>
      </div>

      {mobileOpen && (
        <div className="fixed inset-0 z-40 bg-[#0f0a1e]/95 md:hidden" onClick={() => setMobileOpen(false)}>
          <div className="h-full w-64 bg-[#1a1035] px-3 pt-16" onClick={(e) => e.stopPropagation()}>
            <nav className="space-y-1">
              {NAV_ITEMS.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  onClick={() => setMobileOpen(false)}
                  className={({ isActive }) =>
                    `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition ${
                      isActive
                        ? 'bg-violet-600/20 text-violet-300'
                        : 'text-white/50 hover:bg-white/5 hover:text-white'
                    }`
                  }
                >
                  <item.icon size={17} />
                  {item.label}
                </NavLink>
              ))}
            </nav>
          </div>
        </div>
      )}

      <main className="flex-1 pt-14 md:overflow-auto md:pt-0">
        <Outlet />
      </main>
    </div>
  )
}