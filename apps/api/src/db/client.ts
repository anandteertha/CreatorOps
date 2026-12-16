import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema.js';
import { repoRoot } from '../paths.js';

export type AppDatabase = {
  sqlite: Database.Database;
  db: BetterSQLite3Database<typeof schema>;
  file: string;
};

export function resolveDatabaseFile(databaseUrl: string, root = repoRoot): string {
  if (!databaseUrl.startsWith('file:')) {
    throw new Error('DATABASE_URL must start with file:');
  }
  let file = databaseUrl.slice('file:'.length);
  if (file.startsWith('///')) file = file.slice(2);
  if (!path.isAbsolute(file)) file = path.resolve(root, file);
  return file;
}

export function openDatabase(file: string): AppDatabase {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const sqlite = new Database(file);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');
  const db = drizzle(sqlite, { schema });
  return { sqlite, db, file };
}

export function pragmaValue(sqlite: Database.Database, statement: string): string {
  const row = sqlite.pragma(statement, { simple: true });
  return String(row);
}
