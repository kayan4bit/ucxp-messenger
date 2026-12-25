# GitHub vault exposure — what was committed, what it means, what changed

**Status: fixed on 2026-12-26** (independent audit finding ISA-001,
`docs/audit/INDEPENDENT-SECURITY-AUDIT-2026-12-26.md`). This document is
deliberately blunt so that anyone with access to the repository history can
assess their own exposure.

## What was exposed

From 2026-12-22 until 2026-12-26, the file-first vault mirror under `data/`
was committed to git and pushed to the GitHub remote
(`kayan4bit/ucxp-messenger`). The following files contain credential or
privacy-relevant material:

| File (per user) | Contains | Sensitivity |
|---|---|---|
| `data/users/<handle>/identity.jsonc` | `passwordHash` (scrypt2, salted, slow), the password-sealed key vault (`vaultBlob` + `vaultSalt`), the password-sealed key backup, public identity / signing keys, profile fields, settings | **High** |
| `data/users/<handle>/mailbox.jsonc` | Sealed E2EE envelopes (ciphertext) addressed to that user | Medium (ciphertext only, but private) |
| `data/teams/<slug>/members.jsonc` | Team member `passwordHash` values and (since 2026-12-26) password-sealed team private keys | **High** |

Affected handles at the time of the fix: `avalaurent`, `benokafor`, `memo`,
`nora552`, `nova`, `ucxpproject`, plus the team rosters of `ucxp` and
`vaultworks`.

## What was NOT exposed

- No plaintext passwords, private keys, channel keys or session tokens.
- No message plaintext: mailboxes hold ciphertext; the server cannot open them.
- No PostgreSQL connection string or deployment secrets — those live only in
  the gitignored deploy stage (`.persistence.conf` / `start.sh`).

## Why it still matters

The scrypt hash and the password-sealed vault are both protected **only by
the account password**. Anyone who obtained the git history could attempt an
offline dictionary attack against the hash; the same password would then open
the sealed vault (identity key, ratchet state, key backup). A weak or reused
password would therefore compromise the account's E2EE identity, not just its
login.

Git history still contains these files even though they are no longer tracked.
Deleting them from the tip does not delete them from history.

## What changed

1. `.gitignore` now excludes `data/users/` and `data/teams/*/members.jsonc`.
   The files are untracked from the tip (`git rm --cached`).
2. Deploys never depended on git for the vault: `start.sh` restores it from the
   Postgres mirror before boot (`scripts/deploy/README.md`). Nothing in the
   restore path changed.
3. `docs/METADATA-PROTECTION.md` and `SECURITY.md` now state this explicitly.

## Recommended remediation for the repository owner

1. **Make the GitHub repository private** if it is not already.
2. **Purge the files from git history** (for example with `git filter-repo`):
   ```bash
   git filter-repo --invert-paths --path data/users --path-glob 'data/teams/*/members.jsonc'
   git push --force --all && git push --force --tags
   ```
   Every clone must then be re-cloned; the old history remains in GitHub's
   caches and forks until GitHub Support is asked to garbage-collect it.
3. **Ask the affected users to change their passwords** if the repository was
   ever public or shared with anyone outside the trust boundary. Changing the
   password re-seals the vault; the old sealed blob then becomes useless.
4. **Rotate the Postgres credential** that was pasted into chat/tooling
   channels. It is not in git, but it has been transmitted outside a secret
   store.

## Verification

```bash
git ls-files data | sort            # must not list data/users/** or members.jsonc
git check-ignore -v data/users/x/identity.jsonc   # must match the new rule
```
