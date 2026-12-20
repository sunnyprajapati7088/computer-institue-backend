import {
  Body,
  Controller,
  Get,
  HttpCode,
  Logger,
  Post,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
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
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  verifyEmailSchema,
  verifyResetCodeSchema,
  type MeDto,
  type OkResponse,
  type RegisterStartedDto,
} from '@vc/shared';
import type { Request, Response } from 'express';
import type { z } from 'zod';
import type { AuthUser } from '../../common/auth-user.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { RateLimit } from '../../common/decorators/rate-limit.decorator.js';
import { RequireCsrf } from '../../common/decorators/require-csrf.decorator.js';
import { ApiException } from '../../common/errors/api-exception.js';
import { isHoneypotHit } from '../../common/honeypot.js';
import { issuesToFields } from '../../common/pipes/zod-validation.pipe.js';
import {
  csrfResponseSchema,
  meDtoSchema,
  okResponseSchema,
  registerStartedSchema,
} from '../../openapi/dto-schemas.js';
import {
  apiErrorResponse,
  jsonSchema,
  toOpenApiInput,
} from '../../openapi/schemas.js';
import type { UploadedFileLike } from '../files/files.service.js';
import { SESSION_COOKIE } from './auth.constants.js';
import { AuthService, type ClientInfo } from './auth.service.js';
import { CsrfService } from './csrf.service.js';
import { SessionService, type IssuedSession } from './session.service.js';
import {
  PHOTO_MULTIPART_LIMITS,
  photoMultipartSchema,
} from './photo-upload.js';

const CSRF_NOTE =
  'Needs the `x-csrf-token` header matching the `vc_csrf` cookie (GET /auth/csrf).';
const OK: OkResponse = { ok: true };

/** Multipart sends text only: accept the usual checkbox values for the consent flag. */
const CONSENT_TRUE = new Set(['true', 'on', '1', 'yes']);
function normaliseRegisterBody(body: unknown): Record<string, unknown> {
  const raw: Record<string, unknown> = { ...(body as Record<string, unknown>) };
  const consent = raw.aadhaarConsent;
  if (typeof consent === 'string')
    raw.aadhaarConsent = CONSENT_TRUE.has(consent.trim().toLowerCase());
  return raw;
}

const registerMultipart = photoMultipartSchema(
  toOpenApiInput(registerSchema),
  'Required passport-size photo: JPEG/PNG/WebP, at most 2 MB (checked by content)',
);

const clientOf = (req: Request): ClientInfo => ({
  ip: req.ip,
  userAgent: req.get('user-agent') ?? undefined,
});

