import assert from 'node:assert/strict';
import path from 'node:path';
import process from 'node:process';
import {fileURLToPath} from 'node:url';
import {describe, it} from 'mocha';
import * as icalCore from '../ical.js';
import * as packageEntry from '../node-ical.js';
import ical from 'node-ical';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const ICS_SAMPLE = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'PRODID:-//TEST//regression fixes//EN',
  'BEGIN:VEVENT',
  'UID:regression-1',
  'DTSTAMP:20250101T000000Z',
  'DTSTART:20250101T100000Z',
  'DTEND:20250101T110000Z',
  'SUMMARY:Regression Event',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

function findFirstVevent(data) {
  return Object.values(data).find(component => component?.type === 'VEVENT');
}

describe('regression fixes', () => {
  it('preserves backslashes before n and N in text properties', () => {
    const data = ical.sync.parseFile('./test/fixtures/text-escaped-backslashes.ics');
    const event = data['text-escaped-backslashes'];

    assert.equal(event.summary, String.raw`C:\new\Notes`);
    assert.equal(event.location, String.raw`Folder\, room; desk`);
  });

  it('distinguishes literal newline escapes from actual line breaks', () => {
    const data = ical.sync.parseFile('./test/fixtures/text-escaped-backslashes.ics');
    const event = data['text-escaped-backslashes'];

    assert.equal(event.description, 'Write \\n or \\N for a literal escape.\nNext line.\nLast line.');
  });

  it('preserves escaped backslashes in comma-separated text values', () => {
    const data = ical.sync.parseFile('./test/fixtures/text-escaped-backslashes.ics');
    const event = data['text-escaped-backslashes'];

    assert.deepEqual(event.categories, [String.raw`C:\new`, 'Notes, drafts', 'Folder\\']);
  });

  it('keeps double quotes inside a text value that starts and ends with one', () => {
    const data = ical.sync.parseICS([
      'BEGIN:VCALENDAR',
      'BEGIN:VEVENT',
      'UID:text-quotes',
      'DTSTART:20250101T100000Z',
      'SUMMARY:"Foo" vs "Bar"',
      'LOCATION:"Room 1"',
      String.raw`DESCRIPTION:"Line 1\nLine 2"`,
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n'));
    const event = data['text-quotes'];

    assert.equal(event.summary, '"Foo" vs "Bar"');
    assert.equal(event.location, 'Room 1');
    assert.equal(event.description, '"Line 1\nLine 2"');
  });

  it('keeps internal named parser exports callable without an object receiver', () => {
    const coreParsed = icalCore.parseICS(ICS_SAMPLE);
    const entryParsed = packageEntry.parseLines(ICS_SAMPLE.split(/\r?\n/v));

    assert.equal(findFirstVevent(coreParsed)?.uid, 'regression-1');
    assert.equal(findFirstVevent(entryParsed)?.uid, 'regression-1');

    const coreCtx = icalCore.handleObject('UID', 'bound-core', [], {}, []);
    const entryCtx = packageEntry.handleObject('UID', 'bound-entry', [], {}, []);

    assert.equal(coreCtx.uid, 'bound-core');
    assert.equal(entryCtx.uid, 'bound-entry');
  });

  it('treats full-day recurring duration as calendar days instead of fixed milliseconds', () => {
    const previousTZ = process.env.TZ;
    process.env.TZ = 'Etc/UTC';

    try {
      const event = {
        type: 'VEVENT',
        uid: 'full-day-dst-duration@test',
        summary: 'Full Day Event',
        start: new Date('2025-03-30T00:00:00.000Z'),
        end: new Date('2025-03-30T23:00:00.000Z'),
        datetype: 'date',
        rrule: {
          between() {
            return [new Date('2025-04-02T00:00:00.000Z')];
          },
        },
      };

      const [instance] = ical.expandRecurringEvent(event, {
        from: new Date('2025-04-02T00:00:00.000Z'),
        to: new Date('2025-04-02T23:59:59.999Z'),
      });

      assert.ok(instance);
      assert.equal(instance.start.getFullYear(), 2025);
      assert.equal(instance.start.getMonth(), 3);
      assert.equal(instance.start.getDate(), 2);
      assert.equal(instance.start.getHours(), 0);
      assert.equal(instance.end.getFullYear(), 2025);
      assert.equal(instance.end.getMonth(), 3);
      assert.equal(instance.end.getDate(), 3);
      assert.equal(instance.end.getHours(), 0);
    } finally {
      if (previousTZ === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = previousTZ;
      }
    }
  });

  it('resolves a floating DTSTART using the single VTIMEZONE present in the file (node-ical #305/#307)', () => {
    const previousTZ = process.env.TZ;
    process.env.TZ = 'Etc/UTC';

    try {
      const parsed = ical.parseICS([
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//TEST//floating-no-tzid//EN',
        'BEGIN:VTIMEZONE',
        'TZID:Europe/Berlin',
        'BEGIN:STANDARD',
        'DTSTART:19700101T030000',
        'TZOFFSETFROM:+0200',
        'TZOFFSETTO:+0100',
        'END:STANDARD',
        'BEGIN:DAYLIGHT',
        'DTSTART:19700101T020000',
        'TZOFFSETFROM:+0100',
        'TZOFFSETTO:+0200',
        'END:DAYLIGHT',
        'END:VTIMEZONE',
        'BEGIN:VEVENT',
        'UID:floating-no-tzid@test',
        'DTSTAMP:20250101T000000Z',
        'DTSTART:20250101T120000',
        'DTEND:20250101T130000',
        'SUMMARY:Floating time event',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n'));

      const event = findFirstVevent(parsed);
      assert.ok(event);
      // 2025-01-01 is in CET (+01:00) in Europe/Berlin, so 12:00 wall → 11:00 UTC.
      assert.equal(event.start.toISOString(), '2025-01-01T11:00:00.000Z');
      assert.equal(event.end.toISOString(), '2025-01-01T12:00:00.000Z');
    } finally {
      if (previousTZ === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = previousTZ;
      }
    }
  });

  it('includes moved overrides whose effective start falls inside the requested range', () => {
    const overrideEvent = {
      type: 'VEVENT',
      uid: 'moved-override@test',
      recurrenceid: new Date('2025-01-05T09:00:00.000Z'),
      summary: 'Moved Override',
      start: new Date('2025-01-10T12:00:00.000Z'),
      end: new Date('2025-01-10T13:00:00.000Z'),
    };

    const event = {
      type: 'VEVENT',
      uid: 'moved-override@test',
      summary: 'Base Event',
      start: new Date('2025-01-01T09:00:00.000Z'),
      end: new Date('2025-01-01T10:00:00.000Z'),
      rrule: {
        between(start, end) {
          return [new Date('2025-01-05T09:00:00.000Z')].filter(date => date >= start && date <= end);
        },
      },
      recurrences: {
        '2025-01-05T09:00:00.000Z': overrideEvent,
        '2025-01-05': overrideEvent,
      },
    };

    const instances = ical.expandRecurringEvent(event, {
      from: new Date('2025-01-10T00:00:00.000Z'),
      to: new Date('2025-01-10T23:59:59.999Z'),
      includeOverrides: true,
    });

    assert.equal(instances.length, 1);
    assert.equal(instances[0].isOverride, true);
    assert.equal(instances[0].summary, 'Moved Override');
    assert.equal(instances[0].start.toISOString(), '2025-01-10T12:00:00.000Z');
  });

  it('stores VFREEBUSY raw values and parameters on each busy period', () => {
    const data = ical.parseFile(path.join(__dirname, 'fixtures', 'vfreebusy-zimbra.ics'));
    const vfreebusy = Object.values(data).find(component => component?.type === 'VFREEBUSY');
    const period = vfreebusy.freebusy[0];

    assert.deepEqual(period.freebusy.params, {FBTYPE: 'BUSY'});
    assert.match(period.freebusy.val, /^\d{8}T\d{6}Z\/\d{8}T\d{6}Z$/v);
  });

  it('parses FREEBUSY start/end and start/duration periods', () => {
    const parsed = ical.parseICS([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//TEST//freebusy-periods//EN',
      'BEGIN:VFREEBUSY',
      'UID:freebusy-periods@test',
      'DTSTAMP:20250101T000000Z',
      'FREEBUSY;FBTYPE=BUSY:20250101T100000Z/20250101T103000Z',
      'FREEBUSY;FBTYPE=BUSY-TENTATIVE:20250101T110000Z/PT45M',
      'END:VFREEBUSY',
      'END:VCALENDAR',
    ].join('\r\n'));

    const vfreebusy = Object.values(parsed).find(component => component?.type === 'VFREEBUSY');
    assert.ok(vfreebusy);
    assert.equal(vfreebusy.freebusy.length, 2);

    const explicitEndPeriod = vfreebusy.freebusy[0];
    assert.equal(explicitEndPeriod.start.toISOString(), '2025-01-01T10:00:00.000Z');
    assert.equal(explicitEndPeriod.end.toISOString(), '2025-01-01T10:30:00.000Z');

    const durationPeriod = vfreebusy.freebusy[1];
    assert.equal(durationPeriod.start.toISOString(), '2025-01-01T11:00:00.000Z');
    assert.equal(durationPeriod.end.toISOString(), '2025-01-01T11:45:00.000Z');
    assert.deepEqual(durationPeriod.freebusy.params, {FBTYPE: 'BUSY-TENTATIVE'});
    assert.equal(durationPeriod.freebusy.val, '20250101T110000Z/PT45M');
  });

  it('accepts FREEBUSY durations with a leading plus sign and lowercase unit letters', () => {
    const parsed = ical.parseICS([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//TEST//freebusy-plus-lowercase-duration//EN',
      'BEGIN:VFREEBUSY',
      'UID:freebusy-plus-lowercase-duration@test',
      'DTSTAMP:20250101T000000Z',
      'FREEBUSY;FBTYPE=BUSY:20250101T110000Z/+pt45m',
      'END:VFREEBUSY',
      'END:VCALENDAR',
    ].join('\r\n'));

    const vfreebusy = Object.values(parsed).find(component => component?.type === 'VFREEBUSY');
    const period = vfreebusy.freebusy[0];

    assert.equal(period.start.toISOString(), '2025-01-01T11:00:00.000Z');
    assert.equal(period.end.toISOString(), '2025-01-01T11:45:00.000Z');
  });

  it('leaves FREEBUSY end unset when the duration value is malformed', () => {
    const parsed = ical.parseICS([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//TEST//freebusy-malformed-duration//EN',
      'BEGIN:VFREEBUSY',
      'UID:freebusy-malformed-duration@test',
      'DTSTAMP:20250101T000000Z',
      'FREEBUSY;FBTYPE=BUSY:20250101T100000Z/PXYZ',
      'END:VFREEBUSY',
      'END:VCALENDAR',
    ].join('\r\n'));

    const vfreebusy = Object.values(parsed).find(component => component?.type === 'VFREEBUSY');
    const period = vfreebusy.freebusy[0];

    assert.equal(period.start.toISOString(), '2025-01-01T10:00:00.000Z');
    assert.equal(period.end, undefined, 'Malformed duration should not produce a fabricated end date');
  });

  it('parses every comma-separated FREEBUSY period on a single property line', () => {
    const parsed = ical.parseICS([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//TEST//freebusy-comma-separated//EN',
      'BEGIN:VFREEBUSY',
      'UID:freebusy-comma-separated@test',
      'DTSTAMP:20250101T000000Z',
      'FREEBUSY;FBTYPE=BUSY:20250101T100000Z/20250101T103000Z,20250101T110000Z/PT30M',
      'END:VFREEBUSY',
      'END:VCALENDAR',
    ].join('\r\n'));

    const vfreebusy = Object.values(parsed).find(component => component?.type === 'VFREEBUSY');
    assert.equal(vfreebusy.freebusy.length, 2);

    const [first, second] = vfreebusy.freebusy;
    assert.equal(first.start.toISOString(), '2025-01-01T10:00:00.000Z');
    assert.equal(first.end.toISOString(), '2025-01-01T10:30:00.000Z');
    assert.equal(second.start.toISOString(), '2025-01-01T11:00:00.000Z');
    assert.equal(second.end.toISOString(), '2025-01-01T11:30:00.000Z');
  });

  it('handles parameter names and enumerated values case-insensitively', () => {
    const parsed = ical.parseICS([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//TEST//case-insensitive-parameters//EN',
      'BEGIN:VEVENT',
      'UID:case-insensitive-parameters@test',
      'DTSTAMP:20250101T000000Z',
      'DTSTART;value=date:20250101',
      'DTEND;value=date:20250102',
      'ATTENDEE;rsvp=true;partstat=accepted:mailto:test@example.com',
      'SUMMARY:Case Insensitive Parameters',
      'END:VEVENT',
      'BEGIN:VFREEBUSY',
      'UID:case-insensitive-freebusy@test',
      'DTSTAMP:20250101T000000Z',
      'FREEBUSY;fbtype=busy:20250101T100000Z/20250101T103000Z',
      'END:VFREEBUSY',
      'END:VCALENDAR',
    ].join('\r\n'));

    const event = Object.values(parsed).find(component => component?.type === 'VEVENT');
    assert.equal(event.datetype, 'date', 'lowercase value=date should still be treated as a date-only DTSTART');

    assert.equal(event.attendee.params.RSVP, true, 'lowercase rsvp=true should parse as boolean true');
    assert.equal(event.attendee.params.PARTSTAT, 'accepted', 'lowercase parameter name PARTSTAT should still be readable via its uppercase key');

    const vfreebusy = Object.values(parsed).find(component => component?.type === 'VFREEBUSY');
    assert.equal(vfreebusy.freebusy[0].type, 'BUSY', 'lowercase fbtype=busy should normalize to uppercase BUSY');
  });

  it('drops a property removed by a higher-SEQUENCE revision of the same UID instead of leaving it stale', () => {
    const parsed = ical.parseICS([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//TEST//sequence-removes-property//EN',
      'BEGIN:VEVENT',
      'UID:sequence-removes-rrule@test',
      'SEQUENCE:0',
      'DTSTAMP:20250101T000000Z',
      'DTSTART:20250101T100000Z',
      'DTEND:20250101T110000Z',
      'RRULE:FREQ=DAILY;COUNT=5',
      'SUMMARY:Recurring Meeting',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:sequence-removes-rrule@test',
      'SEQUENCE:1',
      'DTSTAMP:20250102T000000Z',
      'DTSTART:20250101T100000Z',
      'DTEND:20250101T110000Z',
      'SUMMARY:No Longer Recurring',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n'));

    const event = Object.values(parsed).find(component => component?.type === 'VEVENT');
    assert.equal(event.summary, 'No Longer Recurring');
    assert.equal(event.rrule, undefined, 'RRULE removed by the higher-SEQUENCE revision should not persist from the older revision');
  });

  it('fully replaces an override with a higher-SEQUENCE base series without leaving override-only fields behind', () => {
    const parsed = ical.parseICS([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//TEST//override-to-base-series-merge//EN',
      'BEGIN:VEVENT',
      'UID:override-to-base-series@test',
      'SEQUENCE:2',
      'RECURRENCE-ID:20250102T100000Z',
      'DTSTAMP:20250102T000000Z',
      'DTSTART:20250102T120000Z',
      'DTEND:20250102T130000Z',
      'LOCATION:Override Room',
      'SUMMARY:Override Instance',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:override-to-base-series@test',
      'SEQUENCE:3',
      'DTSTAMP:20250103T000000Z',
      'DTSTART:20250101T100000Z',
      'DTEND:20250101T110000Z',
      'RRULE:FREQ=DAILY;COUNT=2',
      'SUMMARY:Base Series',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n'));

    const event = Object.values(parsed).find(component => component?.type === 'VEVENT');
    assert.equal(event.summary, 'Base Series');
    assert.equal(event.location, undefined, 'override-only fields should not persist after the higher-SEQUENCE base series replaces the override');
    assert.equal(event.recurrenceid, undefined, 'base series should not retain the old override recurrence id');
    assert.ok(event.rrule, 'base series should still keep its RRULE');
  });

  it('does not derive an implicit end date for VJOURNAL components', () => {
    const parsed = ical.parseICS([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//TEST//journal-no-implicit-end//EN',
      'BEGIN:VJOURNAL',
      'UID:journal-no-implicit-end@test',
      'DTSTAMP:20250101T000000Z',
      'DTSTART:20250101T100000Z',
      'SUMMARY:Journal Entry',
      'END:VJOURNAL',
      'END:VCALENDAR',
    ].join('\r\n'));

    const journal = Object.values(parsed).find(component => component?.type === 'VJOURNAL');
    assert.equal(journal.end, undefined, 'VJOURNAL should not receive an implicit end date');
  });

  it('borrows only a VTIMEZONE that a floating value comes after', () => {
    const vtimezone = tzid => [
      'BEGIN:VTIMEZONE',
      `TZID:${tzid}`,
      'BEGIN:STANDARD',
      'DTSTART:19701025T030000',
      'TZOFFSETFROM:+0200',
      'TZOFFSETTO:+0100',
      'END:STANDARD',
      'BEGIN:DAYLIGHT',
      'DTSTART:19700329T020000',
      'TZOFFSETFROM:+0100',
      'TZOFFSETTO:+0200',
      'END:DAYLIGHT',
      'END:VTIMEZONE',
    ];
    const event = uid => ['BEGIN:VEVENT', `UID:${uid}`, 'DTSTAMP:20270101T000000Z', 'DTSTART:20270601T100000', 'END:VEVENT'];
    const parsed = ical.parseICS([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      ...event('before@test'),
      ...vtimezone('Europe/Berlin'),
      ...event('after@test'),
      ...vtimezone('Europe/Paris'),
      ...event('still-first@test'),
      'END:VCALENDAR',
    ].join('\r\n'));

    assert.equal(parsed['before@test'].start.tz, undefined);
    assert.equal(parsed['after@test'].start.tz, parsed['still-first@test'].start.tz);
    assert.equal(parsed['after@test'].start.toISOString(), '2027-06-01T08:00:00.000Z');
  });

  it('does not walk the whole calendar for each floating value', () => {
    const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0'];
    for (let index = 0; index < 500; index++) {
      lines.push('BEGIN:VEVENT', `UID:floating-${index}@test`, 'DTSTAMP:20270101T000000Z', 'DTSTART:20270601T100000', 'END:VEVENT');
    }

    lines.push('END:VCALENDAR');

    const originalValues = Object.values;
    let walks = 0;
    Object.values = object => {
      const values = originalValues(object);
      walks += values.length > 100 ? 1 : 0;
      return values;
    };

    let parsed;
    try {
      parsed = ical.parseICS(lines.join('\r\n'));
    } finally {
      Object.values = originalValues;
    }

    assert.equal(Object.keys(parsed).length, 501);
    assert.equal(walks, 0);
  });

  it('finds a VTIMEZONE after a stray END:VTIMEZONE', () => {
    const parsed = ical.parseICS([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'END:VTIMEZONE',
      'BEGIN:VTIMEZONE',
      'TZID:Asia/Tokyo',
      'BEGIN:STANDARD',
      'DTSTART:19700101T000000',
      'TZOFFSETFROM:+0900',
      'TZOFFSETTO:+0900',
      'END:STANDARD',
      'END:VTIMEZONE',
      'BEGIN:VEVENT',
      'UID:floating@test',
      'DTSTAMP:20270101T000000Z',
      'DTSTART:20270601T100000',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n'));

    assert.equal(parsed['floating@test'].start.toISOString(), '2027-06-01T01:00:00.000Z');
  });

  it('treats __proto__ UIDs as data instead of mutating the result prototype', () => {
    const parsed = ical.parseICS([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//TEST//proto UID//EN',
      'BEGIN:VEVENT',
      'UID:__proto__',
      'DTSTAMP:20250101T000000Z',
      'DTSTART:20250101T100000Z',
      'DTEND:20250101T110000Z',
      'SUMMARY:Prototype Safety',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n'));

    assert.equal(Object.getPrototypeOf(parsed), Object.prototype);
    assert.equal(Object.hasOwn(parsed, '__proto__'), true);
    assert.equal(Object.getOwnPropertyDescriptor(parsed, '__proto__')?.value?.uid, '__proto__');
    assert.equal(Object.hasOwn(parsed, 'uid'), false);
  });

  it('keeps the rest of a calendar with an invalid RRULE', () => {
    const originalWarn = console.warn;
    const warnings = [];
    console.warn = message => {
      warnings.push(message);
    };

    const parse = (start, rule) => ical.parseICS([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//TEST//invalid-rrule//EN',
      'BEGIN:VEVENT',
      'UID:invalid-rrule@test',
      'DTSTAMP:20270101T000000Z',
      start,
      `RRULE:${rule}`,
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:next@test',
      'DTSTAMP:20270101T000000Z',
      'DTSTART:20270601T100000Z',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n'));
    const rules = ['FREQ=BOGUS', 'COUNT=2', 'FREQ=WEEKLY;BYDAY=XX', 'FREQ=DAILY;INTERVAL=0', 'FREQ=DAILY;UNTIL=garbage', 'FREQ=DAILY;UNTIL=20271000T100000Z'];

    try {
      for (const rule of rules) {
        const parsed = parse('DTSTART;TZID=Europe/Berlin:20271001T100000', rule);
        const event = parsed['invalid-rrule@test'];

        assert.equal(Object.hasOwn(event, 'rrule'), false, rule);
        assert.ok(parsed['next@test'], rule);

        // The event reads as a single occurrence
        const instances = ical.expandRecurringEvent(event, {
          from: new Date('2027-09-01T00:00:00Z'),
          to: new Date('2027-11-01T00:00:00Z'),
        });
        assert.deepEqual(instances.map(instance => instance.start.toISOString()), ['2027-10-01T08:00:00.000Z'], rule);
      }

      assert.equal(Object.hasOwn(parse('DTSTART;VALUE=DATE:20271001', 'FREQ=BOGUS')['invalid-rrule@test'], 'rrule'), false);
      assert.equal(warnings.length, rules.length + 1);
      assert.ok(warnings.every(warning => warning.startsWith('[node-ical] Ignoring invalid RRULE')), warnings.join('\n'));
      assert.ok(warnings.some(warning => warning.includes('"COUNT=2"')), warnings.join('\n'));
    } finally {
      console.warn = originalWarn;
    }
  });

  it('reads RRULE parts written before FREQ', () => {
    const starts = rule => {
      const event = ical.parseICS([
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//TEST//rrule-order//EN',
        'BEGIN:VEVENT',
        'UID:rrule-order@test',
        'DTSTAMP:20270101T000000Z',
        'DTSTART:20270104T090000Z',
        `RRULE:${rule}`,
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n'))['rrule-order@test'];

      return ical.expandRecurringEvent(event, {
        from: new Date('2027-01-01T12:00:00Z'),
        to: new Date('2027-03-01T12:00:00Z'),
      }).map(instance => instance.start.toISOString());
    };

    assert.deepEqual(starts('COUNT=3;FREQ=DAILY'), ['2027-01-04T09:00:00.000Z', '2027-01-05T09:00:00.000Z', '2027-01-06T09:00:00.000Z']);

    for (const [reordered, ordered] of [
      ['BYDAY=MO,TU;FREQ=WEEKLY;COUNT=4', 'FREQ=WEEKLY;BYDAY=MO,TU;COUNT=4'],
      ['INTERVAL=2;FREQ=DAILY;COUNT=3', 'FREQ=DAILY;INTERVAL=2;COUNT=3'],
      ['UNTIL=20270201T000000Z;BYMONTHDAY=15;FREQ=MONTHLY', 'FREQ=MONTHLY;BYMONTHDAY=15;UNTIL=20270201T000000Z'],
      ['WKST=SU;INTERVAL=2;BYDAY=TU,SU;COUNT=4;FREQ=WEEKLY', 'FREQ=WEEKLY;WKST=SU;INTERVAL=2;BYDAY=TU,SU;COUNT=4'],
      ['freq=daily;count=2', 'FREQ=DAILY;COUNT=2'],
      // Text that isn't a rule part still gets dropped
      ['RRULE:AnythingRandom;FREQ=WEEKLY;BYDAY=MO;COUNT=2', 'FREQ=WEEKLY;BYDAY=MO;COUNT=2'],
      ['RRULE:RRULE:FREQ=DAILY;COUNT=2', 'FREQ=DAILY;COUNT=2'],
      ['X-FOO:FREQ=DAILY;COUNT=2', 'FREQ=DAILY;COUNT=2'],
      ['X-FOO:COUNT=2;FREQ=DAILY', 'FREQ=DAILY;COUNT=2'],
      // A colon in a rule part doesn't make it a property name
      ['UNTIL=2027-01-05T00:00:00Z;FREQ=DAILY', 'FREQ=DAILY;UNTIL=2027-01-05T00:00:00Z'],
    ]) {
      assert.deepEqual(starts(reordered), starts(ordered), reordered);
    }

    // Of two glued rules, only the last one counts
    assert.deepEqual(starts('RRULE:FREQ=WEEKLY;COUNT=2;RRULE:FREQ=DAILY'), starts('FREQ=DAILY'));
    assert.deepEqual(starts('freq=WEEKLY;COUNT=2;FREQ=DAILY'), starts('FREQ=DAILY'));
    assert.deepEqual(starts('COUNT=2;FREQ=WEEKLY;freq=DAILY'), starts('FREQ=DAILY'));
  });

  it('reads a parameter on the RRULE line as no rule part', () => {
    const count = line => {
      const event = ical.parseICS([
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//TEST//rrule-parameter//EN',
        'BEGIN:VEVENT',
        'UID:rrule-parameter@test',
        'DTSTAMP:20270101T000000Z',
        'DTSTART:20270104T090000Z',
        line,
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n'))['rrule-parameter@test'];

      return ical.expandRecurringEvent(event, {
        from: new Date('2027-01-01T12:00:00Z'),
        to: new Date('2027-02-01T12:00:00Z'),
      }).length;
    };

    assert.equal(count('RRULE:FREQ=DAILY'), 29);
    assert.equal(count('RRULE;COUNT=2:FREQ=DAILY'), 29);
    assert.equal(count('RRULE;COUNT=2;X-FOO=BAR:FREQ=DAILY'), 29);
    assert.equal(count('RRULE;X-FOO=BAR:COUNT=2;FREQ=DAILY'), 2);
    assert.equal(count('RRULE;X-FREQ=BAR:COUNT=2;FREQ=DAILY'), 2);
    assert.equal(count('RRULE:FREQ=DAILY;COUNT=2;X-freq=WEEKLY'), 2);
    assert.equal(count('RRULE:COUNT=2;FREQ=DAILY;X-freq=WEEKLY'), 2);
    assert.equal(count('RRULE;X-FOO="a:b":COUNT=2;FREQ=DAILY'), 2);
  });

  it('keeps the rule behind junk and parameters in badRRULE.ics', () => {
    const events = Object.values(ical.sync.parseFile('./test/fixtures/badRRULE.ics')).filter(entry => entry.type === 'VEVENT');

    assert.equal(events.length, 3);
    assert.ok(events.every(event => event.rrule));
  });

  it('rejects DURATION values that look valid but have the wrong shape', () => {
    const originalWarn = console.warn;
    console.warn = () => {
      // No-op
    };

    try {
      // 'M' outside a T-time part means "months", which RFC 5545 DURATION does
      // not support - this must not be silently treated as minutes.
      const monthsLike = ical.parseICS([
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//TEST//duration-p1m//EN',
        'BEGIN:VEVENT',
        'UID:duration-p1m@test',
        'DTSTAMP:20250101T000000Z',
        'DTSTART:20250101T100000Z',
        'DURATION:P1M',
        'SUMMARY:Ambiguous duration',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n'));
      const monthsEvent = findFirstVevent(monthsLike);
      assert.equal(monthsEvent.end.toISOString(), monthsEvent.start.toISOString(), 'P1M must not be treated as 1 minute');

      // A valid-looking fragment with trailing garbage must be rejected outright,
      // not partially matched.
      const trailingGarbage = ical.parseICS([
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//TEST//duration-trailing-garbage//EN',
        'BEGIN:VEVENT',
        'UID:duration-trailing-garbage@test',
        'DTSTAMP:20250101T000000Z',
        'DTSTART:20250101T100000Z',
        'DURATION:P1DXYZ',
        'SUMMARY:Trailing garbage duration',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n'));
      const garbageEvent = findFirstVevent(trailingGarbage);
      assert.equal(garbageEvent.end.toISOString(), garbageEvent.start.toISOString(), 'P1DXYZ must not be treated as 1 day');
    } finally {
      console.warn = originalWarn;
    }
  });

  it('adds DURATION days and weeks as calendar days across DST changes', () => {
    const previousTZ = process.env.TZ;
    const parse = (dtstart, duration) => findFirstVevent(ical.parseICS([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//TEST//duration-dst//EN',
      'BEGIN:VEVENT',
      'UID:duration-dst@test',
      'DTSTAMP:20260101T000000Z',
      dtstart,
      `DURATION:${duration}`,
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n')));
    const fields = date => [date.getFullYear(), date.getMonth() + 1, date.getDate(), date.getHours()];

    try {
      for (const zone of ['Etc/UTC', 'Europe/Berlin', 'America/New_York', 'America/Santiago']) {
        process.env.TZ = zone;
        for (const [start, duration, expected] of [
          ['20261024', 'P2D', [2026, 10, 26, 0]],
          ['20261031', 'P1W', [2026, 11, 7, 0]],
          ['20260328', 'P2D', [2026, 3, 30, 0]],
          // Santiago skips local midnight on 2026-09-06, so the start is 01:00 there
          ['20260906', 'P1D', [2026, 9, 7, 0]],
        ]) {
          const event = parse(`DTSTART;VALUE=DATE:${start}`, duration);
          assert.deepEqual(fields(event.end), expected, `${zone} ${start} ${duration}`);
          const [instance] = ical.expandRecurringEvent(event, {from: event.start, to: event.start});
          assert.deepEqual(fields(instance.end), expected, `${zone} ${start} ${duration} expanded`);
        }

        assert.deepEqual(fields(parse('DTSTART;VALUE=DATE:20260309', '-P2D').end), [2026, 3, 7, 0], `${zone} -P2D`);
      }

      for (const [duration, expected] of [
        ['P1D', '2026-10-25T09:00:00.000Z'],
        ['P1W', '2026-10-31T09:00:00.000Z'],
        ['P1DT2H', '2026-10-25T11:00:00.000Z'],
        ['PT24H', '2026-10-25T08:00:00.000Z'],
        ['PT1H1D', '2026-10-25T10:00:00.000Z'],
      ]) {
        const event = parse('DTSTART;TZID=Europe/Berlin:20261024T100000', duration);
        assert.equal(event.end.toISOString(), expected, duration);
      }

      // Out of Temporal's range: must not abort parsing the calendar.
      assert.ok(parse('DTSTART;TZID=Europe/Berlin:20261024T100000', 'P9999999999D'));
    } finally {
      if (previousTZ === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = previousTZ;
      }
    }
  });

  it('preserves an RDATE-only base series that arrives after its RECURRENCE-ID override', () => {
    const parsed = ical.parseICS([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//TEST//rdate-base-after-override//EN',
      'BEGIN:VEVENT',
      'UID:rdate-base-after-override@test',
      'DTSTAMP:20250101T000000Z',
      'RECURRENCE-ID:20250110T100000Z',
      'SEQUENCE:1',
      'DTSTART:20250110T120000Z',
      'DTEND:20250110T130000Z',
      'SUMMARY:Moved Override',
      'END:VEVENT',
      'BEGIN:VEVENT',
      'UID:rdate-base-after-override@test',
      'DTSTAMP:20250101T000000Z',
      'SEQUENCE:0',
      'DTSTART:20250101T100000Z',
      'DTEND:20250101T110000Z',
      'RDATE:20250101T100000Z,20250110T100000Z,20250120T100000Z',
      'SUMMARY:Base Series (RDATE only)',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n'));

    const event = Object.values(parsed).find(component => component?.type === 'VEVENT');
    assert.equal(event.summary, 'Base Series (RDATE only)', 'RDATE-only base series must not be discarded as a stale duplicate');
    assert.ok(event.rdate, 'base series should keep its RDATE');
    assert.ok(event.recurrences, 'the RECURRENCE-ID override should still be recorded');
  });

  it('keeps a recurring all-day (VALUE=DATE) DTSTART at exact local midnight', () => {
    // CreateTemporalRule() no longer re-truncates entry.start to midnight before
    // building the Temporal RRULE - it relies on VALUE=DATE parsing always
    // producing a midnight Date already. This guards that assumption directly:
    // if a future change ever lets a non-midnight time slip through for a
    // date-only recurring event, this test must fail.
    const parsed = ical.parseICS([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//TEST//date-only-midnight-invariant//EN',
      'BEGIN:VEVENT',
      'UID:date-only-midnight-invariant@test',
      'DTSTAMP:20250101T000000Z',
      'DTSTART;VALUE=DATE:20250101',
      'RRULE:FREQ=DAILY;COUNT=5',
      'SUMMARY:All-day recurring event',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n'));

    const event = findFirstVevent(parsed);
    assert.ok(event, 'event should exist');
    assert.equal(event.start.getHours(), 0);
    assert.equal(event.start.getMinutes(), 0);
    assert.equal(event.start.getSeconds(), 0);
    assert.equal(event.start.getMilliseconds(), 0);

    const occurrences = event.rrule.between(new Date(2025, 0, 1), new Date(2025, 0, 10), true);
    assert.equal(occurrences.length, 5, 'RRULE should still expand to 5 daily occurrences');
    for (const occurrence of occurrences) {
      assert.equal(occurrence.getHours(), 0, `occurrence ${occurrence.toISOString()} should stay at local midnight`);
      assert.equal(occurrence.getMinutes(), 0);
      assert.equal(occurrence.getSeconds(), 0);
      assert.equal(occurrence.getMilliseconds(), 0);
    }
  });

  it('keeps parsing a calendar with a zero month or day in a TZID time', () => {
    const parse = properties => ical.parseICS([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//TEST//zero-month-or-day//EN',
      'BEGIN:VEVENT',
      'UID:zero-month-or-day@test',
      'DTSTAMP:20270101T000000Z',
      ...properties,
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n'))['zero-month-or-day@test'];
    const start = 'DTSTART;TZID=Europe/Berlin:20271001T100000';
    const daily = 'RRULE:FREQ=DAILY;COUNT=2';
    const expand = event => ical.expandRecurringEvent(event, {
      from: new Date('2027-09-01T00:00:00Z'),
      to: new Date('2027-11-01T00:00:00Z'),
    }).map(instance => instance.start.toISOString());

    assert.equal(parse(['DTSTART;TZID=Europe/Berlin:20271000T100000']).start.toISOString(), '2027-09-30T08:00:00.000Z');
    assert.equal(parse([start, 'DTEND;TZID=Europe/Berlin:20271000T110000']).end.toISOString(), '2027-09-30T09:00:00.000Z');
    assert.ok(parse([start, daily, 'EXDATE;TZID=Europe/Berlin:20271000T100000']).exdate['2027-09-30']);
    assert.equal(parse(['RECURRENCE-ID;TZID=Europe/Berlin:20271000T100000', start]).recurrenceid.toISOString(), '2027-09-30T08:00:00.000Z');
    assert.deepEqual(expand(parse(['DTSTART;TZID=Europe/Berlin:20271000T100000', daily])), ['2027-09-30T08:00:00.000Z', '2027-10-01T08:00:00.000Z']);

    // A local UNTIL rolled back past DTSTART ends the series before it begins
    assert.deepEqual(expand(parse([start, 'RRULE:FREQ=DAILY;UNTIL=20271000T100000'])), []);
    assert.deepEqual(expand(parse([start, 'RRULE:FREQ=DAILY;UNTIL=00000000T000000'])), []);
  });

  it('keeps years below 100 in DATE-TIME values', () => {
    const previousTZ = process.env.TZ;
    const parse = properties => ical.parseICS([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//TEST//early-year-date-time//EN',
      'BEGIN:VEVENT',
      'UID:early-year-date-time@test',
      'DTSTAMP:20270101T000000Z',
      ...properties,
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n'))['early-year-date-time@test'];

    try {
      process.env.TZ = 'Etc/UTC';

      for (const property of ['DTSTART:00501001T100000Z', 'DTSTART:00501001T100000', 'DTSTART;TZID=Unknown/Zone:00501001T100000']) {
        assert.equal(parse([property]).start.toISOString(), '0050-10-01T10:00:00.000Z', property);
      }

      // Date remaps years up to 99, so these sit on either side of that
      assert.equal(parse(['DTSTART:00991231T100000Z']).start.toISOString(), '0099-12-31T10:00:00.000Z');
      assert.equal(parse(['DTSTART:01000101T100000Z']).start.toISOString(), '0100-01-01T10:00:00.000Z');

      // A floating value under a VTIMEZONE that resolves to no known zone
      const underUnknownVtimezone = ical.parseICS([
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VTIMEZONE',
        'TZID:Unknown/Zone',
        'END:VTIMEZONE',
        'BEGIN:VEVENT',
        'UID:early-year-vtimezone@test',
        'DTSTART:00501001T100000',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n'))['early-year-vtimezone@test'];
      assert.equal(underUnknownVtimezone.start.toISOString(), '0050-10-01T10:00:00.000Z');

      assert.equal(parse(['DTSTART:20270101T100000Z', 'DTEND:00501001T100000Z']).end.toISOString(), '0050-10-01T10:00:00.000Z');
      assert.ok(parse(['DTSTART:20270101T100000Z', 'RRULE:FREQ=DAILY;COUNT=2', 'EXDATE:00501001T100000Z']).exdate['0050-10-01']);

      // The series keeps its first year and still recurs on the same date
      const series = parse(['DTSTART:00011225T100000Z', 'RRULE:FREQ=YEARLY']);
      assert.equal(series.start.toISOString(), '0001-12-25T10:00:00.000Z');
      const instances = ical.expandRecurringEvent(series, {
        from: new Date('2027-01-01T00:00:00Z'),
        to: new Date('2027-12-31T23:59:59Z'),
      });
      assert.deepEqual(instances.map(instance => instance.start.toISOString()), ['2027-12-25T10:00:00.000Z']);

      // A zero date rolling back past year 0 must not abort the calendar
      assert.ok(parse(['DTSTART;VALUE=DATE:00000000', 'RRULE:FREQ=YEARLY']).rrule);
    } finally {
      if (previousTZ === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = previousTZ;
      }
    }
  });

  it('parses and expands VALUE=DATE events with years below 1000 (zero-padded 4DIGIT, obsidian-ics#263)', () => {
    // RFC 5545 defines date-fullyear as exactly 4DIGIT (0000-9999), so
    // "09350928" is a valid all-day date. Before the fix, buildDateOnlyStamp()
    // re-serialized the parsed Date with an un-padded year (String(935) ->
    // "935"), producing a 7-char stamp "9350928" that rrule-temporal re-split
    // at fixed 4/2/2 positions into "9350-92-8", throwing
    // RangeError: Cannot parse: 9350-92-8 and dropping the whole calendar.
    //
    const previousTZ = process.env.TZ;
    process.env.TZ = 'Etc/UTC';

    const parseDateOnlyYearly = year => ical.parseICS([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      `PRODID:-//TEST//date-only-${year}//EN`,
      'BEGIN:VEVENT',
      `UID:date-only-${year}@test`,
      'DTSTAMP:20250101T000000Z',
      `DTSTART;VALUE=DATE:${year}0928`,
      'RRULE:FREQ=YEARLY',
      `SUMMARY:All-day event in ${year}`,
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n'));

    try {
      // Early years exercise both zero-padding and the Date constructor offset;
      // 1000/9999 check that ordinary four-digit years still work.
      for (const year of ['0000', '0001', '0004', '0099', '0100', '0935', '0999', '1000', '9999']) {
        const parsed = parseDateOnlyYearly(year);
        const event = findFirstVevent(parsed);
        assert.ok(event, `event for year ${year} should exist`);

        const lowYear = Number(year);
        assert.equal(event.start.getFullYear(), lowYear, `year ${year} should round-trip`);
        assert.equal(event.start.getMonth(), 8, `month for ${year} should be September`);
        assert.equal(event.start.getDate(), 28, `day for ${year} should be 28`);
        assert.equal(event.start.dateOnly, true, `year ${year} should be date-only`);
        assert.equal(event.end.getFullYear(), lowYear);
        assert.equal(event.end.getMonth(), 8);
        assert.equal(event.end.getDate(), 29);

        // Recurrence expansion must work for the original (low) year too.
        const occurrences = event.rrule.between(
          new Date(`${year}-01-01T00:00:00Z`),
          new Date(`${year}-12-31T23:59:59Z`),
          true,
        );
        assert.equal(occurrences.length, 1, `year ${year} should expand to one yearly occurrence`);
        assert.equal(occurrences[0].getFullYear(), lowYear, `occurrence year for ${year}`);
        assert.equal(occurrences[0].getMonth(), 8, `occurrence month for ${year}`);
        assert.equal(occurrences[0].getDate(), 28, `occurrence day for ${year}`);
      }
    } finally {
      if (previousTZ === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = previousTZ;
      }
    }
  });
  it('searches the rule of an all-day event by local days in every host timezone', () => {
    const previousTZ = process.env.TZ;
    const day = date => [date.getFullYear(), date.getMonth() + 1, date.getDate()];
    try {
      // In Cairo the clocks go from 00:00 to 01:00 on Friday, April 24, 2026
      for (const zone of ['Etc/UTC', 'America/Los_Angeles', 'Europe/Berlin', 'Asia/Tokyo', 'Africa/Cairo']) {
        process.env.TZ = zone;
        const {rrule} = findFirstVevent(ical.parseICS([
          'BEGIN:VCALENDAR',
          'VERSION:2.0',
          'BEGIN:VEVENT',
          'UID:all-day-search',
          'DTSTART;VALUE=DATE:20260417',
          'RRULE:FREQ=WEEKLY',
          'END:VEVENT',
          'END:VCALENDAR',
        ].join('\r\n')));
        const [first, second, third] = rrule.between(new Date(2026, 3, 1), new Date(2026, 4, 2));
        assert.deepEqual([first, second, third].map(date => day(date)), [[2026, 4, 17], [2026, 4, 24], [2026, 5, 1]], zone);

        assert.deepEqual(rrule.after(first), second, zone);
        assert.deepEqual(rrule.after(first, true), first, zone);
        assert.deepEqual(rrule.after(new Date(2026, 3, 17, 12)), second, zone);
        assert.deepEqual(rrule.before(third), second, zone);
        assert.deepEqual(rrule.before(second), first, zone);
        assert.deepEqual(rrule.before(third, true), third, zone);
        assert.deepEqual(rrule.between(first, third), [second], zone);
        assert.deepEqual(rrule.between(second, new Date(2026, 3, 24, 23, 59, 59), true), [second], zone);
      }
    } finally {
      if (previousTZ === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = previousTZ;
      }
    }
  });
  it('does not take the second midnight of a day for its start when it searches an all-day rule', () => {
    const previousTZ = process.env.TZ;
    try {
      // In Havana the clocks go from 01:00 back to 00:00 on Sunday, November 1, 2026
      process.env.TZ = 'America/Havana';
      const {rrule} = findFirstVevent(ical.parseICS([
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VEVENT',
        'UID:all-day-second-midnight',
        'DTSTART;VALUE=DATE:20261030',
        'RRULE:FREQ=DAILY',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n')));
      const firstMidnight = new Date('2026-11-01T04:00:00.000Z');
      const secondMidnight = new Date('2026-11-01T05:00:00.000Z');
      const iso = date => date.toISOString();

      assert.equal(iso(rrule.before(secondMidnight)), '2026-11-01T04:00:00.000Z');
      assert.equal(iso(rrule.after(secondMidnight, true)), '2026-11-02T05:00:00.000Z');
      assert.deepEqual(rrule.between(new Date(2026, 9, 31, 12), secondMidnight).map(date => iso(date)), ['2026-11-01T04:00:00.000Z']);
      assert.equal(iso(rrule.before(firstMidnight)), '2026-10-31T04:00:00.000Z');
      assert.equal(iso(rrule.after(firstMidnight, true)), '2026-11-01T04:00:00.000Z');
    } finally {
      if (previousTZ === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = previousTZ;
      }
    }
  });
  it('preserves early all-day leap dates, year boundaries and exclusions across host timezones', () => {
    const previousTZ = process.env.TZ;
    const local = stamp => {
      const date = new Date(0);
      date.setFullYear(Number(stamp.slice(0, 4)), Number(stamp.slice(4, 6)) - 1, Number(stamp.slice(6, 8)));
      date.setHours(0, 0, 0, 0);
      return date;
    };

    const fields = date => [date.getFullYear(), date.getMonth() + 1, date.getDate()];
    try {
      for (const zone of ['Etc/UTC', 'America/New_York', 'Europe/Prague']) {
        process.env.TZ = zone;
        for (const [start, end, expected] of [
          ['00000229', '00000301', [0, 2, 29]],
          ['00040229', '00040301', [4, 2, 29]],
          ['00991231', '01000101', [99, 12, 31]],
        ]) {
          for (const explicitEnd of [false, true]) {
            const lines = [
              'BEGIN:VCALENDAR',
              'VERSION:2.0',
              'BEGIN:VEVENT',
              'UID:early-year',
              `DTSTART;VALUE=DATE:${start}`,
              ...(explicitEnd ? [`DTEND;VALUE=DATE:${end}`] : []),
              'RRULE:FREQ=YEARLY;COUNT=2',
              'END:VEVENT',
              'END:VCALENDAR',
            ];
            const event = findFirstVevent(ical.parseICS(lines.join('\r\n')));
            assert.deepEqual(fields(event.start), expected, zone);
            assert.deepEqual(fields(event.end), fields(local(end)), zone);
            assert.deepEqual(fields(event.rrule.all()[0]), expected, zone);
            const instances = ical.expandRecurringEvent(event, {from: local(start), to: local(end)});
            assert.equal(instances.length, 1, zone);
            assert.deepEqual(fields(instances[0].start), expected, zone);
            assert.deepEqual(fields(instances[0].end), fields(local(end)), zone);

            lines.splice(lines.indexOf('END:VEVENT'), 0, `EXDATE;VALUE=DATE:${start}`);
            const excluded = findFirstVevent(ical.parseICS(lines.join('\r\n')));
            assert.equal(ical.expandRecurringEvent(excluded, {from: local(start), to: local(end)}).length, 0, zone);
          }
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
});
