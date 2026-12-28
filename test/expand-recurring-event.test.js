import assert from 'node:assert';
import path from 'node:path';
import process from 'node:process';
import {fileURLToPath} from 'node:url';
import {describe, it} from 'mocha';
import ical from 'node-ical';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

describe('expandRecurringEvent', () => {
  describe('Basic functionality', () => {
    it('should expand a simple daily recurring event', () => {
      const events = ical.sync.parseFile(path.join(__dirname, 'fixtures', 'test_daily_recurring.ics'));
      const event = Object.values(events).find(event => event.type === 'VEVENT');

      const instances = ical.expandRecurringEvent(event, {
        from: new Date(2025, 0, 1),
        to: new Date(2025, 0, 7), // Inclusive: Jan 1 through Jan 7
      });

      assert.strictEqual(instances.length, 7, 'Should return 7 daily instances');
      assert.strictEqual(instances[0].summary, event.summary);
      assert.strictEqual(instances[0].isRecurring, true);
      assert.strictEqual(instances[0].isOverride, false);
    });

    it('should handle non-recurring events (return single instance)', () => {
      const events = ical.sync.parseFile(path.join(__dirname, 'fixtures', 'multi-event-basic.ics'));
      const event = Object.values(events).find(event => event.type === 'VEVENT' && !event.rrule);

      const instances = ical.expandRecurringEvent(event, {
        from: new Date(2011, 2, 1),
        to: new Date(2011, 5, 1),
      });

      assert.strictEqual(instances.length, 1, 'Should return single instance for non-recurring event');
      assert.strictEqual(instances[0].isRecurring, false);
      assert.strictEqual(instances[0].event, event);
    });

    it('should return empty array if event outside date range', () => {
      const events = ical.sync.parseFile(path.join(__dirname, 'fixtures', 'multi-event-basic.ics'));
      const event = Object.values(events).find(event => event.type === 'VEVENT' && !event.rrule);

      const instances = ical.expandRecurringEvent(event, {
        from: new Date(2020, 0, 1),
        to: new Date(2020, 11, 31),
      });

      assert.strictEqual(instances.length, 0, 'Should return empty array for out-of-range event');
    });
  });

  describe('Return value structure', () => {
    it('should return instances with all required properties', () => {
      const events = ical.sync.parseFile(path.join(__dirname, 'fixtures', 'festival-multiday-rrule.ics')); // Has RRULE
      const event = Object.values(events).find(event => event.type === 'VEVENT' && event.rrule);

      const instances = ical.expandRecurringEvent(event, {
        from: new Date(2011, 7, 1),
        to: new Date(2011, 8, 1),
      });

      assert.ok(instances.length > 0, 'Should have instances');

      const instance = instances[0];
      assert.ok(instance.start instanceof Date, 'start should be a Date');
      assert.ok(instance.end instanceof Date, 'end should be a Date');
      assert.strictEqual(typeof instance.summary, 'string', 'summary should be a string');
      assert.strictEqual(typeof instance.isFullDay, 'boolean', 'isFullDay should be a boolean');
      assert.strictEqual(typeof instance.isRecurring, 'boolean', 'isRecurring should be a boolean');
      assert.strictEqual(typeof instance.isOverride, 'boolean', 'isOverride should be a boolean');
      assert.ok(instance.event, 'event reference should be present');
      assert.strictEqual(instance.event.type, 'VEVENT', 'event should be a VEVENT');
    });

    it('should set isFullDay correctly for date-only events', () => {
      // Test with full-day event (datetype: 'date')
      const events = ical.sync.parseFile(path.join(__dirname, 'fixtures', 'multi-event-basic.ics'));
      const event = Object.values(events).find(event => event.type === 'VEVENT' && event.datetype === 'date');

      const instances = ical.expandRecurringEvent(event, {
        from: new Date(2011, 2, 1),
        to: new Date(2011, 5, 1),
      });

      assert.ok(instances.length > 0, 'Should find at least one date-only event');
      const fullDayEvent = instances.find(i => i.isFullDay);
      assert.ok(fullDayEvent, 'Should have at least one full-day event');
      assert.strictEqual(fullDayEvent.isFullDay, true, 'Date-only event should have isFullDay=true');
    });

    it('should set isFullDay correctly for date-time events', () => {
      // Test with timed event (datetype: 'date-time')
      const events = ical.sync.parseFile(path.join(__dirname, 'fixtures', 'meetup-timed-tz.ics'));
      const event = Object.values(events).find(event => event.type === 'VEVENT' && event.datetype === 'date-time');

      const instances = ical.expandRecurringEvent(event, {
        from: new Date(2011, 10, 1),
        to: new Date(2011, 11, 1),
      });

      assert.ok(instances.length > 0);
      assert.strictEqual(instances[0].isFullDay, false, 'Date-time event should have isFullDay=false');
    });

    it('should include summary property from event', () => {
      const events = ical.sync.parseFile(path.join(__dirname, 'fixtures', 'festival-multiday-rrule.ics'));
      const event = Object.values(events).find(event => event.type === 'VEVENT' && event.summary);

      const instances = ical.expandRecurringEvent(event, {
        from: new Date(2011, 7, 1),
        to: new Date(2011, 8, 1),
      });

      assert.ok(instances.length > 0);
      assert.strictEqual(instances[0].summary, event.summary);
    });
  });

  describe('EXDATE handling', () => {
    it('should exclude dates in EXDATE by default', () => {
      const events = ical.sync.parseFile(path.join(__dirname, 'fixtures', 'daily-count-exdate-recurrence-id.ics')); // Has EXDATE
      const event = Object.values(events).find(event => event.type === 'VEVENT' && event.exdate);

      const instances = ical.expandRecurringEvent(event, {
        from: new Date(2013, 9, 1),
        to: new Date(2013, 9, 31),
      });

      // Verify that EXDATE dates are not in the results
      const exdateKeys = Object.keys(event.exdate);
      for (const instance of instances) {
        const year = instance.start.getFullYear();
        const month = String(instance.start.getMonth() + 1).padStart(2, '0');
        const day = String(instance.start.getDate()).padStart(2, '0');
        const dateKey = `${year}-${month}-${day}`;

        assert.ok(!exdateKeys.includes(dateKey), `Instance ${dateKey} should be excluded by EXDATE`);
      }
    });

    it('should include EXDATE dates when excludeExdates=false', () => {
      const events = ical.sync.parseFile(path.join(__dirname, 'fixtures', 'daily-count-exdate-recurrence-id.ics'));
      const event = Object.values(events).find(event => event.type === 'VEVENT' && event.exdate);

      const withExclusion = ical.expandRecurringEvent(event, {
        from: new Date(2015, 6, 1),
        to: new Date(2015, 6, 31),
        excludeExdates: true,
      });

      const withoutExclusion = ical.expandRecurringEvent(event, {
        from: new Date(2015, 6, 1),
        to: new Date(2015, 6, 31),
        excludeExdates: false,
      });

      assert.ok(
        withoutExclusion.length > withExclusion.length,
        'Should have more instances when excludeExdates=false',
      );
    });

    it('should exclude the correct full-day instance for Exchange/O365 EXDATE with timezone', () => {
      const ics = [
        'BEGIN:VCALENDAR',
        'METHOD:PUBLISH',
        'PRODID:Microsoft Exchange Server 2010',
        'VERSION:2.0',
        'X-WR-CALNAME:Kalender',
        'BEGIN:VTIMEZONE',
        'TZID:W. Europe Standard Time',
        'BEGIN:STANDARD',
        'DTSTART:16010101T030000',
        'TZOFFSETFROM:+0200',
        'TZOFFSETTO:+0100',
        'RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=10',
        'END:STANDARD',
        'BEGIN:DAYLIGHT',
        'DTSTART:16010101T020000',
        'TZOFFSETFROM:+0100',
        'TZOFFSETTO:+0200',
        'RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=3',
        'END:DAYLIGHT',
        'END:VTIMEZONE',
        'BEGIN:VEVENT',
        String.raw`DESCRIPTION:\n`,
        'RRULE:FREQ=DAILY;UNTIL=20260222T230000Z;INTERVAL=1',
        'EXDATE;TZID=W. Europe Standard Time:20260218T000000',
        'UID:040000008200E00074C5B7101A82E008000000006604E89FF09DDC010000000000000000100000007D7F17AB9D66A54C9F0B00B70CEEF454',
        'SUMMARY:Test - Recurr - Whole day - With one exception',
        'DTSTART;VALUE=DATE:20260216',
        'DTEND;VALUE=DATE:20260217',
        'CLASS:PUBLIC',
        'PRIORITY:5',
        'DTSTAMP:20260214T204054Z',
        'TRANSP:TRANSPARENT',
        'STATUS:CONFIRMED',
        'SEQUENCE:0',
        'LOCATION:',
        'X-MICROSOFT-CDO-ALLDAYEVENT:TRUE',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n');

      const events = ical.sync.parseICS(ics);
      const event = Object.values(events).find(event => event.type === 'VEVENT');

      const instances = ical.expandRecurringEvent(event, {
        from: new Date(2026, 1, 15),
        to: new Date(2026, 1, 23),
        excludeExdates: true,
      });

      const starts = new Set(instances.map(instance => [
        instance.start.getFullYear(),
        String(instance.start.getMonth() + 1).padStart(2, '0'),
        String(instance.start.getDate()).padStart(2, '0'),
      ].join('-')));

      assert.ok(!starts.has('2026-02-18'), 'EXDATE day (2026-02-18) should be excluded');
      assert.ok(starts.has('2026-02-17'), 'Previous day (2026-02-17) should still be included');
    });

    it('should keep a DATE EXDATE when a floating midnight EXDATE falls on the same day', () => {
      const exdates = ['EXDATE;VALUE=DATE:20240108', 'EXDATE:20240108T000000'];
      const previousTZ = process.env.TZ;
      try {
        for (const zone of ['Etc/UTC', 'Europe/Berlin', 'America/New_York']) {
          process.env.TZ = zone;
          for (const lines of [exdates, exdates.toReversed()]) {
            const ics = [
              'BEGIN:VCALENDAR',
              'VERSION:2.0',
              'PRODID:-//Test//DATE and floating EXDATE//EN',
              'BEGIN:VEVENT',
              'UID:date-and-floating-exdate@test',
              'DTSTAMP:20240101T000000Z',
              'DTSTART:20240107T140000',
              'DTEND:20240107T150000',
              'RRULE:FREQ=DAILY;COUNT=3',
              ...lines,
              'SUMMARY:Afternoon series',
              'END:VEVENT',
              'END:VCALENDAR',
            ].join('\r\n');
            const event = Object.values(ical.sync.parseICS(ics)).find(item => item.type === 'VEVENT');

            assert.strictEqual(event.exdate['2024-01-08'].dateOnly, true, `${zone} ${lines[0]}: DATE entry kept`);
            const days = ical.expandRecurringEvent(event, {
              from: new Date(2024, 0, 6),
              to: new Date(2024, 0, 12),
            }).map(instance => instance.start.getDate());
            assert.deepStrictEqual(days, [7, 9], `${zone} ${lines[0]}: 2024-01-08 excluded`);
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

    it('should key floating EXDATE and RECURRENCE-ID values by their written date in any host timezone', () => {
      // A floating DATE-TIME (no TZID, no "Z") is parsed in the host timezone, so its
      // date key must come from local date parts, not from the UTC date of that instant.
      const ics = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Test//floating EXDATE//EN',
        'BEGIN:VEVENT',
        'UID:floating-allday@test',
        'DTSTAMP:20240101T000000Z',
        'DTSTART;VALUE=DATE:20240101',
        'DTEND;VALUE=DATE:20240102',
        'RRULE:FREQ=WEEKLY;COUNT=4',
        'EXDATE:20240108T000000',
        'SUMMARY:All-day series',
        'END:VEVENT',
        'BEGIN:VEVENT',
        'UID:floating-allday@test',
        'DTSTAMP:20240101T000000Z',
        'RECURRENCE-ID:20240115T000000',
        'DTSTART;VALUE=DATE:20240116',
        'DTEND;VALUE=DATE:20240117',
        'SUMMARY:Moved',
        'END:VEVENT',
        'BEGIN:VEVENT',
        'UID:floating-timed@test',
        'DTSTAMP:20240101T000000Z',
        'DTSTART:20240101T230000',
        'DTEND:20240101T233000',
        'RRULE:FREQ=DAILY;COUNT=3',
        'EXDATE:20240102T230000',
        'SUMMARY:Late series',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n');
      const localDay = date => [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, '0'),
        String(date.getDate()).padStart(2, '0'),
      ].join('-');

      const previousTZ = process.env.TZ;
      try {
        for (const zone of ['Etc/UTC', 'Europe/Berlin', 'Pacific/Auckland', 'America/New_York']) {
          process.env.TZ = zone;
          const events = Object.values(ical.sync.parseICS(ics));
          const allDay = events.find(event => event.uid === 'floating-allday@test');
          const timed = events.find(event => event.uid === 'floating-timed@test');

          assert.ok(allDay.exdate['2024-01-08'], `${zone}: EXDATE key 2024-01-08`);
          assert.ok(allDay.recurrences['2024-01-15'], `${zone}: RECURRENCE-ID key 2024-01-15`);
          assert.ok(timed.exdate['2024-01-02'], `${zone}: EXDATE key 2024-01-02`);

          const instances = ical.expandRecurringEvent(allDay, {
            from: new Date(2023, 11, 31),
            to: new Date(2024, 0, 31),
          });
          assert.deepStrictEqual(
            instances.map(instance => localDay(instance.start)),
            ['2024-01-01', '2024-01-16', '2024-01-22'],
            `${zone}: expanded all-day instances`,
          );
        }
      } finally {
        if (previousTZ === undefined) {
          delete process.env.TZ;
        } else {
          process.env.TZ = previousTZ;
        }
      }
    });

    it('should keep four-digit years in EXDATE date keys before year 1000', () => {
      const ics = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Test//early year EXDATE//EN',
        'BEGIN:VEVENT',
        'UID:early-year@test',
        'DTSTAMP:20240101T000000Z',
        'DTSTART;VALUE=DATE:00010101',
        'RRULE:FREQ=WEEKLY;COUNT=3',
        'EXDATE:00010108T000000',
        'EXDATE;VALUE=DATE:00010115',
        'SUMMARY:Early series',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n');
      const event = Object.values(ical.sync.parseICS(ics)).find(item => item.uid === 'early-year@test');

      assert.ok(event.exdate['0001-01-08'], 'floating EXDATE key 0001-01-08');
      assert.ok(event.exdate['0001-01-15'], 'DATE EXDATE key 0001-01-15');
      assert.strictEqual(event.exdate['1-01-08'], undefined);
    });

    it('should exclude timed event instance when EXDATE crosses UTC midnight due to DST offset (PST UTC-8)', () => {
      // Weekly event at 16:00 America/Los_Angeles.
      // After the PDT→PST switch on Nov 5 2023, 16:00 PST = 2023-11-09T00:00:00Z —
      // the UTC date is one day ahead of the local calendar date (Nov 8 local, Nov 9 UTC).
      //
      // The EXDATE parser stores two keys for this entry:
      //   "2023-11-08"               ← local calendar date via getDateKey() with Temporal
      //   "2023-11-09T00:00:00.000Z" ← full ISO string
      //
      // generateDateKey() on the RRULE-generated Date (no .tz) returns "2023-11-09"
      // (UTC date portion), which matches neither stored key without the full-ISO fallback.
      // The fix adds `|| event.exdate[date.toISOString()]` to catch this case.
      const ics = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Test//EXDATE DST crossing//EN',
        'BEGIN:VTIMEZONE',
        'TZID:America/Los_Angeles',
        'BEGIN:DAYLIGHT',
        'DTSTART:19700308T020000',
        'RRULE:FREQ=YEARLY;BYDAY=2SU;BYMONTH=3',
        'TZOFFSETFROM:-0800',
        'TZOFFSETTO:-0700',
        'TZNAME:PDT',
        'END:DAYLIGHT',
        'BEGIN:STANDARD',
        'DTSTART:19701101T020000',
        'RRULE:FREQ=YEARLY;BYDAY=1SU;BYMONTH=11',
        'TZOFFSETFROM:-0700',
        'TZOFFSETTO:-0800',
        'TZNAME:PST',
        'END:STANDARD',
        'END:VTIMEZONE',
        'BEGIN:VEVENT',
        'UID:exdate-dst-timed-crossing@node-ical-test',
        'SUMMARY:Weekly 4pm LA',
        'DTSTART;TZID=America/Los_Angeles:20231025T160000',
        'DTEND;TZID=America/Los_Angeles:20231025T170000',
        'RRULE:FREQ=WEEKLY',
        // Nov 8 16:00 PST = 2023-11-09T00:00:00Z (UTC date one ahead of local date)
        'EXDATE;TZID=America/Los_Angeles:20231108T160000',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n');

      const events = ical.sync.parseICS(ics);
      const event = Object.values(events).find(calEvent => calEvent.type === 'VEVENT');

      assert.ok(event, 'Event should be parsed');
      assert.ok(event.exdate, 'Event should have EXDATE');

      const instances = ical.expandRecurringEvent(event, {
        from: new Date(2023, 9, 20), // Oct 20
        to: new Date(2023, 10, 20), // Nov 20
        excludeExdates: true,
      });

      // The Nov 8 PST occurrence is represented in UTC as 2023-11-09T00:00:00.000Z.
      // It must be excluded by the EXDATE.
      const hasExcludedInstance = instances.some(instance => instance.start.toISOString() === '2023-11-09T00:00:00.000Z');
      assert.ok(
        !hasExcludedInstance,
        'Instance at 2023-11-09T00:00:00Z (= Nov 8 16:00 PST) should be excluded by EXDATE',
      );

      // The adjacent occurrences should still be present.
      const hasOct25 = instances.some(instance => instance.start.toISOString() === '2023-10-25T23:00:00.000Z');
      assert.ok(hasOct25, 'Oct 25 16:00 PDT instance (2023-10-25T23:00:00Z) should be present');

      const hasNov15 = instances.some(instance => instance.start.toISOString() === '2023-11-16T00:00:00.000Z');
      assert.ok(hasNov15, 'Nov 15 16:00 PST instance (2023-11-16T00:00:00Z) should be present');
    });

    it('should only exclude the exact timed instance when two instances share a calendar date', () => {
      // Regression test: when an event generates two instances on the same calendar date
      // (e.g. BYHOUR=9,15), only the instance whose timestamp matches the EXDATE should be
      // excluded.  The old code looked up exdate by date-only key and wrongly excluded both.
      const event = {
        type: 'VEVENT',
        uid: 'exdate-two-per-day@test',
        summary: 'Twice Daily',
        start: new Date('2025-01-13T09:00:00.000Z'),
        end: new Date('2025-01-13T10:00:00.000Z'),
        rrule: {
          freq: 'DAILY',
          between(_start, _end) {
            return [
              new Date('2025-01-13T09:00:00.000Z'),
              new Date('2025-01-13T15:00:00.000Z'),
              new Date('2025-01-14T09:00:00.000Z'),
              new Date('2025-01-14T15:00:00.000Z'),
            ];
          },
        },
        // EXDATE targets only the 09:00 instance on Jan 13.
        // ical.js stores timed EXDATEs under both the ISO key and the date-only key;
        // only the ISO key should be used for timed-event lookup.
        exdate: {
          '2025-01-13T09:00:00.000Z': new Date('2025-01-13T09:00:00.000Z'),
          '2025-01-13': new Date('2025-01-13T09:00:00.000Z'),
        },
      };

      const instances = ical.expandRecurringEvent(event, {
        from: new Date('2025-01-13T00:00:00Z'),
        to: new Date('2025-01-14T23:59:59Z'),
        excludeExdates: true,
      });

      const isos = new Set(instances.map(i => i.start.toISOString()));

      assert.ok(!isos.has('2025-01-13T09:00:00.000Z'), 'Jan 13 09:00 should be excluded (matches EXDATE)');
      assert.ok(isos.has('2025-01-13T15:00:00.000Z'), 'Jan 13 15:00 should NOT be excluded (different time)');
      assert.ok(isos.has('2025-01-14T09:00:00.000Z'), 'Jan 14 09:00 should be present (different day)');
      assert.ok(isos.has('2025-01-14T15:00:00.000Z'), 'Jan 14 15:00 should be present');
    });

    it('should exclude timed event instance when EXDATE falls in the repeated DST hour (Berlin fall-back)', () => {
      // 02:30 happens twice in Europe/Berlin on Oct 27 2024. Per RFC 5545 §3.3.5 a TZID time there
      // means the first occurrence (02:30 CEST = 00:30Z), which is also the instant the RRULE
      // generates. The EXDATE must resolve to that same instant to exclude it.
      const ics = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Test//EXDATE DST fall-back//EN',
        'BEGIN:VEVENT',
        'UID:exdate-dst-fall-back@node-ical-test',
        'SUMMARY:Weekly 02:30 Berlin',
        'DTSTART;TZID=Europe/Berlin:20241020T023000',
        'DTEND;TZID=Europe/Berlin:20241020T033000',
        'RRULE:FREQ=WEEKLY;COUNT=3',
        'EXDATE;TZID=Europe/Berlin:20241027T023000',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n');

      const events = ical.sync.parseICS(ics);
      const event = Object.values(events).find(calEvent => calEvent.type === 'VEVENT');

      const instances = ical.expandRecurringEvent(event, {
        from: new Date('2024-10-15T00:00:00Z'),
        to: new Date('2024-11-10T00:00:00Z'),
      });

      const isos = new Set(instances.map(instance => instance.start.toISOString()));

      assert.ok(!isos.has('2024-10-27T00:30:00.000Z'), 'Oct 27 02:30 CEST (00:30Z) should be excluded by EXDATE');
      assert.ok(isos.has('2024-10-20T00:30:00.000Z'), 'Oct 20 02:30 CEST should be present');
      assert.ok(isos.has('2024-11-03T01:30:00.000Z'), 'Nov 3 02:30 CET should be present');
      assert.strictEqual(instances.length, 2);
    });
  });

  describe('RECURRENCE-ID overrides', () => {
    it('should apply RECURRENCE-ID overrides by default', () => {
      const events = ical.sync.parseFile(path.join(__dirname, 'fixtures', 'daily-count-exdate-recurrence-id.ics')); // Has recurrences
      const event = Object.values(events).find(event => event.type === 'VEVENT' && event.recurrences);

      const instances = ical.expandRecurringEvent(event, {
        from: new Date(2015, 6, 1),
        to: new Date(2015, 6, 31),
        includeOverrides: true,
      });

      // Find an instance that should have an override
      const overriddenInstance = instances.find(i => i.isOverride);
      assert.ok(overriddenInstance, 'Should have at least one overridden instance');

      // Verify that the override event is used, not the original
      const recurrenceKeys = Object.keys(event.recurrences);
      assert.ok(recurrenceKeys.length > 0, 'Test event should have recurrences');
    });

    it('should use original event when includeOverrides=false', () => {
      const events = ical.sync.parseFile(path.join(__dirname, 'fixtures', 'daily-count-exdate-recurrence-id.ics'));
      const event = Object.values(events).find(event => event.type === 'VEVENT' && event.recurrences);

      const instances = ical.expandRecurringEvent(event, {
        from: new Date(2015, 6, 1),
        to: new Date(2015, 6, 31),
        includeOverrides: false,
      });

      // All instances should reference the original event
      for (const instance of instances) {
        assert.strictEqual(instance.isOverride, false);
        assert.strictEqual(instance.event.uid, event.uid);
      }
    });

    it('should set isOverride=true for modified instances', () => {
      const events = ical.sync.parseFile(path.join(__dirname, 'fixtures', 'daily-count-exdate-recurrence-id.ics'));
      const event = Object.values(events).find(event => event.type === 'VEVENT' && event.recurrences);

      const instances = ical.expandRecurringEvent(event, {
        from: new Date(2015, 6, 1),
        to: new Date(2015, 6, 31),
      });

      const overrides = instances.filter(i => i.isOverride);
      const normals = instances.filter(i => !i.isOverride);

      assert.ok(overrides.length > 0, 'Should have override instances');
      assert.ok(normals.length > 0, 'Should have normal instances');

      // Verify override instances have different event object
      for (const override of overrides) {
        assert.notStrictEqual(override.event, event, 'Override should have different event object');
      }
    });

    it('should use override DTSTART when available', () => {
      // Test that when an override has its own DTSTART (moved instance),
      // we use that instead of the RRULE-generated date
      const event = {
        type: 'VEVENT',
        uid: 'test-override-dtstart@test',
        summary: 'Daily Meeting',
        start: new Date('2025-01-06T10:00:00.000Z'),
        end: new Date('2025-01-06T11:00:00.000Z'),
        rrule: {
          freq: 'DAILY',
          between(_start, _end) {
            // Generate instances for Jan 6-10
            return [
              new Date('2025-01-06T10:00:00.000Z'),
              new Date('2025-01-07T10:00:00.000Z'),
              new Date('2025-01-08T10:00:00.000Z'),
              new Date('2025-01-09T10:00:00.000Z'),
              new Date('2025-01-10T10:00:00.000Z'),
            ];
          },
        },
        recurrences: {
          // Override for Jan 8 - moved to 14:00.
          // ical.js stores RECURRENCE-ID overrides under both the ISO key (the precise
          // occurrence timestamp) and the date-only key (dual-key strategy).
          '2025-01-08T10:00:00.000Z': {
            type: 'VEVENT',
            uid: 'test-override-dtstart@test',
            summary: 'Daily Meeting (Moved)',
            start: new Date('2025-01-08T14:00:00.000Z'), // Different time!
            end: new Date('2025-01-08T15:00:00.000Z'),
          },
          // Date-only key alias (mirrors what ical.js stores)
          '2025-01-08': {
            type: 'VEVENT',
            uid: 'test-override-dtstart@test',
            summary: 'Daily Meeting (Moved)',
            start: new Date('2025-01-08T14:00:00.000Z'),
            end: new Date('2025-01-08T15:00:00.000Z'),
          },
        },
      };

      const instances = ical.expandRecurringEvent(event, {
        from: new Date(2025, 0, 6),
        to: new Date(2025, 0, 10),
      });

      const jan8Instance = instances.find(i => i.start.getUTCDate() === 8);

      assert.ok(jan8Instance, 'Should have instance for Jan 8');
      assert.strictEqual(jan8Instance.isOverride, true);

      // The start time should be 14:00 UTC, not 10:00 UTC
      assert.strictEqual(jan8Instance.start.getUTCHours(), 14, 'Should use override DTSTART time (14:00)');
      assert.strictEqual(jan8Instance.end.getUTCHours(), 15, 'Should use override end time (15:00)');
      assert.strictEqual(jan8Instance.summary, 'Daily Meeting (Moved)');
    });

    it('should apply RECURRENCE-ID override only to the matching timed instance when two share a date', () => {
      // Regression test: when two instances fall on the same calendar date, a RECURRENCE-ID
      // override keyed to the 09:00 instance must not bleed into the 15:00 instance.
      // The old code resolved overrides by date-only key, returning the same override for both.
      const event = {
        type: 'VEVENT',
        uid: 'recurrence-id-two-per-day@test',
        summary: 'Base Event',
        start: new Date('2025-01-08T09:00:00.000Z'),
        end: new Date('2025-01-08T10:00:00.000Z'),
        rrule: {
          freq: 'DAILY',
          between(_start, _end) {
            return [
              new Date('2025-01-08T09:00:00.000Z'),
              new Date('2025-01-08T15:00:00.000Z'),
            ];
          },
        },
        // Override only the 09:00 instance.
        // ical.js stores RECURRENCE-ID overrides under both the full ISO key
        // and the date-only key; the ISO key must take precedence in lookup.
        recurrences: {
          '2025-01-08T09:00:00.000Z': {
            type: 'VEVENT',
            uid: 'recurrence-id-two-per-day@test',
            summary: 'Morning Override',
            start: new Date('2025-01-08T09:00:00.000Z'),
            end: new Date('2025-01-08T10:00:00.000Z'),
          },
          '2025-01-08': {
            type: 'VEVENT',
            uid: 'recurrence-id-two-per-day@test',
            summary: 'Morning Override',
            start: new Date('2025-01-08T09:00:00.000Z'),
            end: new Date('2025-01-08T10:00:00.000Z'),
          },
        },
      };

      const instances = ical.expandRecurringEvent(event, {
        from: new Date('2025-01-08T00:00:00Z'),
        to: new Date('2025-01-08T23:59:59Z'),
        includeOverrides: true,
      });

      assert.strictEqual(instances.length, 2, 'Both instances should be present');

      const morning = instances.find(i => i.start.getUTCHours() === 9);
      const afternoon = instances.find(i => i.start.getUTCHours() === 15);

      assert.ok(morning, 'Morning instance should exist');
      assert.ok(afternoon, 'Afternoon instance should exist');

      assert.strictEqual(morning.isOverride, true, 'Morning should use override');
      assert.strictEqual(morning.event.summary, 'Morning Override', 'Morning should have override summary');

      assert.strictEqual(afternoon.isOverride, false, 'Afternoon should NOT use override');
      assert.strictEqual(afternoon.event.summary, 'Base Event', 'Afternoon should have base event summary');
    });

    it('should apply RECURRENCE-ID override when it falls in the repeated DST hour (Berlin fall-back)', () => {
      // As with EXDATE, a RECURRENCE-ID of 02:30 on Oct 27 2024 in Europe/Berlin means the first
      // occurrence of that time (00:30Z), the instant the RRULE generates for that day.
      const ics = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Test//RECURRENCE-ID DST fall-back//EN',
        'BEGIN:VEVENT',
        'UID:recurrence-id-dst-fall-back@node-ical-test',
        'SUMMARY:Weekly 02:30 Berlin',
        'DTSTART;TZID=Europe/Berlin:20241020T023000',
        'DTEND;TZID=Europe/Berlin:20241020T033000',
        'RRULE:FREQ=WEEKLY;COUNT=3',
        'END:VEVENT',
        'BEGIN:VEVENT',
        'UID:recurrence-id-dst-fall-back@node-ical-test',
        'SUMMARY:Weekly 02:30 Berlin (Moved)',
        'RECURRENCE-ID;TZID=Europe/Berlin:20241027T023000',
        'DTSTART;TZID=Europe/Berlin:20241027T100000',
        'DTEND;TZID=Europe/Berlin:20241027T110000',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n');

      const events = ical.sync.parseICS(ics);
      const event = Object.values(events).find(calEvent => calEvent.type === 'VEVENT');

      const instances = ical.expandRecurringEvent(event, {
        from: new Date('2024-10-15T00:00:00Z'),
        to: new Date('2024-11-10T00:00:00Z'),
      });

      const oct27 = instances.filter(instance => instance.start.toISOString().startsWith('2024-10-27'));

      assert.strictEqual(oct27.length, 1, 'Oct 27 should appear once, not also at its original 02:30');
      assert.strictEqual(oct27[0].isOverride, true, 'Oct 27 should use the override');
      assert.strictEqual(oct27[0].start.toISOString(), '2024-10-27T09:00:00.000Z', 'Should use override DTSTART time (10:00 CET)');
      assert.strictEqual(instances.length, 3);
    });
  });

  describe('RECURRENCE-ID overrides with another value type than the series', () => {
    const HOST_ZONES = ['Etc/UTC', 'Europe/Berlin', 'America/Los_Angeles', 'Pacific/Auckland'];

    // Expands the series plus its override in each host zone. Local date parts are read
    // while the zone is set, because a DATE value is midnight in the host zone.
    function forEachHostZone(series, override, [from, to], callback) {
      const previousTZ = process.env.TZ;
      try {
        for (const zone of HOST_ZONES) {
          process.env.TZ = zone;
          const data = ical.sync.parseICS([
            'BEGIN:VCALENDAR',
            'VERSION:2.0',
            'BEGIN:VEVENT',
            'UID:override-value-type@node-ical.test',
            'SUMMARY:Series',
            ...series,
            'END:VEVENT',
            'BEGIN:VEVENT',
            'UID:override-value-type@node-ical.test',
            'SUMMARY:Override',
            ...override,
            'END:VEVENT',
            'END:VCALENDAR',
          ].join('\r\n'));
          const instances = ical.expandRecurringEvent(data['override-value-type@node-ical.test'], {
            from: new Date(2024, 0, ...from),
            to: new Date(2024, 0, ...to),
          });
          callback(instances, zone);
        }
      } finally {
        if (previousTZ === undefined) {
          delete process.env.TZ;
        } else {
          process.env.TZ = previousTZ;
        }
      }
    }

    const fullDaySeries = ['DTSTART;VALUE=DATE:20240101', 'DTEND;VALUE=DATE:20240102', 'RRULE:FREQ=WEEKLY;COUNT=3'];
    const timedSeries = ['DTSTART;TZID=America/New_York:20240101T200000', 'DTEND;TZID=America/New_York:20240101T210000', 'RRULE:FREQ=WEEKLY;COUNT=3'];

    const fullDayFlags = instances => instances.map(instance => instance.isFullDay);

    function assertTimedOverride(instance, start, end, zone) {
      assert.strictEqual(instance.isOverride, true, zone);
      assert.strictEqual(instance.isFullDay, false, zone);
      assert.strictEqual(instance.start.toISOString(), start, zone);
      assert.strictEqual(instance.end.toISOString(), end, zone);
    }

    function assertFullDayOverride(instance, day, zone) {
      assert.strictEqual(instance.isOverride, true, zone);
      assert.strictEqual(instance.isFullDay, true, zone);
      assert.strictEqual(instance.start.getTime(), new Date(2024, 0, day).getTime(), zone);
      assert.strictEqual(instance.end.getTime(), new Date(2024, 0, day + 1).getTime(), zone);
    }

    it('should keep the time of a timed override in a full-day series', () => {
      const override = ['RECURRENCE-ID;VALUE=DATE:20240108', 'DTSTART;TZID=America/New_York:20240108T200000', 'DTEND;TZID=America/New_York:20240108T210000'];
      forEachHostZone(fullDaySeries, override, [[1], [31]], (instances, zone) => {
        assert.deepStrictEqual(fullDayFlags(instances), [true, false, true], zone);
        assertTimedOverride(instances[1], '2024-01-09T01:00:00.000Z', '2024-01-09T02:00:00.000Z', zone);
      });
    });

    it('should keep the time when the override comes from outside the range', () => {
      const override = ['RECURRENCE-ID;VALUE=DATE:20240108', 'DTSTART;TZID=America/New_York:20240120T120000', 'DTEND;TZID=America/New_York:20240120T130000'];
      forEachHostZone(fullDaySeries, override, [[18], [25]], (instances, zone) => {
        assert.strictEqual(instances.length, 1, zone);
        assertTimedOverride(instances[0], '2024-01-20T17:00:00.000Z', '2024-01-20T18:00:00.000Z', zone);
      });
    });

    it('should report a full-day override in a timed series as full-day', () => {
      const override = ['RECURRENCE-ID;TZID=America/New_York:20240108T200000', 'DTSTART;VALUE=DATE:20240110', 'DTEND;VALUE=DATE:20240111'];
      // The range starts at 09:00 that day: a full-day event counts by its calendar day
      forEachHostZone(timedSeries, override, [[10, 9], [12]], (instances, zone) => {
        assert.strictEqual(instances.length, 1, zone);
        assertFullDayOverride(instances[0], 10, zone);
      });
      forEachHostZone(timedSeries, override, [[1], [31]], (instances, zone) => {
        assert.deepStrictEqual(fullDayFlags(instances), [false, true, false], zone);
        assertFullDayOverride(instances[1], 10, zone);
      });
    });

    it('should use the type of the series for an override without a datetype', () => {
      const event = ical.sync.parseICS([
        'BEGIN:VCALENDAR',
        'BEGIN:VEVENT',
        'UID:no-datetype@node-ical.test',
        ...fullDaySeries,
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n'))['no-datetype@node-ical.test'];
      event.recurrences = {'2024-01-08': {start: new Date('2024-01-09T00:00:00.000Z'), end: new Date('2024-01-10T00:00:00.000Z')}};

      const instances = ical.expandRecurringEvent(event, {from: new Date(2024, 0, 1), to: new Date(2024, 0, 31)});
      assertFullDayOverride(instances[1], 9);
    });
  });

  describe('EXDATE for an occurrence that has a RECURRENCE-ID override', () => {
    const timedSeries = ['DTSTART;TZID=America/New_York:20240101T200000', 'DTEND;TZID=America/New_York:20240101T210000', 'RRULE:FREQ=WEEKLY;COUNT=3'];
    const fullDaySeries = ['DTSTART;VALUE=DATE:20240101', 'DTEND;VALUE=DATE:20240102', 'RRULE:FREQ=WEEKLY;COUNT=3'];
    const timedId = 'RECURRENCE-ID;TZID=America/New_York:20240108T200000';
    const fullDayId = 'RECURRENCE-ID;VALUE=DATE:20240108';
    const timedStart = ['DTSTART;TZID=America/New_York:20240110T120000', 'DTEND;TZID=America/New_York:20240110T130000'];
    const fullDayStart = ['DTSTART;VALUE=DATE:20240110', 'DTEND;VALUE=DATE:20240111'];
    const timedExdate = 'EXDATE;TZID=America/New_York:20240108T200000';
    const fullDayExdate = 'EXDATE;VALUE=DATE:20240108';

    function expandSummaries(series, override, options) {
      const data = ical.sync.parseICS([
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VEVENT',
        'UID:excluded-override@node-ical.test',
        'SUMMARY:Series',
        ...series,
        'END:VEVENT',
        'BEGIN:VEVENT',
        'UID:excluded-override@node-ical.test',
        'SUMMARY:Override',
        ...override,
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n'));
      return ical.expandRecurringEvent(data['excluded-override@node-ical.test'], {
        from: new Date(2024, 0, 1),
        to: new Date(2024, 0, 31),
        ...options,
      }).map(instance => instance.summary);
    }

    const excludedCases = [
      ['a timed series', [...timedSeries, timedExdate], [timedId, ...timedStart]],
      // 20:00 in New York is already Jan 9 in UTC
      ['a timed series with a DATE EXDATE', [...timedSeries, fullDayExdate], [timedId, ...timedStart]],
      ['a timed series with a full-day override', [...timedSeries, timedExdate], [timedId, ...fullDayStart]],
      ['a timed series with a DATE RECURRENCE-ID', [...timedSeries, fullDayExdate], [fullDayId, ...timedStart]],
      ['a full-day series', [...fullDaySeries, fullDayExdate], [fullDayId, ...fullDayStart]],
      ['a full-day series with a timed override', [...fullDaySeries, fullDayExdate], [fullDayId, ...timedStart]],
    ];

    for (const [name, series, override] of excludedCases) {
      it(`should leave out the override in ${name}`, () => {
        assert.deepStrictEqual(expandSummaries(series, override), ['Series', 'Series']);
      });
    }

    it('should leave out an excluded override when only its new start is in the range', () => {
      const range = {from: new Date(2024, 0, 10), to: new Date(2024, 0, 12)};
      assert.deepStrictEqual(expandSummaries([...timedSeries, timedExdate], [timedId, ...timedStart], range), []);
    });

    it('should keep the override with excludeExdates=false', () => {
      assert.deepStrictEqual(
        expandSummaries([...timedSeries, timedExdate], [timedId, ...timedStart], {excludeExdates: false}),
        ['Series', 'Override', 'Series'],
      );
    });

    it('should keep an override with a DATE RECURRENCE-ID when EXDATE excludes another time', () => {
      // The last two are the same instant, which is Jan 7 in New York and Jan 8 in UTC
      const exdates = ['EXDATE;TZID=America/New_York:20240108T090000', 'EXDATE;TZID=America/New_York:20240107T200000', 'EXDATE:20240108T010000Z'];
      for (const exdate of exdates) {
        assert.ok(expandSummaries([...timedSeries, exdate], [fullDayId, ...timedStart]).includes('Override'), exdate);
      }
    });

    it('should keep the override when EXDATE only matches its new start', () => {
      const series = [...timedSeries, 'EXDATE;TZID=America/New_York:20240110T120000', 'EXDATE;VALUE=DATE:20240110'];
      assert.deepStrictEqual(expandSummaries(series, [timedId, ...timedStart]), ['Series', 'Override', 'Series']);
    });
  });

  describe('DST transitions', () => {
    it('should handle full-day recurring events correctly across DST', () => {
      // This is the critical DST bug test from the proposal
      // Full-day Monday events should stay on Monday, not shift to Sunday
      const events = ical.sync.parseFile(path.join(__dirname, 'fixtures', 'whole_day_moved_over_dst_change_berlin.ics'));
      const event = Object.values(events).find(event => event.type === 'VEVENT' && event.datetype === 'date');

      const instances = ical.expandRecurringEvent(event, {
        from: new Date(2025, 9, 1),
        to: new Date(2025, 10, 10),
      });

      // Verify that all instances are on the correct day of week
      // (This would catch the DST bug where full-day events shift by a day)
      for (const instance of instances) {
        // Check that the day component matches what we expect
        assert.strictEqual(instance.isFullDay, true);
        // The date should be preserved correctly across DST
        assert.ok(instance.start instanceof Date);
        assert.ok(instance.end instanceof Date);
      }
    });

    it('should handle full-day non-recurring events correctly across timezones', () => {
      // Full-day non-recurring events should use the same normalization as recurring events
      // to avoid timezone-based calendar date shifts
      const event = {
        type: 'VEVENT',
        uid: 'test-fullday-nonrecurring@test',
        summary: 'Full Day Event',
        start: new Date('2025-01-15T00:00:00.000Z'), // UTC midnight = Jan 15
        end: new Date('2025-01-16T00:00:00.000Z'),
        datetype: 'date',
      };

      const instances = ical.expandRecurringEvent(event, {
        from: new Date(2025, 0, 14),
        to: new Date(2025, 0, 16),
      });

      assert.strictEqual(instances.length, 1);

      const instance = instances[0];
      assert.strictEqual(instance.isFullDay, true);

      // The calendar date should be preserved as Jan 15 regardless of local timezone
      const year = instance.start.getFullYear();
      const month = instance.start.getMonth() + 1;
      const day = instance.start.getDate();

      assert.strictEqual(year, 2025);
      assert.strictEqual(month, 1);
      assert.strictEqual(day, 15, 'Calendar date should be Jan 15 in local timezone');
    });

    it('should preserve local time for timed events across DST', function () {
      // Timed events should maintain their local time even across DST
      const events = ical.sync.parseFile(path.join(__dirname, 'fixtures', 'germany_at_end_of_day_repeating.ics'));
      const event = Object.values(events).find(event => event.type === 'VEVENT' && event.datetype === 'date-time');

      if (!event) {
        // If no suitable test file, skip
        this.skip();
        return;
      }

      const instances = ical.expandRecurringEvent(event, {
        from: new Date(2024, 9, 1),
        to: new Date(2024, 10, 30),
      });

      // Verify times are preserved across DST transition
      assert.ok(instances.length > 0);
    });

    it('should keep the length of an event whose DTEND repeats the DTSTART clock time at fall back (Berlin)', () => {
      // 02:30 happens twice in Europe/Berlin on Oct 27 2024. An event from 02:30 CEST to
      // 02:30 CET carries the same clock time in both properties. DTEND must be later than
      // DTSTART (RFC 5545 §3.8.2.2), so it can only mean the second 02:30, one hour later.
      const ics = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Test//DTEND DST fall-back//EN',
        'BEGIN:VEVENT',
        'UID:dtend-dst-fall-back@node-ical-test',
        'SUMMARY:Weekly 02:30 Berlin',
        'DTSTART;TZID=Europe/Berlin:20241027T023000',
        'DTEND;TZID=Europe/Berlin:20241027T023000',
        'RRULE:FREQ=WEEKLY;COUNT=3',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n');

      const events = ical.sync.parseICS(ics);
      const event = Object.values(events).find(calEvent => calEvent.type === 'VEVENT');

      assert.strictEqual(event.start.toISOString(), '2024-10-27T00:30:00.000Z', 'DTSTART should be the first 02:30 (CEST)');
      assert.strictEqual(event.end.toISOString(), '2024-10-27T01:30:00.000Z', 'DTEND should be the second 02:30 (CET)');

      const instances = ical.expandRecurringEvent(event, {
        from: new Date('2024-10-20T00:00:00Z'),
        to: new Date('2024-11-15T00:00:00Z'),
      });

      assert.strictEqual(instances.length, 3);
      for (const instance of instances) {
        assert.strictEqual(instance.end.getTime() - instance.start.getTime(), 60 * 60 * 1000, `${instance.start.toISOString()} should last one hour`);
      }
    });

    it('should keep the length of an edited occurrence whose DTEND repeats the DTSTART clock time (Berlin)', () => {
      const ics = [
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Test//DTEND DST override//EN',
        'BEGIN:VEVENT',
        'UID:dtend-dst-override@node-ical-test',
        'SUMMARY:Weekly 10:00 Berlin',
        'DTSTART;TZID=Europe/Berlin:20241020T100000',
        'DTEND;TZID=Europe/Berlin:20241020T110000',
        'RRULE:FREQ=WEEKLY;COUNT=3',
        'END:VEVENT',
        'BEGIN:VEVENT',
        'UID:dtend-dst-override@node-ical-test',
        'SUMMARY:Moved to 02:30',
        'RECURRENCE-ID;TZID=Europe/Berlin:20241027T100000',
        'DTSTART;TZID=Europe/Berlin:20241027T023000',
        'DTEND;TZID=Europe/Berlin:20241027T023000',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n');

      const events = ical.sync.parseICS(ics);
      const event = Object.values(events).find(calEvent => calEvent.type === 'VEVENT');
      const instances = ical.expandRecurringEvent(event, {
        from: new Date('2024-10-20T00:00:00Z'),
        to: new Date('2024-11-15T00:00:00Z'),
      });

      const moved = instances.find(instance => instance.start.toISOString() === '2024-10-27T00:30:00.000Z');
      assert.ok(moved, 'the moved occurrence should start at the first 02:30 (CEST)');
      assert.strictEqual(moved.end.toISOString(), '2024-10-27T01:30:00.000Z', 'its DTEND should be the second 02:30 (CET)');
    });

    it('should leave DTEND alone where it does not have to mean the later occurrence (Berlin)', () => {
      for (const [properties, expectedEnd] of [
        // No DTEND ends at its start (RFC 5545 §3.6.1), in a repeated hour too
        [['DTSTART;TZID=Europe/Berlin:20241027T023000'], '2024-10-27T00:30:00.000Z'],
        // Outside a repeated hour, a DTEND equal to DTSTART stays as written
        [['DTSTART;TZID=Europe/Berlin:20240606T100000', 'DTEND;TZID=Europe/Berlin:20240606T100000'], '2024-06-06T08:00:00.000Z'],
        // The first 02:30 is already later than DTSTART
        [['DTSTART;TZID=Europe/Berlin:20241027T013000', 'DTEND;TZID=Europe/Berlin:20241027T023000'], '2024-10-27T00:30:00.000Z'],
      ]) {
        const ics = [
          'BEGIN:VCALENDAR',
          'VERSION:2.0',
          'PRODID:-//Test//DTEND DST unchanged//EN',
          'BEGIN:VEVENT',
          'UID:dtend-dst-unchanged@node-ical-test',
          ...properties,
          'END:VEVENT',
          'END:VCALENDAR',
        ].join('\r\n');

        const event = Object.values(ical.sync.parseICS(ics)).find(calEvent => calEvent.type === 'VEVENT');

        assert.strictEqual(event.end.toISOString(), expectedEnd, properties.join(' '));
      }
    });
  });

  describe('Timezone metadata preservation', () => {
    it('should preserve timezone metadata (tz, dateOnly) on instance start/end dates', () => {
      // Create a test event with timezone metadata
      const testEvent = {
        type: 'VEVENT',
        uid: 'test-tz-metadata@test',
        summary: 'Event with Timezone',
        start: new Date('2025-01-06T10:00:00.000Z'),
        end: new Date('2025-01-06T11:00:00.000Z'),
        rrule: {
          freq: 'DAILY',
          between(_start, _end) {
            return [
              new Date('2025-01-06T10:00:00.000Z'),
              new Date('2025-01-07T10:00:00.000Z'),
            ];
          },
        },
      };
      testEvent.start.tz = 'Europe/Berlin';
      testEvent.end.tz = 'Europe/Berlin';

      const instances = ical.expandRecurringEvent(testEvent, {
        from: new Date(2025, 0, 6),
        to: new Date(2025, 0, 7),
      });

      assert.ok(instances.length > 0);

      // Verify timezone metadata is preserved on all instances
      for (const instance of instances) {
        assert.strictEqual(instance.start.tz, 'Europe/Berlin', 'start.tz should be preserved');
        assert.strictEqual(instance.end.tz, 'Europe/Berlin', 'end.tz should be preserved');
      }
    });

    it('should preserve dateOnly metadata for full-day events', () => {
      // Create a test full-day event with dateOnly metadata
      const testEvent = {
        type: 'VEVENT',
        uid: 'test-dateonly@test',
        summary: 'Full Day Event',
        start: new Date('2025-01-15T00:00:00.000Z'),
        end: new Date('2025-01-16T00:00:00.000Z'),
        datetype: 'date',
      };
      testEvent.start.dateOnly = true;
      testEvent.end.dateOnly = true;

      const instances = ical.expandRecurringEvent(testEvent, {
        from: new Date(2025, 0, 14),
        to: new Date(2025, 0, 16),
      });

      assert.ok(instances.length > 0, 'Should find full-day event');

      for (const instance of instances) {
        assert.strictEqual(instance.start.dateOnly, true, 'Instance start should have dateOnly=true');
        assert.strictEqual(instance.end.dateOnly, true, 'Instance end should have dateOnly=true');
      }
    });
  });

  describe('Duration calculation', () => {
    it('should calculate end from DURATION property when present', () => {
      const events = ical.sync.parseFile(path.join(__dirname, 'fixtures', 'test_date_time_duration.ics'));
      const event = Object.values(events).find(event => event.type === 'VEVENT');

      const instances = ical.expandRecurringEvent(event, {
        from: new Date(2024, 1, 1),
        to: new Date(2024, 2, 1),
      });

      assert.ok(instances.length > 0);
      const instance = instances[0];
      const duration = instance.end - instance.start;
      assert.ok(duration > 0, 'End should be after start');
      // This event has PT1H15M duration = 1h 15min = 4500000ms
      assert.strictEqual(duration, 4_500_000, 'Duration should be 1h 15min (4_500_000ms)');
    });

    it('should apply a DURATION in days to each instance as a nominal duration across DST', () => {
      // RFC 5545 §3.8.5.3: with DURATION, every instance gets the same nominal duration,
      // so P1D ends at the wall-clock time of its start, however long that day is.
      // With DTEND, every instance gets the same exact duration instead.
      const parse = (dtstart, length) => Object.values(ical.parseICS([
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Test//DURATION across DST//EN',
        'BEGIN:VEVENT',
        'UID:duration-nominal-dst@node-ical-test',
        'DTSTAMP:20250101T000000Z',
        dtstart,
        length,
        'RRULE:FREQ=DAILY;COUNT=4',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n'))).find(event => event.type === 'VEVENT');
      const ends = event => ical.expandRecurringEvent(event, {
        from: new Date('2025-03-01T00:00:00Z'),
        to: new Date('2025-11-30T00:00:00Z'),
      }).map(instance => instance.end.toISOString());

      // Europe/Berlin: DST starts 2025-03-30, ends 2025-10-26. Every instance ends at 10:00 local.
      assert.deepStrictEqual(ends(parse('DTSTART;TZID=Europe/Berlin:20250328T100000', 'DURATION:P1D')), [
        '2025-03-29T09:00:00.000Z',
        '2025-03-30T08:00:00.000Z',
        '2025-03-31T08:00:00.000Z',
        '2025-04-01T08:00:00.000Z',
      ]);
      assert.deepStrictEqual(ends(parse('DTSTART;TZID=Europe/Berlin:20251024T100000', 'DURATION:P1DT2H')), [
        '2025-10-25T10:00:00.000Z',
        '2025-10-26T11:00:00.000Z',
        '2025-10-27T11:00:00.000Z',
        '2025-10-28T11:00:00.000Z',
      ]);
      // The first instance crosses the change, the later ones must not inherit its 23 hours
      assert.deepStrictEqual(ends(parse('DTSTART;TZID=Europe/Berlin:20250329T100000', 'DURATION:P1W')), [
        '2025-04-05T08:00:00.000Z',
        '2025-04-06T08:00:00.000Z',
        '2025-04-07T08:00:00.000Z',
        '2025-04-08T08:00:00.000Z',
      ]);

      // Exact durations keep their length
      assert.deepStrictEqual(ends(parse('DTSTART;TZID=Europe/Berlin:20250328T100000', 'DURATION:PT24H')), [
        '2025-03-29T09:00:00.000Z',
        '2025-03-30T09:00:00.000Z',
        '2025-03-31T08:00:00.000Z',
        '2025-04-01T08:00:00.000Z',
      ]);
      assert.deepStrictEqual(ends(parse('DTSTART;TZID=Europe/Berlin:20250328T100000', 'DTEND;TZID=Europe/Berlin:20250329T100000')), [
        '2025-03-29T09:00:00.000Z',
        '2025-03-30T09:00:00.000Z',
        '2025-03-31T08:00:00.000Z',
        '2025-04-01T08:00:00.000Z',
      ]);
      // DTEND wins over a DURATION next to it
      assert.deepStrictEqual(ends(parse('DTSTART;TZID=Europe/Berlin:20250328T100000', 'DTEND;TZID=Europe/Berlin:20250329T100000\r\nDURATION:P2D')), [
        '2025-03-29T09:00:00.000Z',
        '2025-03-30T09:00:00.000Z',
        '2025-03-31T08:00:00.000Z',
        '2025-04-01T08:00:00.000Z',
      ]);
    });

    it('should include an ongoing instance whose nominal DURATION is longer than the first one', () => {
      const event = Object.values(ical.parseICS([
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Test//DURATION ongoing across DST//EN',
        'BEGIN:VEVENT',
        'UID:duration-ongoing-dst@node-ical-test',
        'DTSTAMP:20250101T000000Z',
        'DTSTART;TZID=Europe/Berlin:20251018T100000',
        'DURATION:P1D',
        'RRULE:FREQ=WEEKLY;COUNT=2',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n'))).find(event => event.type === 'VEVENT');

      // The 2025-10-25 instance runs 25 hours, until 2025-10-26 10:00 CET (09:00Z)
      const instances = ical.expandRecurringEvent(event, {
        from: new Date('2025-10-26T08:30:00Z'),
        to: new Date('2025-10-26T08:45:00Z'),
        expandOngoing: true,
      });

      assert.deepStrictEqual(instances.map(instance => [instance.start.toISOString(), instance.end.toISOString()]), [
        ['2025-10-25T08:00:00.000Z', '2025-10-26T09:00:00.000Z'],
      ]);
    });

    it('should not widen the search for an exact DURATION', () => {
      const event = Object.values(ical.parseICS([
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'PRODID:-//Test//Exact DURATION search//EN',
        'BEGIN:VEVENT',
        'UID:duration-exact-search@node-ical-test',
        'DTSTAMP:20250101T000000Z',
        'DTSTART:20250101T000000Z',
        'DURATION:PT1S',
        'RRULE:FREQ=SECONDLY',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n'))).find(event => event.type === 'VEVENT');

      // Seconds never change length, so only the instances around the window are generated,
      // not a whole extra day of them.
      const instances = ical.expandRecurringEvent(event, {
        from: new Date('2025-01-01T12:00:00Z'),
        to: new Date('2025-01-01T12:00:01Z'),
        expandOngoing: true,
        maxIterations: 1000,
      });

      assert.deepStrictEqual(instances.map(instance => instance.start.toISOString()), [
        '2025-01-01T11:59:59.000Z',
        '2025-01-01T12:00:00.000Z',
        '2025-01-01T12:00:01.000Z',
      ]);
    });

    it('should use event.end when available', () => {
      const events = ical.sync.parseFile(path.join(__dirname, 'fixtures', 'multi-event-basic.ics'));
      const event = Object.values(events).find(event => event.type === 'VEVENT' && event.end);

      const instances = ical.expandRecurringEvent(event, {
        from: new Date(2011, 2, 1),
        to: new Date(2011, 5, 1),
      });

      assert.ok(instances.length > 0, 'Should find events in March-May 2011');
      const firstInstance = instances[0];
      assert.strictEqual(firstInstance.end.getTime(), event.end.getTime());
    });

    it('should handle 0-duration for date-only events without end', () => {
      // Some full-day events may not have explicit end times
      const events = ical.sync.parseFile(path.join(__dirname, 'fixtures', 'multi-event-basic.ics'));
      const event = Object.values(events).find(event => event.type === 'VEVENT' && event.datetype === 'date');

      const instances = ical.expandRecurringEvent(event, {
        from: new Date(2011, 2, 1),
        to: new Date(2011, 5, 1),
      });

      assert.ok(instances.length > 0);
      const instance = instances[0];
      // For full-day events, end is typically start of next day
      const dayDiff = (instance.end - instance.start) / (1000 * 60 * 60 * 24);
      assert.ok(dayDiff >= 0, 'Full-day event should not have a negative duration');
      assert.ok(dayDiff <= 1, 'Full-day event should span at most 1 day');
    });
  });

  describe('Edge cases', () => {
    it('should handle events with COUNT limit', function () {
      // Event with RRULE that has COUNT=10
      const events = ical.sync.parseFile(path.join(__dirname, 'fixtures', 'daily-count-exdate-recurrence-id.ics'));
      const event = Object.values(events).find(_ =>
        _.type === 'VEVENT'
        && _.rrule
        && _.rrule.options.count);

      if (!event) {
        this.skip();
        return;
      }

      // Use excludeExdates: false to get the full COUNT, as this event has EXDATEs
      const instances = ical.expandRecurringEvent(event, {
        from: new Date(2015, 6, 1),
        to: new Date(2050, 0, 1), // Far future
        excludeExdates: false, // Include EXDATE dates to test COUNT limit
      });

      const expectedCount = event.rrule.options.count;
      assert.strictEqual(instances.length, expectedCount, `Should respect COUNT=${expectedCount} limit`);
    });

    it('should handle events with UNTIL date', function () {
      const events = ical.sync.parseFile(path.join(__dirname, 'fixtures', 'festival-multiday-rrule.ics'));
      const event = Object.values(events).find(_ =>
        _.type === 'VEVENT'
        && _.rrule
        && _.rrule.options.until);

      if (!event) {
        this.skip();
        return;
      }

      const instances = ical.expandRecurringEvent(event, {
        from: new Date(2011, 7, 1),
        to: new Date(2050, 0, 1),
      });

      // All instances should be before UNTIL date
      const until = new Date(event.rrule.options.until);
      for (const instance of instances) {
        assert.ok(
          instance.start <= until,
          `Instance start ${instance.start} should be <= UNTIL ${until}`,
        );
      }
    });

    it('should handle expandOngoing option for non-recurring events', () => {
      // Event that started before the range but is still ongoing
      const events = ical.sync.parseFile(path.join(__dirname, 'fixtures', 'multi-event-basic.ics'));
      const event = Object.values(events).find(event => event.type === 'VEVENT');

      // Set range that starts after event start
      const eventStart = new Date(event.start);
      const rangeStart = new Date(eventStart.getTime() + (24 * 60 * 60 * 1000)); // 1 day after
      const rangeEnd = new Date(rangeStart.getTime() + (7 * 24 * 60 * 60 * 1000)); // 1 week later

      const withOngoing = ical.expandRecurringEvent(event, {
        from: rangeStart,
        to: rangeEnd,
        expandOngoing: true,
      });

      const withoutOngoing = ical.expandRecurringEvent(event, {
        from: rangeStart,
        to: rangeEnd,
        expandOngoing: false,
      });

      // With expandOngoing, should include the event even if it started before range
      // Without it, should exclude it
      assert.ok(
        withOngoing.length >= withoutOngoing.length,
        'expandOngoing should include more or equal events',
      );
    });

    it('should handle expandOngoing option for recurring events', () => {
      // For recurring events, expandOngoing=true includes events that end within the range
      // even if they started before the range
      const events = ical.sync.parseFile(path.join(__dirname, 'fixtures', 'test_daily_recurring.ics'));
      const event = Object.values(events).find(event => event.type === 'VEVENT' && event.rrule);

      // Use a range that starts at Jan 5
      const rangeStart = new Date(2025, 0, 5);
      const rangeEnd = new Date(2025, 0, 10); // Inclusive: Jan 5 through Jan 10

      const withOngoing = ical.expandRecurringEvent(event, {
        from: rangeStart,
        to: rangeEnd,
        expandOngoing: true,
      });

      const withoutOngoing = ical.expandRecurringEvent(event, {
        from: rangeStart,
        to: rangeEnd,
        expandOngoing: false,
      });

      // Without expandOngoing: events starting on Jan 5-10 = 6 events
      assert.strictEqual(withoutOngoing.length, 6, 'Without expandOngoing should return 6 events');

      // With expandOngoing: includes Jan 4 (which ends on Jan 5, within range) = 7 events
      assert.strictEqual(withOngoing.length, 7, 'With expandOngoing should include event ending on range start');
      assert.ok(withOngoing.length > withoutOngoing.length, 'expandOngoing should include more events');

      // Verify the extra event is the one from Jan 4
      const jan4Event = withOngoing.find(i => i.start.getDate() === 4);
      assert.ok(jan4Event, 'Should include Jan 4 event when expandOngoing=true');
    });

    it('should throw TypeError for invalid from date', () => {
      const events = ical.sync.parseFile(path.join(__dirname, 'fixtures', 'multi-event-basic.ics'));
      const event = Object.values(events).find(event => event.type === 'VEVENT');

      assert.throws(
        () => ical.expandRecurringEvent(event, {from: 'invalid', to: new Date()}),
        TypeError,
        'Should throw TypeError for invalid from',
      );

      assert.throws(
        () => ical.expandRecurringEvent(event, {from: new Date('invalid'), to: new Date()}),
        TypeError,
        'Should throw TypeError for NaN from date',
      );
    });

    it('should throw TypeError for invalid to date', () => {
      const events = ical.sync.parseFile(path.join(__dirname, 'fixtures', 'multi-event-basic.ics'));
      const event = Object.values(events).find(event => event.type === 'VEVENT');

      assert.throws(
        () => ical.expandRecurringEvent(event, {from: new Date(), to: 'invalid'}),
        TypeError,
        'Should throw TypeError for invalid to',
      );
    });

    it('should throw RangeError when from is after to', () => {
      const events = ical.sync.parseFile(path.join(__dirname, 'fixtures', 'multi-event-basic.ics'));
      const event = Object.values(events).find(event => event.type === 'VEVENT');

      assert.throws(
        () => ical.expandRecurringEvent(event, {
          from: new Date(2025, 11, 31),
          to: new Date(2025, 0, 1),
        }),
        RangeError,
        'Should throw RangeError when from > to',
      );
    });
  });

  // Issue #591: rrule-temporal stops after 10,000 recurrence periods
  describe('maxIterations option', () => {
    const parseEvent = (start, rule) => Object.values(ical.parseICS([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//Test//max-iterations//EN',
      'BEGIN:VEVENT',
      'UID:max-iterations@node-ical-test',
      'DTSTAMP:20260101T000000Z',
      start,
      rule,
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n'))).find(component => component.type === 'VEVENT');
    const iterationError = /Maximum iterations \(10000\) exceeded/v;

    it('expands a window spanning more than 10,000 periods with a higher cap', () => {
      const event = parseEvent('DTSTART;TZID=Europe/Berlin:19990901T100000', 'RRULE:FREQ=DAILY');
      const range = {from: new Date('1999-09-01T00:00:00Z'), to: new Date('2027-12-31T00:00:00Z')};

      assert.throws(() => ical.expandRecurringEvent(event, range), iterationError);

      const instances = ical.expandRecurringEvent(event, {...range, maxIterations: 20_000});
      assert.strictEqual(instances.length, 10_348);
      assert.strictEqual(instances[0].start.toISOString(), '1999-09-01T08:00:00.000Z');
      assert.strictEqual(instances.at(-1).start.toISOString(), '2027-12-30T09:00:00.000Z');

      // The parsed rule keeps its default cap
      assert.throws(() => ical.expandRecurringEvent(event, range), iterationError);
    });

    it('reaches occurrences beyond a COUNT of 10,000 with a higher cap', () => {
      const event = parseEvent('DTSTART;TZID=Europe/Berlin:20000101T100000', 'RRULE:FREQ=DAILY;COUNT=12000');
      const range = {from: new Date('2030-01-01T00:00:00Z'), to: new Date('2030-01-31T23:59:59Z')};

      assert.throws(() => ical.expandRecurringEvent(event, range), iterationError);

      const instances = ical.expandRecurringEvent(event, {...range, maxIterations: 20_000});
      assert.strictEqual(instances.length, 31);
      assert.strictEqual(instances[0].start.toISOString(), '2030-01-01T09:00:00.000Z');
    });

    it('keeps all-day series on their calendar days with a higher cap', () => {
      const event = parseEvent('DTSTART;VALUE=DATE:19900101', 'RRULE:FREQ=DAILY;COUNT=12000');
      const range = {from: new Date('1989-12-01T00:00:00Z'), to: new Date('2030-01-01T00:00:00Z')};

      assert.throws(() => ical.expandRecurringEvent(event, range), iterationError);

      const instances = ical.expandRecurringEvent(event, {...range, maxIterations: 20_000});
      assert.strictEqual(instances.length, 12_000);
      assert.ok(instances.every(instance => instance.isFullDay));
      assert.strictEqual(instances[0].start.toDateString(), new Date(1990, 0, 1).toDateString());
      assert.strictEqual(instances.at(-1).start.toDateString(), new Date(1990, 0, 12_000).toDateString());
    });

    it('returns the same instances with or without the option for a small window', () => {
      const event = parseEvent('DTSTART;TZID=Europe/Berlin:19900101T100000', 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE');
      const range = {from: new Date('2026-11-01T00:00:00Z'), to: new Date('2026-11-30T23:59:59Z')};
      const startsOf = instances => instances.map(instance => instance.start.toISOString());

      assert.deepStrictEqual(
        startsOf(ical.expandRecurringEvent(event, {...range, maxIterations: 50_000})),
        startsOf(ical.expandRecurringEvent(event, range)),
      );
    });

    it('rejects a maxIterations that is not a positive integer', () => {
      const event = parseEvent('DTSTART:20260101T100000Z', 'RRULE:FREQ=DAILY');
      const range = {from: new Date('2026-01-01T00:00:00Z'), to: new Date('2026-01-31T00:00:00Z')};

      for (const maxIterations of [0, -1, 1.5, NaN, Infinity, '20000']) {
        assert.throws(
          () => ical.expandRecurringEvent(event, {...range, maxIterations}),
          {name: 'TypeError', message: 'options.maxIterations must be a positive integer'},
          String(maxIterations),
        );
      }
    });
  });
});
