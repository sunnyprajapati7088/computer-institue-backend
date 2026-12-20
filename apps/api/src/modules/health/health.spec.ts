import { describe, expect, it } from 'vitest';
import { isLocalDatabase } from './health.controller.js';

describe('isLocalDatabase', () => {
  it('is true only for databases on this machine', () => {
    expect(
      isLocalDatabase('postgresql://postgres:postgres@localhost:5433/db'),
    ).toBe(true);
    expect(isLocalDatabase('postgresql://u:p@127.0.0.1/db')).toBe(true);
    expect(isLocalDatabase('postgresql://u:p@[::1]:5432/db')).toBe(true);
    expect(
      isLocalDatabase(
        'postgresql://u:p@ep-x-pooler.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require',
      ),
    ).toBe(false);
    expect(isLocalDatabase('postgresql://u:p@localhost.evil.test/db')).toBe(
      false,
    );
    expect(isLocalDatabase('not a url')).toBe(false);
  });
});
