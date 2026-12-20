import { Controller, Headers, HttpCode, Post } from '@nestjs/common';
import {
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { safeEqual } from '../../common/crypto/tokens.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { ApiException } from '../../common/errors/api-exception.js';
import { AppConfig } from '../../config/app-config.js';
import {
  cronResultSchema,
  type CronResult,
} from '../../openapi/dto-schemas.js';
import { apiErrorResponse, jsonSchema } from '../../openapi/schemas.js';
import { MaintenanceService } from './maintenance.service.js';

@ApiTags('ops')
@Public()
@Controller('internal')
export class MaintenanceController {
  constructor(
    private readonly config: AppConfig,
    private readonly maintenance: MaintenanceService,
  ) {}

  @Post('cron')
  @HttpCode(200)
  @RateLimit({ key: 'cron', limit: 30, windowSec: 3600 })
  @ApiOperation({ summary: 'Daily cleanup, called by the GitHub Actions cron' })
  @ApiHeader({
    name: 'x-cron-secret',
    required: true,
    description: 'Must equal CRON_SECRET',
  })
  @ApiOkResponse({ description: 'OK', schema: jsonSchema(cronResultSchema) })
  @ApiUnauthorizedResponse(
    apiErrorResponse('UNAUTHENTICATED', 'Missing or wrong x-cron-secret'),
  )
  @ApiTooManyRequestsResponse(
    apiErrorResponse('RATE_LIMITED', 'More than 30 calls per hour from one IP'),
  )
  run(
    @Headers('x-cron-secret') secret: string | undefined,
  ): Promise<CronResult> {
    if (!safeEqual(secret, this.config.env.CRON_SECRET)) {
      throw new ApiException('UNAUTHENTICATED', 'Invalid cron secret.');
    }
    return this.maintenance.runDaily();
  }
}
