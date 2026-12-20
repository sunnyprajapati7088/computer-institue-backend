import { Injectable } from '@nestjs/common';

/**
 * The exam engine's only source of time (the server is the only clock; client clocks are never trusted).
 * Tests can replace it (`overrideProvider(ExamClock)`) or move an attempt's deadline in the database.
 */
@Injectable()
export class ExamClock {
  now(): Date {
    return new Date();
  }
}
