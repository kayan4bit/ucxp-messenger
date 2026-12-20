'use client'

// ─────────────────────────────────────────────────────────────
// TEXT PRIVACY GUARD — on-device PII & phishing detection.
//
// Runs entirely in the browser BEFORE a message is sealed:
//  • spots personal data you are about to send by accident
//    (emails, phone numbers, card numbers via Luhn, IBANs,
//    SSN/BSN-like ids, API keys, private-key blocks)
//  • rates every link for phishing signals (punycode, IP hosts,
//    lookalike brands, shorteners, credential tricks)
//  • offers one-tap REDACTION of the matched spans
// Nothing is uploaded; nothing is stored; no model learns from
// your conversations (the classifier is static pattern code).
// ─────────────────────────────────────────────────────────────

export interface PiiWarning {
  id: string
  label: string
  detail: string
  severity: 'high' | 'medium' | 'info'
  /** [start, end) character span in the source text */
  span?: [number, number]
}

export interface LinkWarning {
  url: string
  reasons: string[]
  severity: 'high' | 'medium'
}

export interface TextGuardResult {
  pii: PiiWarning[]
  links: LinkWarning[]
  risk: 'clean' | 'caution' | 'high'
}

// ── PII patterns (deliberately conservative to limit noise) ──

function luhnOk(digits: string): boolean {
  let sum = 0
  let dbl = false
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48
    if (dbl) {
      d *= 2
      if (d > 9) d -= 9
    }
    sum += d
    dbl = !dbl
  }
  return sum % 10 === 0
}

const PATTERNS: { id: string; label: string; re: RegExp; severity: PiiWarning['severity']; detail: string; luhn?: boolean }[] = [
  { id: 'email', label: 'Email address', re: /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, severity: 'high', detail: 'personal contact data' },
  { id: 'phone', label: 'Phone number', re: /(?:\+\d{1,3}[ .-]?)?(?:\(?\d{2,4}\)?[ .-]?){2,4}\d{2,6}(?!\d*[a-z])/g, severity: 'medium', detail: 'contact number' },
  { id: 'card', label: 'Card number', re: /\b(?:\d[ -]?){13,19}\b/g, severity: 'high', detail: 'possible payment card', luhn: true },
  { id: 'iban', label: 'IBAN', re: /\b[A-Z]{2}\d{2}[A-Z0-9]{11,26}\b/g, severity: 'high', detail: 'bank account number' },
  { id: 'ssn', label: 'SSN-like identifier', re: /\b\d{3}-\d{2}-\d{4}\b/g, severity: 'high', detail: 'government id format' },
  { id: 'bsn', label: 'BSN-like identifier', re: /\b\d{9}\b/g, severity: 'medium', detail: 'Dutch social number format' },
  { id: 'apikey-openai', label: 'API key', re: /\bsk-[A-Za-z0-9_-]{20,}\b/g, severity: 'high', detail: 'secret credential' },
  { id: 'apikey-aws', label: 'AWS key', re: /\bAKIA[0-9A-Z]{16}\b/g, severity: 'high', detail: 'secret credential' },
  { id: 'apikey-gh', label: 'GitHub token', re: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g, severity: 'high', detail: 'secret credential' },
  { id: 'privkey', label: 'Private key block', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g, severity: 'high', detail: 'cryptographic key material' },
  { id: 'password', label: 'Password in text', re: /\b(password|passwd|wachtwoord|passwort|parola|пароль)\s*[:=]\s*\S+/gi, severity: 'high', detail: 'credential disclosure' },
]

