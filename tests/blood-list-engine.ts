// Verifies that the Blood WebAssembly list engine returns the same order as
// the reference TypeScript rules on filters, search, pinned rows and dates.
//
// Run: npx tsx tests/blood-list-engine.ts
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  BLOOD_ENGINE_VERSION,
  createBloodListEngine,
  filterListIndexes,
  searchIndexes,
  toBloodListRecords,
  type BloodListMode,
  type BloodListRecord,
} from '../src/lib/blood-list'

async function main() {
  const file = path.join(process.cwd(), 'public', 'blood', 'ucxp-list.wasm')
  assert.ok(fs.existsSync(file), `missing ${file}; run bash scripts/blood-site-build.sh`)
  const bytes = fs.readFileSync(file)
  const { instance } = await WebAssembly.instantiate(bytes, {})
  const raw = instance.exports as unknown as { ucxp_version?: () => number }
  assert.equal(raw.ucxp_version?.(), BLOOD_ENGINE_VERSION, 'Blood module version must match')

  const engine = createBloodListEngine(instance)
  assert.ok(engine, 'Blood module must expose memory, allocator, filter and search')
  assert.equal(engine.kind, 'blood-wasm')
  assert.equal(engine.version, BLOOD_ENGINE_VERSION)

  const convs = [
    { id: 'c1', title: 'Grace', isGroup: false, unread: 2, updatedAt: '2026-12-30T19:00:00.000Z' },
    { id: 'c2', title: 'Launch room', isGroup: true, unread: 0, updatedAt: '2026-12-29T08:00:00.000Z' },
    { id: 'c3', title: 'Ada Lovelace', isGroup: false, unread: 5, updatedAt: '2026-12-31T01:00:00.000Z' },
    { id: 'c4', title: 'Café Équipe', isGroup: true, unread: 1, updatedAt: '2026-12-28T12:00:00.000Z' },
    { id: 'c5', title: 'Old archived room', isGroup: true, unread: 9, updatedAt: '2026-12-27T12:00:00.000Z' },
    { id: 'c6', title: 'Pinned notes', isGroup: false, unread: 0, updatedAt: '2026-12-01T12:00:00.000Z' },
    { id: 'c7', title: 'Broken date', isGroup: false, unread: 0, updatedAt: 'not a date' },
  ]
  const records: BloodListRecord[] = toBloodListRecords(convs, ['c5'], ['c6'])
  assert.equal(records.find((r) => r.name === 'café équipe')?.flags, 4)

  const modes: BloodListMode[] = [0, 1, 2, 3]
  const queries = ['', 'Grace', '  launch ', 'a', 'é', 'CAFÉ', 'room', 'zzz']
  let checks = 0
  for (const mode of modes) {
    for (const query of queries) {
      const fromBlood = engine.filter(records, query, mode)
      const expected = filterListIndexes(records, query, mode)
      assert.deepEqual(fromBlood, expected, `mode=${mode} query=${JSON.stringify(query)}`)
      checks++
    }
  }

  // Pinned row first, newest timestamp next, ties keep input order.
  assert.deepEqual(engine.filter(records, '', 0), [5, 2, 0, 1, 3, 6])
  assert.deepEqual(engine.filter(records, '', 1), [2, 0, 3])
  assert.deepEqual(engine.filter(records, '', 2), [1, 3])
  assert.deepEqual(engine.filter(records, '', 3), [4])

  // Larger pseudo-random list: compare every filter and several queries.
  const many = Array.from({ length: 120 }, (_, i) => ({
    id: `m${i}`,
    title: `Room ${i} ${['alpha', 'Beta', 'gamma'][i % 3]}`,
    isGroup: i % 4 === 0,
    unread: (i * 7) % 5,
    updatedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, (i * 137) % 6000)).toISOString(),
  }))
  const archived = many.filter((_, i) => i % 11 === 0).map((c) => c.id)
  const pinned = many.filter((_, i) => i % 13 === 0).map((c) => c.id)
  const big = toBloodListRecords(many, archived, pinned)
  for (const mode of modes) {
    for (const query of ['', 'gamma', 'room 4', 'beta', '1', 'room 119']) {
      assert.deepEqual(
        engine.filter(big, query, mode),
        filterListIndexes(big, query, mode),
        `many mode=${mode} query=${query}`,
      )
      checks++
    }
  }

  // Empty input never calls into WASM for memory it does not need.
  assert.deepEqual(engine.filter([], '', 0), [])

  // ── message text search ────────────────────────────────────
  const texts = [
    'Meet me at the Café Équipe at 19:00',
    'the launch room is ready',
    '',
    'HELLO from Grace',
    'nothing here',
    'Café again',
  ]
  const searchQueries = ['', '   ', 'hello', 'CAFÉ', 'é', 'room', 'zzz', 'Grace', 'the']
  for (const q of searchQueries) {
    assert.deepEqual(engine.search(texts, q), searchIndexes(texts, q), `search q=${JSON.stringify(q)}`)
    checks++
  }
  const manyTexts = many.map((c, i) => `${c.title} message ${i} ${i % 5 === 0 ? 'urgent' : 'normal'}`)
  for (const q of ['room', 'urgent', 'message 119', 'nothing']) {
    assert.deepEqual(engine.search(manyTexts, q), searchIndexes(manyTexts, q), `many search q=${q}`)
    checks++
  }
  assert.deepEqual(engine.search([], 'hello'), [])

  console.log(`blood-list-engine: ok (${checks} comparisons, Blood WASM v${engine.version})`)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
