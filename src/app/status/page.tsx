import type { Metadata } from 'next'
import Link from 'next/link'
import { SiteFooter, SiteHeader } from '@/components/marketing/site-chrome'
import { StatusBoard } from './status-board'

export const metadata: Metadata = {
  title: 'System status — UCXP Messenger',
  description:
    'Live readiness of UCXP Messenger: application process, the durable PostgreSQL query engine and schema, the encrypted vault mirror, and attachment storage. Served from the same probe the hosting platforms use.',
  robots: { index: true, follow: true },
}

const notGreen: Array<[string, string]> = [
  [
    'A green build proves the compiler was happy',
    'It cannot prove the storage answers. Next.js will happily compile a bundle that cannot reach its database engine or its vault, and fail every write at runtime — that failure used to look identical to a broken deploy.',
  ],
  [
    'Engine green proves a query ran, not that data is yours',
    'The probe runs a real round-trip, but only your own account proves ownership. A green engine means the storage answers — not that the records are yours.',
  ],
  [
    'Red here is specific on purpose',
    'Each row names the exact thing that is missing — an engine file, a table, a mirror flag — instead of collapsing everything into one "something went wrong".',
  ],
]

const recovery: Array<[string, string]> = [
  ['Database red', 'The deployment cannot open or query the database (hosted PostgreSQL in the standard deployment, the embedded SQLite fallback otherwise). Read the platform logs at the timestamp shown above, then redeploy — boot hydration rebuilds the engine from the vault.'],
  ['Schema red', 'The engine answers but this build\'s tables are missing — the embedded bootstrap DDL did not apply. Redeploy so boot applies it and hydration refills the engine from the vault.'],
  ['Vault mirror disabled', 'The mirror reports disabled only when UCXP_DISK_MIRROR=0 is set explicitly — that flag switches off the disk mirror that makes storage survive redeploys. Remove it unless the opt-out was deliberate.'],
  ['Postgres mirror not mirroring', 'The durability connector mirrors every encrypted vault object to the hosted Postgres database. If it shows "not configured" or the daemon is not alive, new signups are only on the local disk — read /api/internal/persistence-status and redeploy with the persistence config.'],
  ['Application red', 'The process is up but reporting its own failure — read the platform logs at the timestamp shown above.'],
]

export default function StatusPage() {
  return (
    <div className="flex min-h-dvh flex-col bg-[#f7f9fc] text-[#18232f]">
      <SiteHeader />
      <main className="mx-auto w-full max-w-4xl flex-1 px-5 pb-20">
        <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#0078fc]">Operations</p>
        <h1 className="mt-3 text-3xl font-black tracking-tight sm:text-4xl">System status</h1>
        <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-[#3c445e]">
          This page reads the same <code className="rounded bg-black/5 px-1.5 py-0.5 text-[13px]">/api/health</code>{' '}
          probe the hosting platform uses for readiness, and shows each check separately. If a check is
          red, the app is telling you exactly what is missing — that is the whole point of the page.
        </p>

        <StatusBoard />

        <h2 className="mt-14 text-xl font-extrabold tracking-tight">What a green light does not mean</h2>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          {notGreen.map(([title, body]) => (
            <div key={title} className="rounded-2xl border border-black/5 bg-white p-4 shadow-sm">
              <p className="text-[13.5px] font-extrabold leading-snug text-[#18232f]">{title}</p>
              <p className="mt-2 text-[13px] leading-relaxed text-[#3c445e]">{body}</p>
            </div>
          ))}
        </div>

        <h2 className="mt-14 text-xl font-extrabold tracking-tight">If something is red</h2>
        <div className="mt-4 divide-y divide-black/5 overflow-hidden rounded-2xl border border-black/5 bg-white shadow-sm">
          {recovery.map(([label, action]) => (
            <div key={label} className="flex flex-col gap-1 px-4 py-3.5 sm:flex-row sm:items-baseline sm:gap-6">
              <p className="w-full text-[13px] font-bold text-[#18232f] sm:w-64 sm:flex-none">{label}</p>
              <p className="text-[13px] leading-relaxed text-[#3c445e]">{action}</p>
            </div>
          ))}
        </div>

        <div className="mt-12 flex flex-wrap gap-3">
          <Link
            href="/security"
            className="rounded-xl border border-black/10 bg-white px-4 py-2.5 text-[13px] font-bold text-[#18232f] hover:border-[#0078fc]/40"
          >
            How the security model works
          </Link>
          <Link
            href="/about"
            className="rounded-xl border border-black/10 bg-white px-4 py-2.5 text-[13px] font-bold text-[#18232f] hover:border-[#0078fc]/40"
          >
            Architecture overview
          </Link>
          <Link
            href="/"
            className="rounded-xl border border-black/10 bg-white px-4 py-2.5 text-[13px] font-bold text-[#18232f] hover:border-[#0078fc]/40"
          >
            Back to the landing page
          </Link>
        </div>
      </main>
      <SiteFooter />
    </div>
  )
}
