'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { motion } from 'framer-motion'
import { Loader2, ShieldCheck } from 'lucide-react'
import { useApp } from '@/lib/wire/store'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'

const SPRING = { type: 'spring', stiffness: 260, damping: 26 } as const

/** Server error codes translated to friendly copy. */
const ERROR_TEXT: Record<string, string> = {
  'INVALID CREDENTIALS': 'Wrong username or password',
  'USERNAME RESERVED': 'That username is reserved',
  'USERNAME TAKEN': 'Username already taken',
  'BAD PASSWORD': 'Password needs 8+ characters',
  'BAD USERNAME': '3-24 chars: a-z 0-9 _',
}

function friendlyError(code: string | null): string | null {
  if (!code) return null
  return ERROR_TEXT[code] ?? 'Something went wrong. Please try again.'
}

export default function AuthPanel() {
  const login = useApp(s => s.login)
  const register = useApp(s => s.register)
  const actionError = useApp(s => s.actionError)
  const setActionError = useApp(s => s.setActionError)

  const [mode, setMode] = useState<'signin' | 'register'>('signin')
  const [displayName, setDisplayName] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setActionError(null)
  }, [setActionError])

  function switchMode(next: string) {
    if (next === mode || busy) return
    setMode(next === 'register' ? 'register' : 'signin')
    setActionError(null)
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    const ok =
      mode === 'signin'
        ? await login(username.trim(), password)
        : await register(username.trim(), password, displayName.trim())
    if (!ok) setBusy(false)
    // On success the store flips to phase 'app' and this panel unmounts.
  }

  const error = friendlyError(actionError)

  return (
    <div className="relative flex h-full w-full items-center justify-center overflow-y-auto p-4">
      {/* Drifting aurora blobs. */}
      <div aria-hidden className="aurora-blob left-[4%] top-[8%] size-80 bg-[#c9b8ff]/70" />
      <div
        aria-hidden
        className="aurora-blob right-[6%] bottom-[6%] size-96 bg-[#ffd2e0]/60"
        style={{ animationDelay: '-12s' }}
      />

      <motion.div
        initial={{ opacity: 0, y: 26, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={SPRING}
        className="glass relative z-10 my-auto flex w-full max-w-md flex-col gap-6 rounded-3xl p-8 sm:p-10"
      >
        <div className="flex flex-col items-center gap-1.5">
          <h1 className="wordmark-shimmer select-none text-5xl font-bold tracking-[0.14em]">UCXP</h1>
          <p className="select-none text-[10px] font-medium tracking-[0.5em] text-muted-foreground">
            MESSENGER
          </p>
        </div>

        <Tabs value={mode} onValueChange={switchMode}>
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="signin">Sign in</TabsTrigger>
            <TabsTrigger value="register">Create account</TabsTrigger>
          </TabsList>
        </Tabs>

        <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
          {mode === 'register' && (
            <div className="flex flex-col gap-2">
              <Label htmlFor="displayName">Display name</Label>
              <Input
                id="displayName"
                name="displayName"
                autoComplete="nickname"
                placeholder="Ada Lovelace"
                value={displayName}
                onChange={e => setDisplayName(e.target.value)}
                disabled={busy}
                maxLength={64}
                required
              />
            </div>
          )}
          <div className="flex flex-col gap-2">
            <Label htmlFor="username">Username</Label>
            <Input
              id="username"
              name="username"
              autoComplete="username"
              autoCapitalize="none"
              placeholder="ada"
              value={username}
              onChange={e => setUsername(e.target.value.toLowerCase())}
              disabled={busy}
              maxLength={24}
              required
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
              placeholder="8+ characters"
              value={password}
              onChange={e => setPassword(e.target.value)}
              disabled={busy}
              minLength={8}
              required
            />
          </div>

          {error && (
            <p
              role="alert"
              className="rounded-xl border border-destructive/30 bg-destructive/10 px-4 py-2.5 text-sm text-destructive"
            >
              {error}
            </p>
          )}

          <Button type="submit" className="h-11 w-full" disabled={busy} aria-busy={busy}>
            {busy ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden />
                {mode === 'signin' ? 'Signing in' : 'Creating account'}
              </>
            ) : mode === 'signin' ? (
              'Sign in'
            ) : (
              'Create account'
            )}
          </Button>
        </form>

        <p className="flex items-center justify-center gap-1.5 text-center text-[11px] leading-snug text-muted-foreground">
          <ShieldCheck className="size-3.5 shrink-0 text-primary" aria-hidden />
          End-to-end encrypted with Wire Proteus. The server can never read your messages.
        </p>
      </motion.div>
    </div>
  )
}
