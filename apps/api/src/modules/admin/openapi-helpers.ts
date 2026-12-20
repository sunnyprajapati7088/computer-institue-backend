import { applyDecorators } from '@nestjs/common';
import { ApiQuery } from '@nestjs/swagger';

/** ?q, ?page, ?limit on admin lists. */
export const pagingQueries = (withQ = true) =>
  applyDecorators(
    ...(withQ ? [ApiQuery({ name: 'q', required: false, type: String })] : []),
    ApiQuery({ name: 'page', required: false, type: Number }),
    ApiQuery({ name: 'limit', required: false, type: Number }),
  );

export const CSV_NOTE =
  'text/csv; charset=utf-8 with a UTF-8 BOM, CRLF line ends, header row first; ' +
  'Content-Disposition: attachment; filename="<name>-<YYYY-MM-DD>.csv"; Cache-Control: no-store. ' +
  'Text cells starting with = + - @ get a leading apostrophe (spreadsheet formula protection).';

export const WRITE_NOTE =
  'Needs the `x-csrf-token` header. Audited ("<entity>.<verb>", changed field names only).';
