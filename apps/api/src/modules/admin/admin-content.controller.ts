import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  Query,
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
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiProduces,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
  ApiUnsupportedMediaTypeResponse,
} from '@nestjs/swagger';
import {
  GALLERY_IMAGE_FIELD,
  QUESTION_CSV_COLUMNS,
  QUESTION_CSV_FIELD,
  QUESTION_CSV_LIMITS,
  UPLOAD_LIMITS,
  adminQuestionsQuerySchema,
  bankDetailsSchema,
  contactSettingsSchema,
  courseSchema,
  courseUpdateSchema,
  examSettingsSchema,
  galleryImageSchema,
  galleryImageUpdateSchema,
  jansevaServiceSchema,
  jansevaServiceUpdateSchema,
  questionSchema,
  questionUpdateSchema,
  stampTypeSchema,
  stampTypeUpdateSchema,
  type AdminCourseDto,
  type AdminExamDto,
  type AdminGalleryImageDto,
  type AdminJansevaServiceDto,
  type AdminQuestionDto,
  type AdminSettingsDto,
  type AdminStampTypeDto,
  type OkResponse,
  type Paginated,
  type QuestionImportResultDto,
} from '@vc/shared';
import type { Request, Response } from 'express';
import { z } from 'zod';
import type { AuthUser } from '../../common/auth-user.js';
import { csvDownload } from '../../common/csv/csv-response.js';
import { AdminOnly } from '../../common/decorators/admin-access.decorator.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ApiException } from '../../common/errors/api-exception.js';
import { parseBody, parsePatch } from '../../common/parse-body.js';
import {
  adminCourseDtoSchema,
  adminExamDtoSchema,
  adminGalleryImageDtoSchema,
  adminJansevaServiceDtoSchema,
  adminQuestionDtoSchema,
  adminQuestionPageSchema,
  adminSettingsDtoSchema,
  adminStampTypeDtoSchema,
  okResponseSchema,
  questionImportResultSchema,
} from '../../openapi/dto-schemas.js';
import {
  apiErrorResponse,
  arrayOf,
  jsonSchema,
  toOpenApiInput,
} from '../../openapi/schemas.js';
import type { UploadedFileLike } from '../files/files.service.js';
import {
  AdminContentService,
  type QuestionsQuery,
} from './admin-content.service.js';
import { ADMIN_MESSAGES } from './admin-rules.js';
import { CSV_NOTE, WRITE_NOTE, pagingQueries } from './openapi-helpers.js';
import { QUESTION_CSV_MESSAGES } from './question-csv.js';

type Out<S extends z.ZodType> = z.output<S>;

/** ?dryRun=1|true|0|false (default false). */
const importQuerySchema = z.object({
  dryRun: z
    .enum(['1', '0', 'true', 'false'])
    .optional()
    .transform((v) => v === '1' || v === 'true'),
});

const multipart = (
  fieldName: string,
  description: string,
  base?: unknown,
): Record<string, unknown> => {
  const b = (base ?? { type: 'object', properties: {} }) as {
    properties?: Record<string, unknown>;
    required?: string[];
  };
  return {
    ...b,
    type: 'object',
    properties: {
      ...b.properties,
      [fieldName]: { type: 'string', format: 'binary', description },
    },
    required: [...(b.required ?? []), fieldName],
  };
};

const IMAGE_LIMITS = {
  fileSize: UPLOAD_LIMITS.maxBytes,
  files: 1,
  fields: 10,
  fieldSize: 8 * 1024,
  parts: 15,
};
const CSV_LIMITS = {
  fileSize: QUESTION_CSV_LIMITS.maxBytes,
  files: 1,
  fields: 5,
  fieldSize: 1024,
  parts: 6,
};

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
export class AdminContentController {
  constructor(private readonly content: AdminContentService) {}

  // ---------- courses ----------

