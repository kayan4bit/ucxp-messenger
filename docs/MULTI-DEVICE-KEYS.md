# Multi-device encrypted key synchronisation

UCXP Messenger supports several devices on one personal account. Keys are
**never** stored on the server in a form the server can use; a new device
receives them only through one of two encrypted hand-over paths described
below.

## Design

Every device that is signed in holds:

- the account's **identity private key** (used to derive direct-message
  sessions),
- the **signed prekey** and the one-time prekeys it has generated,
- its own **double-ratchet** state per conversation.

Those live inside the device-sealed vault (`erkama.vault.enc` in
IndexedDB/localStorage), encrypted with a device key. The server stores:

| Item | Server holds | Purpose |
|---|---|---|
| `publicIdentityKey`, `signingPublicKey` | public keys | addressed to you by contacts |
| signed prekey bundle | public keys + signature | X3DH key agreement for new sessions |
| one-time prekeys | public keys (consumed on use) | forward secrecy for new sessions |
| `vaultBlob`, `vaultSalt` | the vault sealed under your **password** | password-based recovery on any device |
| `keyBackupBlob` | an additional password-sealed backup | explicit backup / restore flow |
| `Session` rows | token hash, device class, user agent, last used | revocable device list |

No private key is ever sent to the server in plaintext. Every server-side
secret is sealed under a key derived from your password.

## Path 1 — Password recovery (default)

On a new device, sign in with your username and password:

1. the server returns the password-sealed `vaultBlob` and `vaultSalt`;
2. the device derives the unsealing key from your password (scrypt/PBKDF2 per
   the vault format) and opens the vault;
3. the identity key, prekeys and ratchet state are now on the new device.

This is why **a forgotten password cannot be recovered**: the server has no
copy of the key that opens the vault. It is also why the password must be
strong — it is the only thing protecting the sealed vault at rest.

Each device is a revocable session: Settings → Sessions lists device class,
user agent and last use; **Sign out all other sessions** revokes them. A
revoked device can no longer sync, but keeps the keys it already holds (it
cannot be made to forget what it decrypted).

## Path 2 — QR link (device-to-device hand-over)

An already-unlocked device can hand the vault to a new device without the
password (UCXP-LINK-v1, `src/lib/link-crypto.ts`):

```
joining device                               trusted device
──────────────                               ───────────────
generates ephemeral link key pair
POST /api/auth/pair/request {linkPub}  ───▶  shows an 8-char code (120 s)
shows QR: ucxp-link|code|fingerprint
                                            GET /api/auth/pair/lookup?code
                                            verifies SHA-256(linkPub) == fingerprint
                                            POST /api/auth/pair/approve   (one-shot token)
                                            ECIES(vault → linkPub)
                                            POST /api/auth/pair/deliver
GET /api/auth/pair/poll  ◀────────────────── { wrapped }
opens the envelope with linkPriv → vault
```

Properties:

- the relay sees only the ephemeral public key and an ECIES envelope it cannot
  open;
- the fingerprint in the QR binds the code to the joining device's key, so a
  relay cannot substitute its own key;
- the code is single-use and expires in 120 seconds;
- the trusted device must have an authenticated session and the user must
  confirm the pairing explicitly.

## Prekeys and new sessions

New sessions between devices use X3DH: the initiator fetches the recipient's
signed prekey bundle, verifies the signature against the signing key, and
derives a shared secret. Consumed one-time prekey private halves are retained
for a 24-hour grace window on the recipient device to avoid "no keys" failures
on late delivery, then pruned.

## What "sync" means — and does not mean

- **Synced:** identity, prekeys and the ability to decrypt new messages on
  every device (each device has its own ratchet with each peer).
- **Not synced:** message history. A new device starts with an empty thread and
  decrypts messages from the moment it is linked; older ciphertext cannot be
  opened because the ratchet state that opened it lives only on the device that
  received it. Use the explicit encrypted export / key-backup flows to move
  history deliberately.
- **Teams:** each team member has a separate key pair and receives the
  workspace channel key through wraps (`docs/TEAMS-E2EE.md`). Team sessions are
  separate from personal sessions.

## Revocation and loss

- Lost device: revoke its session from any other device. Rotate your keys
  (Settings → Key shield) to invalidate future sessions for that identity.
- Password change: re-seals the vault; other devices keep working until you
  revoke them.
- Account deletion: crypto-shreds every row and the vault mirror; no device
  can sync afterwards.

## Limitations

- The server can substitute its own prekey bundle for a *new* session (classic
  key-transparency limitation). Compare safety codes or the `[VERIFIED]` badge
  out of band with important contacts.
- Link hand-over requires the trusted device to be online within the 120 s
  window.
