import { test } from "node:test";
import assert from "node:assert/strict";
import {
  courseUpdateSchema,
  galleryImageUpdateSchema,
  jansevaServiceUpdateSchema,
  questionUpdateSchema,
  stampTypeUpdateSchema,
  courseSchema,
} from "../index";

test("update schemas add no defaults (a PATCH must not reset fields it did not send)", () => {
  assert.deepEqual(courseUpdateSchema.parse({ fee: 1 }), { fee: 1 });
  assert.deepEqual(questionUpdateSchema.parse({ correctIndex: 2 }), { correctIndex: 2 });
  assert.deepEqual(jansevaServiceUpdateSchema.parse({ sort: 3 }), { sort: 3 });
  assert.deepEqual(stampTypeUpdateSchema.parse({ price: 50 }), { price: 50 });
  assert.deepEqual(galleryImageUpdateSchema.parse({ sort: 1 }), { sort: 1 });
  assert.equal("slug" in courseUpdateSchema.shape, false);
});

test("create schemas still fill their defaults", () => {
  const c = courseSchema.parse({
    slug: "new-course", name: "New Course", nameHi: "नया", category: "BASIC", durationMonths: 3, fee: 1000,
    description: "A new course for testing.",
  });
  assert.deepEqual([c.syllabus, c.popular, c.isActive, c.sort], [[], false, true, 0]);
});
