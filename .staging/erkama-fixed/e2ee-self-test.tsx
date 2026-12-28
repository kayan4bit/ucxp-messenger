'use client'

// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — E2EE SELF-TEST (in-browser crypto proofs).
//
// Runs the REAL algorithm stack (WebCrypto: ECDH-P256 → HKDF →
// AES-256-GCM + ECDSA-P256 signatures) with FRESH THROWAWAY KEYS
// — never touches the user's identity — and proves live, inside
// the user's own browser, that the cipher suite does what it
// claims: roundtrip, transplant rejection, sender-spoof
// rejection, kind-retag rejection, tamper rejection, signature
// verify + transplant rejection.
// ─────────────────────────────────────────────────────────────

import { useCallback, useState } from 'react'
import { CheckCircle2, ShieldCheck, XCircle } from 'lucide-react'
import { ErkButton, NDotText } from '@/components/ucxp/primitives'

interface ProofRow {
  name: string
  ok: boolean
  ms: number
}

const AAD_PREFIX = 'UCXP-AADV1'
const SIG_PREFIX_V2 = 'UCXP-SIGV2'
const aad = (conv: string, sender: string, kind: string) =>
  [AAD_PREFIX, conv, sender, kind].join('|')
const sigInput = (conv: string, iv: string, ct: string) =>
  [SIG_PREFIX_V2, conv, iv, ct].join('|')

const b64 = (b: ArrayBuffer | Uint8Array) => {
  const bytes = b instanceof Uint8Array ? b : new Uint8Array(b)
  let bin = ''
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  }
  return btoa(bin)
}
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
const rand = (n: number) => crypto.getRandomValues(new Uint8Array(n))
const te = new TextEncoder()
const td = new TextDecoder()

async function genPair(): Promise<{ dh: CryptoKeyPair; sig: CryptoKeyPair }> {
  return {
    dh: (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
      'deriveBits',
    ])) as CryptoKeyPair,
    sig: (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
      'sign',
      'verify',
    ])) as CryptoKeyPair,
  }
}

async function convKey(mine: CryptoKeyPair, peerPub: CryptoKey, conversationId: string) {
  const secret = await crypto.subtle.deriveBits({ name: 'ECDH', public: peerPub }, mine.privateKey, 256)
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits'])
  const okm = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: te.encode(conversationId),
      info: te.encode('ERKAMA-CONV-KEY-v1'),
    },
    base,
    256,
  )
  return crypto.subtle.importKey('raw', okm, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

async function seal(
  key: CryptoKey,
  text: string,
  conv: string,
  sender: string,
  kind: string,
): Promise<{ iv: string; ct: string }> {
  const iv = rand(12)
  const ct = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: te.encode(aad(conv, sender, kind)) },
    key,
    te.encode(text),
  )
  return { iv: b64(iv), ct: b64(ct) }
}

async function openSeal(
  key: CryptoKey,
  iv: string,
  ct: string,
  conv: string,
  sender: string,
  kind: string,
): Promise<string> {
  const pt = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: unb64(iv), additionalData: te.encode(aad(conv, sender, kind)) },
    key,
    unb64(ct),
  )
  return td.decode(pt)
}

