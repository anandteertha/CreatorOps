import fs from 'node:fs';
import path from 'node:path';
import type { AppDatabase } from './client.js';
import { apiRoot } from '../paths.js';

export function migrate(database: AppDatabase): string[] {
  database.sqlite.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);
  const dir = path.join(apiRoot, 'migrations');
  const files = fs
    .readdirSync(dir)
    .filter((file) => file.endsWith('.sql'))
    .sort();
  const applied = new Set(
    database.sqlite
      .prepare('SELECT id FROM schema_migrations')
      .all()
      .map((row) => String((row as { id: string }).id)),
  );
  const ran: string[] = [];
  const insert = database.sqlite.prepare(
    'INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)',
  );
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(dir, file), 'utf8');
    const apply = database.sqlite.transaction(() => {
      database.sqlite.exec(sql);
      insert.run(file, new Date().toISOString());
    });
    apply();
    ran.push(file);
  }
  return ran;
}
