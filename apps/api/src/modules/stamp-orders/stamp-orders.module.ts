import { Module } from '@nestjs/common';
import { StampOrdersController } from './stamp-orders.controller.js';
import { StampOrdersService } from './stamp-orders.service.js';

/** Public stamp order form (multipart, optional private reference image). Admin list in Phase 6. */
@Module({
  controllers: [StampOrdersController],
  providers: [StampOrdersService],
})
export class StampOrdersModule {}
