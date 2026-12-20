import { Controller, Get, Header } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { StampTypeDto } from '@vc/shared';
import { Public } from '../../common/decorators/public.decorator.js';
import { stampTypeDtoSchema } from '../../openapi/dto-schemas.js';
import { arrayOf } from '../../openapi/schemas.js';
import { PrismaService } from '../../prisma/prisma.service.js';

@ApiTags('public')
@Public()
@Controller('stamp-types')
export class StampTypesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=60')
  @ApiOperation({
    summary: 'Active rubber-stamp types with size and price, in display order',
  })
  @ApiOkResponse({ description: 'OK', schema: arrayOf(stampTypeDtoSchema) })
  async list(): Promise<StampTypeDto[]> {
    const rows = await this.prisma.stampType.findMany({
      where: { isActive: true },
      orderBy: [{ sort: 'asc' }, { name: 'asc' }],
    });
    return rows.map((t) => ({
      id: t.id,
      name: t.name,
      size: t.size,
      price: t.price,
      description: t.description,
    }));
  }
}
