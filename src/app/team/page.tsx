import Link from 'next/link'
import {
  ArrowRight,
  Building2,
  Fingerprint,
  KeyRound,
  Layers,
  ScrollText,
  ShieldCheck,
  UserCog,
  Users,
} from 'lucide-react'
import { Reveal } from '@/components/marketing/reveal'
import { SiteFooter, SiteHeader } from '@/components/marketing/site-chrome'

const GOVERNANCE = [
  {
    step: '01',
    title: 'One manager creates the workspace',
    body:
      'The person who registers a team becomes its Team Manager. That is a single seat, not a role you can grant to a second person — ownership moves only through an explicit transfer.',
  },
  {
    step: '02',
    title: 'Members are provisioned, not self-served',
    body:
      'The manager issues username@team handles, sets or resets credentials, and decides whether a new member starts active or waits for approval.',
  },
  {
    step: '03',
    title: 'Authority is enforced twice',
    body:
      'Every manager action is checked in the Next.js API layer and again against the digest-checked membership record in the vault. A member who edits the request still gets refused — the record, not the request, decides.',
  },
]

const FEATURES = [
  {
    icon: Building2,
    title: 'Isolated tenant',
    body:
      'Teams live in their own vault folder with their own sessions. A team handle cannot sign in to a personal account, and a personal session cannot read a single team record.',
  },
  {
    icon: UserCog,
    title: 'Single-manager governance',
    body:
      'Provision, approve, deactivate, reset credentials, set retention. One accountable owner per workspace, with an audit entry for every action taken.',
  },
  {
    icon: KeyRound,
    title: 'username@team credentials',
    body:
      'Handles are namespaced by workspace, so alex@acme and alex@globex are different people and never collide.',
  },
  {
    icon: ScrollText,
    title: 'Audit trail',
    body:
      'Manager actions and security events are recorded with actor, target and timestamp. Only the manager can read the log.',
  },
  {
    icon: ShieldCheck,
    title: 'Vault-checked access',
    body:
      'The Next.js API layer checks every request against the membership record in the vault: your own membership, the channels you belong to, and nothing else.',
  },
  {
    icon: Layers,
    title: 'Retention controls',
    body:
      'Set how long messages live at the workspace level. Deactivating a member ends their sessions immediately without deleting the history they contributed.',
  },
]

const COMPARISON: Array<[string, string, string]> = [
  ['Who creates accounts', 'You, on your own device', 'The workspace manager'],
  ['Handle format', '@handle', 'username@team'],
  ['Who can reset a password', 'You', 'The Team Manager'],
  ['Visibility of members', 'Nobody — discovery is by handle', 'The manager sees the roster'],
  ['Who reads the audit log', 'You see your own security events', 'The manager sees workspace events'],
]

