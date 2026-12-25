# Security Policy — UCXP Messenger

**Supported versions.** Only the deployment that reports the latest commit on
[`/api/build-info`](docs/REPRODUCIBLE-BUILDS.md) is supported. Older builds may
contain fixed vulnerabilities and should be redeployed.

## Reporting a vulnerability (coordinated disclosure)

Please **do not** open a public GitHub issue for security problems.

1. **Preferred — GitHub private vulnerability reporting** on this repository
   ("Security" → "Report a vulnerability"). This keeps the report private until
   a fix is released.
2. **If that is unavailable:** open a minimal public issue containing only the
   words `security report` and a way to contact you. The maintainers will reply
   with a private channel. Do not include any technical detail in the public issue.

Include, where possible: the affected component or route, a reproduction
recipe, the impact you observed, and whether the issue is exploitable without
an account.

### What to expect

| Step | Target time |
|---|---|
| Acknowledgement of your report | 3 business days |
| Initial triage and severity assessment | 7 business days |
| Fix or mitigation released | 30 days for High/Critical, best effort otherwise |
| Public disclosure (with credit, unless you prefer otherwise) | After the fix is deployed |

Reports are triaged with the CVSS v3.1 base score. High and Critical reports
take precedence over feature work.

### Safe-harbour rules

- Test only against your own accounts and data. Never access another user's
  conversations, keys or metadata.
- No denial-of-service, spam, or automated credential guessing.
- Do not exfiltrate data beyond the minimum needed to prove the issue, and
  delete anything you did copy after the fix is confirmed.
- Researchers acting in good faith within these rules will not be pursued
  legally for the access that was necessary to demonstrate the issue.

### Out of scope

- Self-XSS or issues that require the victim to install malicious browser extensions.
- The hosting platform's own infrastructure (report those to the platform).
- "Missing" features that are documented limitations (see
  `docs/SECURITY-PROPERTIES.md`), unless the documentation is wrong about them.

## What UCXP does and does not protect

A precise, evidence-backed description lives in `docs/SECURITY-PROPERTIES.md`.
The short version:

- **Personal direct messages** are end-to-end encrypted (X3DH + double ratchet);
  the server stores ciphertext only.
- **Team workspaces** are end-to-end encrypted with a per-workspace channel key
  (`docs/TEAMS-E2EE.md`) once the manager unlocks the workspace. Before that
  first unlock, team bodies are sealed at rest only.
- **Metadata** (who talks to whom, when, device and IP handling) is described
  honestly in `docs/METADATA-PROTECTION.md` — some of it is visible to the server.
- **Forgotten passwords cannot be recovered** and there is no reset back door.

## Known limitations

- The server can, in principle, perform a key-substitution attack on *new*
  direct sessions (classic OOB-verification problem). Verify contacts with the
  in-app safety code and the `[VERIFIED]` badge.
- Platform trackers outside the application (OS, browser, network) are out of
  the project's control.
- See the independent audit `docs/audit/INDEPENDENT-SECURITY-AUDIT-2026-12-26.md`
  for the current open findings and their status.
