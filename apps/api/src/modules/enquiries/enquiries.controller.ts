import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import {
  ApiBody,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { enquirySchema, type OkResponse } from '@vc/shared';
import type { Request } from 'express';
import { Public } from '../../common/decorators/public.decorator.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { RequireCsrf } from '../../common/decorators/require-csrf.decorator.js';
import { isHoneypotHit } from '../../common/honeypot.js';
import { parseBody } from '../../common/parse-body.js';
import { okResponseSchema } from '../../openapi/dto-schemas.js';
import {
  apiErrorResponse,
  jsonSchema,
  toOpenApiInput,
} from '../../openapi/schemas.js';
import { EnquiriesService } from './enquiries.service.js';

@ApiTags('public')
@Public()
@Controller('enquiries')
export class EnquiriesController {
  constructor(private readonly enquiries: EnquiriesService) {}

  @Post()
  @HttpCode(201)
  @RequireCsrf()
  @RateLimit({ key: 'enquiry', limit: 5, windowSec: 600 })
  @ApiOperation({
    summary: 'Contact form enquiry',
    description:
      'Needs the `x-csrf-token` header matching the `vc_csrf` cookie (GET /auth/csrf). 5 per 10 minutes per IP. ' +
      'A filled `website` honeypot answers 201 but stores nothing.',
  })
  @ApiBody({ schema: toOpenApiInput(enquirySchema) })
  @ApiCreatedResponse({
    description: 'Saved',
    schema: jsonSchema(okResponseSchema),
  })
  @ApiUnprocessableEntityResponse(
    apiErrorResponse('VALIDATION_FAILED', 'Invalid fields'),
  )
  @ApiForbiddenResponse(
    apiErrorResponse('CSRF_FAILED', 'Missing or wrong CSRF token'),
  )
  @ApiTooManyRequestsResponse(
    apiErrorResponse('RATE_LIMITED', 'Too many enquiries'),
  )
  async create(
    @Body() body: unknown,
    @Req() req: Request,
  ): Promise<OkResponse> {
    // Checked before validation so bots learn nothing from 422s.
    if (isHoneypotHit(body)) return { ok: true };
    const input = await parseBody(enquirySchema, body);
    await this.enquiries.create(input, req.ip);
    return { ok: true };
  }
}
