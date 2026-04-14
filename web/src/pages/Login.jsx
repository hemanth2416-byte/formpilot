import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { useAuth } from '../hooks/useAuth'
import client from '../api/client'

export default function Login() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const [code, setCode] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  async function handleSubmit(event) {
    event.preventDefault()
    if (!code.trim()) return

    try {
      setLoading(true)
      setError('')
      const response = await client.post('/api/auth/verify', {
        pairCode: code.trim().toUpperCase()
      })
      const { token, chatId } = response.data
      login(token, chatId)
      navigate('/dashboard')
    } catch (err) {
      setError(err.response?.data?.error || 'Invalid dashboard code. Get a fresh /code from Telegram.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-5 py-10 text-white">
      <div className="fp-panel grid w-full max-w-5xl overflow-hidden md:grid-cols-[0.95fr_1.05fr]">
        <div className="border-b border-white/8 p-8 md:border-b-0 md:border-r">
          <p className="fp-eyebrow mb-4">Access</p>
          <div className="flex items-center gap-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-amber-300/25 bg-gradient-to-br from-amber-300/80 to-amber-500 text-sm font-black tracking-[0.22em] text-[#111227]">
              FP
            </div>
            <div>
              <p className="text-2xl font-semibold text-white">FormPilot dashboard</p>
              <p className="mt-1 text-sm text-white/50">Operator console for job application flow.</p>
            </div>
          </div>

          <div className="mt-8 rounded-[28px] border border-white/8 bg-black/10 p-5">
            <p className="text-sm font-medium text-white">Get your access code</p>
            <ol className="mt-4 space-y-3 text-sm leading-6 text-white/58">
              <li>1. Open your FormPilot Telegram bot.</li>
              <li>2. Type <code>/code</code>.</li>
              <li>3. Paste the returned dashboard code on the right.</li>
            </ol>
          </div>

          <div className="mt-6 rounded-[28px] border border-amber-300/14 bg-amber-300/8 p-5 text-sm leading-6 text-white/62">
            This login flow is intentionally tied to Telegram so your dashboard, bot, and extension all operate on the same account state.
          </div>
        </div>

        <div className="p-8">
          <p className="fp-eyebrow mb-4">Sign in</p>
          <h1 className="text-3xl font-semibold text-white">Open the control deck</h1>
          <p className="mt-3 text-sm text-white/55">Paste the code from Telegram to load your synced dashboard session.</p>

          <form className="mt-8 space-y-5" onSubmit={handleSubmit}>
            <input
              type="text"
              maxLength={8}
              value={code}
              onChange={(event) => setCode(event.target.value.toUpperCase())}
              placeholder="ABC123"
              className="fp-input text-center font-mono text-xl tracking-[0.4em]"
            />

            {error ? <p className="text-sm text-red-300">{error}</p> : null}

            <button type="submit" className="fp-button fp-button-primary w-full" disabled={loading || !code.trim()}>
              {loading ? (
                <>
                  <Loader2 size={18} className="animate-spin" />
                  Verifying code...
                </>
              ) : (
                'Enter dashboard'
              )}
            </button>
          </form>

          <div className="mt-8 text-sm text-white/48">
            <Link to="/" className="text-amber-200 hover:text-amber-100">
              Return to landing page
            </Link>
          </div>
        </div>
      </div>
    </div>
  )
}