  @Get('courses')
  @ApiOperation({
    summary: 'ADMIN_ONLY. All courses (inactive too), by sort then name',
  })
  @ApiOkResponse({ description: 'OK', schema: arrayOf(adminCourseDtoSchema) })
  courses(
    @Res({ passthrough: true }) res: Response,
  ): Promise<AdminCourseDto[]> {
    res.setHeader('Cache-Control', 'no-store');
    return this.content.courses();
  }

  @Post('courses')
  @HttpCode(201)
  @ApiOperation({
    summary: 'ADMIN_ONLY. Create a course and its exam (EXAM_RULES defaults)',
    description: `${WRITE_NOTE} Duplicate slug → 409.`,
  })
  @ApiBody({ schema: toOpenApiInput(courseSchema) })
  @ApiCreatedResponse({
    description: 'Created',
    schema: jsonSchema(adminCourseDtoSchema),
  })
  @ApiConflictResponse(
    apiErrorResponse('CONFLICT', ADMIN_MESSAGES.courseSlugTaken),
  )
  createCourse(
    @CurrentUser() user: AuthUser,
    @Body({ schema: courseSchema }) body: Out<typeof courseSchema>,
    @Req() req: Request,
  ): Promise<AdminCourseDto> {
    return this.content.createCourse(user, body, req.ip);
  }

  @Patch('courses/:slug')
  @ApiOperation({
    summary:
      'ADMIN_ONLY. Edit a course (slug cannot change; isActive=false hides it)',
    description: `${WRITE_NOTE} Only the fields sent are changed.`,
  })
  @ApiBody({ schema: toOpenApiInput(courseUpdateSchema) })
  @ApiOkResponse({
    description: 'OK',
    schema: jsonSchema(adminCourseDtoSchema),
  })
  @ApiNotFoundResponse(apiErrorResponse('NOT_FOUND', 'No such course'))
  async updateCourse(
    @CurrentUser() user: AuthUser,
    @Param('slug') slug: string,
    @Body() body: unknown,
    @Req() req: Request,
  ): Promise<AdminCourseDto> {
    const input = await parsePatch(courseUpdateSchema, body);
    return this.content.updateCourse(user, slug, input, req.ip);
  }

  // ---------- exams & questions ----------

  @Get('exams')
  @ApiOperation({
    summary: 'ADMIN_ONLY. Exam settings, one per course, with question counts',
  })
  @ApiOkResponse({ description: 'OK', schema: arrayOf(adminExamDtoSchema) })
  exams(@Res({ passthrough: true }) res: Response): Promise<AdminExamDto[]> {
    res.setHeader('Cache-Control', 'no-store');
    return this.content.exams();
  }

  @Patch('exams/:id')
  @ApiOperation({
    summary: 'ADMIN_ONLY. Exam settings (affect new attempts only)',
    description: WRITE_NOTE,
  })
  @ApiBody({ schema: toOpenApiInput(examSettingsSchema) })
  @ApiOkResponse({ description: 'OK', schema: jsonSchema(adminExamDtoSchema) })
  @ApiNotFoundResponse(apiErrorResponse('NOT_FOUND', 'No such exam'))
  updateExam(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body({ schema: examSettingsSchema }) body: Out<typeof examSettingsSchema>,
    @Req() req: Request,
  ): Promise<AdminExamDto> {
    return this.content.updateExam(user, id, body, req.ip);
  }

  @Get('exams/:id/questions/export.csv')
  @ApiOperation({
    summary: 'ADMIN_ONLY. Question bank as CSV (round-trips with import)',
    description: `${CSV_NOTE} Columns: ${QUESTION_CSV_COLUMNS.join(',')} (correct = A-D). File name: questions-<course slug>-<date>.csv.`,
  })
  @ApiProduces('text/csv')
  @ApiOkResponse({ description: 'CSV file', schema: { type: 'string' } })
  @ApiNotFoundResponse(apiErrorResponse('NOT_FOUND', 'No such exam'))
  async exportQuestions(
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    const { slug, rows } = await this.content.exportQuestions(id);
    return csvDownload(res, `questions-${slug}`, rows);
  }

