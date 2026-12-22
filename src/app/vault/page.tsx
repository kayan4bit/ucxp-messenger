import type { Metadata } from 'next'
import { VaultExplorer } from '@/components/vault/vault-explorer'
import { SiteFooter, SiteHeader } from '@/components/marketing/site-chrome'

export const metadata: Metadata = {
  title: 'Vault — UCXP Messenger',
  description:
    'The live file-first storage proof: every UCXP account, mailbox, group and team is a folder of E2EE JSONC files under data/ on the server machine. Watch a signup appear on disk within seconds.',
}

export default function VaultPage() {
  return (
    <div className="flex min-h-dvh flex-col bg-[#f7f9fc] text-[#18232f]">
      <SiteHeader />
      <main className="mx-auto w-full max-w-6xl flex-1 px-5 pb-20">
        <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-[#0078fc]">
          Live storage proof
        </p>
        <h1 className="mt-3 text-3xl font-black tracking-tight sm:text-4xl">
          The vault, live on the machine
        </h1>
        <p className="mt-4 max-w-2xl text-[15px] leading-relaxed text-[#3c445e]">
          Every signup writes a folder to disk on this deployment. Every message lands as E2EE
          ciphertext. Watch it happen — sign a user up in another tab and the folder appears below.
        </p>

        <VaultExplorer />
      </main>
      <SiteFooter />
    </div>
  )
}
