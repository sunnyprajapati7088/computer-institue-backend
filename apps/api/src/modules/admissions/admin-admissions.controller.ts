import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBody,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import {
  ADMISSION_STATUSES,
  adminAdmissionsQuerySchema,
  rejectAdmissionSchema,
  reviewAdmissionSchema,
  type AdminAdmissionRowDto,
  type AdmissionDetailDto,
  type AdmissionDto,
  type Paginated,
} from '@vc/shared';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import type { AuthUser } from '../../common/auth-user.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { StaffOrAdmin } from '../../common/decorators/admin-access.decorator.js';
import {
  admissionDetailDtoSchema,
  admissionDtoSchema,
  adminAdmissionPageSchema,
} from '../../openapi/dto-schemas.js';
import {
  apiErrorResponse,
  jsonSchema,
  toOpenApiInput,
} from '../../openapi/schemas.js';
import {
  AdmissionsService,
  type AdminAdmissionsQuery,
} from './admissions.service.js';

const DECISION_NOTE =
  'Needs the `x-csrf-token` header. Only a PENDING admission can be decided (else 409); ' +
  'of concurrent decisions exactly one succeeds. Writes an audit log row, a notification for the student ' +
  'and sends an email (an email failure does not fail the request).';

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
@StaffOrAdmin()
@Controller('admin/admissions')
export class AdminAdmissionsController {
  constructor(private readonly admissions: AdmissionsService) {}

  @Get()
  @ApiOperation({
    summary: 'Admissions, newest first (filter by status, search)',
    description:
      '`q` matches admission no, Reg No, student name or email (case-insensitive).',
  })
  @ApiQuery({ name: 'status', required: false, enum: ADMISSION_STATUSES })
  @ApiQuery({ name: 'q', required: false, type: String })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiOkResponse({
    description: 'OK',
    schema: jsonSchema(adminAdmissionPageSchema),
  })
  @ApiUnprocessableEntityResponse(
    apiErrorResponse('VALIDATION_FAILED', 'Invalid query'),
  )
  list(
    @Query({ schema: adminAdmissionsQuerySchema }) query: AdminAdmissionsQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Paginated<AdminAdmissionRowDto>> {
    res.setHeader('Cache-Control', 'no-store');
    return this.admissions.adminList(query);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'One admission with student, course and bank details',
  })
  @ApiOkResponse({
    description: 'OK',
    schema: jsonSchema(admissionDetailDtoSchema),
  })
  @ApiNotFoundResponse(apiErrorResponse('NOT_FOUND', 'No such admission'))
  detail(
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AdmissionDetailDto> {
    res.setHeader('Cache-Control', 'no-store');
    return this.admissions.adminDetail(id);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Approve a pending admission',
    description: DECISION_NOTE,
  })
  @ApiBody({ schema: toOpenApiInput(reviewAdmissionSchema) })
  @ApiOkResponse({ description: 'OK', schema: jsonSchema(admissionDtoSchema) })
  @ApiNotFoundResponse(apiErrorResponse('NOT_FOUND', 'No such admission'))
  @ApiConflictResponse(apiErrorResponse('CONFLICT', 'Already decided'))
  @ApiUnprocessableEntityResponse(
    apiErrorResponse('VALIDATION_FAILED', 'Invalid remarks'),
  )
  approve(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body({ schema: reviewAdmissionSchema })
    body: z.output<typeof reviewAdmissionSchema>,
    @Req() req: Request,
  ): Promise<AdmissionDto> {
    return this.admissions.decide(user, id, 'APPROVED', body.remarks, req.ip);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Reject a pending admission (reason required; the student sees it)',
    description: DECISION_NOTE,
  })
  @ApiBody({ schema: toOpenApiInput(rejectAdmissionSchema) })
  @ApiOkResponse({ description: 'OK', schema: jsonSchema(admissionDtoSchema) })
  @ApiNotFoundResponse(apiErrorResponse('NOT_FOUND', 'No such admission'))
  @ApiConflictResponse(apiErrorResponse('CONFLICT', 'Already decided'))
  @ApiUnprocessableEntityResponse(
    apiErrorResponse('VALIDATION_FAILED', 'Reason missing or too long'),
  )
  reject(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body({ schema: rejectAdmissionSchema })
    body: z.output<typeof rejectAdmissionSchema>,
    @Req() req: Request,
  ): Promise<AdmissionDto> {
    return this.admissions.decide(user, id, 'REJECTED', body.remarks, req.ip);
  }
}
