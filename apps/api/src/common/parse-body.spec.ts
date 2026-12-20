import { courseUpdateSchema, questionUpdateSchema } from '@vc/shared';
import { parsePatch } from './parse-body.js';

describe('parsePatch', () => {
  it('keeps only the keys that were sent (no defaults from the partial schema)', async () => {
    // questionUpdateSchema alone would add isActive: true; courseUpdateSchema adds sort, popular, isActive, syllabus.
    await expect(
      parsePatch(questionUpdateSchema, { textHi: '' }),
    ).resolves.toEqual({ textHi: undefined });
    await expect(
      parsePatch(courseUpdateSchema, { fee: '1500' }),
    ).resolves.toEqual({ fee: 1500 });
    await expect(parsePatch(courseUpdateSchema, {})).resolves.toEqual({});
  });

  it('still answers 422 for invalid values', async () => {
    await expect(
      parsePatch(courseUpdateSchema, { fee: -1 }),
    ).rejects.toMatchObject({ status: 422 });
  });
});
