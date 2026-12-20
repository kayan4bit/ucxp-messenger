import { defineCloudflareConfig } from '@opennextjs/cloudflare'

// ─────────────────────────────────────────────────────────────
// Cloudflare Workers / Pages configuration for OpenNext.
//
// No incremental cache or tag cache is configured: the app has no ISR
// and every data route is dynamic, so the default (no cache) is both
// correct and the smallest possible bundle.
// ─────────────────────────────────────────────────────────────
export default defineCloudflareConfig({})
