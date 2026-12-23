# UCXP encrypted vault branch

This branch carries ONLY the encrypted vault (`data/`):
- `users/<handle>/{identity,mailbox}.jsonc` — account rows + E2EE mailboxes
- `teams/<slug>/{team,members,conversations}.jsonc` — sealed team data
- `groups/<id>.jsonc`, `index.jsonc`, `README.jsonc`

The live deployment restores this branch at boot and mirrors every new
signup/message write back to it in seconds (scripts/vault-bridge.mjs).
Message content is end-to-end-encrypted ciphertext by design; team bodies
are sealed at rest. Main carries the application code.
