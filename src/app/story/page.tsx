import type { Metadata } from 'next'
import Link from 'next/link'
import { Reveal } from '@/components/marketing/reveal'
import { SiteFooter, SiteHeader } from '@/components/marketing/site-chrome'

// ─────────────────────────────────────────────────────────────
// /story — the build story.
//
// Every date, count and claim on this page comes from the
// repository itself: commit subjects on main, the migration
// folder, the theme registry, the i18n dictionaries and the
// test-suite documentation in AGENTS.md. Nothing is projected
// or promised that the code does not already contain.
// ─────────────────────────────────────────────────────────────

export const metadata: Metadata = {
  title: 'The build story — UCXP Messenger',
  description:
    'From a sanitized first release to an investor-ready messenger: the real engineering timeline of UCXP Messenger, told from the commit history.',
  alternates: { canonical: '/story' },
  openGraph: {
    title: 'The UCXP build story',
    description: '80+ commits, 8 migrations, one deploy that refused to start — and what fixed it.',
    type: 'article',
  },
}

type Phase = {
  date: string
  title: string
  body: string
  tags: string[]
}

const PHASES: Phase[] = [
  {
    date: '29 November 2026',
    title: 'A sanitized first release',
    body: 'The first public commit: a fullscreen glass call UI, E2EE messaging, the privacy system, and sixteen browser-verified bugfix rounds — released as a single sanitized commit with no database, no secrets and no history.',
    tags: ['first release', '16 bugfix rounds'],
  },
  {
    date: '30 November – 4 December',
    title: 'Username-only auth and the pristine-database contract',
    body: 'Email columns were dropped from every account table — the system became username-only. The database export surface was removed, everything at rest was sealed, and the owner bootstrap was rebuilt so the reserved @ucxp handle can be claimed only on a zero-user database. Deployability was proven from an isolated /tmp build: exit 0, server boots, landing 200, zero accounts.',
    tags: ['no emails anywhere', 'at-rest sealing', 'pristine-deploy proof'],
  },
  {
    date: '19–20 December',
    title: 'The 1.0 rebuild and the audit waves',
    body: 'The messenger was rebuilt on the wire engine: live-verified E2E encryption, calls, media operations and the realtime relay. Then came the hardening waves — pin/mute/archive, saved messages, the walk-by bystander guard, seventeen numbered bug rounds, an independent audit wave with nine findings (all fixed and regression-verified), group governance fixes proven in three simultaneous browser sessions, and an external vault mirror that survived a total workspace wipe.',
    tags: ['1.0 rebuild', 'audit wave: 9 findings, all fixed', '3-session E2E proof'],
  },
  {
    date: '20 December',
    title: 'Supabase, teams and the single-manager rule',
    body: 'Persistence moved to Supabase PostgreSQL behind deny-by-default row-level security, with an isolated teams universe (username@team, one manager per team, least-privilege column grants). The same day the realtime relay was pulled back from a crash that could kill it on a hung auth endpoint, and database latency was cut from ~527 ms to ~107 ms per statement by switching to the pg driver adapter.',
    tags: ['RLS deny-by-default', 'teams universe', '527→107 ms per statement'],
  },
  {
    date: '21 December',
    title: 'The investor surface and the deploy that refused to start',
    body: 'Public status, security, investors, press and changelog pages shipped; Render became one click. Then the platform kept answering “there was a problem deploying the code” — and the hunt found the real culprits, one by one. Each fix below is a commit on main.',
    tags: ['public surface', 'deploy forensics'],
  },
  {
    date: '22 December',
    title: 'Hardening to a close',
    body: 'Six foreign keys gained indexes, thirteen dead grants were closed, and the table audit was published. The relay now revokes kicked members immediately instead of letting them keep receiving group traffic. The shell gained a standalone /settings page and this build-story page.',
    tags: ['8 migrations total', 'live revocation'],
  },
  {
    date: '22 December',
    title: 'File-first storage: the vault becomes the database',
    body: 'Supabase and PostgreSQL were dropped entirely. Every account, mailbox, group conversation and team now lives as human-readable JSONC — E2EE ciphertext only — in per-user folders (data/users/<handle>/) and per-team folders (data/teams/<slug>/) under data/. The vault is mirrored to a hosted Postgres database, so storage survives redeploys by construction, and an embedded SQLite file under db/ serves as the query engine, rebuilt from the vault on boot by hydration if it is ever lost.',
    tags: ['file-first vault', 'postgres-mirrored', 'redeploy-proof by construction'],
  },
]

