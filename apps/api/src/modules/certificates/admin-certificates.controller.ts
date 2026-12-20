import { Body, Controller, HttpCode, Param, Post, Req } from '@nestjs/common';
import {
  ApiBody,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { revokeCertificateSchema, type CertificateDto } from '@vc/shared';
import type { Request } from 'express';
import type { z } from 'zod';
import type { AuthUser } from '../../common/auth-user.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { StaffOrAdmin } from '../../common/decorators/admin-access.decorator.js';
import { certificateDtoSchema } from '../../openapi/dto-schemas.js';
import {
  apiErrorResponse,
  jsonSchema,
  toOpenApiInput,
} from '../../openapi/schemas.js';
import { CertificatesService } from './certificates.service.js';

@ApiTags('admin')
@ApiCookieAuth('vc_session')
@ApiUnauthorizedResponse(
  apiErrorResponse('UNAUTHENTICATED', 'No valid session'),
)
@ApiForbiddenResponse(
  apiErrorResponse(
    'FORBIDDEN',
    'Not an admin or staff account, or CSRF_FAILED',
  ),
)
@ApiNotFoundResponse(apiErrorResponse('NOT_FOUND', 'No such certificate'))
@StaffOrAdmin()
@Controller('admin/certificates')
export class AdminCertificatesController {
  constructor(private readonly certificates: CertificatesService) {}

  @Post(':id/revoke')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Revoke a certificate (the student sees the reason)',
    description:
      'Needs the `x-csrf-token` header. Verify then answers REVOKED and the student can no longer open or download it. ' +
      'Audit action "certificate.revoke"; the student gets a notification.',
  })
  @ApiBody({ schema: toOpenApiInput(revokeCertificateSchema) })
  @ApiOkResponse({
    description: 'OK',
    schema: jsonSchema(certificateDtoSchema),
  })
  @ApiConflictResponse(apiErrorResponse('CONFLICT', 'Already revoked'))
  @ApiUnprocessableEntityResponse(
    apiErrorResponse('VALIDATION_FAILED', 'Reason missing or too long'),
  )
  revoke(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body({ schema: revokeCertificateSchema })
    body: z.output<typeof revokeCertificateSchema>,
    @Req() req: Request,
  ): Promise<CertificateDto> {
    return this.certificates.setRevoked(
      user,
      id,
      { reason: body.reason },
      req.ip,
    );
  }

  @Post(':id/restore')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Restore a revoked certificate (same certificate number)',
    description:
      'Needs the `x-csrf-token` header. Clears revoked_at and the reason. Audit action "certificate.restore"; ' +
      'the student gets a notification.',
  })
  @ApiOkResponse({
    description: 'OK',
    schema: jsonSchema(certificateDtoSchema),
  })
  @ApiConflictResponse(apiErrorResponse('CONFLICT', 'Not revoked'))
  restore(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() req: Request,
  ): Promise<CertificateDto> {
    return this.certificates.setRevoked(user, id, null, req.ip);
  }
}
