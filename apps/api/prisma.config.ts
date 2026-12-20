// Prisma CLI config (Prisma 7). Env comes from apps/api/.env (if present) or the real environment.
import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    // Not env(): `prisma generate` must work without a database (CI, Docker build).
    url: process.env['DATABASE_URL'] ?? '',
  },
});
