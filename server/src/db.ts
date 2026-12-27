import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

const MIGRATIONS = new URL('../migrations/', import.meta.url)

export type Database = DatabaseSync

/** Opens the database and applies the numbered migrations that are still missing. */
export function openDatabase(path: string): Database {
  const db = new DatabaseSync(path)
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000')
  const applied = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
  for (const file of readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql')).sort()) {
    const version = Number.parseInt(file, 10)
    if (version <= applied) continue
    db.exec('BEGIN')
    try {
      db.exec(readFileSync(new URL(file, MIGRATIONS), 'utf8'))
      db.exec(`PRAGMA user_version = ${version}`)
      db.exec('COMMIT')
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  return db
}
