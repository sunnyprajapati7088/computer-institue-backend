import { Module } from '@nestjs/common';
import { AdminContentController } from './admin-content.controller.js';
import { AdminContentService } from './admin-content.service.js';
import { AdminInboxController } from './admin-inbox.controller.js';
import { AdminInboxService } from './admin-inbox.service.js';
import { AdminPeopleController } from './admin-people.controller.js';
import { AdminPeopleService } from './admin-people.service.js';
import { AdminUsersController } from './admin-users.controller.js';
import { AdminUsersService } from './admin-users.service.js';

/**
 * Phase 6 admin panel (/admin/*). Roles per the shared ROLE MATRIX: @StaffOrAdmin() for people and inbox,
 * @AdminOnly() for content, users, audit log and CSV exports of students and results.
 */
@Module({
  controllers: [
    AdminPeopleController,
    AdminInboxController,
    AdminContentController,
    AdminUsersController,
  ],
  providers: [
    AdminPeopleService,
    AdminInboxService,
    AdminContentService,
    AdminUsersService,
  ],
})
export class AdminModule {}
