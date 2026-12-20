import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'vc:isPublic';
/** Route or controller does not need a session (SessionGuard still attaches the user if a valid cookie is sent). */
export const Public = () => SetMetadata(IS_PUBLIC, true);
