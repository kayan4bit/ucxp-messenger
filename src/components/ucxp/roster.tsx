'use client'

import { Fingerprint, ShieldCheck, Users } from 'lucide-react'
import { useApp } from '@/lib/wire/store'
import { Avatar } from '@/components/ui/avatar'
import { ScrollArea } from '@/components/ui/scroll-area'
import { cn } from '@/lib/utils'

function StatCard({ value, label }: { value: number; label: string }) {
  return (
    <div className="glass-inset rounded-xl px-2 py-2.5">
      <p className="text-sm font-bold text-primary">{value.toLocaleString()}</p>
      <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">{label}</p>
    </div>
  )
}

export default function Roster() {
  const me = useApp(s => s.me)
  const conversations = useApp(s => s.conversations)
  const activeConvId = useApp(s => s.activeConvId)
  const presence = useApp(s => s.presence)
  const box = useApp(s => s.box)
  const stats = useApp(s => s.stats)

  const conv = conversations.find(c => c.id === activeConvId) ?? null

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-14 shrink-0 items-center border-b border-white/60 px-5">
        <h2 className="text-[10px] font-semibold tracking-[0.28em] text-muted-foreground">DETAILS</h2>
      </header>

      <ScrollArea className="min-h-0 flex-1 px-4 py-4">
        <div className="flex flex-col gap-4">
          {/* Members of the active conversation. */}
          {conv && (
            <section aria-label="Conversation members" className="glass rounded-2xl p-4">
              <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-foreground/80">
                <Users className="size-4 text-primary" aria-hidden />
                Members
                <span className="ml-auto text-muted-foreground">{conv.members?.length ?? 0}</span>
              </div>
              <ul className="flex flex-col gap-3">
                {(conv.members ?? []).map(member => (
                  <li key={member.id} className="flex items-center gap-3">
                    <span className="relative shrink-0">
                      <Avatar userId={member.id} name={member.displayName} className="size-9" />
                      <span
                        className={cn(
                          'absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full border-2 border-white transition-colors duration-300',
                          presence[member.id] ? 'bg-[#28c840]' : 'bg-muted-foreground/40',
                        )}
                        aria-label={presence[member.id] ? 'Online' : 'Offline'}
                      />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-1.5">
                        <span className="truncate text-sm font-medium leading-tight">
                          {member.displayName}
                        </span>
                        {member.id === me?.id && (
                          <span className="shrink-0 text-[10px] font-medium text-muted-foreground">
                            you
                          </span>
                        )}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        @{member.username}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Encryption card. */}
          <section aria-label="Encryption details" className="glass rounded-2xl p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-foreground/80">
              <ShieldCheck className="size-4 text-primary" aria-hidden />
              Encryption
            </div>
            <p className="mt-2 text-sm font-medium">Wire Proteus double-ratchet</p>
            <div className="mt-3 flex items-center gap-2 rounded-xl bg-white/60 px-3 py-2">
              <Fingerprint className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span
                className="truncate font-mono text-[11px] text-muted-foreground"
                title={box?.fingerprint ?? undefined}
              >
                {box?.fingerprint ?? '\u2014'}
              </span>
            </div>
            <p className="mt-2 text-[11px] leading-snug text-muted-foreground">
              Verified session keys never leave this device.
            </p>
          </section>

          {/* Community stats. */}
          <section aria-label="Community statistics" className="glass rounded-2xl p-4">
            <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-foreground/80">
              <Users className="size-4 text-primary" aria-hidden />
              Community
            </div>
            <div className="grid grid-cols-3 gap-2">
              <StatCard value={stats?.registered ?? 0} label="registered" />
              <StatCard value={stats?.conversations ?? 0} label="chats" />
              <StatCard value={stats?.messages ?? 0} label="messages" />
            </div>
          </section>
        </div>
      </ScrollArea>
    </div>
  )
}