  @Get('exams/:id/questions')
  @ApiOperation({
    summary: 'ADMIN_ONLY. Questions of an exam (with the answer key)',
  })
  @pagingQueries()
  @ApiQuery({ name: 'active', required: false, enum: ['true', 'false'] })
  @ApiOkResponse({
    description: 'OK',
    schema: jsonSchema(adminQuestionPageSchema),
  })
  @ApiNotFoundResponse(apiErrorResponse('NOT_FOUND', 'No such exam'))
  questions(
    @Param('id') id: string,
    @Query({ schema: adminQuestionsQuerySchema }) query: QuestionsQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Paginated<AdminQuestionDto>> {
    res.setHeader('Cache-Control', 'no-store');
    return this.content.questions(id, query);
  }

  @Post('exams/:id/questions')
  @HttpCode(201)
  @ApiOperation({
    summary: 'ADMIN_ONLY. Add a question',
    description: WRITE_NOTE,
  })
  @ApiBody({ schema: toOpenApiInput(questionSchema) })
  @ApiCreatedResponse({
    description: 'Created',
    schema: jsonSchema(adminQuestionDtoSchema),
  })
  @ApiNotFoundResponse(apiErrorResponse('NOT_FOUND', 'No such exam'))
  createQuestion(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body({ schema: questionSchema }) body: Out<typeof questionSchema>,
    @Req() req: Request,
  ): Promise<AdminQuestionDto> {
    return this.content.createQuestion(user, id, body, req.ip);
  }

  @Post('exams/:id/questions/import')
  @UseInterceptors(FileInterceptor(QUESTION_CSV_FIELD, { limits: CSV_LIMITS }))
  @ApiOperation({
    summary: 'ADMIN_ONLY. Import questions from CSV (dryRun=1 to preview)',
    description:
      `${WRITE_NOTE} multipart/form-data, field "${QUESTION_CSV_FIELD}". Columns ${QUESTION_CSV_COLUMNS.join(',')} ` +
      `(header row required, any order; UTF-8, BOM allowed; correct = A-D; at most ${QUESTION_CSV_LIMITS.maxRows} rows ` +
      `and ${QUESTION_CSV_LIMITS.maxBytes} bytes). Every row is validated first: any error → 422 with fields ` +
      '{ "row N": "column: message" } (row 1 = header; at most 50) and nothing saved. Rows whose text already exists in ' +
      'the exam or repeats in the file are skipped. dryRun → 200, nothing saved; otherwise 201, all rows in one transaction.',
  })
  @ApiConsumes('multipart/form-data')
  @ApiQuery({
    name: 'dryRun',
    required: false,
    enum: ['1', '0', 'true', 'false'],
  })
  @ApiBody({
    schema: multipart(QUESTION_CSV_FIELD, 'CSV file (text/csv, UTF-8)'),
  })
  @ApiOkResponse({
    description: 'Dry run',
    schema: jsonSchema(questionImportResultSchema),
  })
  @ApiCreatedResponse({
    description: 'Imported',
    schema: jsonSchema(questionImportResultSchema),
  })
  @ApiNotFoundResponse(apiErrorResponse('NOT_FOUND', 'No such exam'))
  @ApiPayloadTooLargeResponse(
    apiErrorResponse('PAYLOAD_TOO_LARGE', 'File too large'),
  )
  @ApiUnsupportedMediaTypeResponse(
    apiErrorResponse('UNSUPPORTED_MEDIA', 'Not a UTF-8 text file'),
  )
  async importQuestions(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Query({ schema: importQuerySchema }) query: Out<typeof importQuerySchema>,
    @UploadedFile() file: UploadedFileLike | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<QuestionImportResultDto> {
    if (!file?.size)
      throw new ApiException(
        'VALIDATION_FAILED',
        QUESTION_CSV_MESSAGES.noFile,
        {
          [QUESTION_CSV_FIELD]: QUESTION_CSV_MESSAGES.noFile,
        },
      );
    const result = await this.content.importQuestions(
      user,
      id,
      file,
      query.dryRun,
      req.ip,
    );
    res.status(query.dryRun ? 200 : 201);
    return result;
  }

  @Patch('questions/:id')
  @ApiOperation({
    summary: 'ADMIN_ONLY. Edit a question or switch it on/off',
    description: `${WRITE_NOTE} Only the fields sent are changed. Attempts already marked are not re-marked.`,
  })
  @ApiBody({ schema: toOpenApiInput(questionUpdateSchema) })
  @ApiOkResponse({
    description: 'OK',
    schema: jsonSchema(adminQuestionDtoSchema),
  })
  @ApiNotFoundResponse(apiErrorResponse('NOT_FOUND', 'No such question'))
  async updateQuestion(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ): Promise<AdminQuestionDto> {
    const input = await parsePatch(questionUpdateSchema, body);
    return this.content.updateQuestion(user, id, input, req.ip);
  }

  @Delete('questions/:id')
  @ApiOperation({
    summary: 'ADMIN_ONLY. Delete a question that was never used in an attempt',
    description: `${WRITE_NOTE} Used → 409 "${ADMIN_MESSAGES.questionUsed}"`,
  })
  @ApiOkResponse({ description: 'OK', schema: jsonSchema(okResponseSchema) })
  @ApiNotFoundResponse(apiErrorResponse('NOT_FOUND', 'No such question'))
  @ApiConflictResponse(
    apiErrorResponse('CONFLICT', ADMIN_MESSAGES.questionUsed),
  )
  async deleteQuestion(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() req: Request,
  ): Promise<OkResponse> {
    await this.content.deleteQuestion(user, id, req.ip);
    return { ok: true };
  }

  // ---------- Janseva services ----------

  @Get('janseva-services')
  @ApiOperation({ summary: 'ADMIN_ONLY. All Janseva services (inactive too)' })
  @ApiOkResponse({
    description: 'OK',
    schema: arrayOf(adminJansevaServiceDtoSchema),
  })
  services(
    @Res({ passthrough: true }) res: Response,
  ): Promise<AdminJansevaServiceDto[]> {
    res.setHeader('Cache-Control', 'no-store');
    return this.content.services();
  }

  @Post('janseva-services')
  @HttpCode(201)
  @ApiOperation({
    summary: 'ADMIN_ONLY. Add a Janseva service',
    description: `${WRITE_NOTE} Duplicate slug → 409.`,
  })
  @ApiBody({ schema: toOpenApiInput(jansevaServiceSchema) })
  @ApiCreatedResponse({
    description: 'Created',
    schema: jsonSchema(adminJansevaServiceDtoSchema),
  })
  @ApiConflictResponse(
    apiErrorResponse('CONFLICT', ADMIN_MESSAGES.serviceSlugTaken),
  )
  createService(
    @CurrentUser() user: AuthUser,
    @Body({ schema: jansevaServiceSchema })
    body: Out<typeof jansevaServiceSchema>,
    @Req() req: Request,
  ): Promise<AdminJansevaServiceDto> {
    return this.content.createService(user, body, req.ip);
  }

  @Patch('janseva-services/:id')
  @ApiOperation({
    summary: 'ADMIN_ONLY. Edit a Janseva service',
    description: `${WRITE_NOTE} Only the fields sent are changed.`,
  })
  @ApiBody({ schema: toOpenApiInput(jansevaServiceUpdateSchema) })
  @ApiOkResponse({
    description: 'OK',
    schema: jsonSchema(adminJansevaServiceDtoSchema),
  })
  @ApiNotFoundResponse(apiErrorResponse('NOT_FOUND', 'No such service'))
  async updateService(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ): Promise<AdminJansevaServiceDto> {
    const input = await parsePatch(jansevaServiceUpdateSchema, body);
    return this.content.updateService(user, id, input, req.ip);
  }

  // ---------- stamp types ----------

  @Get('stamp-types')
  @ApiOperation({ summary: 'ADMIN_ONLY. All stamp types (inactive too)' })
  @ApiOkResponse({
    description: 'OK',
    schema: arrayOf(adminStampTypeDtoSchema),
  })
  stampTypes(
    @Res({ passthrough: true }) res: Response,
  ): Promise<AdminStampTypeDto[]> {
    res.setHeader('Cache-Control', 'no-store');
    return this.content.stampTypes();
  }

  @Post('stamp-types')
  @HttpCode(201)
  @ApiOperation({
    summary: 'ADMIN_ONLY. Add a stamp type',
    description: `${WRITE_NOTE} Duplicate name → 409.`,
  })
  @ApiBody({ schema: toOpenApiInput(stampTypeSchema) })
  @ApiCreatedResponse({
    description: 'Created',
    schema: jsonSchema(adminStampTypeDtoSchema),
  })
  @ApiConflictResponse(
    apiErrorResponse('CONFLICT', ADMIN_MESSAGES.stampNameTaken),
  )
  createStampType(
    @CurrentUser() user: AuthUser,
    @Body({ schema: stampTypeSchema }) body: Out<typeof stampTypeSchema>,
    @Req() req: Request,
  ): Promise<AdminStampTypeDto> {
    return this.content.createStampType(user, body, req.ip);
  }

  @Patch('stamp-types/:id')
  @ApiOperation({
    summary: 'ADMIN_ONLY. Edit a stamp type',
    description: `${WRITE_NOTE} Only the fields sent are changed. Duplicate name → 409.`,
  })
  @ApiBody({ schema: toOpenApiInput(stampTypeUpdateSchema) })
  @ApiOkResponse({
    description: 'OK',
    schema: jsonSchema(adminStampTypeDtoSchema),
  })
  @ApiNotFoundResponse(apiErrorResponse('NOT_FOUND', 'No such stamp type'))
  @ApiConflictResponse(
    apiErrorResponse('CONFLICT', ADMIN_MESSAGES.stampNameTaken),
  )
  async updateStampType(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ): Promise<AdminStampTypeDto> {
    const input = await parsePatch(stampTypeUpdateSchema, body);
    return this.content.updateStampType(user, id, input, req.ip);
  }

  // ---------- gallery ----------

  @Get('gallery')
  @ApiOperation({ summary: 'ADMIN_ONLY. Gallery images by sort' })
  @ApiOkResponse({
    description: 'OK',
    schema: arrayOf(adminGalleryImageDtoSchema),
  })
  gallery(
    @Res({ passthrough: true }) res: Response,
  ): Promise<AdminGalleryImageDto[]> {
    res.setHeader('Cache-Control', 'no-store');
    return this.content.gallery();
  }

  @Post('gallery')
  @HttpCode(201)
  @UseInterceptors(
    FileInterceptor(GALLERY_IMAGE_FIELD, { limits: IMAGE_LIMITS }),
  )
  @ApiOperation({
    summary: 'ADMIN_ONLY. Upload a gallery image',
    description: `${WRITE_NOTE} multipart/form-data: "${GALLERY_IMAGE_FIELD}" (JPEG/PNG/WebP ≤ 2 MB, checked by its bytes) + caption, captionHi, sort.`,
  })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: multipart(
      GALLERY_IMAGE_FIELD,
      'JPEG/PNG/WebP, at most 2 MB (checked by content)',
      toOpenApiInput(galleryImageSchema),
    ),
  })
  @ApiCreatedResponse({
    description: 'Created',
    schema: jsonSchema(adminGalleryImageDtoSchema),
  })
  @ApiPayloadTooLargeResponse(
    apiErrorResponse('PAYLOAD_TOO_LARGE', 'Image larger than 2 MB'),
  )
  @ApiUnsupportedMediaTypeResponse(
    apiErrorResponse('UNSUPPORTED_MEDIA', 'Not a real JPEG, PNG or WebP'),
  )
  async addImage(
    @CurrentUser() user: AuthUser,
    @Body() body: unknown,
    @UploadedFile() file: UploadedFileLike | undefined,
    @Req() req: Request,
  ): Promise<AdminGalleryImageDto> {
    const input = await parseBody(galleryImageSchema, body);
    if (!file?.size) {
      const message = 'Please choose an image';
      throw new ApiException('VALIDATION_FAILED', message, {
        [GALLERY_IMAGE_FIELD]: message,
      });
    }
    return this.content.addImage(user, input, file, req.ip);
  }

