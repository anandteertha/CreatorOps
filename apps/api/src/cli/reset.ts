import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import { loadConfig } from '../config.js';
import { resolveDatabaseFile } from '../db/client.js';
import { repoRoot } from '../paths.js';

dotenv.config({ path: path.join(repoRoot, '.env') });

if (!process.argv.includes('--yes')) {
  console.error('This deletes the local SQLite database and reseeds synthetic mail. Re-run with --yes.');
  process.exit(1);
}

const config = loadConfig();
const file = resolveDatabaseFile(config.databaseUrl);
for (const suffix of ['', '-wal', '-shm']) {
  const target = `${file}${suffix}`;
  if (fs.existsSync(target)) fs.rmSync(target);
}
console.log(`Deleted ${file}. Run npm run db:migrate and npm run db:seed, or use the reset script's follow-up.`);

const { openDatabase } = await import('../db/client.js');
const { migrate } = await import('../db/migrate.js');
const { CATALOG } = await import('../fixtures/catalog.js');
const { createProvider } = await import('../providers/index.js');
const { importEmail } = await import('../services/operations.js');
const { noopLog } = await import('../services/store.js');

const database = openDatabase(file);
migrate(database);
const ctx = { database, config, provider: createProvider(config), log: noopLog };
for (const entry of CATALOG) importEmail(ctx, { ...entry, id: entry.recordId, seed: true });
console.log(`Reset complete. Reseeded ${CATALOG.length} synthetic emails at ${file}.`);
database.sqlite.close();
