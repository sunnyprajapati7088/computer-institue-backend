import { Controller, Get, Header, Param } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { certificateNoSchema, type CertificateVerifyDto } from '@vc/shared';
import { Public } from '../../common/decorators/public.decorator.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { certificateVerifySchema } from '../../openapi/dto-schemas.js';
import { apiErrorResponse, jsonSchema } from '../../openapi/schemas.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { toVerifyDto } from './verify-status.js';

@ApiTags('public')
@Public()
@Controller('certificates')
export class CertificatesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('verify/:certNo')
  @Header('Cache-Control', 'no-store')
  @RateLimit({ key: 'cert-verify', limit: 30, windowSec: 60 })
  @ApiOperation({
    summary: 'Verify a certificate by its ID (from the QR code)',
    description:
      'Always 200 for a well-formed ID: VALID (name, course, grade, issue date), REVOKED, or NOT_FOUND ' +
      '(also for certificates not released yet). 30 per minute per IP.',
  })
  @ApiOkResponse({
    description: 'OK',
    schema: jsonSchema(certificateVerifySchema),
  })
  @ApiUnprocessableEntityResponse(
    apiErrorResponse(
      'VALIDATION_FAILED',
      'Not a certificate ID like VCS-2026-XXXXXX',
    ),
  )
  @ApiTooManyRequestsResponse(
    apiErrorResponse('RATE_LIMITED', 'Too many lookups'),
  )
  async verify(
    @Param('certNo', { schema: certificateNoSchema }) certNo: string,
  ): Promise<CertificateVerifyDto> {
    const cert = await this.prisma.certificate.findUnique({
      where: { certNo },
      select: {
        certNo: true,
        grade: true,
        availableAt: true,
        issuedAt: true,
        revokedAt: true,
        student: { select: { fullName: true } },
        course: { select: { name: true } },
      },
    });
    return toVerifyDto(
      cert && {
        ...cert,
        studentName: cert.student.fullName,
        courseName: cert.course.name,
      },
    );
  }
}
