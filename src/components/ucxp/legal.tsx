'use client'

// ─────────────────────────────────────────────────────────────
// ERKAMA — Legal surface: Terms of Service + Privacy & Policy.
// Two full-screen document modals, thirty articles each, both
// rendered from arrays whose length is enforced AT COMPILE TIME
// (the Tuple<> guard below fails tsc if a document has 29 or 31
// articles). Honest by design: PRODUCTION / own-risk, Swiss FADP +
// GDPR-aligned privacy stance, Z.ai hosting-layer trackers, zero
// UCXP-side collection, unrecoverable passwords, E2EE scope AND its
// honest limits.
// ─────────────────────────────────────────────────────────────

import * as React from 'react'
import {
  DotRule,
  ErkBadge,
  ErkButton,
  NDotText,
} from '@/components/ucxp/primitives'

// ── Brand constants ────────────────────────────────────────────
const BRAND = 'UCXP MESSENGER'
const BRAND_BY_LINE = 'BY KAYAN ERKAMA'
const CREDITS = 'MADE BY THE UCXP PROJECT AND GHOST PROJECT — KAYAN ERKAMA'
const LAST_UPDATED = 'LAST_UPDATED::v3.0 PRODUCTION'

// ── Article model — exactly thirty, enforced at compile time ───
type LegalArticleData = {
  readonly title: string
  readonly paras: readonly string[]
}

/** Tuple of exactly N elements — wrong-length literals fail to compile. */
type Tuple<T, N extends number, A extends T[] = []> = A['length'] extends N
  ? A
  : Tuple<T, N, [...A, T]>

type Articles30 = Tuple<LegalArticleData, 30>
type Strings30 = Tuple<string, 30>

const ROMAN: Strings30 = [
  'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X',
  'XI', 'XII', 'XIII', 'XIV', 'XV', 'XVI', 'XVII', 'XVIII', 'XIX', 'XX',
  'XXI', 'XXII', 'XXIII', 'XXIV', 'XXV', 'XXVI', 'XXVII', 'XXVIII', 'XXIX', 'XXX',
]

