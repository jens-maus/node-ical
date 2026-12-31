import assert from 'node:assert/strict';
import {describe, it} from 'mocha';
import ical from 'node-ical';

// Property and component names are case-insensitive (RFC 5545, section 3.1), so a
// "Dtstart" or a "begin:vevent" line is read like its upper-case form

describe('mixed-case property and component names', () => {
  const data = ical.sync.parseFile('./test/fixtures/mixed-case-names.ics');
  const event = data['series@node-ical.test'];

  it('reads the components', () => {
    assert.equal(event.type, 'VEVENT');
    assert.equal(data.vcalendar.type, 'VCALENDAR');
    assert.equal(data.vcalendar.version, '2.0');
  });

  it('reads the date properties', () => {
    assert.equal(event.start.toISOString(), '2026-01-05T09:00:00.000Z');
    assert.equal(event.start.tz, 'Europe/Berlin');
    assert.equal(event.end.toISOString(), '2026-01-05T10:00:00.000Z');
    assert.equal(event.summary, 'Weekly sync, team');
  });

  it('expands the rule without the excluded date', () => {
    const starts = ical.expandRecurringEvent(event, {
      from: new Date('2026-01-01T00:00:00Z'),
      to: new Date('2026-01-31T00:00:00Z'),
    }).map(instance => instance.start.toISOString());
    assert.deepEqual(starts, ['2026-01-05T09:00:00.000Z', '2026-01-19T09:00:00.000Z']);
  });
});
