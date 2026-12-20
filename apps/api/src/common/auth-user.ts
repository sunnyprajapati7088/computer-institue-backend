import type { Role } from '@vc/shared';

/** What SessionGuard attaches to `req.user`. */
export interface AuthUser {
  id: string;
  email: string;
  role: Role;
  sessionId: string;
}

declare module 'express-serve-static-core' {
  interface Request {
    user?: AuthUser;
  }
}
