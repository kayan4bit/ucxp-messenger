// ─────────────────────────────────────────────────────────────
// UCXP MESSENGER — markdown-lite message renderer.
// ESCAPE-FREE BY CONSTRUCTION — React text nodes neutralize HTML;
// no string is ever injected as markup: no dangerouslySetInnerHTML,
// no innerHTML, no HTML parsing. Every node below is built from
// raw substrings of the original text.
//
// Behavior:
//  • text is split on newlines; segments render with <br/> gaps
//  • linkify ALWAYS (http://, https:// and www. → https://),
//    even when opts.markdown === false
//  • opts.markdown !== false (default ON): **bold**, *italic*,
//    ~~strike~~, `code` and ``` fenced blocks
//  • inside fences and inline code the text is LITERAL — no
//    markdown and no links are parsed
// ─────────────────────────────────────────────────────────────

import * as React from 'react'

export interface RenderTextOpts {
  markdown?: boolean
}

// RFC 3986-ish URL body: unreserved + reserved + '%'. No spaces,
// so a URL ends where the sentence does.
const URL_RE = /(?:https?:\/\/|www\.)[A-Za-z0-9._~:/?#@!$&'()*+,;=%-]+/

const CODE_STYLE: React.CSSProperties = {
  fontFamily: 'ui-monospace, monospace',
  fontSize: '0.92em',
  background: 'var(--field)',
  padding: '1px 4px',
  borderRadius: 4,
}

const PRE_STYLE: React.CSSProperties = {
  fontFamily: 'ui-monospace, monospace',
  fontSize: 12.5,
  background: 'var(--field)',
  padding: '8px 10px',
  borderRadius: 8,
  overflowX: 'auto',
  whiteSpace: 'pre',
  margin: '4px 0',
}

type MarkKind = 'code' | 'bold' | 'ital' | 'strike'
const MARKS: [MarkKind, string][] = [
  ['code', '`'],
  ['bold', '**'],
  ['strike', '~~'],
  ['ital', '*'],
]

function findUrl(s: string, from: number): { at: number; raw: string } | null {
  const m = URL_RE.exec(s.slice(from))
  return m ? { at: from + m.index, raw: m[0] } : null
}

// Trailing punctuation and unbalanced ')' stay OUT of the anchor,
// so "see https://x.com." keeps the period outside the link.
function trimUrlTail(raw: string): { text: string; tail: string } {
  let text = raw
  let tail = ''
  while (text.length > 4 && /[.,;:!?]$/.test(text)) {
    tail = text.slice(-1) + tail
    text = text.slice(0, -1)
  }
  let open = 0
  let close = 0
  for (const ch of text) {
    if (ch === '(') open++
    else if (ch === ')') close++
  }
  while (text.length > 4 && text.endsWith(')') && close > open) {
    tail = ')' + tail
    text = text.slice(0, -1)
    close--
  }
  return { text, tail }
}

function linkNode(text: string, key: string): React.ReactNode {
  const href = /^https?:\/\//i.test(text) ? text : `https://${text}`
  return (
    <a
      key={key}
      href={href}
      target="_blank"
      rel="noopener noreferrer nofollow"
      style={{ color: 'var(--blue)', wordBreak: 'break-all' }}
    >
      {text}
    </a>
  )
}

// Tokenizer over a single line: scan for the earliest token (URL,
// `, **, *, ~~), split and recurse on the remainder. ** beats *
// at the same index; a URL beats ties. Unpaired marks are literal.
function inlineTokens(s: string, md: boolean): React.ReactNode[] {
  const out: React.ReactNode[] = []
  let i = 0
  let k = 0

  while (i < s.length) {
    const url = findUrl(s, i)
    let markHit: [MarkKind, number] | null = null
    if (md) {
      for (const [kind, mark] of MARKS) {
        const pos = s.indexOf(mark, i)
        if (pos < 0) continue
        if (kind === 'ital' && s[pos + 1] === '*') continue // '**' → bold wins
        if (markHit === null || pos < markHit[1]) markHit = [kind, pos]
      }
    }
    // URL first on ties — it is the longer, safer unit.
    if (url && (markHit === null || url.at <= markHit[1])) {
      const { text, tail } = trimUrlTail(url.raw)
      if (url.at > i) out.push(s.slice(i, url.at)) // text before the link
      out.push(linkNode(text, `t${k++}`))
      if (tail) out.push(tail)
      i = url.at + url.raw.length
      continue
    }
    if (markHit === null) {
      out.push(s.slice(i))
      break
    }
    const [kind, at] = markHit
    if (at > i) out.push(s.slice(i, at))

    if (kind === 'code') {
      // A stray mid-line ``` (fences are line-level) → literal.
      if (s[at + 1] === '`' && s[at + 2] === '`') {
        out.push(s.slice(at, at + 3))
        i = at + 3
        continue
      }
      const close = s.indexOf('`', at + 1)
      if (close < 0) {
        out.push('`')
        i = at + 1
        continue
      }
      out.push(<code key={`t${k++}`} style={CODE_STYLE}>{s.slice(at + 1, close)}</code>)
      i = close + 1
      continue
    }

    const mark = kind === 'bold' ? '**' : kind === 'strike' ? '~~' : '*'
    const close = s.indexOf(mark, at + mark.length)
    if (close < 0) {
      out.push(mark) // unpaired → literal
      i = at + mark.length
      continue
    }
    const inner = inlineTokens(s.slice(at + mark.length, close), md)
    out.push(
      kind === 'bold' ? (
        <strong key={`t${k++}`}>{inner}</strong>
      ) : kind === 'strike' ? (
        <del key={`t${k++}`}>{inner}</del>
      ) : (
        <em key={`t${k++}`}>{inner}</em>
      ),
    )
    i = close + mark.length
  }
  return out
}

export function renderMessageText(text: string, opts?: RenderTextOpts): React.ReactNode {
  const md = opts?.markdown !== false
  const lines = text.split(/\r?\n/)
  const out: React.ReactNode[] = []

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    // Fenced block: opens on a line starting with ```, closes on
    // the next such line (or end). Contents are LITERAL — no
    // markdown, no linkification.
    if (md && line.startsWith('```')) {
      const buf: string[] = []
      let j = i + 1
      while (j < lines.length && !lines[j].startsWith('```')) {
        buf.push(lines[j])
        j++
      }
      const body = buf.join('\n')
      if (body) out.push(<pre key={`f${i}`} style={PRE_STYLE}>{body}</pre>)
      i = j < lines.length ? j : j - 1 // skip the closing fence line
      continue
    }
    out.push(<React.Fragment key={`l${i}`}>{inlineTokens(line, md)}</React.Fragment>)
    if (i < lines.length - 1) out.push(<br key={`b${i}`} />)
  }
  return out.length === 1 ? out[0] : out
}
