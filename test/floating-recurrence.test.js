import assert from 'node:assert/strict';
import process from 'node:process';
import {describe, it} from 'mocha';
import {addCalendarDays} from '../lib/date-utils.js';
import ical from 'node-ical';

// A floating DTSTART (no TZID, no "Z") is read in the host zone, so its series has to recur
// in that zone too: every occurrence keeps the wall-clock time and the weekday of the rule.

const HOST_ZONES = ['Etc/UTC', 'Europe/Berlin', 'America/New_York', 'Asia/Kolkata', 'Pacific/Auckland'];

function inEachHostZone(callback, zones = HOST_ZONES) {
  const previousTZ = process.env.TZ;
  try {
    for (const zone of zones) {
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

function parseEvent(...lines) {
  const data = ical.sync.parseICS([
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    ...lines.flatMap(properties => ['BEGIN:VEVENT', 'UID:floating@node-ical.test', ...properties, 'END:VEVENT']),
    'END:VCALENDAR',
  ].join('\r\n'));
  return data['floating@node-ical.test'];
}

// The start of each instance in 2026 as wall-clock time of the host, e.g. "2026-01-05 00:30"
function expandWallTimes(event) {
  const pad = number => String(number).padStart(2, '0');
  return ical.expandRecurringEvent(event, {from: new Date(2026, 0, 1), to: new Date(2026, 11, 31)})
    .map(({start}) => `${start.getFullYear()}-${pad(start.getMonth() + 1)}-${pad(start.getDate())} ${pad(start.getHours())}:${pad(start.getMinutes())}`);
}

describe('Recurrence of a floating DTSTART', () => {
  it('keeps the wall-clock time across DST changes of the host zone', () => {
    inEachHostZone(zone => {
      const event = parseEvent(['DTSTART:20260301T090000', 'RRULE:FREQ=MONTHLY;COUNT=10']);
      assert.deepEqual(
        expandWallTimes(event),
        ['03', '04', '05', '06', '07', '08', '09', '10', '11', '12'].map(month => `2026-${month}-01 09:00`),
        zone,
      );
    });
  });

  it('applies BYDAY to the local weekday', () => {
    inEachHostZone(zone => {
      // 2026-01-05 is a Monday; its first and last hour are on another UTC day in most zones
      for (const [time, expected] of [['003000', '00:30'], ['233000', '23:30']]) {
        const event = parseEvent([`DTSTART:20260105T${time}`, 'RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=3']);
        assert.deepEqual(
          expandWallTimes(event),
          ['05', '12', '19'].map(day => `2026-01-${day} ${expected}`),
          `${zone} ${expected}`,
        );
      }
    });
  });

  it('reads a floating UNTIL in the host zone', () => {
    inEachHostZone(zone => {
      const event = parseEvent(['DTSTART:20260105T200000', 'RRULE:FREQ=DAILY;UNTIL=20260107T200000']);
      assert.deepEqual(expandWallTimes(event), ['2026-01-05 20:00', '2026-01-06 20:00', '2026-01-07 20:00'], zone);
    });
  });

  it('keeps the rule when UNTIL is the last second of the year 9999', () => {
    inEachHostZone(zone => {
      for (const start of ['DTSTART:20260105T090000', 'DTSTART;TZID=America/New_York:20260105T090000']) {
        const event = parseEvent([start, 'RRULE:FREQ=MONTHLY;UNTIL=99991231T235959']);
        assert.equal(expandWallTimes(event).length, 12, `${zone} ${start}`);
      }
    });
  });

  it('keeps the rule when UNTIL is the first second of the year 0', () => {
    inEachHostZone(zone => {
      for (const start of ['DTSTART:20260105T090000', 'DTSTART;TZID=Asia/Kolkata:20260105T090000']) {
        const event = parseEvent([start, 'RRULE:FREQ=MONTHLY;UNTIL=00000101T000000']);
        assert.equal(expandWallTimes(event).length, 0, `${zone} ${start}`);
      }
    });
  });

  it('matches floating EXDATE and RECURRENCE-ID values after a DST change', () => {
    inEachHostZone(zone => {
      const event = parseEvent(
        ['DTSTART:20260301T090000', 'RRULE:FREQ=MONTHLY;COUNT=4', 'EXDATE:20260501T090000'],
        ['RECURRENCE-ID:20260601T090000', 'DTSTART:20260601T110000'],
      );
      assert.deepEqual(expandWallTimes(event), ['2026-03-01 09:00', '2026-04-01 09:00', '2026-06-01 11:00'], zone);
    });
  });

  it('keeps the wall-clock time of the end for a DURATION in days or weeks', () => {
    inEachHostZone(zone => {
      for (const [duration, days] of [['P1D', 1], ['P1W', 7]]) {
        const event = parseEvent(['DTSTART:20260101T090000', `DURATION:${duration}`, 'RRULE:FREQ=DAILY;COUNT=365']);
        const instances = ical.expandRecurringEvent(event, {from: new Date(2026, 0, 1), to: new Date(2026, 11, 31, 23)});
        assert.equal(instances.length, 365, zone);
        for (const {start, end} of instances) {
          const expected = new Date(start.getFullYear(), start.getMonth(), start.getDate() + days, 9);
          assert.equal(end.toISOString(), expected.toISOString(), `${zone} ${duration} ${start.toISOString()}`);
        }
      }
    });
  });

  it('adds days of a DURATION as calendar days and hours as exact time', () => {
    // In Europe/Berlin, 2026-03-29 has 23 hours and 2026-10-25 has 25
    const cases = [
      ['20260328T090000', 'P1D', '2026-03-29T07:00:00.000Z'],
      ['20260328T090000', 'P1DT2H', '2026-03-29T09:00:00.000Z'],
      ['20260328T090000', 'PT24H', '2026-03-29T08:00:00.000Z'],
      ['20261024T090000', 'P1W', '2026-10-31T08:00:00.000Z'],
    ];
    inEachHostZone(() => {
      for (const [start, duration, end] of cases) {
        assert.equal(parseEvent([`DTSTART:${start}`, `DURATION:${duration}`]).end.toISOString(), end, `${start} ${duration}`);
      }
    }, ['Europe/Berlin']);
  });

  it('does not move a date in an hour that a DST change repeats when it adds zero days', () => {
    inEachHostZone(() => {
      // The second 02:00 on 2026-10-25 in Europe/Berlin
      const date = new Date('2026-10-25T01:00:00.000Z');
      assert.equal(addCalendarDays(date, 0, date).toISOString(), date.toISOString());
    }, ['Europe/Berlin']);
  });

  it('uses the zone of Date when Intl reports another one or none', () => {
    const warnings = [];
    const originalWarn = console.warn;
    console.warn = (...arguments_) => {
      warnings.push(arguments_.join(' '));
    };

    try {
      // TZ="GMT+3" is UTC-3 for Date, but +03:00 for Intl. An empty TZ is "Etc/Unknown" for Intl.
      inEachHostZone(zone => {
        const daily = parseEvent(['DTSTART:20260105T170000', 'RRULE:FREQ=DAILY;UNTIL=20260107T200000']);
        assert.deepEqual(expandWallTimes(daily), ['2026-01-05 17:00', '2026-01-06 17:00', '2026-01-07 17:00'], zone);

        const weekly = parseEvent(['DTSTART:20260105T233000', 'RRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=2']);
        assert.deepEqual(expandWallTimes(weekly), ['2026-01-05 23:30', '2026-01-12 23:30'], zone);
      }, ['GMT+3', 'GMT-3', '']);
    } finally {
      console.warn = originalWarn;
    }

    assert.deepEqual(warnings, []);
  });

  it('still recurs in UTC for a DTSTART in UTC', () => {
    inEachHostZone(zone => {
      const event = parseEvent(['DTSTART:20260301T090000Z', 'RRULE:FREQ=MONTHLY;COUNT=3']);
      assert.deepEqual(
        event.rrule.all().map(date => date.toISOString()),
        ['2026-03-01T09:00:00.000Z', '2026-04-01T09:00:00.000Z', '2026-05-01T09:00:00.000Z'],
        zone,
      );
    });
  });
});