/** Run the full proof suite; resolves to per-proof rows. */
async function runProofs(): Promise<ProofRow[]> {
  const rows: ProofRow[] = []
  const step = async (name: string, fn: () => Promise<boolean>) => {
    const t0 = performance.now()
    let ok = false
    try {
      ok = await fn()
    } catch {
      ok = false
    }
    rows.push({ name, ok, ms: Math.round(performance.now() - t0) })
  }
  const threw = async (fn: () => Promise<unknown>) => {
    try {
      await fn()
      return false
    } catch {
      return true
    }
  }

  const A = await genPair()
  const B = await genPair()
  const conv = 'selftest-' + b64(rand(8)).replace(/[+/=]/g, '')
  const keyA = await convKey(A.dh, (B.dh as CryptoKeyPair).publicKey, conv)
  const keyB = await convKey(B.dh, (A.dh as CryptoKeyPair).publicKey, conv)

  const PLAIN = 'SELFTEST √ émoji 🔴 sealed-client-side'
  const env = await seal(keyA, PLAIN, conv, 'peerA', 'TEXT')

  await step('E2EE ROUNDTRIP A→B (ECDH+HKDF+AES-GCM)', async () =>
    (await openSeal(keyB, env.iv, env.ct, conv, 'peerA', 'TEXT')) === PLAIN,
  )
  await step('TRANSPLANT REJECTION (wrong room AAD)', () =>
    threw(() => openSeal(keyB, env.iv, env.ct, 'other-room', 'peerA', 'TEXT')),
  )
  await step('SENDER-SPOOF REJECTION (wrong sender AAD)', () =>
    threw(() => openSeal(keyB, env.iv, env.ct, conv, 'peerB', 'TEXT')),
  )
  await step('KIND-RETAG REJECTION (wrong kind AAD)', () =>
    threw(() => openSeal(keyB, env.iv, env.ct, conv, 'peerA', 'IMAGE')),
  )
  await step('TAMPER REJECTION (GCM auth tag)', () => {
    const flipped = env.ct.slice(0, -2) + (env.ct.endsWith('AA') ? 'BB' : 'AA')
    return threw(() => openSeal(keyB, env.iv, flipped, conv, 'peerA', 'TEXT'))
  })
  await step('SIGNATURE VERIFY (ECDSA conv+iv+ct)', async () => {
    const sig = await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      (A.sig as CryptoKeyPair).privateKey,
      te.encode(sigInput(conv, env.iv, env.ct)),
    )
    return crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      (A.sig as CryptoKeyPair).publicKey,
      sig,
      te.encode(sigInput(conv, env.iv, env.ct)),
    )
  })
  await step('SIGNATURE TRANSPLANT REJECTION', async () => {
    const sig = await crypto.subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      (A.sig as CryptoKeyPair).privateKey,
      te.encode(sigInput(conv, env.iv, env.ct)),
    )
    return !(await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      (A.sig as CryptoKeyPair).publicKey,
      sig,
      te.encode(sigInput('other-room', env.iv, env.ct)),
    ))
  })
  return rows
}

export function E2eeSelfTest() {
  const [running, setRunning] = useState(false)
  const [rows, setRows] = useState<ProofRow[] | null>(null)

  const run = useCallback(async () => {
    setRunning(true)
    setRows(null)
    try {
      setRows(await runProofs())
    } finally {
      setRunning(false)
    }
  }, [])

  const allOk = !!rows && rows.every((r) => r.ok)

  return (
    <div>
      <div className="hairline bg-white/[0.03] px-4 py-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <NDotText className="text-[10px] tracking-[0.16em] text-white" weight={700}>
              E2EE SELF-TEST
            </NDotText>
            <p className="mt-1 text-[11px] leading-snug text-white/45">
              Runs the real cipher suite live in YOUR browser with fresh throwaway keys — your
              identity keys are never touched.
            </p>
          </div>
          <ErkButton size="sm" variant="ghost" onClick={() => void run()} loading={running}>
            RUN
          </ErkButton>
        </div>

        {rows ? (
          <div className="mt-3">
            <div
              className={
                'font-ndot mb-2 flex items-center gap-2 border px-2.5 py-1.5 text-[9px] tracking-[0.16em] ' +
                (allOk
                  ? 'border-emerald-500/60 bg-emerald-500/10 text-emerald-400'
                  : 'border-erk-red/70 bg-erk-red/10 text-erk-red')
              }
            >
              {allOk ? <ShieldCheck size={13} aria-hidden /> : <XCircle size={13} aria-hidden />}
              {allOk
                ? `[E2EE::VERIFIED] ${rows.filter((r) => r.ok).length}/${rows.length} PROOFS PASS`
                : `[E2EE::FAILURE] — CIPHER SUITE BROKEN IN THIS BROWSER`}
            </div>
            <ul className="space-y-1" aria-label="E2EE proof results">
              {rows.map((r) => (
                <li key={r.name} className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="flex min-w-0 items-center gap-1.5">
                    {r.ok ? (
                      <CheckCircle2 size={12} className="shrink-0 text-emerald-400" aria-hidden />
                    ) : (
                      <XCircle size={12} className="shrink-0 text-erk-red" aria-hidden />
                    )}
                    <span className="truncate text-white/70">{r.name}</span>
                  </span>
                  <span className="font-ndot shrink-0 text-[8px] text-white/30">{r.ms}MS</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </div>
  )
}