const URL_RE = /https?:\/\/[^\s<>"')\]]+/gi

// ── link safety ──────────────────────────────────────────────

const BRANDS = [
  'paypal', 'whatsapp', 'google', 'gmail', 'apple', 'icloud', 'microsoft',
  'outlook', 'amazon', 'netflix', 'facebook', 'instagram', 'tiktok',
  'twitter', 'x.com', 'linkedin', 'bing', 'bol.com', 'ing', 'abnamro',
  'rabobank', 'knab', 'sns', 'bunq', 'ideal', 'dhl', 'postnl', 'duolingo',
]

const SHORTENERS = new Set([
  'bit.ly', 'tinyurl.com', 't.co', 'is.gd', 'cutt.ly', 'ow.ly',
  'rebrand.ly', 'tiny.cc', 'buff.ly', 'shorturl.at', 'rb.gy', 'soo.gd',
])

function entropy(s: string): number {
  const freq = new Map<string, number>()
  for (const ch of s) freq.set(ch, (freq.get(ch) ?? 0) + 1)
  let h = 0
  for (const c of freq.values()) {
    const p = c / s.length
    h -= p * Math.log2(p)
  }
  return h
}

export function assessLink(raw: string): LinkWarning | null {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  const reasons: string[] = []
  const host = url.hostname.toLowerCase()
  let severity: LinkWarning['severity'] = 'medium'

  if (host.startsWith('xn--') || host.includes('.xn--')) {
    reasons.push('punycode domain — often used to fake lookalike addresses')
    severity = 'high'
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(host)) {
    reasons.push('raw IP address instead of a domain name')
    severity = 'high'
  }
  if (url.username || url.password) {
    reasons.push('embedded credentials — classic URL obfuscation trick')
    severity = 'high'
  }
  if (SHORTENERS.has(host)) {
    reasons.push('URL shortener — hides the real destination')
  }
  const parts = host.split('.')
  if (parts.length > 4) reasons.push('unusually deep subdomain chain')
  const label = parts.length >= 2 ? parts[parts.length - 2] : host
  for (const brand of BRANDS) {
    const b = brand.split('.')[0]
    if (label.includes(b) && !host.endsWith(brand) && host !== brand && !host.endsWith(`.${brand}`)) {
      reasons.push(`imitates “${brand}” inside a different domain`)
      severity = 'high'
      break
    }
  }
  if (label.length >= 10 && entropy(label) > 3.8 && !label.includes('-')) {
    reasons.push('random-looking domain name')
  }
  if (url.protocol === 'http:') {
    reasons.push('not HTTPS — content is readable in transit')
  }
  if (reasons.length === 0) return null
  return { url: raw, reasons, severity }
}

// ── main entry ───────────────────────────────────────────────

export function guardText(text: string): TextGuardResult {
  const pii: PiiWarning[] = []
  if (text) {
    for (const p of PATTERNS) {
      p.re.lastIndex = 0
      let m: RegExpExecArray | null
      let guard = 0
      while ((m = p.re.exec(text)) !== null && guard++ < 50) {
        const hit = m[0]
        if (p.luhn && !luhnOk(hit.replace(/[^0-9]/g, ''))) continue
        if (p.id === 'phone' && hit.replace(/\D/g, '').length < 8) continue
        pii.push({
          id: p.id,
          label: p.label,
          detail: p.detail,
          severity: p.severity,
          span: [m.index, m.index + hit.length],
        })
      }
    }
  }
  const links: LinkWarning[] = []
  if (text) {
    URL_RE.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = URL_RE.exec(text)) !== null) {
      const a = assessLink(m[0])
      if (a) links.push(a)
    }
  }
  const risk: TextGuardResult['risk'] =
    pii.some((p) => p.severity === 'high') || links.some((l) => l.severity === 'high')
      ? 'high'
      : pii.length || links.length
        ? 'caution'
        : 'clean'
  return { pii, links, risk }
}

/**
 * Replace the flagged spans (sorted, non-overlapping merge) with
 * full-block glyphs so the sensitive text is not shipped.
 */
export function redactSpans(text: string, spans: [number, number][]): string {
  if (spans.length === 0) return text
  const sorted = [...spans].sort((a, b) => a[0] - b[0])
  let out = ''
  let pos = 0
  for (const [s, e] of sorted) {
    if (s < pos) continue
    out += text.slice(pos, s) + '▮'.repeat(Math.min(e - s, 24))
    pos = e
  }
  return out + text.slice(pos)
}
