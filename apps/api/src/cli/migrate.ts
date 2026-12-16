import path from 'node:path';
import dotenv from 'dotenv';
import { loadConfig } from '../config.js';
import { openDatabase, resolveDatabaseFile } from '../db/client.js';
import { migrate } from '../db/migrate.js';
import { repoRoot } from '../paths.js';

dotenv.config({ path: path.join(repoRoot, '.env') });
const config = loadConfig();
const database = openDatabase(resolveDatabaseFile(config.databaseUrl));
const applied = migrate(database);
console.log(applied.length ? `Applied ${applied.join(', ')}` : 'Migrations already applied.');
console.log(`Database: ${database.file}`);
database.sqlite.close();
