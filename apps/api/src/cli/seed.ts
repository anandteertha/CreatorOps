import path from 'node:path';
import dotenv from 'dotenv';
import { loadConfig } from '../config.js';
import { openDatabase, resolveDatabaseFile } from '../db/client.js';
import { migrate } from '../db/migrate.js';
import { CATALOG } from '../fixtures/catalog.js';
import { repoRoot } from '../paths.js';
import { createProvider } from '../providers/index.js';
import { importEmail } from '../services/operations.js';
import { noopLog } from '../services/store.js';

dotenv.config({ path: path.join(repoRoot, '.env') });
const config = loadConfig();
const database = openDatabase(resolveDatabaseFile(config.databaseUrl));
migrate(database);
const provider = createProvider(config);
const ctx = { database, config, provider, log: noopLog };
let created = 0;
let existing = 0;
for (const entry of CATALOG) {
  const result = importEmail(ctx, { ...entry, id: entry.recordId, seed: true });
  if (result.duplicate) existing += 1;
  else created += 1;
}
console.log(`Seed complete. Created ${created}, already present ${existing}.`);
console.log('All messages are synthetic. No email is sent.');
database.sqlite.close();
