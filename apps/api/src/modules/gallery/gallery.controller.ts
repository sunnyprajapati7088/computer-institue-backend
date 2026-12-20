import { Controller, Get, Header } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { GalleryImageDto } from '@vc/shared';
import { Public } from '../../common/decorators/public.decorator.js';
import { galleryImageDtoSchema } from '../../openapi/dto-schemas.js';
import { arrayOf } from '../../openapi/schemas.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { FilesService } from '../files/files.service.js';

@ApiTags('public')
@Public()
@Controller('gallery')
export class GalleryController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
  ) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=60')
  @ApiOperation({
    summary: 'Gallery images (public CDN URLs), in display order',
  })
  @ApiOkResponse({ description: 'OK', schema: arrayOf(galleryImageDtoSchema) })
  async list(): Promise<GalleryImageDto[]> {
    const rows = await this.prisma.galleryImage.findMany({
      orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map((g) => ({
      id: g.id,
      url: this.files.publicUrl(g.imageKey),
      caption: g.caption,
      ...(g.captionHi ? { captionHi: g.captionHi } : {}),
    }));
  }
}
