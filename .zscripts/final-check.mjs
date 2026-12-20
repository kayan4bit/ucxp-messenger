import { DatabaseSync } from 'node:sqlite'
const d = new DatabaseSync('db/custom.db')
d.exec("PRAGMA wal_checkpoint(TRUNCATE)")
console.log('integrity:', d.prepare('PRAGMA integrity_check').get().integrity_check)
console.log('page_count:', d.prepare('PRAGMA page_count').get().page_count, 'freelist:', d.prepare('PRAGMA freelist_count').get().freelist_count)
const tables = d.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_prisma%'").all()
let total = 0
for (const t of tables) { const n = d.prepare(`SELECT COUNT(*) c FROM "${t.name}"`).get().c; if (n > 0) { console.log('NON-EMPTY:', t.name, n) } total += n }
console.log('total rows across all tables:', total)
d.close()
