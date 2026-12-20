import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Put,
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
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import {
  saveAnswersSchema,
  type AttemptDto,
  type ExamSummaryDto,
  type ResultDto,
  type SaveAnswersResultDto,
} from '@vc/shared';
import type { Response } from 'express';
import type { AuthUser } from '../../common/auth-user.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Roles } from '../../common/decorators/roles.decorator.js';
import { ApiException } from '../../common/errors/api-exception.js';
import { parseBody } from '../../common/parse-body.js';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service.js';
import { AppConfig } from '../../config/app-config.js';
import {
  attemptDtoSchema,
  examSummaryDtoSchema,
  resultDtoSchema,
  saveAnswersResultSchema,
} from '../../openapi/dto-schemas.js';
import {
  apiErrorResponse,
  arrayOf,
  jsonSchema,
  toOpenApiInput,
} from '../../openapi/schemas.js';
import { ExamsService, type SaveAnswersInput } from './exams.service.js';

/** Per student (user id), so new sessions or IPs do not reset them. */
export const EXAM_RATE_LIMITS = {
  start: { limit: 10, windowSec: 3600 },
  save: { limit: 120, windowSec: 60 },
  submit: { limit: 30, windowSec: 60 },
} as const;

const NOT_YOURS = "Unknown attempt, or another student's attempt (always 404)";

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
export class MeExamsController {
  constructor(
    private readonly exams: ExamsService,
    private readonly limiter: RateLimitService,
    private readonly config: AppConfig,
  ) {}

  private async limit(
    res: Response,
    bucket: keyof typeof EXAM_RATE_LIMITS,
    user: AuthUser,
  ): Promise<void> {
    const rule = EXAM_RATE_LIMITS[bucket];
    const hit = await this.limiter.hit(
      `exam-${bucket}:user:${user.id}`,
      rule.limit * this.config.env.RATE_LIMIT_MULTIPLIER,
      rule.windowSec,
    );
    res.setHeader('RateLimit-Limit', String(hit.limit));
    res.setHeader('RateLimit-Remaining', String(hit.remaining));
    if (!hit.allowed)
      throw ApiException.rateLimited(
        'Too many requests. Please wait a moment and try again.',
        hit.retryAfterSec,
      );
  }

