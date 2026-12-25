# Team workspaces — end-to-end encryption

**Status:** live since 2026-12-26. Before that date team bodies were sealed at
rest with the deployment key (format `sealed-v1`), which the server could open
for manager audit and retention. New workspaces are encrypted end to end from
the first unlock; legacy rows stay readable so no history is lost.

## Design in one picture

```
member password ──PBKDF2──▶ member private key (P-256 ECDH)   [device only]
                                   │
manager device ──ECIES(seal to member public key)──▶ TeamKeyWrap rows  [server: ciphertext]
                                   │
random 256-bit channel key  ──AES-256-GCM──▶ TeamMessage.body ('e2ee-v1')  [server: ciphertext]
```

- **Channel key** — one random 256-bit key per workspace per *epoch*. It
  exists only on member devices, in memory, for the lifetime of the session.
- **Epoch** — a version number for the channel key. Epoch 1 is created when the
  manager first unlocks the workspace. Every removal or suspension creates the
  next epoch, sealed only to the members who remain.
- **Wrap** — the channel key encrypted to one member's public key with ECIES
  (ephemeral ECDH → HKDF → AES-GCM). The server stores wraps; it cannot open
  them without the member's private key.
- **Member private key** — generated on the device, stored on the server only
  as AES-GCM ciphertext under a key derived from the member's password
  (PBKDF2-SHA256, 310 000 iterations). The password therefore *is* the recovery
  method; there is no reset back door.

Code: `src/lib/team-e2ee.ts` (crypto), `src/lib/team-crypto-client.ts`
(orchestration), `src/app/api/team/keys/route.ts` (key management),
`src/app/api/team/conversations/[id]/messages/route.ts` (sealed bodies).

## Lifecycle

### 1. Manager creates the workspace

Sign-up hands the password to the console. The console unlocks:

1. generates the manager's key pair and registers the public key + the
   password-sealed private key;
2. creates **epoch 1** with a fresh channel key and a wrap for the manager.

From this moment `Team.currentKeyEpoch = 1` and the message route **rejects
plaintext sends** (`403 END-TO-END ENCRYPTION REQUIRED`).

### 2. Manager provisions a member

The manager's device generates the new member's key pair and seals the private
key under the *temporary* password it issues, and seals the current channel key
to the member's public key — all in the same request
(`POST /api/team/members`). The member can therefore read the workspace from
their first sign-in, without any further manager action. The temporary password
is shown to the manager exactly once.

### 3. Member signs in

Sign-in stores the password in tab-scoped `sessionStorage`. The chat page:

1. opens the password-sealed private key (the server never sees either);
2. downloads its wraps and opens each one → channel keys in memory;
3. decrypts every `e2ee-v1` message on the fly.

A reload re-uses the tab's password; a new tab shows an **Unlock** prompt.

### 4. Late joiners

A member who registers a key after the current epoch exists (for example after
a credential reset) has no wrap yet. The next time the manager opens the
console — or performs any roster action — the manager's device seals the
current channel key to them (`POST /api/team/keys { action: 'wrap' }`). Until
then the member sees "Waiting for the manager to grant the channel key".

### 5. Removal or suspension → rotation

Suspending, removing or resetting a member triggers the manager's device to
create the **next epoch** and seal it to every remaining active member
(`POST /api/team/keys { action: 'bootstrap' }`). The removed member never
receives a wrap for the new epoch and can no longer read new messages.
Old-epoch wraps remain on the server (ciphertext) so current members can still
open history; the server reports `rotationNeeded` whenever a non-active member
still holds the current epoch, so the console cannot forget to rotate.

### 6. Password change

The member's private key must be re-sealed under the new password in the same
request as the password change (`POST /api/team/auth/password`), otherwise the
key would be lost. The server refuses the change if the re-sealed key is
missing. On the manager side, a credential reset issues a fresh key pair under
the new temporary password (or clears the stale one so the member re-registers).

## What the server can and cannot do

| Can | Cannot |
|---|---|
| Store public keys, wraps and sealed private keys | Open any channel key or private key |
| Enforce that only active members receive wraps | Read or search message content |
| Apply retention / TTL to ciphertext lifetimes | Audit message content for the manager |
| Log key-epoch, membership and credential events | Decrypt a removed member's history without their key |

**Trade-off, stated plainly:** manager *audit of content* is gone by design.
Managers control **membership, retention and key epochs**; they never see
what members wrote. If your organisation needs content audit, end-to-end
encryption and content audit are mutually exclusive — choose deliberately.

## Message binding

Each ciphertext's additional authenticated data is
`ucxp-team-v1 | teamId | conversationId | epoch`. A ciphertext copied into
another channel, team or epoch fails to decrypt, so the server cannot replay
or move messages between contexts undetected.

## Verification performed (2026-12-26)

Executed in a real browser with two independent sessions against the dev
server:

1. workspace created → epoch 1 bootstrapped, manager wrap stored;
2. member provisioned → key pair issued under the temporary password, wrap stored;
3. manager sent a message → database row `bodyFormat=e2ee-v1`, `keyEpoch=1`,
   body is `iv|ct` ciphertext only;
4. member signed in on a separate session → message decrypted;
5. member replied → manager decrypted;
6. member suspended → epoch 2 created, only the manager holds it; the next
   message is sealed under epoch 2.

## Limitations

- No forward secrecy *within* an epoch: anyone holding the epoch key can read
  every message of that epoch. Rotation on removal limits this to the
  membership window.
- Members keep every wrap they ever received, so a removed member can still
  read the history of epochs they legitimately held.
- The manager's device is trusted to seal the key to the right members. A
  compromised manager device can add a wrap for anyone it can activate.
