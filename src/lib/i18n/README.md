# UCXP i18n — wiring contract

Localization layer for UCXP Messenger. **240 keys**, six dictionaries
(`en · nl · de · tr · ar · ru`) with **identical key sets, enforced by
TypeScript** — every non-English dict is typed as `Dict =
Record<keyof typeof en, string>`, so a missing or unknown key fails the build.

- English values keep the ALL-CAPS techno aesthetic of the ERKAMA UI; translations use a
  natural, formal-tech register (Arabic is natural MSA, RTL).
- Interpolation: `{{var}}` placeholders, e.g. `t('chat.membersEncrypted', { count: 5 })`.
- The complete key list (the wiring contract) is at the bottom — **one line per key,
  English value included**.

## Files

| File | Purpose |
| --- | --- |
| `src/lib/i18n/index.tsx` | Engine: `I18nProvider`, `useI18n`, `LANGUAGES`, `getLang`, `setLangPref` |
| `src/lib/i18n/dicts/en.ts` | English dictionary (source of truth) + `Dict` type |
| `src/lib/i18n/dicts/{nl,de,tr,ar,ru}.ts` | Translations, typed `Dict` (completeness enforced) |
| `src/lib/i18n/README.md` | This contract |

## React usage

Mount once near the app root (client component):

```tsx
import { I18nProvider } from '@/lib/i18n'

<I18nProvider>
  <Home />
</I18nProvider>
```

Then in any `'use client'` component:

```tsx
import { useI18n } from '@/lib/i18n'

const { t, lang, setLang, dir, isRTL } = useI18n()
t('boot.establishing')                      // 'ESTABLISHING SECURE SESSION'
t('chat.membersEncrypted', { count: 12 })   // '12 members · encrypted'
```

`t()` resolution chain: **active dict → English dict → the key string itself.**

## Non-React modules (zustand store, `src/lib/*`)

```ts
import { getLang, setLangPref } from '@/lib/i18n'

getLang()            // current Lang ('en' default; lazily reads localStorage)
setLangPref('de')    // persists 'ucxp.lang' + applies <html lang/dir> + dispatches 'ucxp:lang'
window.addEventListener('ucxp:lang', () => { const l = getLang() /* … */ })
```

## Behavior notes

- Persistence: `localStorage['ucxp.lang']`. Default language: **'en'**.
- The stored preference is read in a **microtask after mount** (SSR-safe, no hydration
  mismatch). `<html lang>` and `<html dir>` are applied on mount and on every change.
- `LANGUAGES` carries `{ code, label, native, dir }` — `ar` is `rtl`, all others `ltr`;
  `useI18n()` also exposes `dir` and `isRTL` for layout mirroring.
- Adding a language (`es`/`fr`): see the comment above `LANGUAGES` in `index.tsx` —
  extend `Lang`, add a `LANGUAGES` entry, add a dict typed `Dict`, register it in
  `DICTS`/`LOOKUPS`, and add a `settings.<code>` native-name key to every dictionary.

## Intentionally NOT localized

System-token badges stay verbatim in every language by design (they are part of the
techno aesthetic, not prose): `[SYS::…]`, `[E2EE::…]`, `[RT::…]`, `[CAM OFF]`,
`[SCREEN]`, `[SELF]`, `[BETA::…]`, `TTL`, `E2EE`, `REC`, `LIVE`, `OLM::X3DH`,
`MEGOLM::RATCHET`, `SAS::EMOJI`, `WRTC::E2EE_CALLS`, and quality labels
(`720p/1080p/2160p`).

## Complete key list (240 keys)

