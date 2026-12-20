// `npm run db:stop`: stops a local server left running in .pgdata (e.g. after the db:start process was killed).
// A running `npm run db:start` notices and exits on its own.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { LOCAL_DB } from './db-config.mjs';

if (!fs.existsSync(path.join(LOCAL_DB.dir, 'postmaster.pid'))) {
  console.log('[db] Not running.');
  process.exit(0);
}
const platformPkg = {
  win32: '@embedded-postgres/windows-x64',
  darwin: `@embedded-postgres/darwin-${process.arch === 'arm64' ? 'arm64' : 'x64'}`,
  linux: `@embedded-postgres/linux-${process.arch === 'arm64' ? 'arm64' : 'x64'}`,
}[process.platform];
const { pg_ctl: pgCtl } = await import(platformPkg);
execFileSync(pgCtl, ['stop', '-D', LOCAL_DB.dir, '-m', 'fast', '-w'], {
  stdio: 'inherit',
});
console.log('[db] Stopped.');
