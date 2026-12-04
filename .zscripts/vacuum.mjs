import { DatabaseSync } from 'node:sqlite'
const d = new DatabaseSync('db/custom.db')
d.exec("PRAGMA wal_checkpoint(TRUNCATE)")
d.exec('VACUUM')
console.log('integrity:', d.prepare('PRAGMA integrity_check').get())
const counts = d.prepare("SELECT (SELECT COUNT(*) FROM User) u, (SELECT COUNT(*) FROM AccountLedger) l, (SELECT COUNT(*) FROM Session) s, (SELECT COUNT(*) FROM Message) m, (SELECT COUNT(*) FROM Conversation) c").get()
console.log('counts:', JSON.stringify(counts))
d.close()
