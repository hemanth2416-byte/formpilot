import { useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { useAuth } from '../hooks/useAuth'
import client from '../api/client'
import { Loader2 } from 'lucide-react'

export default function Login() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  async function handleSubmit(e) {
    e.preventDefault()
    if (!code.trim()) return

    setLoading(true)
    setError('')

    try {
      const res = await client.post('/api/auth/verify', {
        pairCode: code.trim().toUpperCase()
      })

      const { token, chatId } = res.data
      login(token, chatId)
      navigate('/dashboard')
    } catch (err) {
      setError(
        err.response?.data?.error ||
          'Invalid pairing code. Check your Telegram bot.'
      )
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#0f0a1e] px-6 text-white">
      <Link to="/" className="mb-10 flex items-center gap-2">
        <span className="text-2xl">??</span>
        <span className="text-xl font-bold">FormPilot</span>
      </Link>

      <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-white/5 p-8">
        <h1 className="mb-2 text-2xl font-bold">Open your dashboard</h1>
        <p className="mb-8 text-sm text-white/50">
          Enter the pairing code from your Telegram bot to sign in.
        </p>

        <div className="mb-6 rounded-xl border border-white/10 bg-white/5 p-4 text-sm">
          <p className="mb-2 text-white/50">Get your pairing code:</p>
          <ol className="list-inside list-decimal space-y-1 text-white/70">
            <li>
              Open
              <a
                href="https://t.me/FormPilotAssistBot"
                target="_blank"
                rel="noreferrer"
                className="mx-1 text-violet-400 hover:text-violet-300"
              >
                @FormPilotAssistBot
              </a>
              on Telegram
            </li>
            <li>
              Type
              <code className="rounded bg-white/10 px-1.5 py-0.5 text-xs">/code</code>
            </li>
            <li>Copy the 6-character code</li>
          </ol>
        </div>

        <form onSubmit={handleSubmit}>
          <input
            type="text"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="ABC123"
            maxLength={8}
            className="mb-4 w-full rounded-xl border border-white/20 bg-white/5 px-4 py-3 text-center font-mono text-lg tracking-widest text-white outline-none transition placeholder:text-white/20 focus:border-violet-500"
          />

          {error && <p className="mb-4 text-center text-sm text-red-400">{error}</p>}

          <button
            type="submit"
            disabled={loading || !code.trim()}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-violet-600 py-3 font-semibold text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? (
              <>
                <Loader2 size={18} className="animate-spin" />
                Verifying...
              </>
            ) : (
              'Open Dashboard ?'
            )}
          </button>
        </form>
      </div>

      <p className="mt-6 text-sm text-white/30">
        Don't have FormPilot?
        <a
          href="https://chrome.google.com/webstore"
          target="_blank"
          rel="noreferrer"
          className="ml-1 text-violet-400 hover:text-violet-300"
        >
          Install free ?
        </a>
      </p>
    </div>
  )
}