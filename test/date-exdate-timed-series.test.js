import assert from 'node:assert/strict';
import process from 'node:process';
import {describe, it} from 'mocha';
import ical from 'node-ical';

// A DATE EXDATE (EXDATE;VALUE=DATE) on a timed series excludes the occurrence on that
// calendar day in the zone of the series. That day is not the UTC day of the occurrence
// when its local time is near midnight, e.g. 19:00 in New York or 00:30 in Berlin.

const HOST_ZONES = ['Etc/UTC', 'Europe/Berlin', 'America/New_York', 'Pacific/Auckland'];

function inEachHostZone(callback) {
  const previousTZ = process.env.TZ;
  try {
    for (const zone of HOST_ZONES) {
      process.env.TZ = zone;
      callback(zone);
    }
  } finally {
    if (previousTZ === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = previousTZ;
    }
  }
}

// A daily series of four occurrences, by default from Jan 6 to Jan 9, 2024, with Jan 8 excluded
function expandStarts(dtstart, exdate = 'EXDATE;VALUE=DATE:20240108') {
  const data = ical.sync.parseICS([
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VEVENT',
    'UID:date-exdate@node-ical.test',
    'DTSTAMP:20240101T000000Z',
    dtstart,
    'RRULE:FREQ=DAILY;COUNT=4',
    exdate,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n'));

  const instances = ical.expandRecurringEvent(data['date-exdate@node-ical.test'], {
    from: new Date('2024-01-01T00:00:00Z'),
    to: new Date('2025-01-01T00:00:00Z'),
  });
  return instances.map(instance => instance.start.toISOString());
}

describe('DATE EXDATE on a timed series', () => {
  it('excludes the local day of an evening series west of UTC', () => {
    inEachHostZone(zone => {
      // 19:00 in New York is midnight UTC: Jan 8 local is 2024-01-09T00:00Z
      assert.deepEqual(
        expandStarts('DTSTART;TZID=America/New_York:20240106T190000'),
        ['2024-01-07T00:00:00.000Z', '2024-01-08T00:00:00.000Z', '2024-01-10T00:00:00.000Z'],
        zone,
      );
    });
  });

  it('excludes the local day of a series just after midnight east of UTC', () => {
    inEachHostZone(zone => {
      // 00:30 in Berlin is the day before in UTC: Jan 8 local is 2024-01-07T23:30Z
      assert.deepEqual(
        expandStarts('DTSTART;TZID=Europe/Berlin:20240106T003000'),
        ['2024-01-05T23:30:00.000Z', '2024-01-06T23:30:00.000Z', '2024-01-08T23:30:00.000Z'],
        zone,
      );
    });
  });

  it('ends the excluded day at the next midnight across both DST changes', () => {
    inEachHostZone(zone => {
      // March 31, 2024 has 23 hours in Berlin: the 00:30 occurrence on April 1 stays
      assert.deepEqual(
        expandStarts('DTSTART;TZID=Europe/Berlin:20240330T003000', 'EXDATE;VALUE=DATE:20240331').slice(0, 3),
        ['2024-03-29T23:30:00.000Z', '2024-03-31T22:30:00.000Z', '2024-04-01T22:30:00.000Z'],
        zone,
      );

      // October 27, 2024 has 25 hours in Berlin: the 23:30 occurrence on that day is excluded
      assert.deepEqual(
        expandStarts('DTSTART;TZID=Europe/Berlin:20241026T233000', 'EXDATE;VALUE=DATE:20241027').slice(0, 3),
        ['2024-10-26T21:30:00.000Z', '2024-10-28T22:30:00.000Z', '2024-10-29T22:30:00.000Z'],
        zone,
      );
    });
  });

  it('excludes the host-local day of a floating series', () => {
    const previousTZ = process.env.TZ;
    try {
      // A floating 19:00 is read in the host zone, here New York
      process.env.TZ = 'America/New_York';
      assert.deepEqual(
        expandStarts('DTSTART:20240106T190000'),
        ['2024-01-07T00:00:00.000Z', '2024-01-08T00:00:00.000Z', '2024-01-10T00:00:00.000Z'],
      );
    } finally {
      if (previousTZ === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = previousTZ;
      }
    }
  });

  it('excludes the day after a skipped day whatever the EXDATE order', () => {
    // Pacific/Apia skipped December 30, 2011 when it moved to the other side of the date line
    inEachHostZone(zone => {
      for (const exdate of ['EXDATE;VALUE=DATE:20111231,20111230', 'EXDATE;VALUE=DATE:20111230,20111231']) {
        const data = ical.sync.parseICS([
          'BEGIN:VCALENDAR',
          'VERSION:2.0',
          'BEGIN:VEVENT',
          'UID:skipped-day@node-ical.test',
          'DTSTAMP:20111201T000000Z',
          'DTSTART;TZID=Pacific/Apia:20111228T120000',
          'RRULE:FREQ=DAILY;COUNT=5',
          exdate,
          'END:VEVENT',
          'END:VCALENDAR',
        ].join('\r\n'));
        const instances = ical.expandRecurringEvent(data['skipped-day@node-ical.test'], {
          from: new Date('2011-12-01T00:00:00Z'),
          to: new Date('2012-02-01T00:00:00Z'),
        });
        assert.deepEqual(
          instances.map(instance => instance.start.toISOString()),
          ['2011-12-28T22:00:00.000Z', '2011-12-29T22:00:00.000Z', '2011-12-31T22:00:00.000Z', '2012-01-01T22:00:00.000Z'],
          `${zone} ${exdate}`,
        );
      }
    });
  });

  it('keeps the excluded day when the host zone changes after parsing', () => {
    const previousTZ = process.env.TZ;
    try {
      process.env.TZ = 'Etc/UTC';
      const data = ical.sync.parseICS([
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VEVENT',
        'UID:host-change@node-ical.test',
        'DTSTAMP:20240101T000000Z',
        'DTSTART:20240106T120000Z',
        'RRULE:FREQ=DAILY;COUNT=4',
        'EXDATE;VALUE=DATE:20240108',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n'));

      process.env.TZ = 'America/New_York';
      const instances = ical.expandRecurringEvent(data['host-change@node-ical.test'], {
        from: new Date('2024-01-01T00:00:00Z'),
        to: new Date('2024-02-01T00:00:00Z'),
      });
      assert.deepEqual(
        instances.map(instance => instance.start.toISOString()),
        ['2024-01-06T12:00:00.000Z', '2024-01-07T12:00:00.000Z', '2024-01-09T12:00:00.000Z'],
      );
    } finally {
      if (previousTZ === undefined) {
        delete process.env.TZ;
      } else {
        process.env.TZ = previousTZ;
      }
    }
  });

  it('keeps excluding UTC series and DATE-TIME EXDATE values as before', () => {
    inEachHostZone(zone => {
      assert.deepEqual(
        expandStarts('DTSTART:20240106T120000Z'),
        ['2024-01-06T12:00:00.000Z', '2024-01-07T12:00:00.000Z', '2024-01-09T12:00:00.000Z'],
        zone,
      );
      assert.deepEqual(
        expandStarts('DTSTART;TZID=America/New_York:20240106T190000', 'EXDATE;TZID=America/New_York:20240108T190000'),
        ['2024-01-07T00:00:00.000Z', '2024-01-08T00:00:00.000Z', '2024-01-10T00:00:00.000Z'],
        zone,
      );
    });
  });
});
