import path from 'node:path';
import dotenv from 'dotenv';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { openDatabase, resolveDatabaseFile } from './db/client.js';
import { migrate } from './db/migrate.js';
import { repoRoot } from './paths.js';
import { createProvider } from './providers/index.js';
import { recoverExpiredLeases } from './services/operations.js';
import { noopLog } from './services/store.js';

dotenv.config({ path: path.join(repoRoot, '.env') });

const config = loadConfig();
if (!['127.0.0.1', 'localhost', '::1'].includes(config.host) && process.env.ALLOW_NON_LOOPBACK !== 'true') {
  throw new Error('Refusing to bind a non-loopback host. CreatorOps is single-user and stays on loopback unless ALLOW_NON_LOOPBACK=true.');
}

const database = openDatabase(resolveDatabaseFile(config.databaseUrl));
migrate(database);
const provider = createProvider(config);
const recovered = recoverExpiredLeases({ database, config, provider, log: noopLog });
const app = await buildApp({ config, database, provider });
if (recovered > 0) app.log.warn({ recovered }, 'expired processing leases marked failed');

await app.listen({ host: config.host, port: config.port });
app.log.info(
  {
    host: config.host,
    port: config.port,
    provider: config.provider,
    model: config.model,
    simulated: config.provider === 'fixture',
    database: database.file,
  },
  'CreatorOps API listening',
);

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void app.close().then(() => {
      database.sqlite.close();
      process.exit(0);
    });
  });
}
