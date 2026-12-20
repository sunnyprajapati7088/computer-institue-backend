import { Controller, Get, Header } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { JansevaServiceDto } from '@vc/shared';
import { Public } from '../../common/decorators/public.decorator.js';
import { jansevaServiceDtoSchema } from '../../openapi/dto-schemas.js';
import { arrayOf } from '../../openapi/schemas.js';
import { PrismaService } from '../../prisma/prisma.service.js';

@ApiTags('public')
@Public()
@Controller('janseva-services')
export class JansevaController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=60')
  @ApiOperation({
    summary:
      'Active Janseva Kendra services, grouped by `group`, in display order',
  })
  @ApiOkResponse({
    description: 'OK',
    schema: arrayOf(jansevaServiceDtoSchema),
  })
  async list(): Promise<JansevaServiceDto[]> {
    const rows = await this.prisma.jansevaService.findMany({
      where: { isActive: true },
      orderBy: [{ sort: 'asc' }, { name: 'asc' }],
    });
    return rows.map((s) => ({
      slug: s.slug,
      group: s.group,
      groupName: s.groupName,
      groupNameHi: s.groupNameHi,
      name: s.name,
      description: s.description,
    }));
  }
}
