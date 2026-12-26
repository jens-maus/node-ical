import assert from 'node:assert/strict';
import {describe, it} from 'mocha';
import ical from 'node-ical';

// Accumulating many CATEGORIES lines must stay linear (issue #622). The old
// code rebuilt the array on every line with a spread copy, i.e. O(n^2), which
// let a crafted feed block the event loop for tens of seconds.

function parseCategories(lines) {
  const ics = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT',
    'UID:issue-622-categories@node-ical.test',
    'DTSTART:20260101T100000Z',
    ...lines,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  return ical.sync.parseICS(ics)['issue-622-categories@node-ical.test'].categories;
}

describe('issue #622: CATEGORIES accumulation', () => {
  it('preserves values from multiple CATEGORIES lines in order', () => {
    const categories = parseCategories([
      'CATEGORIES:alpha,beta',
      'CATEGORIES:gamma',
      'CATEGORIES:delta,epsilon',
    ]);
    assert.deepEqual(categories, ['alpha', 'beta', 'gamma', 'delta', 'epsilon']);
  });

  it('preserves escaped commas and whitespace across lines', () => {
    const categories = parseCategories([
      String.raw`CATEGORIES:one\,two, three`,
      'CATEGORIES:four',
    ]);
    assert.deepEqual(categories, ['one,two', 'three', 'four']);
  });

  it('keeps an empty CATEGORIES line harmless', () => {
    const categories = parseCategories([
      'CATEGORIES:alpha',
      'CATEGORIES:',
      'CATEGORIES:beta',
    ]);
    assert.deepEqual(categories, ['alpha', 'beta']);
  });

  it('keeps a lower-case categories line that comes first', () => {
    // The generic handler stores the lower-case line as a string, and the
    // CATEGORIES handler adds to it
    const categories = parseCategories([
      'categories:alpha',
      'CATEGORIES:beta,gamma',
    ]);
    assert.deepEqual(categories, ['alpha', 'beta', 'gamma']);

    // An empty lower-case line adds no category, one with parameters adds its text
    assert.deepEqual(parseCategories(['categories:', 'CATEGORIES:beta']), ['beta']);
    assert.deepEqual(parseCategories(['categories;LANGUAGE=en:alpha', 'CATEGORIES:beta']), ['alpha', 'beta']);
    assert.deepEqual(parseCategories(['categories;LANGUAGE=en:', 'CATEGORIES:beta']), ['beta']);
  });

  it('does not change a list of categories a caller passed in', () => {
    const shared = Object.freeze(['alpha']);
    const first = {categories: shared};
    const second = {categories: shared};

    ical.handleObject('CATEGORIES', 'beta', [], first, [], 'CATEGORIES:beta');
    ical.handleObject('CATEGORIES', 'gamma', [], first, [], 'CATEGORIES:gamma');

    assert.deepEqual(first.categories, ['alpha', 'beta', 'gamma']);
    assert.deepEqual(second.categories, ['alpha']);
    assert.deepEqual(shared, ['alpha']);

    // A list the handler made for one component and a caller reused in another
    const made = {};
    ical.handleObject('CATEGORIES', 'alpha', [], made, [], 'CATEGORIES:alpha');
    const reused = {categories: Object.freeze(made.categories)};
    ical.handleObject('CATEGORIES', 'beta', [], reused, [], 'CATEGORIES:beta');

    assert.deepEqual(reused.categories, ['alpha', 'beta']);
    assert.deepEqual(made.categories, ['alpha']);

    // A list the handler made for this component and a caller froze since
    const frozen = {};
    ical.handleObject('CATEGORIES', 'alpha', [], frozen, [], 'CATEGORIES:alpha');
    Object.freeze(frozen.categories);
    ical.handleObject('CATEGORIES', 'beta', [], frozen, [], 'CATEGORIES:beta');
    assert.deepEqual(frozen.categories, ['alpha', 'beta']);

    // A Set a caller passed in keeps its entries
    const withSet = {categories: new Set(['alpha'])};
    ical.handleObject('CATEGORIES', 'beta', [], withSet, [], 'CATEGORIES:beta');
    assert.deepEqual(withSet.categories, ['alpha', 'beta']);
  });

  it('accumulates a large number of CATEGORIES lines in linear time', () => {
    const count = 40_000;
    const lines = Array.from({length: count}, (_, i) => `CATEGORIES:cat${i}`);

    const start = performance.now();
    const categories = parseCategories(lines);
    const elapsed = performance.now() - start;

    assert.equal(categories.length, count);
    assert.equal(categories[0], 'cat0');
    assert.equal(categories[count - 1], `cat${count - 1}`);
    // The quadratic implementation needs several seconds for 40k lines here;
    // the linear one stays well below 500 ms. The bound is deliberately loose
    // so CI jitter cannot fail it while still catching an O(n^2) regression.
    assert.ok(elapsed < 500, `expected linear accumulation, took ${elapsed.toFixed(1)}ms for ${count} lines`);
  });
});
