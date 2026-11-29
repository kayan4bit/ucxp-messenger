import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // The floating Next.js dev-tools "N" button overlaps the UI (gate card
  // on mobile) — dev-only chrome is not worth the visual noise.
  devIndicators: false,
  // SECURITY (audit F-11): tsc is now CLEAN — the two legacy errors were
  // fixed properly (web-push `urgency` casing + NotificationOptions
  // augmentation in src/types/dom-notifications.d.ts). Type errors must
  // never ship silently again, especially in an E2EE app.
  typescript: {
    ignoreBuildErrors: false,
  },
  reactStrictMode: false,
  // Keep the Turbopack dev server inside the 4GB sandbox budget so the
  // Linux OOM killer never reaps it (this was silently killing the live site).
  experimental: {
    turbopackMemoryLimit: 1024,
  },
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
            value: "max-age=63072000; includeSubDomains",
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
              "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
              "font-src 'self' https://fonts.gstatic.com",
              "img-src 'self' data: blob: https://media*.giphy.com https://upload.wikimedia.org https://thumb.wikimedia.org",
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
