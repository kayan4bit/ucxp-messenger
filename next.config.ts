import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // ── DEV REALTIME FIX (local browser bypasses the Caddy gateway) ──
  // Behind the deployed site, the container gateway routes
  // /socket.io?XTransformPort=3005 straight to the relay. When a browser
  // hits `next dev` DIRECTLY (localhost:3000), there is no gateway — the
  // request used to land on Next.js, which answered with the SPA HTML,
  // socket.io polling got garbage, and the whole UI went permanently
  // "REALTIME OFFLINE" (no live messages, no call rings, no takeover).
  // This rewrite forwards the engine.io traffic to the relay process.
  // WebSocket upgrades fall back to socket.io polling automatically when
  // the dev server cannot upgrade, so signaling still flows in dev.
  async rewrites() {
    return [
      {
        source: "/socket.io/:path*",
        destination: "http://127.0.0.1:3005/socket.io/:path*",
      },
      // RFC 8615: /.well-known/security.txt is served by a clean API
      // route (dot-paths cannot be app folders). The /security.txt
      // short alias redirects here (see redirects() below).
      {
        source: "/.well-known/security.txt",
        destination: "/api/security-txt",
      },
    ];
  },
  // Standards-based discovery for password managers and security researchers.
  // RFC 8615: /.well-known/change-password is where a password manager looks
  // to send the user when a site's password needs rotating.
  async redirects() {
    return [
      { source: "/.well-known/change-password", destination: "/settings", permanent: false },
      { source: "/security.txt", destination: "/.well-known/security.txt", permanent: false },
    ];
  },
  // Engine.io requests hit `/socket.io/?EIO=4&...` WITH a trailing slash.
  // Next's default trailing-slash normalization 308-redirects to
  // `/socket.io?...` — browsers follow it, but node-side engine.io XHR
  // (the realtime tests) does NOT, so every server-side socket.io client
  // died on "xhr poll error". Skipping the redirect hands the request to
  // the rewrite above directly; the relay serves both path spellings.
  skipTrailingSlashRedirect: true,
  // ── DEV HYDRATION FIX ───────────────────────────────────
  // Next 16 blocks cross-origin dev resources (/_next/hmr, dev fonts) by
  // default. Browsing via 127.0.0.1 while the server advertises localhost
  // makes the dev channel silently unreachable — and hydration HANGS with
  // zero console errors: the page looks fine but no handler ever attaches
  // (dead buttons, frozen polls). Allow every local host spelling.
  allowedDevOrigins: ["127.0.0.1", "localhost", "0.0.0.0"],
  // Advertising the framework version helps only an attacker scanning for a
  // known CVE; nothing in the product needs the header.
  poweredByHeader: false,
  // Next 16 auto-generates its own AGENTS.md guidance on every dev boot,
  // overwriting the repository's hand-written AGENTS.md (build/test/gotcha
  // notes for agents). This repo owns that file — disable the generator.
  agentRules: false,
  // The floating Next.js dev-tools "N" button overlaps the UI (gate card
  // on mobile) — dev-only chrome is not worth the visual noise.
  devIndicators: false,
  // Next 16 also appends "Next.js upgrade reminders" into AGENTS.md on every
  // dev boot (the <!-- BEGIN:nextjs-agent-upgrade --> block) — same problem,
  // separate flag.
  experimental: {
    agentUpgrade: false,
    turbopackMemoryEviction: "auto",
  },
  // SECURITY (audit F-11): tsc is now CLEAN — the two legacy errors were
  // fixed properly (web-push `urgency` casing + NotificationOptions
  // augmentation in src/types/dom-notifications.d.ts). Type errors must
  // never ship silently again, especially in an E2EE app.
  typescript: {
    ignoreBuildErrors: false,
  },
  // The standalone bundle is uploaded to single-port hosts, so its size is a
  // deploy risk, not just an aesthetic one. Three things bloat it for no
  // runtime benefit: Prisma ships WASM engines for every database dialect
  // (the deployed store is PostgreSQL; other dialects never run), the
  // tracer drags repository docs/tests into the image, and the workspace
  // carries non-app directories that must never ship (.git history, the
  // agent skills tree, sandbox uploads, the local fallback SQLite db,
  // binary assets). Dropping all of them shrinks the artifact to what the
  // server actually needs.
  outputFileTracingExcludes: {
    "*": [
      "docs/**",
      "tests/**",
      "agent-ctx/**",
      "mini-services/**",
      "worklog.md",
      "AUDIT_PROGRESS.md",
      "HANDOFF-PROMPT.md",
      "DEPLOY-HP-MICROSERVER.md",
      ".git/**",
      ".zcode-site/**",
      "skills/**",
      "upload/**",
      "db/**",
      "examples/**",
      "binary-assets/**",
      "node_modules/@prisma/client/runtime/query_engine_bg.mysql*",
      "node_modules/@prisma/client/runtime/query_engine_bg.sqlserver*",
      "node_modules/@prisma/client/runtime/query_engine_bg.cockroachdb*",
    ],
  },
  reactStrictMode: false,
  // ── SECURITY HEADERS (hardening pass) ─────────────────────
  // applied to every route including /api — defense in depth on top of the
  // app-level CSRF/same-origin guards in src/lib/auth.ts.
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          // never let the messenger be framed — clickjacking protection
          { key: "X-Frame-Options", value: "DENY" },
          // browsers must not MIME-sniff any server response
          { key: "X-Content-Type-Options", value: "nosniff" },
          // never leak referral URLs (they can carry conversation ids)
          { key: "Referrer-Policy", value: "no-referrer" },
          // camera/mic/display-capture only from the app's own origin (calls),
          // everything else (geolocation, usb, serial, ...) fully disabled
          {
            key: "Permissions-Policy",
            value:
              "camera=(self), microphone=(self), display-capture=(self), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), idle-detection=()",
          },
          // isolate the process from cross-origin attacks (Spectre-class)
          {
            key: "Cross-Origin-Opener-Policy",
            value: "same-origin",
          },
          {
            key: "Cross-Origin-Resource-Policy",
            value: "same-origin",
          },
          // force TLS for 2 years once deployed behind HTTPS
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          // do not prepend anything to bundle/fetch URLs — hides the
          // current path from scripts that might exfiltrate it
          { key: "X-DNS-Prefetch-Control", value: "off" },
          { key: "Origin-Agent-Cluster", value: "?1" },
          // SECURITY (audit F-12): Content-Security-Policy. In an E2EE app
          // XSS is EXISTENTIAL (localStorage holds key material), so script
          // and connection origins are locked to this site. 'unsafe-inline'
          // is required by Next.js hydration/inline styles; external script
          // injection and cross-origin exfiltration are still blocked.
          // AUDIT C6-F4: 'unsafe-eval' is only needed by the dev bundler
          // (Turbopack/HMR). Production ships precompiled assets — eval is
          // dropped so any injected script gadget cannot escalate to eval.
          {
            key: "Content-Security-Policy",
            value: [
              "default-src 'self'",
              // wasm-unsafe-eval: MediaPipe face-detection WASM (self-hosted,
              // on-device AI privacy) needs WebAssembly compilation. This
              // token permits ONLY wasm compilation — JS eval stays blocked.
              `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'${process.env.NODE_ENV === 'production' ? '' : " 'unsafe-eval'"}`,
              "style-src 'self' 'unsafe-inline'",
              "font-src 'self'",
              // `https://media*.giphy.com` is not a valid CSP host-source and
              // browsers dropped the whole entry; GIPHY serves media from
              // media0..media4.giphy.com, so wildcard the subdomain properly.
              "img-src 'self' data: blob: https://*.giphy.com https://upload.wikimedia.org https://thumb.wikimedia.org",
              "media-src 'self' blob: data:",
              "connect-src 'self'",
              "worker-src 'self'",
              "object-src 'none'",
              "base-uri 'self'",
              "form-action 'self'",
              "frame-ancestors 'none'",
            ].join("; "),
          },
        ],
      },
    ];
  },
};

export default nextConfig;
