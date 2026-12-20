import assert from 'node:assert/strict';
import {describe, it} from 'mocha';
import ical from 'node-ical';

// A UID with parameters stays a plain string, so each component keeps its own key in the
// result instead of all of them landing under '[object Object]' (#620)

describe('UID with parameters', () => {
  const data = ical.sync.parseFile('./test/fixtures/uid-parameters.ics');

  it('keys each component by its UID value', () => {
    assert.deepEqual(Object.keys(data).filter(key => key !== 'vcalendar').toSorted((a, b) => a.localeCompare(b)), [
      'first@node-ical.test',
      'plain@node-ical.test',
      'series@node-ical.test',
    ]);
    assert.equal(data['first@node-ical.test'].summary, 'First');
  });

  it('stores the UID as a string', () => {
    const events = Object.values(data).filter(component => component.type === 'VEVENT');
    assert.ok(events.every(event => typeof event.uid === 'string'));
  });

  it('attaches a RECURRENCE-ID override to its series', () => {
    const series = data['series@node-ical.test'];
    assert.equal(series.summary, 'Series');
    assert.equal(series.recurrences['2026-01-06'].summary, 'Series, moved');

    const starts = ical.expandRecurringEvent(series, {
      from: new Date('2026-01-01T00:00:00Z'),
      to: new Date('2026-01-31T00:00:00Z'),
    }).map(instance => instance.start.toISOString());
    assert.deepEqual(starts, ['2026-01-05T12:00:00.000Z', '2026-01-06T15:00:00.000Z', '2026-01-07T12:00:00.000Z']);
  });
});
