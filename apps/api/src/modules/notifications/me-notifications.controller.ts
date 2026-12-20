import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  ApiBody,
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import {
  adminListQuerySchema,
  markNotificationsReadSchema,
  type NotificationListDto,
  type OkResponse,
} from '@vc/shared';
import type { Response } from 'express';
import type { z } from 'zod';
import type { AuthUser } from '../../common/auth-user.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import {
  notificationListSchema,
  okResponseSchema,
} from '../../openapi/dto-schemas.js';
import {
  apiErrorResponse,
  jsonSchema,
  toOpenApiInput,
} from '../../openapi/schemas.js';
import { NotificationsService } from './notifications.service.js';

/** The signed-in student's notifications (scoped to the session's student). */
@ApiTags('student')
@ApiCookieAuth('vc_session')
@ApiUnauthorizedResponse(
  apiErrorResponse('UNAUTHENTICATED', 'No valid session'),
)
@ApiForbiddenResponse(
  apiErrorResponse('FORBIDDEN', 'Not a student account, or CSRF_FAILED'),
)
@Roles('STUDENT')
@Controller('me/notifications')
export class MeNotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiOperation({
    summary: 'My notifications, newest first, with the unread count',
  })
  @ApiQuery({ name: 'page', required: false, type: Number })
  @ApiQuery({ name: 'limit', required: false, type: Number })
  @ApiOkResponse({
    description: 'OK',
    schema: jsonSchema(notificationListSchema),
  })
  @ApiUnprocessableEntityResponse(
    apiErrorResponse('VALIDATION_FAILED', 'Invalid query'),
  )
  list(
    @CurrentUser() user: AuthUser,
    @Query({ schema: adminListQuerySchema })
    query: z.output<typeof adminListQuerySchema>,
    @Res({ passthrough: true }) res: Response,
  ): Promise<NotificationListDto> {
    res.setHeader('Cache-Control', 'no-store');
    return this.notifications.listMine(user, query);
  }

  @Post('read')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Mark my notifications read (ids, or all: true)',
    description:
      'Needs the `x-csrf-token` header. Ids that are not mine are ignored.',
  })
  @ApiBody({ schema: toOpenApiInput(markNotificationsReadSchema) })
  @ApiOkResponse({ description: 'OK', schema: jsonSchema(okResponseSchema) })
  @ApiUnprocessableEntityResponse(
    apiErrorResponse('VALIDATION_FAILED', 'Send ids or all: true'),
  )
  async read(
    @CurrentUser() user: AuthUser,
    @Body({ schema: markNotificationsReadSchema })
    body: z.output<typeof markNotificationsReadSchema>,
  ): Promise<OkResponse> {
    await this.notifications.markRead(user, body);
    return { ok: true };
  }
}