// ─────────────────────────────────────────────────────────────
// TERMS OF SERVICE — 30 ARTICLES
// ─────────────────────────────────────────────────────────────
const TERMS_ARTICLES: Articles30 = [
  {
    title: "ACCEPTANCE OF TERMS — PRODUCTION SERVICE",
    paras: [
      "UCXP MESSENGER is a PRODUCTION service. By creating an account, unlocking a vault, or merely entering the app, you accept these Terms of Service in full and agree that every use of the product is at your OWN RISK. Production means live and stable — it does not mean a warranty: features may still appear, change, or retire, and the zero-knowledge architecture means lost passwords stay lost forever.",
      "If you do not accept all thirty articles below, do not create an account. Close the app instead — no hard feelings, and nothing of yours stays behind.",
    ],
  },
  {
    title: "NO WARRANTY — PROVIDED AS-IS",
    paras: [
      "The service is provided 'AS IS' and 'AS AVAILABLE', with all faults, and without warranties of any kind, express or implied — including merchantability, fitness for a particular purpose, non-infringement, accuracy, and uninterrupted or error-free operation. We do not promise the service will exist, work, or stay compatible with your device at any future moment.",
    ],
  },
  {
    title: "ELIGIBILITY — THIRTEEN AND OLDER",
    paras: [
      "You must be at least 13 years old, or the minimum digital-consent age in your jurisdiction if that is higher, to hold an account. Teenagers below the age of majority in their country should use the service only with a parent or guardian's awareness of these Terms. Persons under 13 may not use UCXP MESSENGER at all.",
    ],
  },
  {
    title: "ACCOUNTS & CREDENTIALS",
    paras: [
      "An account is a public username and a password-sealed vault. There are no email addresses in this system. You are solely responsible for the secrecy of your credentials and for all activity performed through your account, on every device you sign in on.",
      "Treat an unexpected entry in your session list as a compromised password: revoke the session, rotate what can be rotated, or delete the account outright. Sharing an account between people, or selling access, is not permitted.",
      "ACCOUNT PERMANENCE: every account is anchored at birth in a hash-chained durability ledger and mirrored to tamper-evident disk snapshots. Updates, migrations, restarts, and re-deploys replay that anchor and recreate your account exactly — username, password, keys, and history keep working. Your account survives every change we ever ship, until you delete it (Article XIX). The sign-in handle you choose at registration (or the full-name handle auto-derived from your display name) is the name you sign in with — the success screen states it explicitly.",
    ],
  },
  {
    title: "PASSWORD UNRECOVERABLE — BY DESIGN",
    paras: [
      "Your password seals your vault with PBKDF2-SHA256 (600,000 iterations) and AES-256-GCM. A forgotten password cannot be recovered, reset, or bypassed — not by us, not by anyone, ever. No reset link exists, no recovery question exists, no support ticket can help. This is the architecture, not a policy you can negotiate.",
      "If the password is lost, the account and everything sealed inside it are lost with it. Store the password somewhere safe before you need this article.",
    ],
  },
  {
    title: "END-TO-END ENCRYPTED ARCHITECTURE",
    paras: [
      "Messages, calls, and files are end-to-end encrypted on your devices with AES-256-GCM, ECDH P-256 key agreement, and Ed25519-signed envelopes with per-conversation content keys. Encryption and decryption happen on your hardware; the server transports and stores ciphertext only.",
      "The server never holds a readable copy of your content and never logs IP addresses — your username is the only identity that exists, publicly or privately. See the Privacy & Policy for the full data surface.",
    ],
  },
  {
    title: "YOUR CONTENT REMAINS YOURS",
    paras: [
      "You retain every right in the content you create, send, and store. The UCXP PROJECT claims no license over it and could not exercise one anyway, because it never holds a readable copy. Nothing in these Terms transfers ownership of your words, files, or calls.",
    ],
  },
  {
    title: "ACCEPTABLE USE — NO ILLEGAL TRAFFIC",
    paras: [
      "Do not use UCXP MESSENGER to transmit, store, or distribute anything unlawful where you or the service operate: child sexual abuse material, terrorism, credible threats, targeted harassment, malware, stolen credentials, fraud, or unauthorized access tools. Do not spam, scrape, or impersonate people or projects.",
      "Because the server cannot read ciphertext (Article XIV), the burden of lawful use rests entirely on you. We did not build a moderation department; we built a sealed envelope.",
    ],
  },
  {
    title: "CALLS — WEBRTC QUALITY DISCLOSURE",
    paras: [
      "Calls run over WebRTC: session descriptions and ICE candidates are relayed through the realtime service, and media is end-to-end encrypted where the platform supports it. Quality depends on both endpoints' devices, networks, and relays; we promise no clarity, latency, or uptime for any call.",
      "Calls are not recorded by us and cannot be — the media keys never exist on the server in usable form.",
    ],
  },
  {
    title: "FILE UPLOADS — 5 GB CEILING",
    paras: [
      "Files up to 5 GB per upload are encrypted on your device before transfer and written to disk as ciphertext. Retention follows your instructions and message TTLs. Deletion is deletion — not a quarantine, not an archive, not a 30-day soft-delete window.",
      "There is no server-side deduplication of encrypted data, so every stored byte is uniquely yours until you remove it. Large files left in place consume space permanently until deleted.",
    ],
  },
  {
    title: "SELF-DESTRUCTING MESSAGES — BEST EFFORT",
    paras: [
      "Self-destructing messages are destroyed on the server when their TTL expires. Devices that already synced a copy may retain it: a timer cannot reach into another phone's storage, screenshots cannot be prevented, and cameras cannot be blocked. Treat self-destruct as server-side hygiene, not as a guarantee of erasure on every device that ever saw the message.",
    ],
  },
  {
    title: "COMMUNITIES & PUBLIC DIRECTORY",
    paras: [
      "Public communities are listed in the community directory and readable by their members. Anything posted in a public community should be considered public forever, under every key that ever decrypted it.",
      "Private rooms are exactly as private as their membership. Invite people you trust; we cannot audit your guest list.",
    ],
  },
  {
    title: "ON-DEVICE SAFETY GUARD + SERVER REVIEW OF FLAGGED CONTENT",
    paras: [
      "Every outgoing message and image passes a LOCAL safety classifier that runs entirely on your device — six independent heuristic checks must reach unanimous consensus before anything is flagged. Your ordinary conversations are never readable by us and never leave your device unencrypted.",
      "When the on-device guard flags content (with severity high enough to indicate serious harm — e.g. child safety), ONLY that flagged content is submitted, encrypted in transit, to the server-side review service for a final decision with a written reason. Everything else stays sealed. This is the narrowest possible exception, exists solely to protect children and victims, and is disclosed here in full.",
    ],
  },
  {
    title: "THIRD-PARTY BREACH DATA — AS-IS",
    paras: [
      "Breach intelligence shown in the app is drawn from the public Have I Been Pwned catalog and provided AS-IS. We do not verify its accuracy and are not liable for conclusions drawn from it. Treat an entry as a strong hint to rotate credentials, not as evidence of anything.",
    ],
  },
  {
    title: "Z.AI HOSTING-LAYER TRACKERS — DISCLOSURE",
    paras: [
      "This app runs in the Z.ai hosting and preview environment. Z.ai may operate its own platform-level analytics, telemetry, or trackers on that infrastructure — and UCXP MESSENGER cannot block, inspect, or remove them, because they sit in the hosting layer beneath our code.",
      "To be plain: the UCXP PROJECT itself collects NO user data — no content, no contacts, no location, no analytics of its own. Anything running at the hosting layer belongs to that layer, is governed by its policies, and is outside this project's hands.",
    ],
  },
  {
    title: "SURVEILLANCE-PROOF — THE HONEST SCOPE",
    paras: [
      "We aim for surveillance-proof and we build accordingly: end-to-end encryption, no IP logging, no email addresses at all, ciphertext-only storage. Absolute claims would still be dishonest. Metadata exists — account-creation timestamps, ciphertext sizes, traffic timing. A hostile hosting layer could tamper with the code served to your browser, and end-to-end encryption cannot defend against a tampered client.",
      "The countermeasure available to you is the source: audit it, build it yourself, or accept this article as the risk it names. Use it at your own risk.",
    ],
  },
  {
    title: "GHOST MODE, PRIVACY CURTAIN & SCREEN SHIELD",
    paras: [
      "Ghost Mode is server-enforced: when enabled, your online status and last-seen metadata are stripped from every response and never broadcast over the realtime layer — you appear permanently offline to everyone, including us. The privacy curtain blurs the interface the moment the tab loses focus, and the screen shield masks the tab title while veiled.",
      "The shield also reacts to known screenshot keyboard shortcuts by blurring the interface and attempting to clear the clipboard. A web page cannot observe OS-level captures taken outside the browser, or hardware captures of a physical display — treat the shield as strong deterrence against casual shoulder-surfing and app-switcher leakage, not as an absolute guarantee against determined OS-level capture.",
    ],
  },
  {
    title: "KEY ROTATION & PASSPHRASE-SEALED BACKUPS",
    paras: [
      "You may rotate your E2EE keys at any time, and you may download passphrase-sealed backups of them. Rotation starts a new key chain; a backup restores the chain it sealed. Both operations run on your device under your passphrase — there is no recovery path, and a lost passphrase means lost keys, permanently.",
      "Key hygiene is your sole responsibility. We cannot rotate keys for you, and we will never ask for your passphrase.",
    ],
  },
  {
    title: "ACCOUNT DELETION — FINAL",
    paras: [
      "You may delete your account at any time, from settings, without asking anyone. Deletion is irreversible and total: the vault, the ciphertext, the files, the sessions, the directory entry — gone. Nobody can restore a deleted account, including us, by design and by capability.",
      "DELETION PERMANENCE — THE TOMBSTONE: deleting writes a final, credential-free marker into the append-only ledger. Every server boot, every restore pass, and every deployment merge enforces that marker against any copy of your data that still exists anywhere — a deleted account cannot be resurrected by an update, a migration, a redeploy, or a restore. Deleted means deleted, in every direction, forever.",
    ],
  },
  {
    title: "SUSPENSION & TERMINATION",
    paras: [
      "We may suspend or terminate accounts for abuse of the service, attempts to break its security, unlawful use reported to us, or operational necessity — including spam, scraping, and attacks on the infrastructure itself. The whole service may also end; see Article XXI.",
    ],
  },
  {
    title: "SERVICE AVAILABILITY & SHUTDOWN",
    paras: [
      "UCXP MESSENGER is a live production service run as a community project, not a contracted SLA. We may modify, pause, or shut it down entirely at any moment, without notice and without a migration path. Your continuity plan is your passphrase-sealed backup — not our uptime.",
      "UPDATES WITHOUT ACCOUNT LOSS: every deployment merges the complete state of the previous live deployment (all accounts, sessions, and ciphertext) before the new version goes live, so releasing a new build does not erase accounts made since the last one. Honest limit: an account created in the final minutes of a rollout window — while the new version is replacing the old — may not have been captured by the merge; in that case you simply re-register the handle. Continuity of keys is your sealed vault; continuity of the account itself is the durability ledger.",
    ],
  },
  {
    title: "INDEMNITY",
    paras: [
      "You indemnify and hold harmless the UCXP PROJECT, the GHOST PROJECT, KAYAN ERKAMA, and all contributors to both, from any claims, damages, or demands arising from your use of the service, your content, or your breach of these Terms.",
    ],
  },
  {
    title: "LIABILITY — CAPPED AT NOTHING",
    paras: [
      "The service is free and experimental, and our aggregate liability to you is ZERO. Where the law refuses to accept zero, liability is capped at the minimum the law will enforce and not a unit more. We are not liable for lost passwords, lost passphrases, lost keys, lost data, leaked metadata, outages, or third-party breaches — see Articles V, XV, XVII, and XVIII.",
    ],
  },
  {
    title: "CHANGES TO THESE TERMS",
    paras: [
      "These Terms may change as the service evolves. The version chip in the header of this document is the source of truth; continuing to use the service after a change constitutes acceptance of the updated Terms. Material changes are surfaced in-app where feasible.",
    ],
  },
  {
    title: "GOVERNING FRAMEWORK — SWISS PRIVACY STANCE, GDPR-ALIGNED",
    paras: [
      "The UCXP PROJECT declares the revised Swiss Federal Act on Data Protection (FADP, in force since 1 September 2023) as its privacy benchmark, and aligns its terms and practices with the EU General Data Protection Regulation (GDPR, 2016/679) for users in the EU/EEA. Swiss data-protection standards and GDPR principles — minimisation, purpose limitation, storage limitation, integrity and confidentiality — are implemented by architecture: zero-knowledge, ciphertext-only storage, no IP logging, no trackers of our own.",
      "The project remains an open-source-style community effort, not a registered company: this article is an honest statement of the standards the project holds itself to, not a registered-office address. Mandatory law of your jurisdiction — including consumer-protection and mandatory data-protection law — applies regardless and overrides anything that contradicts it here.",
    ],
  },
  {
    title: "DISPUTES — TALK FIRST",
    paras: [
      "Before escalating any dispute, contact the UCXP PROJECT through the credits screen inside the app and attempt good-faith resolution for at least thirty days. Community projects settle matters in the open; courts settle them slowly.",
    ],
  },
  {
    title: "SEVERABILITY",
    paras: [
      "If any article is held invalid or unenforceable, the rest remain in force, and the invalid article applies to the maximum extent permitted by law, as amended to the nearest enforceable meaning.",
    ],
  },
  {
    title: "ENTIRE AGREEMENT",
    paras: [
      "These Terms, together with the Privacy & Policy document, form the entire agreement between you and the UCXP PROJECT regarding the service, and supersede all prior versions. Screens, tooltips, and marketing copy are illustrations — these thirty articles are the words.",
    ],
  },
  {
    title: "SURVIVAL",
    paras: [
      "The articles that make sense only after the end survive it: content ownership (VII), acceptable use (VIII), breach-data disclaimers (XV), hosting-layer disclosure (XVI), surveillance limits (XVII), deletion finality (XIX), indemnity (XXII), liability (XXIII), governing fiction (XXV), and credits (XXX).",
    ],
  },
  {
    title: "CREDITS & BRAND",
    paras: [
      "UCXP MESSENGER BY KAYAN ERKAMA — MADE BY THE UCXP PROJECT AND GHOST PROJECT — KAYAN ERKAMA.",
      "In production. Offered at your own risk. Encrypted end-to-end under a Swiss-privacy stance. That is the whole idea.",
    ],
  },
]