export default function TeamsPage() {
  return (
    <div className="flex min-h-dvh flex-col bg-[#f7f9fc] text-[#18232f]">
      <SiteHeader />

      <main className="flex-1">
        <section className="mx-auto w-full max-w-6xl px-5 pb-10 pt-8">
          <div className="grid items-center gap-10 lg:grid-cols-[1.05fr_0.95fr]">
            <div>
              <p className="inline-flex items-center gap-2 rounded-full bg-[#0078fc]/10 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.18em] text-[#0078fc]">
                <Users className="h-3.5 w-3.5" /> Teams
              </p>
              <h1 className="mt-4 text-4xl font-extrabold leading-[1.05] tracking-tight sm:text-5xl">
                A workspace where one person is accountable.
              </h1>
              <p className="mt-5 max-w-xl text-[15.5px] leading-relaxed text-[#3c445e]">
                UCXP Teams gives an organisation its own isolated messenger with
                username@team handles and a single Team Manager who provisions the
                roster. Personal accounts and team accounts never share a folder, a
                session or a sign-in door.
              </p>
              <div className="mt-7 flex flex-wrap items-center gap-3">
                <Link
                  href="/team/signup"
                  className="inline-flex items-center gap-2 rounded-xl bg-[#0078fc] px-5 py-3 text-[14px] font-bold text-white shadow-[0_10px_24px_-12px_rgba(0,120,252,0.9)] transition hover:brightness-110"
                >
                  Create a workspace <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  href="/team/signin"
                  className="inline-flex items-center gap-2 rounded-xl px-5 py-3 text-[14px] font-bold text-[#3c445e] transition hover:bg-[#0078fc]/5 hover:text-[#0078fc]"
                >
                  Sign in for Teams
                </Link>
              </div>
              <p className="mt-4 text-[12.5px] font-semibold text-[#7b8798]">
                No email required. Handles are issued by the manager, not the platform.
              </p>
            </div>

            <div className="relative">
              <div className="absolute -inset-6 -z-10 rounded-[36px] bg-gradient-to-br from-[#0078fc]/12 via-transparent to-[#7c5cff]/12 blur-2xl" />
              <div className="rounded-3xl border border-[#e3e9f2] bg-white p-5 shadow-[0_24px_60px_-32px_rgba(24,35,47,0.35)]">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#5a6678]">
                    Acme Robotics
                  </p>
                  <span className="rounded-full bg-[#e8f7ef] px-2 py-0.5 text-[10.5px] font-bold text-[#0f8a52]">
                    4 members
                  </span>
                </div>
                <ul className="mt-4 space-y-2">
                  {[
                    ['alex@acme', 'Manager', true],
                    ['sam@acme', 'Member', false],
                    ['rita@acme', 'Member', false],
                    ['nina@acme', 'Invited', false],
                  ].map(([handle, role, manager]) => (
                    <li
                      key={String(handle)}
                      className="flex items-center justify-between rounded-xl border border-[#eef2f8] bg-[#fbfcfe] px-3 py-2.5"
                    >
                      <span className="flex items-center gap-2 text-[13px] font-semibold">
                        <span className="grid h-7 w-7 place-items-center rounded-full bg-[#0078fc]/10 text-[11px] font-bold text-[#0078fc]">
                          {String(handle).slice(0, 1).toUpperCase()}
                        </span>
                        {handle}
                      </span>
                      <span
                        className={
                          manager
                            ? 'rounded-full bg-[#eef4ff] px-2 py-0.5 text-[10.5px] font-bold text-[#0078fc]'
                            : 'rounded-full bg-black/[0.03] px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-wide text-[#5a6678]'
                        }
                      >
                        {role}
                      </span>
                    </li>
                  ))}
                </ul>
                <p className="mt-4 rounded-xl bg-[#f4f7fc] px-3 py-2.5 text-[11.5px] font-semibold text-[#4a566b]">
                  Only the manager can add, deactivate or reset these accounts.
                </p>
              </div>
            </div>
          </div>
        </section>

        <section className="mx-auto w-full max-w-6xl px-5 py-12">
          <Reveal>
            <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
              Single-manager governance, in three steps
            </h2>
            <div className="mt-7 grid gap-4 md:grid-cols-3">
              {GOVERNANCE.map((g) => (
                <article
                  key={g.step}
                  className="flex h-full flex-col rounded-2xl border border-[#e3e9f2] bg-white p-5 shadow-[0_16px_40px_-30px_rgba(24,35,47,0.4)]"
                >
                  <p className="text-[11px] font-bold tracking-[0.2em] text-[#0078fc]">{g.step}</p>
                  <h3 className="mt-2 text-[15px] font-bold">{g.title}</h3>
                  <p className="mt-2 text-[13.5px] leading-relaxed text-[#4a566b]">{g.body}</p>
                </article>
              ))}
            </div>
          </Reveal>
        </section>

        <section className="mx-auto w-full max-w-6xl px-5 py-6">
          <Reveal>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {FEATURES.map(({ icon: Icon, title, body }) => (
                <article
                  key={title}
                  className="rounded-2xl border border-[#e3e9f2] bg-white p-5 transition hover:border-[#0078fc]/35 hover:shadow-[0_18px_40px_-30px_rgba(0,120,252,0.6)]"
                >
                  <span className="grid h-9 w-9 place-items-center rounded-xl bg-[#0078fc]/10 text-[#0078fc]">
                    <Icon className="h-4.5 w-4.5" />
                  </span>
                  <h3 className="mt-3 text-[14.5px] font-bold">{title}</h3>
                  <p className="mt-1.5 text-[13px] leading-relaxed text-[#4a566b]">{body}</p>
                </article>
              ))}
            </div>
          </Reveal>
        </section>

        <section className="mx-auto w-full max-w-6xl px-5 py-12">
          <Reveal>
            <div className="overflow-hidden rounded-3xl border border-[#e3e9f2] bg-white">
              <div className="grid gap-0 md:grid-cols-3">
                <div className="bg-[#0d1b2a] p-6 text-white">
                  <Fingerprint className="h-5 w-5 text-[#6fb2ff]" />
                  <h2 className="mt-3 text-xl font-extrabold tracking-tight">
                    Personal and Teams never meet
                  </h2>
                  <p className="mt-2 text-[13px] leading-relaxed text-white/70">
                    Separate folders, separate sessions, separate policies. The only
                    thing they share is the vault root.
                  </p>
                </div>
                <div className="md:col-span-2">
                  <table className="w-full text-left text-[13px]">
                    <thead>
                      <tr className="border-b border-[#eef2f8] text-[11px] uppercase tracking-[0.12em] text-[#94a0b2]">
                        <th className="px-5 py-3 font-bold"> </th>
                        <th className="px-5 py-3 font-bold">Personal</th>
                        <th className="px-5 py-3 font-bold">Teams</th>
                      </tr>
                    </thead>
                    <tbody>
                      {COMPARISON.map(([label, personal, team]) => (
                        <tr key={label} className="border-b border-[#f2f5fa] last:border-0">
                          <td className="px-5 py-3 font-semibold text-[#3c445e]">{label}</td>
                          <td className="px-5 py-3 text-[#5a6678]">{personal}</td>
                          <td className="px-5 py-3 text-[#5a6678]">{team}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </Reveal>
        </section>

        <section className="mx-auto w-full max-w-6xl px-5 pb-16">
          <Reveal>
            <div className="rounded-3xl bg-gradient-to-br from-[#0078fc] to-[#5b8cff] px-6 py-10 text-center text-white">
              <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">
                Bring your team in under a minute
              </h2>
              <p className="mx-auto mt-3 max-w-xl text-[14px] leading-relaxed text-white/85">
                Name the workspace, pick your handle, and the console is yours. Members
                join with the credentials you issue.
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <Link
                  href="/team/signup"
                  className="inline-flex items-center gap-2 rounded-xl bg-white px-5 py-3 text-[14px] font-bold text-[#0078fc] transition hover:bg-white/90"
                >
                  Sign up for Teams <ArrowRight className="h-4 w-4" />
                </Link>
                <Link
                  href="/team/signin"
                  className="inline-flex items-center gap-2 rounded-xl border border-white/40 px-5 py-3 text-[14px] font-bold text-white transition hover:bg-white/10"
                >
                  Sign in for Teams
                </Link>
              </div>
            </div>
          </Reveal>
        </section>

        <section className="mx-auto w-full max-w-3xl px-5 pb-20">
          <h2 className="text-xl font-extrabold tracking-tight">Questions managers ask</h2>
          <div className="mt-4 space-y-2.5">
            {[
              [
                'Can a team have two managers?',
                'No. One workspace has exactly one Team Manager. Ownership can be transferred explicitly, and the transfer is written to the audit log.',
              ],
              [
                'Can a member read another channel?',
                'Only channels they are a member of. The rule is checked in the Next.js API layer against the membership record in the vault, not in the UI, so it holds even if someone calls the API directly.',
              ],
              [
                'What happens when I deactivate someone?',
                'Their sessions are revoked immediately and they can no longer sign in. The messages they already sent stay in the history.',
              ],
              [
                'Do team accounts use email?',
                'No. A handle is username@team plus a password the manager sets. There is no email address anywhere in the system.',
              ],
            ].map(([q, a]) => (
              <details
                key={q}
                className="group rounded-xl border border-[#e3e9f2] bg-white px-4 py-3 open:shadow-[0_12px_30px_-24px_rgba(24,35,47,0.5)]"
              >
                <summary className="cursor-pointer list-none text-[13.5px] font-bold marker:hidden">
                  {q}
                </summary>
                <p className="mt-2 text-[13px] leading-relaxed text-[#4a566b]">{a}</p>
              </details>
            ))}
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  )
}
