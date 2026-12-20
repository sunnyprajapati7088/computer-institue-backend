import { Injectable } from '@nestjs/common';
import type { CourseDto } from '@vc/shared';
import { ApiException } from '../../common/errors/api-exception.js';
import type { Course } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';

export function toCourseDto(c: Course): CourseDto {
  return {
    slug: c.slug,
    name: c.name,
    nameHi: c.nameHi,
    category: c.category,
    durationMonths: c.durationMonths,
    fee: c.fee,
    popular: c.popular,
    description: c.description,
    syllabus: Array.isArray(c.syllabus)
      ? c.syllabus.filter((s): s is string => typeof s === 'string')
      : [],
  };
}

@Injectable()
export class CoursesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(): Promise<CourseDto[]> {
    const rows = await this.prisma.course.findMany({
      where: { isActive: true },
      orderBy: [{ sort: 'asc' }, { name: 'asc' }],
    });
    return rows.map(toCourseDto);
  }

  async bySlug(slug: string): Promise<CourseDto> {
    const row = await this.prisma.course.findFirst({
      where: { slug, isActive: true },
    });
    if (!row) throw new ApiException('NOT_FOUND', 'Course not found.');
    return toCourseDto(row);
  }
}
