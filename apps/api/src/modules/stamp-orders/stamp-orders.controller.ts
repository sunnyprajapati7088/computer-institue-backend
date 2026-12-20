import { randomInt } from 'node:crypto';
import {
  Body,
  Controller,
  HttpCode,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnprocessableEntityResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import {
  STAMP_ORDER_IMAGE_FIELD,
  UPLOAD_LIMITS,
  stampOrderSchema,
  type StampOrderCreatedDto,
} from '@vc/shared';
import { Public } from '../../common/decorators/public.decorator.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { RequireCsrf } from '../../common/decorators/require-csrf.decorator.js';
import { isHoneypotHit } from '../../common/honeypot.js';
import { istYear } from '../../common/ids/id-generator.service.js';
import { formatStampOrderNo } from '../../common/ids/id-format.js';
import { parseBody } from '../../common/parse-body.js';
import { stampOrderCreatedSchema } from '../../openapi/dto-schemas.js';
import {
  apiErrorResponse,
  jsonSchema,
  toOpenApiInput,
} from '../../openapi/schemas.js';
import type { UploadedFileLike } from '../files/files.service.js';
import { StampOrdersService } from './stamp-orders.service.js';

/** multer limits: one file of at most 2 MB (→ 413), a few small text fields. Memory storage (no temp files). */
const MULTIPART_LIMITS = {
  fileSize: UPLOAD_LIMITS.maxBytes,
  files: 1,
  fields: 20,
  fieldSize: 8 * 1024,
  parts: 25,
};

const stampOrderMultipart = (() => {
  const base = toOpenApiInput(stampOrderSchema) as {
    properties?: Record<string, unknown>;
  };
  return {
    ...base,
    properties: {
      ...base.properties,
      [STAMP_ORDER_IMAGE_FIELD]: {
        type: 'string',
        format: 'binary',
        description:
          'Optional JPEG/PNG/WebP, at most 2 MB (checked by content)',
      },
    },
  };
})();

@ApiTags('public')
@Public()
@Controller('stamp-orders')
export class StampOrdersController {
  constructor(private readonly orders: StampOrdersService) {}

  @Post()
  @HttpCode(201)
  @RequireCsrf()
  @RateLimit({ key: 'stamp-order', limit: 5, windowSec: 600 })
  @UseInterceptors(
    FileInterceptor(STAMP_ORDER_IMAGE_FIELD, { limits: MULTIPART_LIMITS }),
  )
  @ApiOperation({
    summary: 'Custom stamp order with an optional reference image',
    description:
      'multipart/form-data. Needs the `x-csrf-token` header matching the `vc_csrf` cookie (GET /auth/csrf). ' +
      '5 per 10 minutes per IP. A filled `website` honeypot answers 201 but stores nothing.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: stampOrderMultipart })
  @ApiCreatedResponse({
    description: 'Order saved',
    schema: jsonSchema(stampOrderCreatedSchema),
  })
  @ApiBadRequestResponse(
    apiErrorResponse('BAD_REQUEST', 'Malformed multipart body'),
  )
  @ApiUnprocessableEntityResponse(
    apiErrorResponse('VALIDATION_FAILED', 'Invalid fields'),
  )
  @ApiPayloadTooLargeResponse(
    apiErrorResponse('PAYLOAD_TOO_LARGE', 'Image larger than 2 MB'),
  )
  @ApiUnsupportedMediaTypeResponse(
    apiErrorResponse(
      'UNSUPPORTED_MEDIA',
      'Image is not a real JPEG, PNG or WebP',
    ),
  )
  @ApiForbiddenResponse(
    apiErrorResponse('CSRF_FAILED', 'Missing or wrong CSRF token'),
  )
  @ApiTooManyRequestsResponse(
    apiErrorResponse('RATE_LIMITED', 'Too many orders'),
  )
  async create(
    @Body() body: unknown,
    @UploadedFile() file: UploadedFileLike | undefined,
  ): Promise<StampOrderCreatedDto> {
    if (isHoneypotHit(body)) {
      // Looks like a real answer; nothing is stored and no number is used.
      return { orderNo: formatStampOrderNo(istYear(), randomInt(1, 10_000)) };
    }
    const input = await parseBody(stampOrderSchema, body);
    // Browsers send an empty file part when no file was chosen.
    return this.orders.create(input, file?.size ? file : undefined);
  }
}
