import { Link } from 'react-router-dom'
import {
  Zap,
  CheckCircle,
  BarChart2,
  MessageSquare,
  FileText,
  ArrowRight,
  Chrome
} from 'lucide-react'

const FEATURES = [
  {
    icon: Zap,
    title: 'Instant Autofill',
    desc: 'Fill any job application in 30 seconds. Works on LinkedIn, Indeed, Workday, Greenhouse and 500+ sites.'
  },
  {
    icon: FileText,
    title: 'AI Cover Letters',
    desc: 'Claude writes a targeted cover letter for every job. Personalized, not generic.'
  },
  {
    icon: BarChart2,
    title: 'Application Tracking',
    desc: 'Track every application. Status updates, follow-up reminders, response rates.'
  },
  {
    icon: MessageSquare,
    title: 'Mobile via Telegram',
    desc: 'Search jobs, check status, prep for interviews - all from your phone.'
  },
  {
    icon: CheckCircle,
    title: 'Interview Prep',
    desc: 'AI-generated questions tailored to the company and your experience. Mock interviews.'
  },
  {
    icon: ArrowRight,
    title: 'Auto Follow-ups',
    desc: 'Never miss a follow-up. Bot sends emails automatically 7 days after applying.'
  }
]

const JOB_BOARDS = [
  'LinkedIn',
  'Indeed',
  'Workday',
  'Greenhouse',
  'Lever',
  'iCIMS',
  'Taleo',
  'Ashby',
  'SmartRecruiters',
  'BambooHR',
  'JazzHR',
  'Jobvite'
]

const HOW_IT_WORKS = [
  {
    step: '01',
    title: 'Install Extension',
    desc: 'Add FormPilot to Chrome. Free, takes 30 seconds.'
  },
  {
    step: '02',
    title: 'Upload Your Resume',
    desc: 'Drop your resume. AI extracts everything automatically.'
  },
  {
    step: '03',
    title: 'Open Any Job Form',
    desc: 'Browse to any job application on any site.'
  },
  {
    step: '04',
    title: 'Click Fill - Done',
    desc: 'Watch FormPilot fill every field in under 30 seconds.'
  }
]

