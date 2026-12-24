/** The database file of a server. Apart from ./server, so that servers without SQLite do not load it. */
import { chmodSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

/** Opens `name` in the data folder, which is created if needed. ":memory:" as the folder is a database for tests. */
export function openSqlite(dataDir: string, name: string): DatabaseSync {
  const memory = dataDir === ':memory:'
  if (!memory) mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  const file = memory ? dataDir : join(dataDir, name)
  const db = new DatabaseSync(file)
  // Sessions and tokens: readable by the server's user only. The WAL files take over this mode.
  if (!memory) chmodSync(file, 0o600)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
  return db
}
