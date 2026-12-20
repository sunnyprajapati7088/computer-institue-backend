import {
  Body,
  Controller,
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
  ENQUIRY_STATUSES,
  STAMP_ORDER_STATUSES,
  adminEnquiriesQuerySchema,
  adminListQuerySchema,
  adminStampOrdersQuerySchema,
  sendNotificationSchema,
  updateEnquirySchema,
  updateStampOrderSchema,
  type AdminEnquiryDto,
  type AdminNotificationRowDto,
  type AdminStampOrderDto,
  type Paginated,
} from '@vc/shared';
import type { Request, Response } from 'express';
import type { AuthUser } from '../../common/auth-user.js';
import { StaffOrAdmin } from '../../common/decorators/admin-access.decorator.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import {
  adminEnquiryDtoSchema,
  adminEnquiryPageSchema,
  adminNotificationPageSchema,
  adminStampOrderDtoSchema,
  adminStampOrderPageSchema,
  notificationSentSchema,
} from '../../openapi/dto-schemas.js';
import {
  apiErrorResponse,
  jsonSchema,
  toOpenApiInput,
} from '../../openapi/schemas.js';
import type { ListQuery } from './admin-common.js';
import {
  AdminInboxService,
  type EnquiriesQuery,
  type SendNotificationInput,
  type StampOrdersQuery,
  type UpdateEnquiryInput,
  type UpdateStampOrderInput,
} from './admin-inbox.service.js';
import { WRITE_NOTE, pagingQueries } from './openapi-helpers.js';

@ApiTags('admin')
@ApiCookieAuth('vc_session')
@ApiUnauthorizedResponse(
  apiErrorResponse('UNAUTHENTICATED', 'No valid session'),
)
@ApiForbiddenResponse(
  apiErrorResponse('FORBIDDEN', 'Not a staff/admin account, or CSRF_FAILED'),
)
@ApiUnprocessableEntityResponse(
  apiErrorResponse('VALIDATION_FAILED', 'Invalid query or body'),
)
@StaffOrAdmin()
@Controller('admin')
export class AdminInboxController {
  constructor(private readonly inbox: AdminInboxService) {}

  @Get('enquiries')
  @ApiOperation({
    summary: 'Contact enquiries, newest first',
    description: '`q` matches name, email, phone or message.',
  })
  @pagingQueries()
  @ApiQuery({ name: 'status', required: false, enum: ENQUIRY_STATUSES })
  @ApiOkResponse({
    description: 'OK',
    schema: jsonSchema(adminEnquiryPageSchema),
  })
  enquiries(
    @Query({ schema: adminEnquiriesQuerySchema }) query: EnquiriesQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Paginated<AdminEnquiryDto>> {
    res.setHeader('Cache-Control', 'no-store');
    return this.inbox.enquiries(query);
  }

  @Patch('enquiries/:id')
  @ApiOperation({ summary: 'Set the enquiry status', description: WRITE_NOTE })
  @ApiBody({ schema: toOpenApiInput(updateEnquirySchema) })
  @ApiOkResponse({
    description: 'OK',
    schema: jsonSchema(adminEnquiryDtoSchema),
  })
  @ApiNotFoundResponse(apiErrorResponse('NOT_FOUND', 'No such enquiry'))
  updateEnquiry(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body({ schema: updateEnquirySchema }) body: UpdateEnquiryInput,
    @Req() req: Request,
  ): Promise<AdminEnquiryDto> {
    return this.inbox.updateEnquiry(user, id, body, req.ip);
  }

  @Get('stamp-orders')
  @ApiOperation({
    summary: 'Stamp orders, newest first',
    description:
      '`q` matches order no, customer name, mobile or stamp type. `referenceImageUrl` is a short-lived signed URL.',
  })
  @pagingQueries()
  @ApiQuery({ name: 'status', required: false, enum: STAMP_ORDER_STATUSES })
  @ApiOkResponse({
    description: 'OK',
    schema: jsonSchema(adminStampOrderPageSchema),
  })
  stampOrders(
    @Query({ schema: adminStampOrdersQuerySchema }) query: StampOrdersQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Paginated<AdminStampOrderDto>> {
    res.setHeader('Cache-Control', 'no-store');
    return this.inbox.stampOrders(query);
  }

  @Patch('stamp-orders/:id')
  @ApiOperation({
    summary: 'Move the order along its status flow and/or set the price',
    description: `${WRITE_NOTE} Status flow (STAMP_ORDER_FLOW): NEW → CONFIRMED | CANCELLED; CONFIRMED → READY | CANCELLED; READY → DELIVERED | CANCELLED; DELIVERED and CANCELLED are final. Anything else → 409.`,
  })
  @ApiBody({ schema: toOpenApiInput(updateStampOrderSchema) })
  @ApiOkResponse({
    description: 'OK',
    schema: jsonSchema(adminStampOrderDtoSchema),
  })
  @ApiNotFoundResponse(apiErrorResponse('NOT_FOUND', 'No such order'))
  @ApiConflictResponse(
    apiErrorResponse('CONFLICT', 'Status change not allowed by the flow'),
  )
  updateStampOrder(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body({ schema: updateStampOrderSchema }) body: UpdateStampOrderInput,
    @Req() req: Request,
  ): Promise<AdminStampOrderDto> {
    return this.inbox.updateStampOrder(user, id, body, req.ip);
  }

  @Post('notifications')
  @HttpCode(201)
  @ApiOperation({
    summary:
      'Send an in-app notification to every verified student or one student',
    description: `${WRITE_NOTE} ALL: one row per verified student (one insert). STUDENT: needs regNo (unknown → 422 fields.regNo). No verified students → 409.`,
  })
  @ApiBody({ schema: toOpenApiInput(sendNotificationSchema) })
  @ApiCreatedResponse({
    description: 'Sent',
    schema: jsonSchema(notificationSentSchema),
  })
  @ApiConflictResponse(apiErrorResponse('CONFLICT', 'No verified students'))
  send(
    @CurrentUser() user: AuthUser,
    @Body({ schema: sendNotificationSchema }) body: SendNotificationInput,
    @Req() req: Request,
  ): Promise<{ sent: number }> {
    return this.inbox.sendNotification(user, body, req.ip);
  }

  @Get('notifications')
  @ApiOperation({
    summary:
      'Notifications sent from the admin panel, one row per send, newest first',
  })
  @pagingQueries(false)
  @ApiOkResponse({
    description: 'OK',
    schema: jsonSchema(adminNotificationPageSchema),
  })
  history(
    @Query({ schema: adminListQuerySchema }) query: ListQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Paginated<AdminNotificationRowDto>> {
    res.setHeader('Cache-Control', 'no-store');
    return this.inbox.notificationHistory(query);
  }
}
