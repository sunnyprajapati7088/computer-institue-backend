import { COURSES } from '@vc/shared';
import { STARTER_QUESTIONS } from '../../../prisma/seed-data/questions.js';

describe('starter question bank (prisma/seed-data/questions.ts)', () => {
  it('has a bank for every seeded course and nothing else', () => {
    expect(Object.keys(STARTER_QUESTIONS).sort()).toEqual(
      COURSES.map((c) => c.slug).sort(),
    );
  });

  describe.each(COURSES.map((c) => c.slug))('%s', (slug) => {
    const questions = STARTER_QUESTIONS[slug]!;

    it('has 25 questions', () => {
      expect(questions).toHaveLength(25);
    });

    it('every question has text, 4 distinct non-empty options and correctIndex 0-3', () => {
      for (const q of questions) {
        expect(q.text.trim().length).toBeGreaterThan(5);
        expect(q.text.length).toBeLessThanOrEqual(1000);
        expect(q.options).toHaveLength(4);
        for (const o of q.options) expect(o.trim()).not.toBe('');
        expect(new Set(q.options.map((o) => o.trim().toLowerCase())).size).toBe(
          4,
        );
        expect([0, 1, 2, 3]).toContain(q.correctIndex);
      }
    });

    it('has no duplicate question text', () => {
      const texts = questions.map((q) => q.text.trim().toLowerCase());
      expect(new Set(texts).size).toBe(texts.length);
    });
  });

  it('spreads the correct answers over all four positions', () => {
    const counts = [0, 0, 0, 0];
    for (const qs of Object.values(STARTER_QUESTIONS))
      for (const q of qs) counts[q.correctIndex]!++;
    for (const c of counts) expect(c).toBeGreaterThan(40);
  });
});
