import { Controller, Get, Header, Query } from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { ApiException } from '../../common/errors/api-exception.js';
import { AppConfig } from '../../config/app-config.js';
import { outboxEmailSchema } from '../../openapi/dto-schemas.js';
import { apiErrorResponse, arrayOf } from '../../openapi/schemas.js';
import { Mailer } from './mailer.js';
import { OutboxMailer, type OutboxEmail } from './outbox-mailer.js';

/** Local testing: read the emails the outbox driver "sent". 404 unless MAIL_DRIVER=outbox outside production. */
@ApiTags('dev')
@Public()
@Controller('dev')
export class DevOutboxController {
  constructor(
    private readonly mailer: Mailer,
    private readonly config: AppConfig,
  ) {}

  @Get('outbox')
  @Header('Cache-Control', 'no-store')
  @RateLimit({ key: 'dev-outbox', limit: 120, windowSec: 60 })
  @ApiOperation({
    summary: 'Local outbox (development and tests only)',
    description:
      'Emails kept in memory by MAIL_DRIVER=outbox, newest first. Attachments are listed by name, type and size only ' +
      '(never their bytes). Answers 404 in production or with any other driver.',
  })
  @ApiQuery({ name: 'to', required: false, description: 'Recipient email' })
  @ApiOkResponse({ description: 'OK', schema: arrayOf(outboxEmailSchema) })
  @ApiNotFoundResponse(apiErrorResponse('NOT_FOUND', 'Outbox not enabled'))
  list(@Query('to') to?: string): OutboxEmail[] {
    if (this.config.isProduction || !(this.mailer instanceof OutboxMailer))
      throw new ApiException('NOT_FOUND', 'Not found.');
    return this.mailer.list(typeof to === 'string' ? to : undefined);
  }
}
