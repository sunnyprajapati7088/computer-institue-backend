import {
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
  ApiCookieAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProduces,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import {
  adminCertificatesQuerySchema,
  adminListQuerySchema,
  adminResultsQuerySchema,
  type AdminCertificateRowDto,
  type AdminResultRowDto,
  type AdminStatsDto,
  type AdminStudentDetailDto,
  type AdminStudentRowDto,
  type OkResponse,
  type Paginated,
} from '@vc/shared';
import type { Request, Response } from 'express';
import type { AuthUser } from '../../common/auth-user.js';
import { csvDownload } from '../../common/csv/csv-response.js';
import {
  AdminOnly,
  StaffOrAdmin,
} from '../../common/decorators/admin-access.decorator.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import {
  adminCertificatePageSchema,
  adminResultPageSchema,
  adminStatsDtoSchema,
  adminStudentDetailDtoSchema,
  adminStudentPageSchema,
  okResponseSchema,
} from '../../openapi/dto-schemas.js';
import { apiErrorResponse, jsonSchema } from '../../openapi/schemas.js';
import type { ListQuery } from './admin-common.js';
import {
  AdminPeopleService,
  type CertificatesQuery,
  type ResultsQuery,
} from './admin-people.service.js';
import { CSV_NOTE, pagingQueries } from './openapi-helpers.js';

@ApiTags('admin')
@ApiCookieAuth('vc_session')
@ApiUnauthorizedResponse(
  apiErrorResponse('UNAUTHENTICATED', 'No valid session'),
)
@ApiForbiddenResponse(
  apiErrorResponse(
    'FORBIDDEN',
    'Not a staff/admin account (ADMIN_ONLY routes: not an admin), or CSRF_FAILED',
  ),
)
@ApiUnprocessableEntityResponse(
  apiErrorResponse('VALIDATION_FAILED', 'Invalid query'),
)
@StaffOrAdmin()
@Controller('admin')
export class AdminPeopleController {
  constructor(private readonly people: AdminPeopleService) {}

  @Get('stats')
  @ApiOperation({ summary: 'Dashboard counters' })
  @ApiOkResponse({ description: 'OK', schema: jsonSchema(adminStatsDtoSchema) })
  stats(@Res({ passthrough: true }) res: Response): Promise<AdminStatsDto> {
    res.setHeader('Cache-Control', 'no-store');
    return this.people.stats();
  }

  @Get('students')
  @ApiOperation({
    summary: 'Verified students, newest first',
    description: '`q` matches name, Reg No, email or mobile.',
  })
  @pagingQueries()
  @ApiOkResponse({
    description: 'OK',
    schema: jsonSchema(adminStudentPageSchema),
  })
  students(
    @Query({ schema: adminListQuerySchema }) query: ListQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Paginated<AdminStudentRowDto>> {
    res.setHeader('Cache-Control', 'no-store');
    return this.people.students(query);
  }

  @Get('students/export.csv')
  @AdminOnly()
  @ApiOperation({
    summary: 'ADMIN_ONLY. Students as CSV (same `q` filter)',
    description: `${CSV_NOTE} Columns: regNo,fullName,email,mobile,district,createdAt,admissions,locked.`,
  })
  @ApiQuery({ name: 'q', required: false, type: String })
  @ApiProduces('text/csv')
  @ApiOkResponse({ description: 'CSV file', schema: { type: 'string' } })
  async studentsCsv(
    @Query({ schema: adminListQuerySchema }) query: ListQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    return csvDownload(res, 'students', await this.people.studentsCsv(query.q));
  }

  @Get('students/:id')
  @ApiOperation({
    summary:
      'One student: profile (Aadhaar masked), admissions, results, certificates',
  })
  @ApiOkResponse({
    description: 'OK',
    schema: jsonSchema(adminStudentDetailDtoSchema),
  })
  @ApiNotFoundResponse(apiErrorResponse('NOT_FOUND', 'No such student'))
  student(
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AdminStudentDetailDto> {
    res.setHeader('Cache-Control', 'no-store');
    return this.people.student(id);
  }

  @Post('students/:id/unlock')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Clear failed logins and the lockout',
    description: 'Needs the `x-csrf-token` header. Audit "student.unlock".',
  })
  @ApiOkResponse({ description: 'OK', schema: jsonSchema(okResponseSchema) })
  @ApiNotFoundResponse(apiErrorResponse('NOT_FOUND', 'No such student'))
  async unlock(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Req() req: Request,
  ): Promise<OkResponse> {
    await this.people.unlockStudent(user, id, req.ip);
    return { ok: true };
  }

  @Get('results')
  @ApiOperation({
    summary: 'Finished exam attempts, newest first',
    description:
      '`q` matches student name, Reg No or admission no. `passed=true|false` compares with the pass mark stored with each attempt.',
  })
  @pagingQueries()
  @ApiQuery({ name: 'courseSlug', required: false, type: String })
  @ApiQuery({ name: 'status', required: false, enum: ['SUBMITTED', 'EXPIRED'] })
  @ApiQuery({ name: 'passed', required: false, enum: ['true', 'false'] })
  @ApiOkResponse({
    description: 'OK',
    schema: jsonSchema(adminResultPageSchema),
  })
  results(
    @Query({ schema: adminResultsQuerySchema }) query: ResultsQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Paginated<AdminResultRowDto>> {
    res.setHeader('Cache-Control', 'no-store');
    return this.people.results(query);
  }

  @Get('results/export.csv')
  @AdminOnly()
  @ApiOperation({
    summary: 'ADMIN_ONLY. Results as CSV (same filters as the list)',
    description: `${CSV_NOTE} Columns: admissionNo,regNo,studentName,courseSlug,courseName,score,total,percent,grade,passed,passPercent,status,submittedAt.`,
  })
  @ApiQuery({ name: 'q', required: false, type: String })
  @ApiQuery({ name: 'courseSlug', required: false, type: String })
  @ApiQuery({ name: 'status', required: false, enum: ['SUBMITTED', 'EXPIRED'] })
  @ApiQuery({ name: 'passed', required: false, enum: ['true', 'false'] })
  @ApiProduces('text/csv')
  @ApiOkResponse({ description: 'CSV file', schema: { type: 'string' } })
  async resultsCsv(
    @Query({ schema: adminResultsQuerySchema }) query: ResultsQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    return csvDownload(res, 'results', await this.people.resultsCsv(query));
  }

  @Get('certificates')
  @ApiOperation({
    summary: 'Certificates, newest result first',
    description: '`q` matches certificate no, student name or Reg No.',
  })
  @pagingQueries()
  @ApiQuery({
    name: 'status',
    required: false,
    enum: ['PENDING', 'AVAILABLE', 'REVOKED'],
  })
  @ApiOkResponse({
    description: 'OK',
    schema: jsonSchema(adminCertificatePageSchema),
  })
  certificates(
    @Query({ schema: adminCertificatesQuerySchema }) query: CertificatesQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Paginated<AdminCertificateRowDto>> {
    res.setHeader('Cache-Control', 'no-store');
    return this.people.certificates(query);
  }
}
