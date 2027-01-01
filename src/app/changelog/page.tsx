import type { Metadata } from 'next'
import { LegalLayout, LegalSection } from '@/components/marketing/site-chrome'

export const metadata: Metadata = {
  title: 'Changelog — UCXP Messenger',
  description: 'Every meaningful change to UCXP Messenger, newest first, with the reason it exists.',
}

type Entry = { date: string; title: string; items: string[] }

const ENTRIES: Entry[] = [
  {
    date: '1 January 2027',
    title: 'E2EE decryption outage fixed: five root causes in the handshake pipeline',
    items: [
      'Messages stuck as “Encrypted message” are gone. Reproduced with real browser sessions on two fresh accounts, then fixed at the root: prekey upload is single-flight (a concurrent signup can no longer orphan the peer’s public keys), a peer conversation the other side already created is adopted instead of racing a second X3DH, re-key rows carrying base64-wrapped seeds are now adopted correctly, sealed seed history is persisted per device so reloads keep old sessions readable, and seed resolution plus X3DH initiation are single-flight per conversation.',
      'Verified end to end in a real browser: first message, reply, and history after reload all decrypt in both directions.',
      'Deploy fix riding along: the standalone stage now ships public/ (robots.txt, manifest.webmanifest, sw.js and the landing gallery screenshots previously 404’d in production), plus an RFC 8615 security.txt API route with the /.well-known rewrite.',
      'Nothing OS dot-matrix UI pass on the live site, landing Blood Forge stats chips verified straight from the CI manifest (100 components / 326 tests), and the auth tabs no longer overlap on narrow phones.',
    ],
  },
  {
    date: '1 January 2027',
    title: 'Truthful operations copy: build provenance and the real architecture',
    items: [
      'The deployed stage ships without .git, so /api/build-info answered commit “unknown” in production. prepare-stage.sh now bakes a .build-info.json (HEAD commit, schema hash, lockfile hash) into the stage and the route reads it as a fallback — anyone can verify which source revision is live.',
      'Stale architecture copy corrected across the public pages: the status, about, security, features, privacy and investors pages now describe the real deployment (hosted PostgreSQL primary, ciphertext-only vault mirror, embedded SQLite as the boot-and-fallback engine) instead of the retired GitHub vault mirror and SQLite-only claims.',
      'This changelog also catches up on the 28–31 December work, which is documented in the entries below.',
    ],
  },
  {
    date: '30 December 2026',
    title: 'Wave 4: full post-quantum on every device, NOTHING OS default, Blood Playground',
    items: [
      'Pure post-quantum everywhere: ML-DSA-65 signatures and ML-KEM-1024 encapsulation run on every device — no hybrid fallback path left on by default.',
      'NOTHING OS is the default theme: the dot-matrix aesthetic (monochrome, dots, glyphs) now ships as the out-of-the-box look.',
      '3D Lab (40 features) and the Blood Playground land in one wave; playground programs persist in the editor and share via URL fragment.',
      'Blood Forge x3: the component count reached 100, every one verified by the real compiler, with a CI-verified manifest for fast verdicts.',
    ],
  },
  {
    date: '29 December 2026',
    title: 'Deploy outage root-caused: the packer was silently dropping Prisma',
    items: [
      'Every route answered 500 after a deploy because the package walker deduplicated the @prisma/client tree behind a symlink it had already visited under .next/. The stage now dereferences those symlinks into real copies and ships the static chunks with them.',
      'Signed prekey JWK parsing fixed — new conversations could neither send nor decrypt until this landed.',
      'Wave 2 message-render root-cause fix, six HIGH security fixes, resync performance and focus-mode polish.',
      'Background call connector (keeper service) and the signed APK release line continued in parallel.',
    ],
  },
  {
    date: '28 December 2026',
    title: 'Postgres-primary: durability is now the hosted database',
    items: [
      'The hosted PostgreSQL database became the primary query and durability store; the embedded SQLite engine stays as the boot-and-fallback layer that rebuilds from the vault.',
      'The Postgres vault bridge replaced the retired GitHub mirror: encrypted vault objects sync both ways (local writes reach Postgres within seconds; a redeployed host restores the whole vault before the app boots).',
      'Pooled-DB boot failure fixed; security.txt shipped; third-round audit re-verified every finding and swept all 1,102 packages.',
      'Walk-by guard v4 and the v4 effects pack landed with the switch.',
    ],
  },
  {
    date: '22 December 2026',
    title: 'File-first storage: Supabase dropped, the E2EE JSONC vault',
    items: [
      'PostgreSQL removed entirely — there is no external database service anymore. Canonical storage is file-first: every account, mailbox, group conversation and team lives as a human-readable JSONC file under data/ on the server, and all message content in those files is E2EE ciphertext only.',
      'Per-user and per-team folders: every new user gets data/users/<handle>/ at sign-up, and every team gets its own data/teams/<slug>/.',
      'The vault is mirrored to a hosted Postgres database, so storage survives redeploys by construction — a redeploy cannot erase accounts or chats.',
      'An embedded SQLite file under db/ is the local query engine, and boot hydration rebuilds the database from the vault if it is ever lost.',
    ],
  },
  {
    date: '22 December 2026',
    title: 'The deploy finally ships: Prisma made self-contained',
    items: [
      'Root cause of the recurring “there was a problem deploying the code” found with a diagnostic deployment: the generated Prisma client required its runtime by a bare specifier that only resolves when the bundle sits inside a checkout — on a deploy host the package root is the filesystem root, the instrumentation hook failed to load, and every request answered 500.',
      'The build now vendors @prisma/client into the generated client and rewrites the bare requires to relative paths (scripts/stage-prisma-runtime.mjs, wired after prune-standalone) — the standalone bundle depends on nothing outside its own directory.',
      'Start scripts never abort on a read-only /app: the writable location is $DATA_DIR and directory creation is best-effort.',
      'Diagnosis notes recorded in docs/ZAI-DEPLOY-DIAGNOSIS.md, including the finding that site-to-site HTTPS inside the platform is blocked.',
    ],
  },
  {
    date: '22 December 2026',
    title: 'The settings page, the build story, and a cleaner boot',
    items: [
      'New /settings route: the full settings surface (profile, privacy, notifications, sounds, security, sessions, data export, danger zone) now lives at a real URL, mounting the messenger shell with the sheet already open. Anonymous visitors are bounced to /signin by the same cookie-presence contract as /chat.',
      'New /story page: the build narrative told entirely from the repository — the real timeline, the deploy forensics, and the verification contract, with every number sourced from the commit history.',
      'Migrated middleware to the Next.js 16 proxy convention (same matcher, same redirect) — the deprecation warning is gone from the boot log.',
      'Fixed a genuine use-before-declaration in the face editor (the canvas mount ran from a binding declared below the call site).',
      'Advisory React Compiler-era lint rules are downgraded to warnings — visible, not failing — while the codebase migrates at its own pace.',
    ],
  },
  {
    date: '21 December 2026',
    title: 'Zero-touch deployment and a public operations surface',
    items: [
      'Render blueprint provisions PostgreSQL, injects both connection URLs, generates the seal key, and applies the versioned migrations on first boot. No manual step.',
      'Boot preflight runs `prisma migrate deploy` only when UCXP_AUTO_MIGRATE=1 — idempotent, never `db push`.',
      'New /status page renders the live readiness probe; new /security page states the mechanisms and the limits.',
      'The durability reconcile no longer reads from a disk mirror the host refuses to write.',
      'Unmatched /api/* paths answer JSON 404 instead of an HTML document.',
    ],
  },
  {
    date: '20 December 2026',
    title: 'Teams, RLS and the Postgres move',
    items: [
      'Prisma switched from SQLite to PostgreSQL with five versioned migrations.',
      'Isolated team workspaces: username@team handles, one manager per team, manager console, retention and security settings.',
      'Row-level security on every exposed table; anon and authenticated denied by default.',
      'Least-privilege column grants so TeamMember.passwordHash is not selectable by clients.',
    ],
  },
  {
    date: '19 December 2026',
    title: 'Privacy messenger features',
    items: [
      'Self-destructing messages with per-conversation TTL.',
      'Reply threads, reactions, toggleable read receipts, private-channel typing indicators.',
      'Active session management with one-click revocation.',
      'Client-side encrypted export/backup.',
    ],
  },
]

export default function ChangelogPage() {
  return (
    <LegalLayout
      title="Changelog"
      updated="22 December 2026"
      intro="A changelog is only useful if it says why. Each entry below names the change and the problem it removed."
    >
      {ENTRIES.map((entry) => (
        <LegalSection key={entry.date} heading={`${entry.date} — ${entry.title}`}>
          <ul className="list-disc space-y-2 pl-5 text-[14px] leading-relaxed text-[#3c445e]">
            {entry.items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </LegalSection>
      ))}
      <p className="text-[13px] text-[#94a0b2]">
        The full history, including every migration, lives in the repository.
      </p>
    </LegalLayout>
  )
}
