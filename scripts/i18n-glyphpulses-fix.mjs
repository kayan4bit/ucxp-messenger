#!/usr/bin/env node
// Audit wave 3: the two missing i18n keys that rendered as raw key
// strings in the privacy panel (shell/privacy.tsx:503-504).
// Full dicts (en, nl, de, tr, ar, ru) get both keys — completeness is
// type-enforced. Partial dicts get the title key (fallback covers the hint).
import { readFileSync, writeFileSync } from 'node:fs'

const DICTS = 'src/lib/i18n/dicts'

const FULL = {
  en: {
    'settings.glyphPulses': 'Glyph pulses',
    'settings.glyphPulsesHint': 'Flash the UCXP glyph overlay when new activity arrives',
  },
  nl: {
    'settings.glyphPulses': 'Glyphpulsen',
    'settings.glyphPulsesHint': 'Flits de UCXP-glyphoverlay bij nieuwe activiteit',
  },
  de: {
    'settings.glyphPulses': 'Glyphen-Pulse',
    'settings.glyphPulsesHint': 'Glyphen-Overlay blinkt bei neuer Aktivität',
  },
  tr: {
    'settings.glyphPulses': 'Glyph atışları',
    'settings.glyphPulsesHint': 'Yeni etkinlikte UCXP glyph katmanı yanıp söner',
  },
  ar: {
    'settings.glyphPulses': 'نبضات الرمز',
    'settings.glyphPulsesHint': 'وميض طبقة رمز UCXP عند وصول نشاط جديد',
  },
  ru: {
    'settings.glyphPulses': 'Пульсация глифа',
    'settings.glyphPulsesHint': 'Оверлей-глиф UCXP мигает при новой активности',
  },
}

const PARTIAL = {
  es: { 'settings.glyphPulses': 'Pulsos de glifo' },
  fr: { 'settings.glyphPulses': 'Pulsations de glyphe' },
  pt: { 'settings.glyphPulses': 'Pulsos de glifo' },
  it: { 'settings.glyphPulses': 'Impulsi del glifo' },
  pl: { 'settings.glyphPulses': 'Pulsy glifa' },
  fa: { 'settings.glyphPulses': 'ضربات گلیف' },
  he: { 'settings.glyphPulses': 'פעימות גליף' },
  hi: { 'settings.glyphPulses': 'ग्लिफ पल्स' },
  id: { 'settings.glyphPulses': 'Denyut glif' },
  ja: { 'settings.glyphPulses': 'グリフパルス' },
  ko: { 'settings.glyphPulses': '글리프 펄스' },
  sw: { 'settings.glyphPulses': 'Mioyo ya glifi' },
  uk: { 'settings.glyphPulses': 'Пульсація глифа' },
  ur: { 'settings.glyphPulses': 'گلیف پلس' },
  vi: { 'settings.glyphPulses': 'Xung glyph' },
  zh: { 'settings.glyphPulses': '字形脉冲' },
}

function serialize(obj) {
  return Object.entries(obj)
    .map(([k, v]) => `  '${k}': ${JSON.stringify(v)},`)
    .join('\n')
}

function inject(file, entries) {
  const src = readFileSync(file, 'utf8')
  const anchor = "  'settings.language':"
  const idx = src.indexOf(anchor)
  if (idx === -1) throw new Error(`anchor missing in ${file}`)
  const insert = serialize(entries) + '\n'
  writeFileSync(file, src.slice(0, idx) + insert + src.slice(idx))
  console.log(`+${Object.keys(entries).length} ${file}`)
}

for (const [lang, e] of Object.entries(FULL)) inject(`${DICTS}/${lang}.ts`, e)
for (const [lang, e] of Object.entries(PARTIAL)) inject(`${DICTS}/${lang}.ts`, e)
console.log('glyphPulses wave done')
