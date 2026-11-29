// WAL CHECKPOINT — run via: bun scripts/wal-checkpoint.mjs
// HANDOFF RULE: must be a script file (bun's inline -e mode uses a
// different cwd and the checkpoint landed on the wrong connection).
import Database from 'bun:sqlite'

const db = new Database('db/custom.db')
const row = db.query('PRAGMA wal_checkpoint(TRUNCATE)').get()
const wr = db.query('PRAGMA wal_integrity_check').all?.() ?? null
const ic = db.query('PRAGMA quick_check').get()
console.log('checkpoint_result:', JSON.stringify(row))
console.log('quick_check:', JSON.stringify(ic))
db.close()

const fs = await import('node:fs')
const walSize = fs.existsSync('db/custom.db-wal') ? fs.statSync('db/custom.db-wal').size : 0
console.log('wal_size_after:', walSize)
if (walSize > 0) {
  // second pass — a reader connection (dev server) can hold the WAL back
  const db2 = new Database('db/custom.db')
  console.log('checkpoint2:', JSON.stringify(db2.query('PRAGMA wal_checkpoint(TRUNCATE)').get()))
  db2.close()
  console.log('wal_size_final:', fs.statSync('db/custom.db-wal').size)
}
