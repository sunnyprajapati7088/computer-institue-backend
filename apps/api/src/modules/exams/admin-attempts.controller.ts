import { Controller, HttpCode, Param, Post, Req } from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { OkResponse } from '@vc/shared';
import type { Request } from 'express';
import type { AuthUser } from '../../common/auth-user.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { StaffOrAdmin } from '../../common/decorators/admin-access.decorator.js';
import { okResponseSchema } from '../../openapi/dto-schemas.js';
import { apiErrorResponse, jsonSchema } from '../../openapi/schemas.js';
import { ExamsService } from './exams.service.js';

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
@Controller('admin/attempts')
export class AdminAttemptsController {
  constructor(private readonly exams: ExamsService) {}

  @Post(':id/reset')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Reset an exam attempt so the student can take the exam again',
    description:
      'Needs the `x-csrf-token` header. Deletes the attempt and its answers; a COMPLETED admission goes back to ' +
      'APPROVED. 409 if a certificate exists. Audit action "attempt.reset"; the student gets a notification.',
  })
  @ApiOkResponse({ description: 'OK', schema: jsonSchema(okResponseSchema) })
  @ApiNotFoundResponse(apiErrorResponse('NOT_FOUND', 'No such attempt'))
  @ApiConflictResponse(
    apiErrorResponse(
      'CONFLICT',
      'A certificate exists, or the admission cannot be reopened',
    ),
  )
  async reset(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() req: Request,
  ): Promise<OkResponse> {
    await this.exams.reset(user, id, req.ip);
    return { ok: true };
  }
}
