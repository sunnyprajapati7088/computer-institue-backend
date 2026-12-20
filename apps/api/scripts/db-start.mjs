// `npm run db:start`: runs a real PostgreSQL 17 server for local development, no Docker needed.
// Binaries come from the `embedded-postgres` npm package; data lives in apps/api/.pgdata.
// Runs in the foreground: press Ctrl+C to stop it cleanly. If the process was killed,
// `npm run db:stop` stops a server left running in .pgdata.
import fs from 'node:fs';
import EmbeddedPostgres from 'embedded-postgres';
import { LOCAL_DB, localDatabaseUrl } from './db-config.mjs';

const firstRun = !fs.existsSync(`${LOCAL_DB.dir}/PG_VERSION`);
if (fs.existsSync(`${LOCAL_DB.dir}/postmaster.pid`)) {
  console.error(
    `[db] ${LOCAL_DB.dir}/postmaster.pid exists: a server may already be running.\n` +
      '[db] Run `npm run db:stop` first if it is a leftover from a killed process.',
  );
  process.exit(1);
}

const pg = new EmbeddedPostgres({
  databaseDir: LOCAL_DB.dir,
  port: LOCAL_DB.port,
  user: LOCAL_DB.user,
  password: LOCAL_DB.password,
  persistent: true,
  initdbFlags: ['--encoding=UTF8', '--locale=C'],
  onLog: () => {},
  onError: (e) => console.error('[db]', String(e).trim()),
});

if (firstRun) {
  console.log(`[db] Initialising a new cluster in ${LOCAL_DB.dir}`);
  await pg.initialise();
}
await pg.start();

const client = pg.getPgClient('postgres');
await client.connect();
const { rowCount } = await client.query(
  'SELECT 1 FROM pg_database WHERE datname = $1',
  [LOCAL_DB.database],
);
await client.end();
if (!rowCount) {
  await pg.createDatabase(LOCAL_DB.database);
  console.log(`[db] Created database ${LOCAL_DB.database}`);
}

console.log(`[db] PostgreSQL ready on port ${LOCAL_DB.port}`);
console.log(`[db] DATABASE_URL=${localDatabaseUrl()}`);
console.log('[db] Press Ctrl+C to stop.');

let stopping = false;
const shutdown = async () => {
  if (stopping) return;
  stopping = true;
  console.log('[db] Stopping PostgreSQL...');
  await pg.stop();
  console.log('[db] Stopped.');
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('SIGBREAK', shutdown); // Windows console close / Ctrl+Break
// Keep the process alive; exit when PostgreSQL goes away (e.g. `npm run db:stop` from another terminal).
setInterval(() => {
  if (!stopping && !fs.existsSync(`${LOCAL_DB.dir}/postmaster.pid`)) {
    console.log('[db] PostgreSQL has stopped.');
    process.exit(0);
  }
}, 2000);