common.save — Save
common.cancel — Cancel
common.close — Close
common.search — Search
common.send — Send
common.online — online
common.offline — offline
common.typing — typing…
common.copy — Copy
common.done — Done
common.settings — Settings
common.reply — Reply
brand.tagline — ZERO-TRUST · END-TO-END ENCRYPTED MESSENGER
brand.byline — UCXP MESSENGER BY KAYAN ERKAMA
brand.credits — MADE BY THE UCXP PROJECT × GHOST PROJECT — KAYAN ERKAMA
auth.morning — GOOD MORNING
auth.afternoon — GOOD AFTERNOON
auth.evening — GOOD EVENING
auth.lateShift — LATE SHIFT DETECTED
auth.signInTab — SIGN IN
auth.registerTab — CREATE ACCOUNT
auth.displayName — DISPLAY NAME
auth.usernameOrEmail — USERNAME OR EMAIL
auth.emailOptional — EMAIL — OPTIONAL · PRIVATE SIGN-IN ALIAS
auth.password — PASSWORD
auth.rememberMe — REMEMBER ME ON THIS DEVICE
auth.rememberMeHint — Keys sealed in device vault · 30-day session
auth.zeroAccessWarning — Forgotten passwords CANNOT be recovered — the E2EE vault is sealed by it. No resets, ever. ZERO ACCESS without your password: not for us, not for anyone.
auth.errorNameLength — DISPLAY NAME MUST BE 1–32 CHARACTERS
auth.errorEmailInvalid — OPTIONAL EMAIL MUST BE VALID — OR LEAVE IT EMPTY
auth.errorPasswordShort — PASSWORD MUST BE AT LEAST 8 CHARACTERS
auth.errorMissingFields — ENTER USERNAME / EMAIL AND PASSWORD
auth.generatingKeypair — GENERATING KEYPAIR…
auth.authenticating — AUTHENTICATING…
auth.registerSubmit — GENERATE IDENTITY & ENTER
auth.signInSubmit — ENTER THE GRID
auth.identityForged — IDENTITY FORGED — WELCOME TO THE GRID
auth.welcomeBack — WELCOME BACK, {{name}}
auth.registerFailed — REGISTRATION FAILED
auth.signInFailed — SIGN IN FAILED
auth.noServerPlaintext — NO SERVER-SIDE PLAINTEXT · KEYS NEVER LEAVE YOUR DEVICE UNENCRYPTED
auth.accountsPermanent — ACCOUNTS ARE PERMANENT — EVERY REGISTRATION SENDS A DATABASE SIGNAL, SO YOUR USERNAME, PASSWORD AND KEYS SURVIVE UPDATES AND REMOVALS. BUILT FOR WHOLE SCHOOLS.
vault.lockedTitle — VAULT LOCKED
vault.identityUnknown — IDENTITY UNKNOWN
vault.description — Your encryption keys live in the encrypted vault sealed with your password. Enter it to restore your identity on this device.
vault.password — VAULT PASSWORD
vault.rememberKeys — REMEMBER KEYS ON THIS DEVICE
vault.rememberKeysHint — Sealed into the local device vault · skip this screen next time
vault.wrongPassword — SEALED BLOB REJECTED — WRONG PASSWORD
vault.noBlob — NO SEALED BLOB IN SESSION — SIGN OUT AND SIGN IN AGAIN
vault.derivingKey — DERIVING KEY [PBKDF2·310K]…
vault.unseal — UNSEAL VAULT
vault.signOutInstead — SIGN OUT INSTEAD
beta.acceptance — I ACCEPT THE BETA TERMS & PRIVACY POLICY
beta.readTerms — READ TERMS
beta.readPrivacy — READ PRIVACY
beta.enter — ENTER MESSENGER
beta.bulletE2EE — E2EE BY DESIGN — MESSAGES, CALLS AND FILES ARE ENCRYPTED END-TO-END
beta.bulletPasswords — FORGOTTEN PASSWORDS CANNOT BE RECOVERED — NOT BY US, NOT BY ANYONE
beta.bulletTrackers — Z.AI PLATFORM TRACKERS MAY EXIST AND CANNOT BE BLOCKED — THE UCXP PROJECT ITSELF COLLECTS NO DATA
beta.bulletBugs — REPORT BUGS — EVERYTHING IS BETA, EVERYTHING MAY CHANGE
sidebar.chats — Chats
sidebar.contactsCount — Contacts ({{count}})
sidebar.matrix — Matrix
sidebar.newChat — New chat
sidebar.liveLinked — live · linked
sidebar.searchConversations — Search conversations…
sidebar.searchContacts — Search contacts…
sidebar.noConversations — No conversations
sidebar.createFirstChat — Create your first encrypted chat
sidebar.noMatches — No matches
sidebar.noContacts — No contacts yet
sidebar.noContactsHint — Find people by their @username and save them — your address book lives in your own database rows.
sidebar.findPeople — Find people
sidebar.directChatReady — Direct chat ready
sidebar.noMessagesYet — No messages yet
sidebar.direct — Direct
sidebar.group — Group
chat.pickConversation — Pick a conversation
chat.pickHint — Every message is sealed with AES-256-GCM before it leaves your device.
chat.membersEncrypted — {{count}} members · encrypted
chat.lastSeen — last seen {{time}}
chat.lastSeenUnknown — unknown
chat.pullingHistory — Pulling encrypted history…
chat.noMessagesSayHi — No messages yet — say hi
chat.messagePlaceholder — Message
chat.addCaption — Add a caption…
chat.sendPhoto — Send photo
chat.attachFile — Attach file — up to 5 GB
chat.ttlOff — Self-destruct off
chat.ttlAfter — Self-destruct after {{time}}
chat.photoEncryptedNote — Encrypted with AES-256-GCM before it leaves your device
chat.audioCall — Audio call
chat.videoCall — Video call
upload.encrypting — Sealing chunks…
upload.uploading — Transmitting…
upload.finalizing — Sealing envelope…
upload.failed — Failed
bubble.undecryptable — Unable to decrypt — no session key
bubble.decrypting — Decrypting…
bubble.decryptingPct — Decrypting {{pct}}%
bubble.downloadDecrypt — Download + decrypt
bubble.encryptedFile — Encrypted file
bubble.encryptedImage — Encrypted image
bubble.mediaFailed — Media decryption failed
bubble.fileFailed — File decryption failed
bubble.systemEvent — Encrypted system event
bubble.encryptedMessage — Encrypted message
bubble.expiring — expiring…
bubble.read — Read
bubble.sent — Sent
bubble.photo — Photo
bubble.file — File
bubble.attachment — Attachment
bubble.unknown — Unknown
newchat.title — New chat
newchat.people — People
newchat.communities — Communities
newchat.searchPeople — Search by @username or name…
newchat.searchCommunities — Search communities… (or paste 6-char code)
newchat.joinByCode — Join by code
newchat.searching — Searching…
newchat.noUsers — No users found — invite someone by their @username
newchat.noHandle — No handle set
newchat.saved — Saved
newchat.contact — Contact
newchat.chat — Chat
newchat.groupPlus — Group+
newchat.selectedCount — {{count}} selected
newchat.createPrivateGroup — Create private group
newchat.privateGroupHint — Private group — invite-only, never listed in the public directory
newchat.loadingCommunities — Loading communities…
newchat.noCommunities — No public communities yet
newchat.memberCount — {{count}} members
newchat.join — Join
newchat.joinedToast — Joined {{name}} — secure channel open
newchat.joinFailed — JOIN FAILED
newchat.communityLive — Community live · {{name}}
newchat.joinCode — Join code
newchat.communityName — Community name
newchat.topicOptional — Topic (optional)
newchat.createCommunity — Create public community
newchat.foundCommunity — + Found a new secure community
call.accept — ACCEPT
call.decline — DECLINE
call.ringing — RINGING…
call.cancel — CANCEL
call.inChannel — IN {{name}}
call.directChannel — DIRECT CHANNEL
call.muteMic — Mute microphone
call.unmuteMic — Unmute microphone
call.camOff — Turn camera off
call.camOn — Turn camera on
call.stopScreenShare — Stop screen share
call.shareScreen — Share screen
call.qualityProfile — Video quality profile
call.hangup — Hang up the call
verify.title — VERIFY PEER
verify.selectPeer — SELECT PEER TO VERIFY
verify.keysUnreachable — PEER KEYS UNREACHABLE
verify.computing — COMPUTING SAFETY NUMBER…
verify.compareHint — Compare these 6 emoji with {{name}} over another trusted channel. If they match, the channel is MitM-safe.
verify.removeVerification — REMOVE VERIFICATION
verify.theyMatch — THEY MATCH — VERIFY
verify.noMatch — NO MATCH
verify.declined — VERIFICATION DECLINED — DO NOT TRUST THIS CHANNEL
verify.me — ME
verify.safetyNumber — Safety Number
verify.qr — Scan QR to verify
verify.confirm — Mark as verified
verified.badge — Verified
unverified.warn — IDENTITY KEY CHANGED — verify this contact
notif.enableSystem — ENABLE SYSTEM NOTIFICATIONS
notif.enableHint — Get alerted even when this tab is hidden — Firefox, Chrome and Android.
notif.newMessage — New encrypted message
notif.previewless — Open UCXP to read
notif.dismiss — Dismiss notification
toast.sent — Sent
toast.selfDestruct — SELF-DESTRUCT EXECUTED [TTL EXPIRED]
toast.fileSent — ENCRYPTED FILE SENT [AES-256-GCM :: {{size}}]
toast.uploadFailed — ENCRYPTED UPLOAD FAILED
toast.uploadAborted — UPLOAD ABORTED [VAULT CLOSED]
toast.fileTooBig — FILE EXCEEDS 5 GB CAP
toast.emptyFile — EMPTY FILE — NOTHING TO SEAL
toast.noSessionKey — NO SESSION KEY — SAVING RAW CIPHERTEXT
toast.communityJoined — COMMUNITY JOINED — SECURE CHANNEL OPEN
toast.communityCreated — COMMUNITY CREATED — SHARE THE 6-CHAR CODE {{code}}
toast.joinCodeCopied — JOIN CODE COPIED
boot.establishing — ESTABLISHING SECURE SESSION
banned.title — ACCOUNT BANNED
banned.reason — Reason
banned.support — This decision is final. Server-side zero-access architecture cannot restore accounts.
banned.logout — Sign out
delete.title — Delete Account
delete.warning — PERMANENT — zero-access architecture means the server cannot recover a deleted account. All messages, keys, and profile data will be crypto-shredded.
delete.password — Confirm your password
delete.confirm — DELETE EVERYTHING
delete.cancel — Cancel
delete.success — ACCOUNT WIPED
guard.blocked — MESSAGE BLOCKED BY ON-DEVICE SAFETY GUARD
guard.banned — A safety violation was confirmed 6/6 on-device. Your account is now banned.
guard.scanning — Scanning on device…
mutual.title — Mutual Groups
mutual.none — No shared groups
group.create — Create Group
group.name — Group name
group.addMember — Add member
group.removeMember — Remove
group.kick — Remove from group
group.leave — Leave group
group.disband — Disband group
group.owner — Owner
group.admin — Admin
group.member — Member
group.deleted — Group disbanded
group.left — You left the group
settings.language — Language
settings.languageHint — Interface language — applies instantly
settings.english — English
settings.dutch — Nederlands
settings.german — Deutsch
settings.turkish — Türkçe
settings.arabic — العربية
settings.russian — Русский
delete.wrongPassword — WRONG PASSWORD
settings.privacyCurtain — PRIVACY SCREEN SHIELD — BLUR CHAT WHEN UNFOCUSED
settings.privacyCurtainHint — Blur conversation content as soon as this tab loses focus
auth.identifierPlaceholder — @username or email
auth.emailOptionalPlaceholder — OPTIONAL — SIGN IN WITH YOUR @HANDLE
auth.betaFooter — BETA — USE AT OWN RISK · OLED · NOTHING OS INSPIRED
verify.action — VERIFY
verify.reverify — RE-VERIFY
group.members — Members
group.allContactsIn — All your contacts are already members
bubble.deleteEveryone — Delete for everyone
bubble.deleteMe — Delete for me
toast.deletedEveryone — MESSAGE DELETED FOR EVERYONE
toast.deletedMe — MESSAGE HIDDEN ON THIS DEVICE
call.switchCamera — Switch camera (front / back)
call.dialog — Encrypted call
