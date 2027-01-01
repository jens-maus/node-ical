import assert from 'node:assert/strict';
import process from 'node:process';
import {describe, it} from 'mocha';
import tz from '../lib/tz-utils.js';
import ical from 'node-ical';

// Some exporters use the abbreviation of a zone as TZID, with a VTIMEZONE that defines it. Intl
// accepts a few of them as names of other zones (BST is Asia/Dhaka), while Temporal rejects them

function parse(tzid, vtimezone = []) {
  return ical.sync.parseICS([
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    ...vtimezone,
    'BEGIN:VEVENT',
    'UID:other@node-ical.test',
    'DTSTAMP:20260101T000000Z',
    'DTSTART:20260101T100000Z',
    'END:VEVENT',
    'BEGIN:VEVENT',
    'UID:abbreviation@node-ical.test',
    'DTSTAMP:20260101T000000Z',
    `DTSTART;TZID=${tzid}:20260115T100000`,
    `DTEND;TZID=${tzid}:20260715T100000`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n'));
}

function fixedVtimezone(tzid, offset) {
  return [
    'BEGIN:VTIMEZONE',
    `TZID:${tzid}`,
    'BEGIN:STANDARD',
    'DTSTART:20000101T000000',
    `TZOFFSETFROM:${offset}`,
    `TZOFFSETTO:${offset}`,
    'END:STANDARD',
    'END:VTIMEZONE',
  ];
}

function daylightVtimezone(tzid, {standard, daylight, standardRule, daylightRule}) {
  return [
    'BEGIN:VTIMEZONE',
    `TZID:${tzid}`,
    'BEGIN:STANDARD',
    `DTSTART:${standardRule[0]}`,
    `RRULE:FREQ=YEARLY;${standardRule[1]}`,
    `TZOFFSETFROM:${daylight}`,
    `TZOFFSETTO:${standard}`,
    'END:STANDARD',
    'BEGIN:DAYLIGHT',
    `DTSTART:${daylightRule[0]}`,
    `RRULE:FREQ=YEARLY;${daylightRule[1]}`,
    `TZOFFSETFROM:${standard}`,
    `TZOFFSETTO:${daylight}`,
    'END:DAYLIGHT',
    'END:VTIMEZONE',
  ];
}

const US_RULES = {
  standardRule: ['20071104T020000', 'BYMONTH=11;BYDAY=1SU'],
  daylightRule: ['20070311T020000', 'BYMONTH=3;BYDAY=2SU'],
};
const UK_RULES = {
  standardRule: ['19961027T020000', 'BYMONTH=10;BYDAY=-1SU'],
  daylightRule: ['19810329T010000', 'BYMONTH=3;BYDAY=-1SU'],
};

describe('zone abbreviation as TZID', () => {
  it('reads the time with the VTIMEZONE of the calendar', () => {
    const previousTZ = process.env.TZ;
    try {
      for (const zone of ['Etc/UTC', 'Europe/Berlin', 'America/New_York']) {
        process.env.TZ = zone;
        for (const [tzid, vtimezone, start, end] of [
          ['JST', fixedVtimezone('JST', '+0900'), '2026-01-15T01:00:00.000Z', '2026-07-15T01:00:00.000Z'],
          ['IST', fixedVtimezone('IST', '+0530'), '2026-01-15T04:30:00.000Z', '2026-07-15T04:30:00.000Z'],
          // Puerto Rico, not Alaska
          ['AST', fixedVtimezone('AST', '-0400'), '2026-01-15T14:00:00.000Z', '2026-07-15T14:00:00.000Z'],
          ['PST', daylightVtimezone('PST', {standard: '-0800', daylight: '-0700', ...US_RULES}), '2026-01-15T18:00:00.000Z', '2026-07-15T17:00:00.000Z'],
          // The United Kingdom, not Bangladesh
          ['BST', daylightVtimezone('BST', {standard: '+0000', daylight: '+0100', ...UK_RULES}), '2026-01-15T10:00:00.000Z', '2026-07-15T09:00:00.000Z'],
        ]) {
          const event = parse(tzid, vtimezone)['abbreviation@node-ical.test'];
          assert.equal(event.start.toISOString(), start, `${zone}, ${tzid}`);
          assert.equal(event.end.toISOString(), end, `${zone}, ${tzid}`);
        }
      }
    } finally {
      if (previousTZ === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = previousTZ;
      }
    }
  });

  it('keeps the calendar when there is no VTIMEZONE, as for any other unknown TZID', () => {
    const known = parse('JST');
    const unknown = parse('XYZ');
    assert.equal(known['other@node-ical.test'].start.toISOString(), '2026-01-01T10:00:00.000Z');
    assert.equal(known['abbreviation@node-ical.test'].start.getTime(), unknown['abbreviation@node-ical.test'].start.getTime());
  });

  it('still accepts the abbreviations that are IANA names', () => {
    for (const zone of ['CET', 'EET', 'EST', 'GMT', 'HST', 'MET', 'MST', 'PRC', 'ROC', 'ROK', 'UTC', 'WET']) {
      assert.equal(tz.isValidIana(zone), true, zone);
    }

    for (const zone of ['BST', 'bst', 'CST', 'PST']) {
      assert.equal(tz.isValidIana(zone), false, zone);
    }
  });
});
