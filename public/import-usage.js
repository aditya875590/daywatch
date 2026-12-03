import { prepare } from './usage.js';

export const maxFileBytes = 2 * 1024 * 1024;

export function parseUpload(text) {
  let rows;
  try {
    rows = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw Error('This file contains invalid JSON. Check its brackets, quotes and commas.');
  }
  // The page draws a point per day and checks every expected region/day for gaps.
  const prepared = prepare(rows, { maxDays: 3660, maxCoverage: 50000 });
  if (!prepared.meta.usableCount) {
    throw Error('No usable records. Include nonnegative integer requests and errors, with errors at most requests, and resolve conflicting rows.');
  }
  return prepared;
}