export default function Landing() {
  return (
    <div className="min-h-screen bg-[#0f0a1e] text-white font-sans">
      <nav className="mx-auto flex max-w-6xl items-center justify-between px-6 py-4">
        <div className="flex items-center gap-2">
          <span className="text-2xl">??</span>
          <span className="text-lg font-bold">FormPilot</span>
        </div>
        <div className="flex items-center gap-4">
          <Link to="/login" className="text-sm text-white/60 transition hover:text-white">
            Sign In
          </Link>
          <a
            href="https://chrome.google.com/webstore"
            target="_blank"
            rel="noreferrer"
            className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-violet-500"
          >
            Add to Chrome
          </a>
        </div>
      </nav>

      <section className="mx-auto max-w-4xl px-6 pb-24 pt-20 text-center">
        <div className="mb-8 inline-flex items-center gap-2 rounded-full border border-violet-500/30 bg-violet-900/40 px-4 py-1.5 text-sm text-violet-300">
          <Zap size={14} />
          AI-powered job application autofill
        </div>

        <h1 className="mb-6 text-5xl font-extrabold leading-tight md:text-6xl">
          Fill any job application
          <br />
          <span className="bg-gradient-to-r from-violet-400 to-amber-400 bg-clip-text text-transparent">
            in 30 seconds.
          </span>
        </h1>

        <p className="mx-auto mb-10 max-w-2xl text-xl text-white/60">
          FormPilot reads your resume once and fills every field on every job site automatically.
          Stop copying and pasting forever.
        </p>

        <div className="flex flex-col justify-center gap-4 sm:flex-row">
          <a
            href="https://chrome.google.com/webstore"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-violet-500 px-8 py-4 text-lg font-semibold text-white shadow-lg shadow-violet-900/50 transition hover:from-violet-500 hover:to-violet-400"
          >
            <Chrome size={20} />
            Add to Chrome - Free
          </a>
          <Link
            to="/login"
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/20 px-8 py-4 text-lg font-medium text-white/80 transition hover:border-white/40 hover:text-white"
          >
            Open Dashboard
            <ArrowRight size={18} />
          </Link>
        </div>

        <p className="mt-6 text-sm text-white/30">Free forever - No credit card - Works on 500+ job sites</p>
      </section>

      <section className="mx-auto max-w-5xl px-6 py-20">
        <h2 className="mb-4 text-center text-3xl font-bold">How it works</h2>
        <p className="mb-12 text-center text-white/50">From install to first fill in under 2 minutes.</p>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-4">
          {HOW_IT_WORKS.map((item) => (
            <div
              key={item.step}
              className="rounded-2xl border border-white/10 bg-white/5 p-6 text-center transition hover:border-violet-500/50"
            >
              <div className="mb-3 text-4xl font-black text-violet-500/30">{item.step}</div>
              <h3 className="mb-2 font-semibold">{item.title}</h3>
              <p className="text-sm text-white/50">{item.desc}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-4xl px-6 py-12">
        <p className="mb-6 text-center text-sm uppercase tracking-wider text-white/40">Works on all major job sites</p>
        <div className="flex flex-wrap justify-center gap-3">
          {JOB_BOARDS.map((board) => (
            <span
              key={board}
              className="rounded-full border border-white/10 bg-white/5 px-4 py-1.5 text-sm text-white/60"
            >
              {board}
            </span>
          ))}
          <span className="rounded-full border border-white/10 bg-white/5 px-4 py-1.5 text-sm text-white/30">+ 488 more</span>
        </div>
      </section>

      <section className="mx-auto max-w-5xl px-6 py-20">
        <h2 className="mb-4 text-center text-3xl font-bold">Everything you need</h2>
        <p className="mb-12 text-center text-white/50">Not just autofill. A complete job search co-pilot.</p>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
          {FEATURES.map((f) => (
            <div
              key={f.title}
              className="rounded-2xl border border-white/10 bg-white/5 p-6 transition hover:border-violet-500/40 hover:bg-white/[0.07]"
            >
              <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl bg-violet-900/60">
                <f.icon size={20} className="text-violet-400" />
              </div>
              <h3 className="mb-2 font-semibold">{f.title}</h3>
              <p className="text-sm leading-relaxed text-white/50">{f.desc}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-3xl px-6 py-20 text-center">
        <h2 className="mb-4 text-3xl font-bold">Simple pricing</h2>
        <p className="mb-12 text-white/50">Start free. Upgrade when you're ready.</p>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <div className="rounded-2xl border border-white/10 bg-white/5 p-8 text-left">
            <div className="mb-2 text-sm font-medium text-white/50">FREE</div>
            <div className="mb-1 text-4xl font-black">$0</div>
            <div className="mb-6 text-sm text-white/40">forever</div>
            <ul className="space-y-3 text-sm text-white/70">
              {['5 applications/month', 'Basic autofill', 'Application tracking', 'Resume upload'].map((f) => (
                <li key={f} className="flex items-center gap-2">
                  <CheckCircle size={14} className="shrink-0 text-violet-400" />
                  {f}
                </li>
              ))}
            </ul>
            <a
              href="https://chrome.google.com/webstore"
              target="_blank"
              rel="noreferrer"
              className="mt-8 block rounded-xl border border-white/20 py-3 text-center text-sm font-medium text-white/80 transition hover:border-white/40 hover:text-white"
            >
              Get started free
            </a>
          </div>

          <div className="relative rounded-2xl border border-violet-500/40 bg-gradient-to-b from-violet-900/60 to-violet-900/20 p-8 text-left">
            <div className="absolute right-4 top-4 rounded-full bg-amber-500 px-2 py-0.5 text-xs font-bold text-black">COMING SOON</div>
            <div className="mb-2 text-sm font-medium text-violet-300">PRO</div>
            <div className="mb-1 text-4xl font-black">$29</div>
            <div className="mb-6 text-sm text-white/40">per month</div>
            <ul className="space-y-3 text-sm text-white/70">
              {[
                'Unlimited applications',
                'AI cover letters',
                'Resume customization',
                'Interview prep',
                'Auto follow-up emails',
                'Telegram mobile access',
                'Priority support'
              ].map((f) => (
                <li key={f} className="flex items-center gap-2">
                  <CheckCircle size={14} className="shrink-0 text-amber-400" />
                  {f}
                </li>
              ))}
            </ul>
            <button className="mt-8 w-full cursor-not-allowed rounded-xl bg-gradient-to-r from-violet-600 to-violet-500 py-3 text-sm font-medium text-white opacity-60">
              Join waitlist
            </button>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-3xl px-6 py-20 text-center">
        <h2 className="mb-4 text-4xl font-bold">Ready to stop copying and pasting?</h2>
        <p className="mb-8 text-lg text-white/50">Join thousands of job seekers who apply faster with FormPilot.</p>
        <a
          href="https://chrome.google.com/webstore"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-violet-600 to-violet-500 px-10 py-5 text-lg font-semibold text-white shadow-lg shadow-violet-900/50 transition hover:from-violet-500 hover:to-violet-400"
        >
          <Chrome size={22} />
          Add to Chrome - It's Free
        </a>
      </section>

      <footer className="border-t border-white/10 px-6 py-8">
        <div className="mx-auto flex max-w-5xl flex-col items-center justify-between gap-4 sm:flex-row">
          <div className="flex items-center gap-2">
            <span className="text-xl">??</span>
            <span className="font-semibold">FormPilot</span>
          </div>
          <div className="flex gap-6 text-sm text-white/40">
            <a href="/privacy" className="transition hover:text-white/70">
              Privacy
            </a>
            <a href="/terms" className="transition hover:text-white/70">
              Terms
            </a>
            <a href="mailto:hello@formpilot.ai" className="transition hover:text-white/70">
              Contact
            </a>
          </div>
          <div className="text-sm text-white/30">© 2026 FormPilot</div>
        </div>
      </footer>
    </div>
  )
}