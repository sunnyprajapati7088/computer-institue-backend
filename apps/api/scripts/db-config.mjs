// Shared settings for the local embedded Postgres (development only).
import path from 'node:path';

export const LOCAL_DB = {
  dir: path.resolve(import.meta.dirname, '..', '.pgdata'),
  port: Number(process.env.LOCAL_PG_PORT ?? 5433),
  user: 'postgres',
  password: 'postgres',
  database: 'vishal_computers',
};

export const localDatabaseUrl = () =>
  `postgresql://${LOCAL_DB.user}:${LOCAL_DB.password}@localhost:${LOCAL_DB.port}/${LOCAL_DB.database}`;