  @Patch('gallery/:id')
  @ApiOperation({
    summary: 'ADMIN_ONLY. Edit caption / sort',
    description: `${WRITE_NOTE} Only the fields sent are changed.`,
  })
  @ApiBody({ schema: toOpenApiInput(galleryImageUpdateSchema) })
  @ApiOkResponse({
    description: 'OK',
    schema: jsonSchema(adminGalleryImageDtoSchema),
  })
  @ApiNotFoundResponse(apiErrorResponse('NOT_FOUND', 'No such image'))
  async updateImage(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body() body: unknown,
    @Req() req: Request,
  ): Promise<AdminGalleryImageDto> {
    const input = await parsePatch(galleryImageUpdateSchema, body);
    return this.content.updateImage(user, id, input, req.ip);
  }

  @Delete('gallery/:id')
  @ApiOperation({
    summary: 'ADMIN_ONLY. Delete an image and its stored file (permanent)',
    description: WRITE_NOTE,
  })
  @ApiOkResponse({ description: 'OK', schema: jsonSchema(okResponseSchema) })
  @ApiNotFoundResponse(apiErrorResponse('NOT_FOUND', 'No such image'))
  async deleteImage(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() req: Request,
  ): Promise<OkResponse> {
    await this.content.deleteImage(user, id, req.ip);
    return { ok: true };
  }

