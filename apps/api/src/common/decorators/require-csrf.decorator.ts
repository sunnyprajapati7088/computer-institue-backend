import { SetMetadata } from '@nestjs/common';

export const REQUIRE_CSRF = 'vc:requireCsrf';
/**
 * Public form endpoints: check the double-submit CSRF token even without a session
 * (by default only requests with a session are checked). The form first calls GET /auth/csrf.
 */
export const RequireCsrf = () => SetMetadata(REQUIRE_CSRF, true);
