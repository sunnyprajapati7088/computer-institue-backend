import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import {
  ADMISSION_SIGNATURE_FIELD,
  UPLOAD_LIMITS,
  admissionSchema,
  type AdmissionDetailDto,
  type AdmissionDto,
} from '@vc/shared';
import type { Response } from 'express';
import type { AuthUser } from '../../common/auth-user.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { ApiException } from '../../common/errors/api-exception.js';
import { parseBody } from '../../common/parse-body.js';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service.js';
import { AppConfig } from '../../config/app-config.js';
import {
  admissionDetailDtoSchema,
  admissionDtoSchema,
} from '../../openapi/dto-schemas.js';
import {
  apiErrorResponse,
  arrayOf,
  jsonSchema,
  toOpenApiInput,
} from '../../openapi/schemas.js';
import type { UploadedFileLike } from '../files/files.service.js';
import { AdmissionsService } from './admissions.service.js';

/** multer limits: one signature of at most 2 MB (→ 413), two small text fields, memory storage. */
const MULTIPART_LIMITS = {
  fileSize: UPLOAD_LIMITS.maxBytes,
  files: 1,
  fields: 10,
  fieldSize: 8 * 1024,
  parts: 12,
};

/** Applications per student per hour (keyed by user id, so new sessions or IPs do not reset it). */
export const APPLY_RATE_LIMIT = { limit: 10, windowSec: 3600 } as const;

const admissionMultipart = (() => {
  const base = toOpenApiInput(admissionSchema) as {
    properties?: Record<string, unknown>;
  };
  return {
    ...base,
    properties: {
      ...base.properties,
      [ADMISSION_SIGNATURE_FIELD]: {
        type: 'string',
        format: 'binary',
        description:
          'Optional signature: JPEG/PNG/WebP, at most 2 MB (checked by content), stored privately',
      },
    },
  };
})();

@ApiTags('student')
@ApiCookieAuth('vc_session')
@ApiUnauthorizedResponse(
  apiErrorResponse('UNAUTHENTICATED', 'No valid session'),
)
@ApiForbiddenResponse(
  apiErrorResponse('FORBIDDEN', 'Not a student account, or CSRF_FAILED'),
)
@Roles('STUDENT')
@Controller('me/admissions')
export class MeAdmissionsController {
  constructor(
    private readonly admissions: AdmissionsService,
    private readonly limiter: RateLimitService,
    private readonly config: AppConfig,
  ) {}

  @Post()
  @HttpCode(201)
  @UseInterceptors(
    FileInterceptor(ADMISSION_SIGNATURE_FIELD, { limits: MULTIPART_LIMITS }),
  )
  @ApiOperation({
    summary: 'Apply for a course',
    description:
      'multipart/form-data (or JSON without a signature). Needs the `x-csrf-token` header. ' +
      '10 applications per hour per student. One PENDING or APPROVED admission per course.',
  })
  @ApiConsumes('multipart/form-data', 'application/json')
  @ApiBody({ schema: admissionMultipart })
  @ApiCreatedResponse({
    description: 'Admission created (status PENDING)',
    schema: jsonSchema(admissionDtoSchema),
  })
  @ApiNotFoundResponse(
    apiErrorResponse('NOT_FOUND', 'Unknown or inactive course'),
  )
  @ApiConflictResponse(
    apiErrorResponse(
      'CONFLICT',
      'A pending or approved admission for this course already exists',
    ),
  )
  @ApiUnprocessableEntityResponse(
    apiErrorResponse('VALIDATION_FAILED', 'Invalid fields'),
  )
  @ApiPayloadTooLargeResponse(
    apiErrorResponse('PAYLOAD_TOO_LARGE', 'Signature larger than 2 MB'),
  )
  @ApiUnsupportedMediaTypeResponse(
    apiErrorResponse(
      'UNSUPPORTED_MEDIA',
      'Signature is not a real JPEG, PNG or WebP',
    ),
  )
  @ApiTooManyRequestsResponse(
    apiErrorResponse('RATE_LIMITED', 'Too many applications'),
  )
  async apply(
    @CurrentUser() user: AuthUser,
    @Body() body: unknown,
    @UploadedFile() file: UploadedFileLike | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AdmissionDto> {
    // Per user, not per IP: the global RateLimitGuard runs before the session is known.
    const hit = await this.limiter.hit(
      `admission-apply:user:${user.id}`,
      APPLY_RATE_LIMIT.limit * this.config.env.RATE_LIMIT_MULTIPLIER,
      APPLY_RATE_LIMIT.windowSec,
    );
    res.setHeader('RateLimit-Limit', String(hit.limit));
    res.setHeader('RateLimit-Remaining', String(hit.remaining));
    if (!hit.allowed)
      throw ApiException.rateLimited(
        'Too many applications. Please try again later.',
        hit.retryAfterSec,
      );
    const input = await parseBody(admissionSchema, body ?? {});
    res.setHeader('Cache-Control', 'no-store');
    // Browsers send an empty file part when no file was chosen.
    return this.admissions.apply(user, input, file?.size ? file : undefined);
  }

  @Get()
  @ApiOperation({ summary: 'My admissions, newest first' })
  @ApiOkResponse({ description: 'OK', schema: arrayOf(admissionDtoSchema) })
  list(
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AdmissionDto[]> {
    res.setHeader('Cache-Control', 'no-store');
    return this.admissions.listMine(user);
  }

  @Get(':id')
  @ApiOperation({
    summary:
      'One of my admissions, with everything the printable A4 form needs',
    description:
      'Photo and signature are short-lived signed URLs. `bank` is present once the owner has added bank details. ' +
      "Another student's admission is 404.",
  })
  @ApiOkResponse({
    description: 'OK',
    schema: jsonSchema(admissionDetailDtoSchema),
  })
  @ApiNotFoundResponse(apiErrorResponse('NOT_FOUND', 'No such admission'))
  detail(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AdmissionDetailDto> {
    res.setHeader('Cache-Control', 'no-store');
    return this.admissions.detailMine(user, id);
  }
}