// ─────────────────────────────────────────────────────────────
// PRIVACY & POLICY — 30 ARTICLES
// ─────────────────────────────────────────────────────────────
const PRIVACY_ARTICLES: Articles30 = [
  {
    title: "WHAT THE UCXP PROJECT COLLECTS: NOTHING",
    paras: [
      "The UCXP PROJECT itself collects no message content, no contact lists, no location data, no device fingerprints, no behavioral analytics, no advertising identifiers, and runs no trackers of its own. There is no UCXP analytics pipeline because nothing is plugged into one.",
      "This article is the entire policy in one line. The remaining twenty-nine exist to show exactly how that claim holds — and where its honest limits are.",
    ],
  },
  {
    title: "ZERO-KNOWLEDGE ARCHITECTURE",
    paras: [
      "Every payload the server receives is already encrypted on your device. The server's job is storing and moving opaque bytes; it holds no key material that could decrypt them and contains no code path that tries.",
    ],
  },
  {
    title: "CIPHERTEXT-ONLY STORAGE",
    paras: [
      "The database holds usernames, sealed vault blobs, session records, and ciphertext — messages, files, and room state as encrypted bytes. There is no plaintext content table, because there is no plaintext content to put in one.",
      "WHAT A STOLEN DATABASE CONTAINS: message, file and voice ciphertext no one can decrypt (the keys never leave your devices), password-sealed vault blobs, scrypt2 password hashes (per-user salt, parameter-encoded, resistant to offline brute-force), session records stored as SHA-256 digests — no usable bearer tokens — and the account metadata of the honesty article (username, contact graph, timestamps, ciphertext sizes). No plaintext content column and no email column exist anywhere in the schema, because no plaintext content and no email ever reach the server.",
      "DURABILITY & THE DEPLOYMENT CONNECTOR: the same ciphertext-only state is mirrored to a hash-chained account ledger and tamper-evident per-entity snapshot files, and every deployment transfers the complete prior state (accounts, sessions, ciphertext) from the old deployment to the new one through a token-gated export — so accounts survive updates without ever existing as plaintext anywhere. The export carries scrypt password hashes, sealed vault blobs, opaque session tokens, and ciphertext: nothing readable, because nothing readable exists. Deletion markers travel with it (Article XXIII) so deleted accounts cannot be resurrected by a deployment.",
    ],
  },
  {
    title: "E2EE KEYS NEVER LEAVE DEVICES UNENCRYPTED",
    paras: [
      "Your keys are generated locally — ECDH P-256 identity keys, Olm/Megolm room ratchets — and sealed under your password before anything syncs. Plaintext key material exists only in the memory and local storage of an unlocked device: never on the server, never in a backup we hold, never in a support inbox we do not have.",
    ],
  },
  {
    title: "EMAILS — LOGIN ONLY, NEVER DISPLAYED",
    paras: [
      "UCXP has no email addresses whatsoever: accounts are created and signed in to with a username only, and no email is requested, stored, synced or recoverable anywhere in the system. Your username is the only handle anyone ever sees — including us.",
    ],
  },
  {
    title: "USERNAMES — THE PUBLIC HANDLE",
    paras: [
      "Your username is visible to other users — in the directory, in communities, in conversations. Choose one you are comfortable being public: it is the one identifier this policy cannot hide, by design.",
      "YOUR DISPLAY NAME AND PROFILE PICTURE are equally public: the name shown on your messages and the small avatar you upload travel with your handle to every user who can see you. Avatars are stored as small public images (data-URL form, ≤400 KB, stored and mirrored exactly like your other public identity fields). If you want privacy from an observer, use a pseudonym and an avatar that is not your face — once public, always public.",
    ],
  },
  {
    title: "SESSION TOKENS & AUTHENTICATION",
    paras: [
      "Signing in issues your device an opaque session token. A token authorizes exactly one device; you can review active sessions with their device info (Article X) and revoke any of them instantly. Revocation kills the session, not the account. Server-side, tokens are stored only as SHA-256 digests — a stolen database yields no usable session.",
      "SESSION CONTINUITY ACROSS UPDATES: opaque session tokens transfer with the deployment connector (Article III) so an update does not log you out — your device stays signed in while the server behind it is replaced. The tokens are bearer secrets; anyone who obtains one gains the account session until it expires or you revoke it from the session list.",
    ],
  },
  {
    title: "WHAT THE SERVER DOES SEE — METADATA HONESTY",
    paras: [
      "Zero-knowledge does not mean zero records. The server necessarily sees and keeps: account-creation timestamps, ciphertext sizes, room membership pointers, and IP-less audit events. Size and timing are inherent to any network protocol; we minimize them and log nothing extra from them that identifies you.",
      "If that surface is still too much for a given conversation, the fix is Article XXIII: delete the account when it ends.",
    ],
  },
  {
    title: "NO IP ADDRESS LOGGING — IP SHIELD",
    paras: [
      "UCXP does not log IP addresses. Not at sign-in, not at upload, not on failed unlocks, not 'anonymized for 30 days' — not at all. Audit events (Article XV) are written without IPs on purpose.",
      "A transport layer carries source addresses for the lifetime of each request because TCP/TLS requires it; the UCXP application layer never persists one or associates it with your account.",
    ],
  },
  {
    title: "DEVICE INFO IN SESSIONS",
    paras: [
      "Each session records the browser's user-agent string — and nothing else about the device — so your session list can tell 'Chrome on Linux' from 'unknown device'. Signing out erases the record. We do not fingerprint beyond the UA string because we have no use for fingerprints.",
    ],
  },
  {
    title: "Z.AI PLATFORM TRACKERS — DISCLOSURE",
    paras: [
      "This app is hosted in the Z.ai preview environment, and Z.ai may run its own platform-level analytics or telemetry on that infrastructure — trackers UCXP MESSENGER cannot block, inspect, or remove, because they sit in the hosting layer below our code.",
      "They are not ours and we receive nothing from them. The UCXP PROJECT itself still collects NO user data. Evaluate the hosting layer as you would any website's infrastructure — with your own browser tooling and your own skepticism.",
    ],
  },
  {
    title: "LOCAL STORAGE — ROOM KEYS",
    paras: [
      "Decrypted room keys are cached in your browser's localStorage so conversations open instantly and offline state survives reloads. The cache lives on your device only; clearing browser data wipes it, after which you re-unlock the vault with your password. We store keys locally because the alternative — a server-side key store — is exactly what this document exists to prevent.",
    ],
  },
  {
    title: "BREACH INTELLIGENCE — HIBP, DOMAINS ONLY",
    paras: [
      "The public Have I Been Pwned catalog of breached-site domains is fetched once by the server and cached, so you can browse which services and data classes have appeared in real breaches. UCXP never submits any identifier of yours to HIBP — there is no email to submit and nothing is matched against your account.",
    ],
  },
  {
    title: "SECURITY EVENTS — AUDIT TRAIL",
    paras: [
      "Login successes, login failures, and lockdowns are recorded as an audit trail so you can see what happened to your account and when. Each event carries an action, a time, and a session reference — and no IP address, per the rule of Article IX.",
    ],
  },
  {
    title: "AUTO-LOCKDOWN POLICY",
    paras: [
      "Five consecutive failed unlock attempts trigger a 15-minute lockdown, during which active sessions are purged. This is brute-force resistance, not punishment; the timer is enforced server-side and the events are logged per Article XV — still without IPs.",
    ],
  },
  {
    title: "PRESENCE — THE GHOST MODE DATA SURFACE",
    paras: [
      "By default, the server learns only that a socket connected, and shares your online dot with your conversation partners. Ghost Mode (Privacy settings) turns all of it off server-side: presence events are suppressed, online counters exclude you, and your last-seen timestamp is stripped from every API response.",
      "GHOST MODE IS NOT FORENSIC ANONYMITY — infrastructure operators can still observe a connection happening at the network layer, and message delivery still requires reaching the server. What it guarantees is that the APPLICATION layer publishes nothing about when you were last here.",
    ],
  },
  {
    title: "CALLS — METADATA, NOT RECORDINGS",
    paras: [
      "WebRTC session descriptions (SDP) and ICE candidates are relayed through the realtime service to connect the two endpoints. Media is end-to-end encrypted and never recorded: the server holds no media keys and has no storage path for call audio or video.",
      "Local network candidates are obfuscated as mDNS addresses, so your LAN topology is not leaked to the remote party. The relay learns that a call happened, its size, and its duration — never what was said.",
    ],
  },
  {
    title: "FILE UPLOADS — ENCRYPTED BEFORE THEY EXIST",
    paras: [
      "Files are encrypted on your device before upload, stored on disk as ciphertext, and removed when the carrying message's TTL expires or your account is deleted. The storage layer counts bytes; it has no filename, no type, and no preview to work with.",
    ],
  },
  {
    title: "SELF-DESTRUCTING MESSAGES",
    paras: [
      "When a self-destruct TTL lapses, the server copy is destroyed. Devices that already synced the message keep what they synced — that is physics, not policy (Terms, Article XII). Treat self-destruct as shrinking the exposure window, not as erasing history from the world.",
    ],
  },
  {
    title: "READ RECEIPTS & TYPING INDICATORS",
    paras: [
      "Read receipts and typing indicators travel inside the E2EE payload itself — the server cannot observe them, let alone log them. Both are opt-out per conversation; switching them off simply removes you from a small pact where everyone reveals themselves equally.",
    ],
  },
  {
    title: "PRESENCE — ONLINE STATUS",
    paras: [
      "Online status is delivered only to your conversation partners and only in real time, and it is opt-out globally. Presence teaches the server nothing beyond what Articles VIII and IX already disclosed — size and timing, not identity.",
      "THE LIVE USER COUNTER: the sign-in screen and the sidebar show aggregate counts — how many accounts exist and how many users are online right now. These are numbers only: no names, no ids, no identifiers of any kind are attached, and the counts cannot be reversed into a user list. Anonymous totals are the entire public presence surface.",
    ],
  },
  {
    title: "DATA RETENTION — UNTIL YOU DELETE",
    paras: [
      "Ciphertext is retained until you delete it or its message TTL expires; sessions until you revoke them; the account until you annihilate it (Article XXIII). There are no shadow copies, no 'anonymized derivatives', no archival tier. Deleted means deleted.",
      "What does outlive deletion — by design and disclosed here — is the credential-free deletion marker (the tombstone, Terms Article XIX): a ledger entry that states only that the account id in question was deleted, carrying no handle, no password hash, no keys, and no content. It exists for exactly one purpose: making sure nothing, ever, brings the account back.",
    ],
  },
  {
    title: "ACCOUNT DELETION — TOTAL ANNIHILATION",
    paras: [
      "Deleting your account wipes, irreversibly: your profile, your username, the sealed vault, every stored ciphertext, every uploaded file, every session, your directory and community listings. Gone is gone.",
      "Nothing survives in any backup we hold, because we hold no readable backup (Article IV). Deletion is a one-way door with no 'oops' clause — and it is the strongest privacy tool this app offers. Use it whenever you want a clean exit.",
    ],
  },
  {
    title: "YOUR RIGHTS — GDPR & SWISS FADP, SATISFIED BY ARCHITECTURE",
    paras: [
      "UCXP MESSENGER is operated to a Swiss-privacy stance and a GDPR-aligned design: the revised Swiss Federal Act on Data Protection (FADP, in force since 1 September 2023) is the project's benchmark, and the practices follow the EU General Data Protection Regulation (GDPR, 2016/679) principles — lawfulness, transparency, purpose limitation, data minimisation, storage limitation, and integrity & confidentiality — implemented in the architecture itself, not in paperwork beneath it.",
      "Every data-subject right is self-service inside the app. ACCESS & PORTABILITY (GDPR arts. 15, 20): the My Data panel live-exports the complete stored record, and passphrase-sealed key backups leave with you. RECTIFICATION (art. 16): profile fields are editable in settings. ERASURE (art. 17): account deletion annihilates the record (Article XXIII). OBJECTION & RESTRICTION (arts. 18, 21): there is no profiling, no automated decision-making, and no third-party sharing to object to — the surface does not exist. The same holds under the FADP's information, access, rectification, erasure and portability rights.",
      "The lawful basis is your explicit consent at the acceptance gate, plus the contract necessity of operating the account you asked for — the narrowest categories the service can run on. Because we hold nothing readable, there is no subject-access request to file with us: you already have direct access to everything we store — it is ciphertext, and the key is in your head.",
    ],
  },
  {
    title: "CHILDREN'S PRIVACY",
    paras: [
      "UCXP MESSENGER is not directed at children under 13, and we do not knowingly collect data from anyone — child or adult (Article I). If an account belonging to a child under 13 surfaces, deletion under Article XXIII is the remedy we apply and recommend.",
    ],
  },
  {
    title: "SECURITY PRACTICES",
    paras: [
      "Vaults are sealed with PBKDF2-SHA256 (600,000 iterations) and AES-256-GCM; messages ride the UCXP-MEGOLM-v2 per-message ratchet over X3DH (triple/quad-DH) session roots on ECDH P-256; session tokens are stored only as SHA-256 digests; passwords as parameter-encoded scrypt2 with per-user salts; sessions are revocable on sight; and brute-force attempts meet the auto-lockdown of Article XVI. Security review is continuous — the service is in production, and the honest statement is that we find things and fix them, fast.",
    ],
  },
  {
    title: "KNOWN LIMITS OF E2EE — HOSTILE HOSTS",
    paras: [
      "End-to-end encryption protects content in transit and at rest. It cannot protect against a hosting layer that tampers with the code your browser receives: a tampered client encrypting to an attacker is still 'end-to-end'. Verify the source, audit the build, or accept this limit consciously.",
      "This is the service's deepest caveat, and the reason the Terms repeat it: use it with your eyes open.",
    ],
  },
  {
    title: "CHANGES TO THIS POLICY",
    paras: [
      "This policy may change as the service evolves; the version chip in the document header is the source of truth. Continued use after a change constitutes acceptance of the updated policy. Material changes are surfaced in-app where feasible.",
    ],
  },
  {
    title: "CONTACT — THE UCXP PROJECT",
    paras: [
      "There is no contact form and no data protection officer — a contact channel would be a data-collection surface, which is precisely what this project refuses to be. The UCXP PROJECT is reachable through the credits screen inside the app itself.",
    ],
  },
  {
    title: "CREDITS & BRAND",
    paras: [
      "UCXP MESSENGER BY KAYAN ERKAMA — MADE BY THE UCXP PROJECT AND GHOST PROJECT — KAYAN ERKAMA.",
      "No data collected. No content readable. No IPs logged. That is the policy — and the point.",
    ],
  },
]

