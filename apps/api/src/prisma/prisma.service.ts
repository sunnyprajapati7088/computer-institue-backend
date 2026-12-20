import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { AppConfig } from '../config/app-config.js';
import { PrismaClient } from '../generated/prisma/client.js';

/** One Prisma client (and pg pool) per process. Connects lazily on first query. */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor(config: AppConfig) {
    super({
      adapter: new PrismaPg({
        connectionString: config.env.DATABASE_URL,
        // Free-tier friendly: small pool, fail fast instead of hanging requests.
        max: 5,
        connectionTimeoutMillis: 10_000,
        idleTimeoutMillis: 30_000,
        // adapter-pg exchanges timestamps without an offset, so the session must be UTC: on a server whose
        // default zone is not UTC (e.g. a local Postgres in Asia/Kolkata), times set by SQL now() were read
        // 5h30 in the future. Neon defaults to UTC; this makes every database behave the same.
        options: '-c TimeZone=UTC',
      }),
    });
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
