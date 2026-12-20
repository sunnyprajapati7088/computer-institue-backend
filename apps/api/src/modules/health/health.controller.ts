import { randomUUID } from 'node:crypto';
import { Controller, Get, Header } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator.js';
import { healthSchema, type HealthDto } from '../../openapi/dto-schemas.js';
import { jsonSchema } from '../../openapi/schemas.js';
import { AppConfig } from '../../config/app-config.js';
import { FileStorage } from '../files/file-storage.js';
import { Mailer } from '../mail/mailer.js';
import { PrismaService } from '../../prisma/prisma.service.js';

const DB_TIMEOUT_MS = 3000;
const INSTANCE = randomUUID();
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/** True when the database URL points at this machine (local dev / test database). */
export function isLocalDatabase(url: string): boolean {
  try {
    return LOCAL_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

@ApiTags('ops')
@Public()
@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: AppConfig,
    private readonly files: FileStorage,
    private readonly mailer: Mailer,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Liveness + database check',
    description:
      'Always 200 while the process is up (so the host does not restart it when the DB sleeps); `db` says whether `SELECT 1` worked within 3 s.',
  })
  @ApiOkResponse({ description: 'OK', schema: jsonSchema(healthSchema) })
  async check(): Promise<HealthDto> {
    let db: HealthDto['db'] = 'down';
    let timer: NodeJS.Timeout | undefined;
    try {
      await Promise.race([
        this.prisma.$queryRaw`SELECT 1`,
        new Promise((_, reject) => {
          timer = setTimeout(() => reject(new Error('timeout')), DB_TIMEOUT_MS);
        }),
      ]);
      db = 'ok';
    } catch {
      db = 'down';
    } finally {
      clearTimeout(timer);
    }
    return {
      status: 'ok',
      db,
      time: new Date().toISOString(),
      instance: INSTANCE,
      dbLocal: isLocalDatabase(this.config.env.DATABASE_URL),
      mailLocal: this.mailer.driver === 'outbox',
      filesLocal: this.files.name === 'memory',
    };
  }
}