// ─────────────────────────────────────────────────────────────
// Shared internals
// ─────────────────────────────────────────────────────────────

/** One article block: roman numeral + ndot header + tight paragraphs. */
function LegalArticle({
  num,
  title,
  paras,
}: {
  num: string
  title: string
  paras: readonly string[]
}) {
  return (
    <article className="py-4">
      <div className="flex items-baseline gap-3">
        <NDotText
          weight={700}
          className="w-12 shrink-0 text-[10px] tracking-[0.14em] text-erk-dim"
        >
          {num}.
        </NDotText>
        <NDotText
          as="h3"
          weight={700}
          className="text-[11px] leading-snug tracking-[0.12em] text-erk-bright"
        >
          {title}
        </NDotText>
      </div>
      <div className="mt-2 space-y-2 pl-0 sm:pl-[3.75rem]">
        {paras.map((p, i) => (
          <p key={i} className="text-[12.5px] leading-relaxed text-erk-fg">
            {p}
          </p>
        ))}
      </div>
    </article>
  )
}

/** Row to switch between the two documents; the inactive document is a link only when a callback is wired. */
function DocTabRow({
  current,
  onSwitch,
}: {
  current: 'terms' | 'privacy'
  onSwitch?: () => void
}) {
  const tabs: ReadonlyArray<{ id: 'terms' | 'privacy'; label: string }> = [
    { id: 'terms', label: '01::TERMS_OF_SERVICE' },
    { id: 'privacy', label: '02::PRIVACY_&_POLICY' },
  ]
  return (
    <nav className="flex items-center gap-3" aria-label="Legal documents">
      {tabs.map((t) => {
        if (t.id === current) {
          return (
            <NDotText
              key={t.id}
              weight={700}
              className="text-[9px] tracking-[0.14em] text-erk-bright"
            >
              {t.label}
            </NDotText>
          )
        }
        if (!onSwitch) {
          return (
            <NDotText
              key={t.id}
              weight={400}
              className="text-[9px] tracking-[0.14em] text-erk-dim/60"
            >
              {t.label}
            </NDotText>
          )
        }
        return (
          <button
            key={t.id}
            type="button"
            onClick={onSwitch}
            className="font-ndot text-[9px] tracking-[0.14em] text-erk-dim transition-colors hover:text-erk-bright"
          >
            {t.label} {'>>'}
          </button>
        )
      })}
    </nav>
  )
}

