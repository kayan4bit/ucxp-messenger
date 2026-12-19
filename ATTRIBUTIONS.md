# UCXP MESSENGER — Attributions

UCXP MESSENGER is a Wire-based messenger. It incorporates real,
unmodified-engine upstream code and protocol design from the
open-source Wire stack (© Wire Swiss GmbH, GPL-3.0):

- **`@wireapp/proteus`** (npm 9.13.0, GPL-3.0) — Wire's Proteus
  end-to-end encryption engine (Axolotl-style double ratchet,
  prekeys, sessions, CBOR serialization). Vendored as a dependency
  and used verbatim under the hood for ALL message encryption in
  this app. Source: https://github.com/wireapp/proteus
- **Wire protocol architecture** — the REST/notification/prekey/
  per-client-envelope delivery model follows Wire's documented
  server API surface (conversations, clients, prekey bundles,
  per-recipient-client message envelopes, WebSocket notification
  stream): https://github.com/wireapp/wire-webapp and
  https://github.com/wireapp/wire-server (referenced as protocol
  documentation during development; the UCXP backend re-implements
  a compatible surface on its own database connector).

Everything vendored or derived from Wire remains under GPL-3.0
(see LICENSE). Wire is a trademark of Wire Swiss GmbH; UCXP
MESSENGER is a separate project and is not affiliated with or
endorsed by Wire Swiss GmbH.

The UCXP-specific UI (the OS X fluid Celestia shell) and the
Next.js/Prisma backend connector are also licensed GPL-3.0 as part
of the combined derived work.