const DEPLOY_FIXES: [string, string][] = [
  ['Bind Next to every interface', 'The container always sets HOSTNAME to its own name, so Next bound one internal interface while the gateway proxied localhost — the health check never connected. HOSTNAME=0.0.0.0 is now unconditional.'],
  ['Prefer Node in the platform start scripts', "Next's standalone output is documented for Node; the start path fell back to runtime quirks under bun. The scripts now prefer node and only fall back when node is absent."],
  ['Generate the Prisma client during build', 'A fresh clone never generated the Prisma client before building, so the build failed on day one. prisma generate now runs inside the build itself.'],
  ['Anchor the export/ ignore rule', 'An ignore pattern silently hid an API route from every deploy — the route existed in the repo and never shipped. The rule is now anchored so it cannot swallow source again.'],
  ['Make the Prisma runtime self-contained', 'The generated client required its runtime by a bare specifier that only resolves inside a checkout — on a deploy host the package root is the filesystem root, the instrumentation hook died, and every request answered 500. The build now vendors the runtime next to the generated client and uses relative requires.'],
  ['Shrink the deploy artifact', 'The lockfile the host could not read and dead weight were dropped so the packaged artifact carries only what the server needs.'],
]

const STATS: [string, string][] = [
  ['80+', 'commits on main'],
  ['8', 'versioned migrations'],
  ['42', 'interface themes'],
  ['6', 'languages, full parity'],
]

const SUITES: [string, string, string][] = [
  ['39', 'row-level-security assertions', 'a deny-by-default policy is only real if every table proves it'],
  ['75', 'HTTP + team assertions in the end-to-end suite', 'the personal and team identity universes never touch each other'],
  ['37', 'isolation, deletion, team and RLS checks', 'security-suite runs on any checkout, not just one machine'],
]

function StatBand() {
  return (
    <div className="mx-auto grid w-full max-w-6xl grid-cols-2 gap-px overflow-hidden rounded-2xl bg-black/5 ring-1 ring-black/5 sm:grid-cols-4">
      {STATS.map(([value, label]) => (
        <div key={label} className="bg-white px-6 py-6 text-center">
          <p className="text-3xl font-black tracking-tight text-[#18232f]">{value}</p>
          <p className="mt-1 text-[12px] font-semibold text-[#667284]">{label}</p>
        </div>
      ))}
    </div>
  )
}