  // ---------- settings ----------

  @Get('settings')
  @ApiOperation({ summary: 'ADMIN_ONLY. Bank details and contact settings' })
  @ApiOkResponse({
    description: 'OK',
    schema: jsonSchema(adminSettingsDtoSchema),
  })
  settings(
    @Res({ passthrough: true }) res: Response,
  ): Promise<AdminSettingsDto> {
    res.setHeader('Cache-Control', 'no-store');
    return this.content.settings();
  }

  @Put('settings/bank')
  @ApiOperation({
    summary: 'ADMIN_ONLY. Set the bank details printed on the admission form',
    description: WRITE_NOTE,
  })
  @ApiBody({ schema: toOpenApiInput(bankDetailsSchema) })
  @ApiOkResponse({
    description: 'OK',
    schema: jsonSchema(adminSettingsDtoSchema),
  })
  putBank(
    @CurrentUser() user: AuthUser,
    @Body({ schema: bankDetailsSchema }) body: Out<typeof bankDetailsSchema>,
    @Req() req: Request,
  ): Promise<AdminSettingsDto> {
    return this.content.putBank(user, body, req.ip);
  }

  @Delete('settings/bank')
  @ApiOperation({
    summary: 'ADMIN_ONLY. Remove the bank details',
    description: WRITE_NOTE,
  })
  @ApiOkResponse({
    description: 'OK',
    schema: jsonSchema(adminSettingsDtoSchema),
  })
  deleteBank(
    @CurrentUser() user: AuthUser,
    @Req() req: Request,
  ): Promise<AdminSettingsDto> {
    return this.content.deleteBank(user, req.ip);
  }

  @Put('settings/contact')
  @ApiOperation({
    summary:
      'ADMIN_ONLY. Phones, WhatsApp, address and hours (shown by GET /settings/public)',
    description: `${WRITE_NOTE} Stored as the public keys phones, whatsapp (with the 91 country code), address (+ address.full) and hours.`,
  })
  @ApiBody({ schema: toOpenApiInput(contactSettingsSchema) })
  @ApiOkResponse({
    description: 'OK',
    schema: jsonSchema(adminSettingsDtoSchema),
  })
  putContact(
    @CurrentUser() user: AuthUser,
    @Body({ schema: contactSettingsSchema })
    body: Out<typeof contactSettingsSchema>,
    @Req() req: Request,
  ): Promise<AdminSettingsDto> {
    return this.content.putContact(user, body, req.ip);
  }
}