/** Full-screen legal document overlay — header + pinned chips + scrollable 30-article body. */
function LegalOverlay({
  open,
  onClose,
  doc,
  title,
  articles,
  onSwitch,
}: {
  open: boolean
  onClose: () => void
  doc: 'terms' | 'privacy'
  title: string
  articles: readonly LegalArticleData[]
  onSwitch?: () => void
}) {
  React.useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[100] flex flex-col overflow-y-auto bg-erk-bg dot-grid-bg"
    >
      {/* Header — title, brand line, close, sticky chips */}
      <header className="hairline-b shrink-0 bg-erk-bg px-4 pb-3 pt-4 sm:px-6">
        <div className="mx-auto w-full max-w-2xl">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <NDotText
                as="h2"
                weight={900}
                className="text-[15px] leading-tight tracking-[0.16em] text-erk-bright"
              >
                {title}
              </NDotText>
              <NDotText
                weight={400}
                className="mt-1.5 block text-[9px] tracking-[0.22em] text-erk-dim"
              >
                {BRAND} · {BRAND_BY_LINE}
              </NDotText>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="font-ndot flex h-8 w-8 shrink-0 items-center justify-center border border-erk-line text-[12px] text-erk-dim transition-colors hover:bg-erk/10 hover:text-erk"
            >
              ✕
            </button>
          </div>
          {/* Sticky chip row: version + production risk + document switch */}
          <div className="sticky top-0 z-10 mt-3 flex flex-wrap items-center justify-between gap-2 bg-erk-bg py-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <ErkBadge tone="outline">{LAST_UPDATED}</ErkBadge>
              <ErkBadge tone="red">[PROD::AT_OWN_RISK]</ErkBadge>
              <ErkBadge tone="white">[SWISS::FADP+GDPR]</ErkBadge>
            </div>
            <DocTabRow current={doc} onSwitch={onSwitch} />
          </div>
        </div>
      </header>

      {/* Body — the thirty articles */}
      <div className="min-h-0 flex-1 px-4 pb-5 pt-4 sm:px-6">
        <div className="mx-auto flex h-full w-full max-w-2xl flex-col">
          <div className="erk-scroll overscroll-contain min-h-0 flex-1 max-h-[82vh] overflow-y-auto border border-erk-line bg-erk-surface">
            <div className="px-4 py-2 sm:px-6">
              {articles.map((a, i) => (
                <React.Fragment key={`${doc}:${i}`}>
                  {i > 0 ? <DotRule /> : null}
                  <LegalArticle num={ROMAN[i]} title={a.title} paras={a.paras} />
                </React.Fragment>
              ))}

              {/* Footer — credits + close */}
              <div className="hairline-t mt-2 flex flex-col items-center gap-3 py-5">
                <NDotText
                  weight={400}
                  className="px-2 text-center text-[9px] leading-[15px] tracking-[0.18em] text-erk-dim"
                >
                  {CREDITS}
                </NDotText>
                <ErkButton size="sm" variant="ghost" onClick={onClose}>
                  CLOSE DOCUMENT
                </ErkButton>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────────
// Public surface
// ─────────────────────────────────────────────────────────────

/** TERMS OF SERVICE — thirty articles, full-screen document modal. */
export function TermsModal({
  open,
  onClose,
  onOpenPrivacy,
}: {
  open: boolean
  onClose: () => void
  onOpenPrivacy?: () => void
}) {
  function switchToPrivacy() {
    if (!onOpenPrivacy) return
    onClose()
    onOpenPrivacy()
  }

  return (
    <LegalOverlay
      open={open}
      onClose={onClose}
      doc="terms"
      title="[TERMS OF SERVICE]"
      articles={TERMS_ARTICLES}
      onSwitch={onOpenPrivacy ? switchToPrivacy : undefined}
    />
  )
}

/** PRIVACY & POLICY — thirty articles, full-screen document modal. */
export function PrivacyModal({
  open,
  onClose,
  onOpenTerms,
}: {
  open: boolean
  onClose: () => void
  onOpenTerms?: () => void
}) {
  function switchToTerms() {
    if (!onOpenTerms) return
    onClose()
    onOpenTerms()
  }

  return (
    <LegalOverlay
      open={open}
      onClose={onClose}
      doc="privacy"
      title="[PRIVACY & POLICY]"
      articles={PRIVACY_ARTICLES}
      onSwitch={onOpenTerms ? switchToTerms : undefined}
    />
  )
}
