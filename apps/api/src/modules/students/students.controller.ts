import {
  Body,
  Controller,
  Get,
  HttpCode,
  Patch,
  Post,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConsumes,
  ApiCookieAuth,
  ApiForbiddenResponse,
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
  STUDENT_PHOTO_FIELD,
  changePasswordSchema,
  updateProfileSchema,
  type DashboardDto,
  type OkResponse,
  type PhotoDto,
  type ProfileDto,
} from '@vc/shared';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import type { AuthUser } from '../../common/auth-user.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { ApiException } from '../../common/errors/api-exception.js';
import {
  dashboardDtoSchema,
  okResponseSchema,
  photoDtoSchema,
  profileDtoSchema,
} from '../../openapi/dto-schemas.js';
import {
  apiErrorResponse,
  jsonSchema,
  toOpenApiInput,
} from '../../openapi/schemas.js';
import { SESSION_COOKIE } from '../auth/auth.constants.js';
import {
  PHOTO_MULTIPART_LIMITS,
  photoMultipartSchema,
} from '../auth/photo-upload.js';
import { SessionService } from '../auth/session.service.js';
import type { UploadedFileLike } from '../files/files.service.js';
import { StudentsService } from './students.service.js';

const CSRF_NOTE = 'Needs the `x-csrf-token` header (session + CSRF).';

/** The signed-in student's own data. No ids in paths: everything is scoped to the session. */
@ApiTags('student')
@ApiCookieAuth('vc_session')
@ApiUnauthorizedResponse(
  apiErrorResponse('UNAUTHENTICATED', 'No valid session'),
)
@ApiForbiddenResponse(
  apiErrorResponse('FORBIDDEN', 'Not a student account, or CSRF_FAILED'),
)
@Roles('STUDENT')
@Controller('me')
export class StudentsController {
  constructor(
    private readonly students: StudentsService,
    private readonly sessions: SessionService,
  ) {}

  @Get('profile')
  @ApiOperation({
    summary: 'My profile (Aadhaar masked, photo as a signed URL)',
  })
  @ApiOkResponse({ description: 'OK', schema: jsonSchema(profileDtoSchema) })
  profile(
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ProfileDto> {
    res.setHeader('Cache-Control', 'no-store');
    return this.students.profile(user);
  }

  @Patch('profile')
  @RateLimit({ key: 'me-profile', limit: 30, windowSec: 600 })
  @ApiOperation({
    summary: 'Update my profile',
    description: `${CSRF_NOTE} Email, Aadhaar, Reg No, state and PIN code cannot be changed here.`,
  })
  @ApiBody({ schema: toOpenApiInput(updateProfileSchema) })
  @ApiOkResponse({ description: 'OK', schema: jsonSchema(profileDtoSchema) })
  @ApiUnprocessableEntityResponse(
    apiErrorResponse('VALIDATION_FAILED', 'Invalid fields'),
  )
  updateProfile(
    @CurrentUser() user: AuthUser,
    @Body({ schema: updateProfileSchema })
    body: z.output<typeof updateProfileSchema>,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ProfileDto> {
    res.setHeader('Cache-Control', 'no-store');
    return this.students.updateProfile(user, body);
  }

  @Post('photo')
  @HttpCode(200)
  @RateLimit({ key: 'me-photo', limit: 10, windowSec: 600 })
  @UseInterceptors(
    FileInterceptor(STUDENT_PHOTO_FIELD, { limits: PHOTO_MULTIPART_LIMITS }),
  )
  @ApiOperation({
    summary: 'Replace my photo',
    description: `multipart/form-data. ${CSRF_NOTE}`,
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: photoMultipartSchema(
      { type: 'object', properties: {} },
      'JPEG/PNG/WebP, at most 2 MB (checked by content)',
    ),
  })
  @ApiOkResponse({ description: 'OK', schema: jsonSchema(photoDtoSchema) })
  @ApiUnprocessableEntityResponse(
    apiErrorResponse('VALIDATION_FAILED', 'No photo sent'),
  )
  @ApiPayloadTooLargeResponse(
    apiErrorResponse('PAYLOAD_TOO_LARGE', 'Photo larger than 2 MB'),
  )
  @ApiUnsupportedMediaTypeResponse(
    apiErrorResponse(
      'UNSUPPORTED_MEDIA',
      'Photo is not a real JPEG, PNG or WebP',
    ),
  )
  @ApiTooManyRequestsResponse(
    apiErrorResponse('RATE_LIMITED', 'Too many uploads'),
  )
  photo(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: UploadedFileLike | undefined,
  ): Promise<PhotoDto> {
    if (!file?.size) {
      const message = 'Please choose a photo';
      throw new ApiException('VALIDATION_FAILED', message, {
        [STUDENT_PHOTO_FIELD]: message,
      });
    }
    return this.students.replacePhoto(user, file);
  }

  @Post('password')
  @HttpCode(200)
  // Phase 6: staff and admins change their own password here too (overrides the controller's STUDENT role).
  @Roles('STUDENT', 'STAFF', 'ADMIN')
  @RateLimit({ key: 'me-password', limit: 10, windowSec: 600 })
  @ApiOperation({
    summary: 'Change my password',
    description: `${CSRF_NOTE} Wrong current password → 422 fields.current. Signs out every other device; this browser gets a new session cookie.`,
  })
  @ApiBody({ schema: toOpenApiInput(changePasswordSchema) })
  @ApiOkResponse({ description: 'OK', schema: jsonSchema(okResponseSchema) })
  @ApiUnprocessableEntityResponse(
    apiErrorResponse(
      'VALIDATION_FAILED',
      'Wrong current password or weak new one',
    ),
  )
  @ApiTooManyRequestsResponse(
    apiErrorResponse('RATE_LIMITED', 'Too many attempts'),
  )
  async changePassword(
    @CurrentUser() user: AuthUser,
    @Body({ schema: changePasswordSchema })
    body: z.output<typeof changePasswordSchema>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<OkResponse> {
    const rotated = await this.students.changePassword(
      user,
      body,
      req.cookies?.[SESSION_COOKIE] as string | undefined,
    );
    if (rotated) this.sessions.setCookie(res, rotated);
    res.setHeader('Cache-Control', 'no-store');
    return { ok: true };
  }

  @Get('dashboard')
  @ApiOperation({
    summary: 'Dashboard: counters, profile summary, latest admission',
  })
  @ApiOkResponse({ description: 'OK', schema: jsonSchema(dashboardDtoSchema) })
  dashboard(
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<DashboardDto> {
    res.setHeader('Cache-Control', 'no-store');
    return this.students.dashboard(user);
  }
}
