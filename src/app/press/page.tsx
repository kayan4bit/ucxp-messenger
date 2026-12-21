import type { Metadata } from 'next'
import { LegalLayout, LegalSection } from '@/components/marketing/site-chrome'

export const metadata: Metadata = {
  title: 'Press & brand — UCXP Messenger',
  description: 'Logos, colours, typography and usage rules for writing about UCXP Messenger.',
}

const ASSETS = [
  ['Mark', '/brand/mark.svg', 'Square mark, 64×64, for avatars and app icons.'],
  ['Wordmark', '/brand/wordmark.svg', 'Horizontal lockup, light backgrounds.'],
  ['Teams lockup', '/brand/lockup-team.svg', 'Violet team identity — never mixed with the personal mark.'],
]

const PALETTE = [
  ['Ink', '#18232f'],
  ['Blue (personal)', '#0078fc'],
  ['Violet (teams)', '#8b6cff'],
  ['Surface', '#f7f9fc'],
  ['Muted', '#94a0b2'],
]

export default function PressPage() {
  return (
    <LegalLayout
      title="Press & brand"
      updated="21 December 2026"
      intro="Everything needed to write about or link to UCXP Messenger. The two identities are separate on purpose: blue is the personal messenger, violet is a team workspace."
    >
      <LegalSection heading="Assets">
        <div className="grid gap-3 sm:grid-cols-3">
          {ASSETS.map(([name, href, note]) => (
            <a
              key={name}
              href={href}
              download
              className="group rounded-2xl bg-white p-4 ring-1 ring-black/5 transition hover:ring-[#0078fc]/40"
            >
              <div className="flex h-16 items-center justify-center rounded-xl bg-[#f7f9fc]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={href} alt={name} className="max-h-12 w-auto" />
              </div>
              <p className="mt-3 text-[13px] font-bold text-[#18232f]">{name}</p>
              <p className="text-[12px] leading-relaxed text-[#3c445e]">{note}</p>
              <p className="mt-1 text-[11px] font-bold uppercase tracking-[0.14em] text-[#0078fc]">SVG · download</p>
            </a>
          ))}
        </div>
      </LegalSection>

      <LegalSection heading="Palette">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {PALETTE.map(([name, hex]) => (
            <div key={name} className="overflow-hidden rounded-xl ring-1 ring-black/5">
              <div className="h-14" style={{ background: hex }} />
              <div className="bg-white px-3 py-2">
                <p className="text-[12px] font-bold text-[#18232f]">{name}</p>
                <p className="font-mono text-[11px] text-[#94a0b2]">{hex}</p>
              </div>
            </div>
          ))}
        </div>
      </LegalSection>

      <LegalSection heading="Typography">
        <p>
          Inter for interface and body text, a system monospace stack for keys, fingerprints and
          addresses. Headlines are set tight (tracking −0.02em) and heavy (800); body text is 15px with
          1.6 line height.
        </p>
      </LegalSection>

      <LegalSection heading="Usage rules">
        <ul className="list-disc space-y-2 pl-5 text-[14px] leading-relaxed text-[#3c445e]">
          <li>Do not recolour the mark, stretch it, add effects, or place it on a busy photograph.</li>
          <li>Keep clear space of at least the height of the mark&apos;s inner icon on all sides.</li>
          <li>Write the name as “UCXP Messenger”, and the product surface as “UCXP Teams”.</li>
          <li>Do not imply endorsement, partnership or an audit that has not happened.</li>
          <li>Do not describe the product as “end-to-end encrypted” without the qualifier that team channels are sealed at rest, not end-to-end.</li>
        </ul>
      </LegalSection>

      <LegalSection heading="Screenshots">
        <p>
          Current product screenshots live in the repository under <code>docs/screenshots/</code> and are
          captured from the running build at 1280×800 and 390×844. Use them unmodified; if a crop is
          needed, keep the window chrome so it is clear they are product screens.
        </p>
      </LegalSection>
    </LegalLayout>
  )
}
