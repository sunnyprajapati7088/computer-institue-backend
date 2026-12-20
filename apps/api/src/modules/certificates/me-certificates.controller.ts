import {
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Res,
  StreamableFile,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiInternalServerErrorResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type {
  CertificateDetailDto,
  CertificateDto,
  OkResponse,
} from '@vc/shared';
import type { Response } from 'express';
import type { AuthUser } from '../../common/auth-user.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { ApiException } from '../../common/errors/api-exception.js';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service.js';
import { AppConfig } from '../../config/app-config.js';
import {
  certificateDetailDtoSchema,
  certificateDtoSchema,
  okResponseSchema,
} from '../../openapi/dto-schemas.js';
import {
  apiErrorResponse,
  arrayOf,
  jsonSchema,
} from '../../openapi/schemas.js';
import { CERT_MESSAGES } from './certificate-status.js';
import { CertificatesService } from './certificates.service.js';

/** Certificate emails per student per hour (keyed by user id, counted in the handler). */
export const CERT_EMAIL_RATE_LIMIT = { limit: 3, windowSec: 3600 } as const;

const NOT_AVAILABLE = apiErrorResponse(
  'FORBIDDEN',
  'Not released yet ("Your certificate will be available on <date>.") or revoked; also: not a student, CSRF_FAILED',
);
const NOT_ENCODABLE = apiErrorResponse(
  'CONFLICT',
  'A printed field cannot be drawn by the PDF font (e.g. Hindi): "Please use Print / Save as PDF on the certificate page."',
);

@ApiTags('student')
@ApiCookieAuth('vc_session')
@ApiUnauthorizedResponse(
  apiErrorResponse('UNAUTHENTICATED', 'No valid session'),
)
@ApiNotFoundResponse(
  apiErrorResponse('NOT_FOUND', "No such certificate (or another student's)"),
)
@Roles('STUDENT')
@Controller('me/certificates')
export class MeCertificatesController {
  constructor(
    private readonly certificates: CertificatesService,
    private readonly limiter: RateLimitService,
    private readonly config: AppConfig,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'My certificates, newest first (PENDING, AVAILABLE and REVOKED)',
  })
  @ApiOkResponse({ description: 'OK', schema: arrayOf(certificateDtoSchema) })
  @ApiForbiddenResponse(apiErrorResponse('FORBIDDEN', 'Not a student'))
  list(
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<CertificateDto[]> {
    res.setHeader('Cache-Control', 'no-store');
    return this.certificates.listMine(user);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Everything printed on one of my certificates (AVAILABLE only)',
  })
  @ApiOkResponse({
    description: 'OK',
    schema: jsonSchema(certificateDetailDtoSchema),
  })
  @ApiForbiddenResponse(NOT_AVAILABLE)
  detail(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<CertificateDetailDto> {
    res.setHeader('Cache-Control', 'no-store');
    return this.certificates.detailMine(user, id);
  }

  @Get(':id/pdf')
  @ApiOperation({
    summary: 'Download my certificate as an A4 PDF (made on request)',
    description:
      'Attachment "<certNo>.pdf", Cache-Control no-store. English only; the QR code encodes verifyUrl.',
  })
  @ApiProduces('application/pdf')
  @ApiOkResponse({
    description: 'The PDF',
    schema: { type: 'string', format: 'binary' },
  })
  @ApiForbiddenResponse(NOT_AVAILABLE)
  @ApiConflictResponse(NOT_ENCODABLE)
  async pdf(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const made = await this.certificates.pdfMine(user, id);
    res.setHeader('Cache-Control', 'no-store');
    return new StreamableFile(made.pdf, {
      type: 'application/pdf',
      disposition: `attachment; filename="${made.certNo}.pdf"`,
      length: made.pdf.length,
    });
  }

  @Post(':id/email')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Email the PDF of my certificate to my account email',
    description:
      'Needs the `x-csrf-token` header. 3 per hour per student. 500 INTERNAL if the email provider fails.',
  })
  @ApiOkResponse({ description: 'Sent', schema: jsonSchema(okResponseSchema) })
  @ApiForbiddenResponse(NOT_AVAILABLE)
  @ApiConflictResponse(NOT_ENCODABLE)
  @ApiTooManyRequestsResponse(
    apiErrorResponse('RATE_LIMITED', 'More than 3 certificate emails per hour'),
  )
  @ApiInternalServerErrorResponse(
    apiErrorResponse('INTERNAL', 'The email provider failed'),
  )
  async email(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<OkResponse> {
    res.setHeader('Cache-Control', 'no-store');
    // 404 / 403 / 409 first, so only real sends count against the limit.
    const made = await this.certificates.pdfMine(user, id);
    // Per user, not per IP: the global RateLimitGuard runs before the session is known.
    const hit = await this.limiter.hit(
      `certificate-email:user:${user.id}`,
      CERT_EMAIL_RATE_LIMIT.limit * this.config.env.RATE_LIMIT_MULTIPLIER,
      CERT_EMAIL_RATE_LIMIT.windowSec,
    );
    res.setHeader('RateLimit-Limit', String(hit.limit));
    res.setHeader('RateLimit-Remaining', String(hit.remaining));
    if (!hit.allowed)
      throw ApiException.rateLimited(
        CERT_MESSAGES.emailRateLimited,
        hit.retryAfterSec,
      );
    await this.certificates.emailPdf(made);
    return { ok: true };
  }
}