type Out<S extends z.ZodType> = z.output<S>;

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  private readonly logger = new Logger('Auth');

  constructor(
    private readonly csrf: CsrfService,
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
  ) {}

  @Public()
  @Get('csrf')
  @ApiOperation({
    summary: 'Issue a CSRF token',
    description:
      'Sets the readable `vc_csrf` cookie and returns the same value. Send it in the `x-csrf-token` header on every POST/PUT/PATCH/DELETE made with a session.',
  })
  @ApiOkResponse({ description: 'OK', schema: jsonSchema(csrfResponseSchema) })
  getCsrf(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): { csrfToken: string } {
    res.setHeader('Cache-Control', 'no-store');
    return { csrfToken: this.csrf.issue(req, res) };
  }

  @Get('me')
  @ApiOperation({
    summary: 'Current user and role (needs the vc_session cookie)',
  })
  @ApiOkResponse({ description: 'OK', schema: jsonSchema(meDtoSchema) })
  @ApiUnauthorizedResponse(
    apiErrorResponse('UNAUTHENTICATED', 'No valid session'),
  )
  me(
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MeDto> {
    res.setHeader('Cache-Control', 'no-store');
    return this.auth.me(user);
  }

  // ---------- registration ----------

  @Public()
  @Post('register')
  @HttpCode(201)
  @RequireCsrf()
  @RateLimit({ key: 'register', limit: 10, windowSec: 3600 })
  @UseInterceptors(
    FileInterceptor(STUDENT_PHOTO_FIELD, { limits: PHOTO_MULTIPART_LIMITS }),
  )
  @ApiOperation({
    summary: 'Register a student (step 1): form + photo, emails a 6-digit code',
    description:
      `multipart/form-data. ${CSRF_NOTE} 10 per hour per IP. \`aadhaarConsent\` may be "true" or "on". ` +
      'Creates or replaces an unverified account. If a code was sent less than 60 s ago it stays valid and no new email is sent ' +
      '(`resendAfterSec` says how long to wait).',
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: registerMultipart })
  @ApiCreatedResponse({
    description: 'Code emailed',
    schema: jsonSchema(registerStartedSchema),
  })
  @ApiConflictResponse(
    apiErrorResponse(
      'CONFLICT',
      'Email already has a verified account (fields.email) or Aadhaar already registered (fields.aadhaar)',
    ),
  )
  @ApiUnprocessableEntityResponse(
    apiErrorResponse('VALIDATION_FAILED', 'Invalid fields or missing photo'),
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
  @ApiForbiddenResponse(
    apiErrorResponse('CSRF_FAILED', 'Missing or wrong CSRF token'),
  )
  @ApiTooManyRequestsResponse(
    apiErrorResponse('RATE_LIMITED', 'Too many attempts'),
  )
  async register(
    @Body() body: unknown,
    @UploadedFile() file: UploadedFileLike | undefined,
  ): Promise<RegisterStartedDto> {
    const raw = normaliseRegisterBody(body);
    if (isHoneypotHit(raw)) {
      const email =
        typeof raw.email === 'string' ? raw.email.trim().toLowerCase() : '';
      return { email, expiresInSec: 600, resendAfterSec: 60 };
    }
    const result = await registerSchema['~standard'].validate(raw);
    const fields = result.issues ? issuesToFields(result.issues) : {};
    if (!file?.size) fields[STUDENT_PHOTO_FIELD] = 'Please upload your photo';
    if (result.issues || Object.keys(fields).length)
      throw new ApiException(
        'VALIDATION_FAILED',
        'Please correct the highlighted fields.',
        fields,
      );
    return this.auth.register(
      result.value as Out<typeof registerSchema>,
      file!,
    );
  }

  @Public()
  @Post('register/resend')
  @HttpCode(200)
  @RequireCsrf()
  @RateLimit({ key: 'register-resend', limit: 5, windowSec: 600 })
  @ApiOperation({
    summary: 'Send a new registration code',
    description: `${CSRF_NOTE} Same 200 answer for unknown or already verified emails; only pending accounts get an email. 429 (Retry-After) within 60 s of the last code.`,
  })
  @ApiBody({ schema: toOpenApiInput(forgotPasswordSchema) })
  @ApiOkResponse({
    description: 'OK',
    schema: jsonSchema(registerStartedSchema),
  })
  @ApiUnprocessableEntityResponse(
    apiErrorResponse('VALIDATION_FAILED', 'Invalid email'),
  )
  @ApiTooManyRequestsResponse(
    apiErrorResponse('RATE_LIMITED', 'Too soon or too many requests'),
  )
  resend(
    @Body({ schema: forgotPasswordSchema })
    body: Out<typeof forgotPasswordSchema>,
  ): Promise<RegisterStartedDto> {
    return this.auth.resendRegistration(body.email);
  }

  @Public()
  @Post('register/verify')
  @HttpCode(200)
  @RequireCsrf()
  @RateLimit({ key: 'register-verify', limit: 20, windowSec: 600 })
  @ApiOperation({
    summary:
      'Register (step 2): check the emailed code → Reg No + session cookie',
    description: `${CSRF_NOTE} Wrong code → 422 fields.code; after 5 wrong tries or 10 minutes the code is dead (422, request a new one).`,
  })
  @ApiBody({ schema: toOpenApiInput(verifyEmailSchema) })
  @ApiOkResponse({ description: 'Signed in', schema: jsonSchema(meDtoSchema) })
  @ApiUnprocessableEntityResponse(
    apiErrorResponse(
      'VALIDATION_FAILED',
      'Wrong, expired or used code (fields.code)',
    ),
  )
  @ApiConflictResponse(
    apiErrorResponse(
      'CONFLICT',
      'Aadhaar already registered by another student',
    ),
  )
  @ApiTooManyRequestsResponse(
    apiErrorResponse('RATE_LIMITED', 'Too many attempts'),
  )
  async verify(
    @Body({ schema: verifyEmailSchema }) body: Out<typeof verifyEmailSchema>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MeDto> {
    const { me, session } = await this.auth.verifyRegistration(
      body.email,
      body.code,
      clientOf(req),
    );
    await this.startSession(req, res, session);
    return me;
  }

  // ---------- login / logout ----------

  @Public()
  @Post('login')
  @HttpCode(200)
  @RequireCsrf()
  @RateLimit({ key: 'login', limit: 20, windowSec: 900 })
  @ApiOperation({
    summary: 'Log in with email or Reg No + password',
    description:
      `${CSRF_NOTE} 401 for unknown user, wrong password or unverified email (same message). ` +
      '5 wrong passwords in a row lock the account for 15 minutes (429 with Retry-After). 20 per 15 minutes per IP.',
  })
  @ApiBody({ schema: toOpenApiInput(loginSchema) })
  @ApiOkResponse({ description: 'Signed in', schema: jsonSchema(meDtoSchema) })
  @ApiUnauthorizedResponse(
    apiErrorResponse('UNAUTHENTICATED', 'Wrong credentials'),
  )
  @ApiUnprocessableEntityResponse(
    apiErrorResponse('VALIDATION_FAILED', 'Invalid fields'),
  )
  @ApiTooManyRequestsResponse(
    apiErrorResponse('RATE_LIMITED', 'Account locked or too many attempts'),
  )
  async login(
    @Body({ schema: loginSchema }) body: Out<typeof loginSchema>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MeDto> {
    const { me, session } = await this.auth.login(body, clientOf(req));
    await this.startSession(req, res, session);
    return me;
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  @RequireCsrf()
  @RateLimit({ key: 'logout', limit: 30, windowSec: 60 })
  @ApiOperation({
    summary: 'Log out: ends this session and clears the cookie',
    description: CSRF_NOTE,
  })
  @ApiOkResponse({ description: 'OK', schema: jsonSchema(okResponseSchema) })
  async logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<OkResponse> {
    await this.sessions.revoke(
      req.cookies?.[SESSION_COOKIE] as string | undefined,
    );
    this.sessions.clearCookie(res);
    res.setHeader('Cache-Control', 'no-store');
    return OK;
  }

  // ---------- forgot password ----------

  @Public()
  @Post('password/forgot')
  @HttpCode(200)
  @RequireCsrf()
  @RateLimit({ key: 'password-forgot', limit: 5, windowSec: 600 })
  @ApiOperation({
    summary: 'Forgot password (step 1): email a reset code',
    description: `${CSRF_NOTE} Always 200 {ok:true}, whether or not the email has an account. The email is sent in the background.`,
  })
  @ApiBody({ schema: toOpenApiInput(forgotPasswordSchema) })
  @ApiOkResponse({ description: 'OK', schema: jsonSchema(okResponseSchema) })
  @ApiUnprocessableEntityResponse(
    apiErrorResponse('VALIDATION_FAILED', 'Invalid email'),
  )
  @ApiTooManyRequestsResponse(
    apiErrorResponse('RATE_LIMITED', 'Too many requests'),
  )
  forgot(
    @Body({ schema: forgotPasswordSchema })
    body: Out<typeof forgotPasswordSchema>,
  ): OkResponse {
    // Not awaited: the answer (and its timing) must not depend on whether the account exists.
    this.auth.forgotPassword(body.email).catch((err: unknown) => {
      this.logger.warn(
        `Password-reset email failed: ${err instanceof Error ? err.name : 'unknown error'}`,
      );
    });
    return OK;
  }

  @Public()
  @Post('password/verify')
  @HttpCode(200)
  @RequireCsrf()
  @RateLimit({ key: 'password-verify', limit: 20, windowSec: 600 })
  @ApiOperation({
    summary: 'Forgot password (step 2): check the code (does not use it up)',
    description: CSRF_NOTE,
  })
  @ApiBody({ schema: toOpenApiInput(verifyResetCodeSchema) })
  @ApiOkResponse({
    description: 'Code is right',
    schema: jsonSchema(okResponseSchema),
  })
  @ApiUnprocessableEntityResponse(
    apiErrorResponse(
      'VALIDATION_FAILED',
      'Wrong or expired code (fields.code)',
    ),
  )
  @ApiTooManyRequestsResponse(
    apiErrorResponse('RATE_LIMITED', 'Too many attempts'),
  )
  async verifyReset(
    @Body({ schema: verifyResetCodeSchema })
    body: Out<typeof verifyResetCodeSchema>,
  ): Promise<OkResponse> {
    await this.auth.verifyResetCode(body.email, body.code);
    return OK;
  }

  @Public()
  @Post('password/reset')
  @HttpCode(200)
  @RequireCsrf()
  @RateLimit({ key: 'password-reset', limit: 10, windowSec: 600 })
  @ApiOperation({
    summary: 'Forgot password (step 3): set a new password',
    description: `${CSRF_NOTE} Uses up the code, ends every session of the account and unlocks it.`,
  })
  @ApiBody({ schema: toOpenApiInput(resetPasswordSchema) })
  @ApiOkResponse({
    description: 'Password changed',
    schema: jsonSchema(okResponseSchema),
  })
  @ApiUnprocessableEntityResponse(
    apiErrorResponse(
      'VALIDATION_FAILED',
      'Wrong or expired code, or weak password',
    ),
  )
  @ApiTooManyRequestsResponse(
    apiErrorResponse('RATE_LIMITED', 'Too many attempts'),
  )
  async reset(
    @Body({ schema: resetPasswordSchema })
    body: Out<typeof resetPasswordSchema>,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<OkResponse> {
    await this.auth.resetPassword(body);
    // Every session is gone, including one this browser may have had.
    if (req.cookies?.[SESSION_COOKIE]) this.sessions.clearCookie(res);
    return OK;
  }

  /** Revokes any session this browser already had (no session fixation), then sets the new cookie. */
  private async startSession(
    req: Request,
    res: Response,
    session: IssuedSession,
  ): Promise<void> {
    const old = req.cookies?.[SESSION_COOKIE] as string | undefined;
    if (old) await this.sessions.revoke(old);
    this.sessions.setCookie(res, session);
    res.setHeader('Cache-Control', 'no-store');
  }
}
