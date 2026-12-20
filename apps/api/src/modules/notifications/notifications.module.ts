import { Global, Module } from '@nestjs/common';
import { MeNotificationsController } from './me-notifications.controller.js';
import { NotificationsService } from './notifications.service.js';

/** Student notifications: NotificationsService creates rows; GET /me/notifications and POST /me/notifications/read. */
@Global()
@Module({
  controllers: [MeNotificationsController],
  providers: [NotificationsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