export default function StoryPage() {
  return (
    <div className="flex min-h-dvh flex-col bg-[#f7f9fc] text-[#18232f]">
      <SiteHeader />
      <main className="mx-auto w-full max-w-4xl flex-1 px-5 pb-20">

        {/* Hero */}
        <Reveal>
          <p className="mt-6 text-[11px] font-bold uppercase tracking-[0.2em] text-[#0078fc]">The build story</p>
          <h1 className="mt-3 text-3xl font-black leading-[1.08] tracking-[-0.02em] sm:text-[44px]">
            Twenty-three days from a sanitized
            first commit to an investor-ready messenger.
          </h1>
          <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-[#3c445e]">
            Between 29 November and 22 December 2026, UCXP Messenger was rebuilt, audited, broken
            by its own deploy pipeline, and put back together — with every step recorded as a
            commit you can read. This page is that history, not a roadmap: everything below
            already exists in the repository.
          </p>
        </Reveal>

        <Reveal className="mt-10" delay={80}>
          <StatBand />
        </Reveal>

        {/* Timeline */}
        <section aria-label="Timeline" className="mt-14">
          <h2 className="text-2xl font-extrabold tracking-tight">The timeline</h2>
          <ol className="mt-6 space-y-5">
            {PHASES.map((phase, i) => (
              <li key={phase.date}>
                <Reveal delay={i * 60}>
                  <article className="rounded-2xl bg-white p-5 ring-1 ring-black/5 sm:p-6">
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#0078fc]">{phase.date}</p>
                      <span aria-hidden className="hidden text-[#94a0b2] sm:inline">·</span>
                      <p className="text-[12px] font-semibold text-[#94a0b2]">phase {i + 1} of {PHASES.length}</p>
                    </div>
                    <h3 className="mt-2 text-[19px] font-extrabold tracking-tight">{phase.title}</h3>
                    <p className="mt-2 text-[14px] leading-relaxed text-[#3c445e]">{phase.body}</p>
                    <ul className="mt-3 flex flex-wrap gap-2" aria-label="tags">
                      {phase.tags.map((tag) => (
                        <li
                          key={tag}
                          className="rounded-full bg-[#f2f6fd] px-3 py-1 text-[11px] font-bold text-[#2f6fd8]"
                        >
                          {tag}
                        </li>
                      ))}
                    </ul>
                  </article>
                </Reveal>
              </li>
            ))}
          </ol>
        </section>

        {/* The deploy that failed */}
        <section aria-labelledby="deploy-heading" className="mt-14">
          <Reveal>
            <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#0078fc]">Forensics</p>
            <h2 id="deploy-heading" className="mt-2 text-2xl font-extrabold tracking-tight">
              The deploy that said “there was a problem deploying the code”
            </h2>
            <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-[#3c445e]">
              The platform answered with a generic failure page — no request id, no markup of ours,
              nothing from the app. The code, the build, the bundle layout and the boot command
              were proven sound from a fresh clone first; then the real causes surfaced one by one.
              Each of these is a commit on main:
            </p>
          </Reveal>
          <div className="mt-6 space-y-4">
            {DEPLOY_FIXES.map(([title, body], i) => (
              <Reveal key={title} delay={i * 50}>
                <div className="flex gap-4 rounded-2xl bg-white p-5 ring-1 ring-black/5">
                  <span
                    aria-hidden
                    className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-[#18232f] text-[13px] font-black text-white"
                  >
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <div>
                    <h3 className="text-[15px] font-extrabold tracking-tight">{title}</h3>
                    <p className="mt-1.5 text-[13.5px] leading-relaxed text-[#3c445e]">{body}</p>
                  </div>
                </div>
              </Reveal>
            ))}
          </div>
          <Reveal delay={120}>
            <p className="mt-5 rounded-2xl bg-[#f2f6fd] p-5 text-[13.5px] leading-relaxed text-[#2f4468] ring-1 ring-[#0078fc]/15">
              The full write-up, including exactly what to check in a platform build log, lives at{' '}
              <code className="rounded bg-white px-1.5 py-0.5 text-[12px]">docs/ZAI-DEPLOY-DIAGNOSIS.md</code>{' '}
              in the repository.
            </p>
          </Reveal>
        </section>

        {/* Verification contract */}
        <section aria-labelledby="verify-heading" className="mt-14">
          <Reveal>
            <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#0078fc]">The contract</p>
            <h2 id="verify-heading" className="mt-2 text-2xl font-extrabold tracking-tight">
              How every change is verified
            </h2>
            <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-[#3c445e]">
              The repository carries an explicit working agreement — the commit history is
              append-only, secrets never enter the tree, shared databases are only ever touched by
              versioned migrations, and no test may be reported that was not actually run. Three
              suites back the messenger:
            </p>
          </Reveal>
          <div className="mt-6 grid gap-4 sm:grid-cols-3">
            {SUITES.map(([count, label, why], i) => (
              <Reveal key={label} delay={i * 60}>
                <div className="h-full rounded-2xl bg-white p-5 ring-1 ring-black/5">
                  <p className="text-3xl font-black tracking-tight text-[#18232f]">{count}</p>
                  <p className="mt-1 text-[13px] font-bold leading-snug text-[#18232f]">{label}</p>
                  <p className="mt-2 text-[12.5px] leading-relaxed text-[#667284]">{why}</p>
                </div>
              </Reveal>
            ))}
          </div>
          <Reveal delay={140}>
            <p className="mt-5 text-[13.5px] leading-relaxed text-[#667284]">
              A typecheck must stay at zero errors, the security suite runs on any checkout, and
              the honest limits are stated everywhere they matter: UCXP Messenger has not received
              an independent security audit and does not claim Signal-equivalent security.
            </p>
          </Reveal>
        </section>

        {/* CTA */}
        <Reveal delay={80}>
          <section className="mt-16 overflow-hidden rounded-3xl bg-[#18232f] px-6 py-10 text-center sm:px-10">
            <h2 className="text-2xl font-black tracking-tight text-white sm:text-3xl">
              The story is the commit log. The product is running.
            </h2>
            <p className="mx-auto mt-3 max-w-xl text-[14px] leading-relaxed text-white/70">
              Walk the messenger yourself, or put a team behind the single-manager door.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <Link
                href="/signin"
                className="rounded-xl bg-white px-5 py-2.5 text-sm font-bold text-[#18232f] transition hover:bg-white/90"
              >
                Open the messenger
              </Link>
              <Link
                href="/team"
                className="rounded-xl px-5 py-2.5 text-sm font-bold text-white ring-1 ring-white/25 transition hover:bg-white/10"
              >
                See team workspaces
              </Link>
            </div>
          </section>
        </Reveal>
      </main>
      <SiteFooter />
    </div>
  )
}