  @Get('exams')
  @ApiOperation({
    summary:
      'My exams: one per APPROVED or COMPLETED admission whose course has an exam',
    description:
      'Overdue attempts are marked first. state: AVAILABLE (can start), IN_PROGRESS (resume, see deadlineAt), ' +
      'FINISHED (see result), UNAVAILABLE (exam closed or no questions yet).',
  })
  @ApiOkResponse({ description: 'OK', schema: arrayOf(examSummaryDtoSchema) })
  list(
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ExamSummaryDto[]> {
    res.setHeader('Cache-Control', 'no-store');
    return this.exams.listExams(user);
  }

  @Post('exams/:examId/attempts')
  @HttpCode(201)
  @ApiOperation({
    summary: 'Start the exam (or resume the running attempt)',
    description:
      'Needs the `x-csrf-token` header. 201 with a new attempt (random questions, deadline = now + durationMin); ' +
      '200 with the same attempt while it is still running (refresh / second tab). 10 starts per hour per student.',
  })
  @ApiCreatedResponse({
    description: 'New attempt',
    schema: jsonSchema(attemptDtoSchema),
  })
  @ApiOkResponse({
    description: 'Running attempt returned again',
    schema: jsonSchema(attemptDtoSchema),
  })
  @ApiNotFoundResponse(apiErrorResponse('NOT_FOUND', 'No such exam'))
  @ApiConflictResponse(
    apiErrorResponse(
      'CONFLICT',
      'Already taken / passed, exam closed, or no questions yet',
    ),
  )
  @ApiTooManyRequestsResponse(
    apiErrorResponse('RATE_LIMITED', 'Too many starts'),
  )
  async start(
    @CurrentUser() user: AuthUser,
    @Param('examId') examId: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AttemptDto> {
    await this.limit(res, 'start', user);
    const { created, attempt } = await this.exams.start(user, examId);
    res.status(created ? 201 : 200);
    res.setHeader('Cache-Control', 'no-store');
    return attempt;
  }

  @Get('attempts/:id')
  @ApiOperation({
    summary:
      'One of my attempts: questions (without answers) and server time, or the result',
    description:
      'An IN_PROGRESS attempt past its deadline (+ grace) is marked on read (status EXPIRED).',
  })
  @ApiOkResponse({ description: 'OK', schema: jsonSchema(attemptDtoSchema) })
  @ApiNotFoundResponse(apiErrorResponse('NOT_FOUND', NOT_YOURS))
  get(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AttemptDto> {
    res.setHeader('Cache-Control', 'no-store');
    return this.exams.getAttempt(user, id);
  }

  @Put('attempts/:id/answers')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Autosave answers (partial; selectedIndex null clears)',
    description:
      'Needs the `x-csrf-token` header. 409 once finished or after deadline + grace seconds. ' +
      '120 saves per minute per student.',
  })
  @ApiBody({ schema: toOpenApiInput(saveAnswersSchema) })
  @ApiOkResponse({
    description: 'Saved',
    schema: jsonSchema(saveAnswersResultSchema),
  })
  @ApiNotFoundResponse(apiErrorResponse('NOT_FOUND', NOT_YOURS))
  @ApiConflictResponse(apiErrorResponse('CONFLICT', 'Finished or time is up'))
  @ApiUnprocessableEntityResponse(
    apiErrorResponse(
      'VALIDATION_FAILED',
      'Invalid body, or a question that is not part of this attempt',
    ),
  )
  @ApiTooManyRequestsResponse(
    apiErrorResponse('RATE_LIMITED', 'Too many saves'),
  )
  async save(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SaveAnswersResultDto> {
    await this.limit(res, 'save', user);
    const input = await parseBody(saveAnswersSchema, body ?? {});
    res.setHeader('Cache-Control', 'no-store');
    return this.exams.saveAnswers(user, id, input);
  }

  @Post('attempts/:id/submit')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Submit: marked on the server; idempotent',
    description:
      'Needs the `x-csrf-token` header. Optional body with the last answers (applied only before deadline + grace). ' +
      'A finished attempt returns the same result again (never re-marked).',
  })
  @ApiBody({ schema: toOpenApiInput(saveAnswersSchema), required: false })
  @ApiOkResponse({
    description: 'Attempt with result',
    schema: jsonSchema(attemptDtoSchema),
  })
  @ApiNotFoundResponse(apiErrorResponse('NOT_FOUND', NOT_YOURS))
  @ApiUnprocessableEntityResponse(
    apiErrorResponse(
      'VALIDATION_FAILED',
      'Invalid body, or a question that is not part of this attempt',
    ),
  )
  @ApiTooManyRequestsResponse(
    apiErrorResponse('RATE_LIMITED', 'Too many submits'),
  )
  async submit(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AttemptDto> {
    await this.limit(res, 'submit', user);
    const empty =
      body === undefined ||
      body === null ||
      (typeof body === 'object' && Object.keys(body).length === 0);
    const input: SaveAnswersInput | undefined = empty
      ? undefined
      : await parseBody(saveAnswersSchema, body);
    res.setHeader('Cache-Control', 'no-store');
    return this.exams.submit(user, id, input);
  }

  @Get('results')
  @ApiOperation({
    summary: 'My exam results, newest first (finished attempts only)',
  })
  @ApiOkResponse({ description: 'OK', schema: arrayOf(resultDtoSchema) })
  results(
    @CurrentUser() user: AuthUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ResultDto[]> {
    res.setHeader('Cache-Control', 'no-store');
    return this.exams.listResults(user);
  }
}
