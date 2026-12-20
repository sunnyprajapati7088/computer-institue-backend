import { Controller, Get, Header, Param } from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { CourseDto } from '@vc/shared';
import { z } from 'zod';
import { Public } from '../../common/decorators/public.decorator.js';
import { courseDtoSchema } from '../../openapi/dto-schemas.js';
import {
  apiErrorResponse,
  arrayOf,
  jsonSchema,
} from '../../openapi/schemas.js';
import { CoursesService } from './courses.service.js';

const slugParam = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9-]{1,80}$/, 'Invalid course slug');

@ApiTags('public')
@Public()
@Controller('courses')
export class CoursesController {
  constructor(private readonly courses: CoursesService) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=60')
  @ApiOperation({ summary: 'Active courses, in display order' })
  @ApiOkResponse({ description: 'OK', schema: arrayOf(courseDtoSchema) })
  list(): Promise<CourseDto[]> {
    return this.courses.list();
  }

  @Get(':slug')
  @Header('Cache-Control', 'public, max-age=60')
  @ApiOperation({ summary: 'One active course by slug' })
  @ApiOkResponse({ description: 'OK', schema: jsonSchema(courseDtoSchema) })
  @ApiNotFoundResponse(
    apiErrorResponse('NOT_FOUND', 'No active course with this slug'),
  )
  @ApiUnprocessableEntityResponse(
    apiErrorResponse('VALIDATION_FAILED', 'Malformed slug'),
  )
  detail(
    @Param('slug', { schema: slugParam }) slug: string,
  ): Promise<CourseDto> {
    return this.courses.bySlug(slug);
  }
}
