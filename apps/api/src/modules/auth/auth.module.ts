import { Global, Module } from '@nestjs/common';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { CsrfGuard } from './csrf.guard.js';
import { CsrfService } from './csrf.service.js';
import { OtpService } from './otp.service.js';
import { PasswordService } from './password.service.js';
import { RolesGuard } from './roles.guard.js';
import { SessionGuard } from './session.guard.js';
import { SessionService } from './session.service.js';

@Global()
@Module({
  controllers: [AuthController],
  providers: [
    AuthService,
    PasswordService,
    SessionService,
    CsrfService,
    OtpService,
    SessionGuard,
    CsrfGuard,
    RolesGuard,
  ],
  exports: [
    AuthService,
    OtpService,
    PasswordService,
    SessionService,
    CsrfService,
    SessionGuard,
    CsrfGuard,
    RolesGuard,
  ],
})
export class AuthModule {}
