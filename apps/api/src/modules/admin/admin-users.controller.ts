import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBody,
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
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
  auditLogQuerySchema,
  createStaffSchema,
  updateStaffSchema,
  type AdminUserDto,
  type AuditLogDto,
  type OkResponse,
  type Paginated,
} from '@vc/shared';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import type { AuthUser } from '../../common/auth-user.js';
import { AdminOnly } from '../../common/decorators/admin-access.decorator.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import {
  adminUserDtoSchema,
  auditLogPageSchema,
  okResponseSchema,
} from '../../openapi/dto-schemas.js';
import {
  apiErrorResponse,
  arrayOf,
  jsonSchema,
  toOpenApiInput,
} from '../../openapi/schemas.js';
import {
  AdminUsersService,
  type AuditLogQuery,
} from './admin-users.service.js';
import { WRITE_NOTE } from './openapi-helpers.js';

const RULES =
  'You cannot change your own role or delete yourself (409); the last ADMIN cannot be demoted or deleted (409).';

@ApiTags('admin')
@ApiCookieAuth('vc_session')
@ApiUnauthorizedResponse(
  apiErrorResponse('UNAUTHENTICATED', 'No valid session'),
)
@ApiForbiddenResponse(
  apiErrorResponse('FORBIDDEN', 'Not an ADMIN account, or CSRF_FAILED'),
)
@ApiUnprocessableEntityResponse(
  apiErrorResponse('VALIDATION_FAILED', 'Invalid body or query'),
)
@AdminOnly()
@Controller('admin')
export class AdminUsersController {
  constructor(private readonly users: AdminUsersService) {}

  @Get('users')
  @ApiOperation({ summary: 'ADMIN_ONLY. Staff and admin accounts' })
  @ApiOkResponse({ description: 'OK', schema: arrayOf(adminUserDtoSchema) })
  list(
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AdminUserDto[]> {
    res.setHeader('Cache-Control', 'no-store');
    return this.users.list(user);
  }

  @Post('users')
  @HttpCode(201)
  @ApiOperation({
    summary: 'ADMIN_ONLY. Create a staff or admin account (email verified)',
    description: `${WRITE_NOTE} The admin sets the password (≥ 12 characters) and shares it offline. Email already used → 409.`,
  })
  @ApiBody({ schema: toOpenApiInput(createStaffSchema) })
  @ApiCreatedResponse({
    description: 'Created',
    schema: jsonSchema(adminUserDtoSchema),
  })
  @ApiConflictResponse(apiErrorResponse('CONFLICT', 'Email already used'))
  create(
    @CurrentUser() user: AuthUser,
    @Body({ schema: createStaffSchema })
    body: z.output<typeof createStaffSchema>,
    @Req() req: Request,
  ): Promise<AdminUserDto> {
    return this.users.create(user, body, req.ip);
  }

  @Patch('users/:id')
  @ApiOperation({
    summary: 'ADMIN_ONLY. Change role and/or set a new password',
    description: `${WRITE_NOTE} ${RULES} A role change or new password ends that user's sessions.`,
  })
  @ApiBody({ schema: toOpenApiInput(updateStaffSchema) })
  @ApiOkResponse({ description: 'OK', schema: jsonSchema(adminUserDtoSchema) })
  @ApiNotFoundResponse(apiErrorResponse('NOT_FOUND', 'No such staff account'))
  @ApiConflictResponse(apiErrorResponse('CONFLICT', 'Self / last-admin rule'))
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body({ schema: updateStaffSchema })
    body: z.output<typeof updateStaffSchema>,
    @Req() req: Request,
  ): Promise<AdminUserDto> {
    return this.users.update(user, id, body, req.ip);
  }

  @Delete('users/:id')
  @ApiOperation({
    summary: 'ADMIN_ONLY. Delete a staff or admin account',
    description: `${WRITE_NOTE} ${RULES} Sessions end; audit rows keep no actor ("deleted user").`,
  })
  @ApiOkResponse({ description: 'OK', schema: jsonSchema(okResponseSchema) })
  @ApiNotFoundResponse(apiErrorResponse('NOT_FOUND', 'No such staff account'))
  @ApiConflictResponse(apiErrorResponse('CONFLICT', 'Self / last-admin rule'))
  async remove(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() req: Request,
  ): Promise<OkResponse> {
    await this.users.remove(user, id, req.ip);
    return { ok: true };
  }

  @Get('audit-logs')
  @ApiOperation({
    summary: 'ADMIN_ONLY. Audit log, newest first',
    description:
      '`from` / `to` are India-time calendar days (YYYY-MM-DD, inclusive).',
  })
  @ApiQuery({ name: 'action', required: false, type: String })
  @ApiQuery({ name: 'entity', required: false, type: String })
  @ApiQuery({ name: 'actorId', required: false, type: String })
  @ApiQuery({ name: 'from', required: false, type: String })
  @ApiQuery({ name: 'to', required: false, type: String })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiOkResponse({ description: 'OK', schema: jsonSchema(auditLogPageSchema) })
  auditLogs(
    @Query({ schema: auditLogQuerySchema }) query: AuditLogQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Paginated<AuditLogDto>> {
    res.setHeader('Cache-Control', 'no-store');
    return this.users.auditLogs(query);
  }
}
