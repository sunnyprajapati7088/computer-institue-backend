import { randomInt } from 'node:crypto';
import { EXAM_RULES, gradeFor } from '@vc/shared';
import {
  countCorrect,
  deadlineFor,
  drawRandom,
  gradeAttempt,
  isPastGrace,
} from './grading.js';

describe('gradeAttempt (uses gradeFor from @vc/shared)', () => {
  it.each([
    [20, 20, 100, 'A+', true],
    [18, 20, 90, 'A+', true],
    [15, 20, 75, 'A', true],
    [12, 20, 60, 'B', true],
    [8, 20, 40, 'C', true],
    [7, 20, 35, 'F', false],
    [0, 20, 0, 'F', false],
    [1, 3, 33.33, 'F', false],
  ])('%i/%i → %f%% %s', (score, total, percent, grade, passed) => {
    expect(gradeAttempt(score, total)).toEqual({
      score,
      total,
      percent,
      grade,
      passed,
    });
  });

  it('passes exactly at EXAM_RULES.passPercent (40%)', () => {
    expect(EXAM_RULES.passPercent).toBe(40);
    expect(gradeAttempt(2, 5).passed).toBe(true);
  });

  it('respects a stricter exam pass mark', () => {
    expect(gradeAttempt(10, 20, 60)).toMatchObject({
      passed: false,
      grade: 'F',
    });
  });

  it('rejects impossible scores', () => {
    expect(() => gradeAttempt(21, 20)).toThrow(RangeError);
    expect(() => gradeAttempt(1, 0)).toThrow(RangeError);
    expect(() => gradeAttempt(-1, 10)).toThrow(RangeError);
  });
});

describe('grade bands (GRADE_BANDS via gradeFor)', () => {
  it.each([
    [100, 'A+'],
    [90, 'A+'],
    [89.99, 'A'],
    [75, 'A'],
    [74.99, 'B'],
    [60, 'B'],
    [59.99, 'C'],
    [40, 'C'],
    [39.99, 'F'],
    [0, 'F'],
  ])('%f%% → %s', (percent, grade) => {
    expect(gradeFor(percent)).toBe(grade);
  });
});

describe('countCorrect', () => {
  it('counts matches; unanswered (null) is wrong', () => {
    expect(
      countCorrect([
        { selectedIndex: 1, correctIndex: 1 },
        { selectedIndex: 0, correctIndex: 1 },
        { selectedIndex: null, correctIndex: 0 },
        { selectedIndex: 3, correctIndex: 3 },
      ]),
    ).toBe(2);
    expect(countCorrect([])).toBe(0);
  });
});

describe('drawRandom (question selection)', () => {
  const ids = Array.from({ length: 30 }, (_, i) => `q${i}`);

  it('draws the requested number of distinct items from the pool', () => {
    const drawn = drawRandom(ids, 20, (max) => randomInt(max));
    expect(drawn).toHaveLength(20);
    expect(new Set(drawn).size).toBe(20);
    for (const d of drawn) expect(ids).toContain(d);
  });

  it('returns all items (shuffled) when fewer exist than requested', () => {
    const drawn = drawRandom(ids.slice(0, 5), 20, (max) => randomInt(max));
    expect([...drawn].sort()).toEqual(ids.slice(0, 5).sort());
  });

  it('does not mutate the input and handles 0', () => {
    const copy = [...ids];
    drawRandom(ids, 10, () => 0);
    expect(ids).toEqual(copy);
    expect(drawRandom(ids, 0, () => 0)).toEqual([]);
  });

  it('uses the RNG for every pick (partial Fisher-Yates)', () => {
    // i=0 swaps with the last (c,b,a); i=1 swaps b and a (c,a,b); i=2 stays.
    expect(drawRandom(['a', 'b', 'c'], 3, (max) => max - 1)).toEqual([
      'c',
      'a',
      'b',
    ]);
    expect(drawRandom(['a', 'b', 'c'], 3, () => 0)).toEqual(['a', 'b', 'c']);
  });

  it('is roughly uniform with crypto randomness', () => {
    const hits = new Map<string, number>();
    for (let i = 0; i < 4000; i++)
      for (const d of drawRandom(ids.slice(0, 10), 1, (m) => randomInt(m)))
        hits.set(d, (hits.get(d) ?? 0) + 1);
    for (const id of ids.slice(0, 10)) {
      expect(hits.get(id)).toBeGreaterThan(250);
      expect(hits.get(id)).toBeLessThan(550);
    }
  });
});

describe('deadline and expiry', () => {
  const start = new Date('2026-12-18T10:00:00.000Z');

  it('deadline = startedAt + durationMin', () => {
    expect(deadlineFor(start, 15).toISOString()).toBe(
      '2026-12-18T10:15:00.000Z',
    );
  });

  it('answers are accepted until deadline + EXAM_RULES.graceSeconds', () => {
    const deadline = deadlineFor(start, 15);
    const at = (s: number) => new Date(deadline.getTime() + s * 1000);
    expect(isPastGrace(deadline, at(-60))).toBe(false);
    expect(isPastGrace(deadline, at(EXAM_RULES.graceSeconds))).toBe(false);
    expect(isPastGrace(deadline, at(EXAM_RULES.graceSeconds + 1))).toBe(true);
    expect(isPastGrace(deadline, at(1), 0)).toBe(true);
  });
});
