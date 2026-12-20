// UCXP MESSENGER — the single public surface.
// Everything renders through the Celestia shell (src/components/celestia),
// which drives the Wire engine in src/lib/wire.
import { App } from '@/components/celestia/app'

export default function Page() {
  return <App />
}
