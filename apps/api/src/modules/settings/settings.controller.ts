import { Controller, Get, Header } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { PublicSettingsDto } from '@vc/shared';
import { Public } from '../../common/decorators/public.decorator.js';
import { publicSettingsSchema } from '../../openapi/dto-schemas.js';
import { jsonSchema } from '../../openapi/schemas.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { PUBLIC_SETTING_KEYS, toPublicSettings } from './public-settings.js';

@ApiTags('public')
@Public()
@Controller('settings')
export class SettingsController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('public')
  @Header('Cache-Control', 'public, max-age=60')
  @ApiOperation({
    summary: 'Display-safe site settings (phones, WhatsApp, address, hours)',
    description:
      'Flat string map: arrays are joined with ", ", objects become dotted keys, e.g. `address.full`, `hours.short`.',
  })
  @ApiOkResponse({
    description: 'OK',
    schema: jsonSchema(publicSettingsSchema),
  })
  async publicSettings(): Promise<PublicSettingsDto> {
    const rows = await this.prisma.setting.findMany({
      where: { key: { in: [...PUBLIC_SETTING_KEYS] } },
      orderBy: { key: 'asc' },
    });
    return toPublicSettings(rows);
  }
}
