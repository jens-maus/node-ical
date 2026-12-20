import assert from 'node:assert/strict';
import process from 'node:process';
import {describe, it} from 'mocha';
import ical from 'node-ical';

// A TZID that is no IANA or Windows name and no offset label is resolved through its own
// VTIMEZONE block, so the result does not depend on the time zone of the host

const HOST_ZONES = ['Etc/UTC', 'Europe/Berlin', 'America/New_York', 'Asia/Tokyo'];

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

describe('custom TZID with its own VTIMEZONE', () => {
  it('applies the standard and daylight offsets of the VTIMEZONE', () => {
    inEachHostZone(zone => {
      const event = ical.sync.parseFile('./test/fixtures/custom-tzid-vtimezone.ics')['custom-tzid-single@node-ical.test'];

      assert.equal(event.start.toISOString(), '2026-01-05T09:00:00.000Z', zone);
      assert.equal(event.end.toISOString(), '2026-07-05T08:00:00.000Z', zone);
      assert.ok(event.start.tz, zone);
    });
  });

  it('expands a series across the DST change and applies its EXDATE', () => {
    inEachHostZone(zone => {
      const warnings = [];
      const originalWarn = console.warn;
      console.warn = (...arguments_) => {
        warnings.push(arguments_.join(' '));
      };

      let event;
      try {
        event = ical.sync.parseFile('./test/fixtures/custom-tzid-vtimezone.ics')['custom-tzid-series@node-ical.test'];
      } finally {
        console.warn = originalWarn;
      }

      const starts = ical.expandRecurringEvent(event, {
        from: new Date('2026-03-01T00:00:00Z'),
        to: new Date('2026-04-30T00:00:00Z'),
      }).map(instance => instance.start.toISOString());

      // 10:00 local time is 09:00Z before and 08:00Z after the change on 29 March
      assert.deepEqual(starts, ['2026-03-27T09:00:00.000Z', '2026-03-28T09:00:00.000Z', '2026-03-30T08:00:00.000Z'], zone);
      assert.deepEqual(warnings, [], zone);
    });
  });

  it('picks a zone that changes its offset on the same days as the VTIMEZONE', () => {
    // +02:00/+03:00 with EU rules: Africa/Cairo has the same January and July offsets, but
    // starts DST four weeks later, so 10 April would be read an hour off
    const vtimezone = tzid => [
      'BEGIN:VTIMEZONE',
      `TZID:${tzid}`,
      'BEGIN:STANDARD',
      'DTSTART:19701025T040000',
      'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
      'TZOFFSETFROM:+0300',
      'TZOFFSETTO:+0200',
      'END:STANDARD',
      'BEGIN:DAYLIGHT',
      'DTSTART:19700329T030000',
      'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
      'TZOFFSETFROM:+0200',
      'TZOFFSETTO:+0300',
      'END:DAYLIGHT',
      'END:VTIMEZONE',
    ];

    inEachHostZone(zone => {
      for (const tzid of ['GMT +0200 (Standard) / GMT +0300 (Daylight)', 'Customized Time Zone']) {
        const data = ical.sync.parseICS([
          'BEGIN:VCALENDAR',
          'VERSION:2.0',
          ...vtimezone(tzid),
          'BEGIN:VEVENT',
          'UID:eu-east@node-ical.test',
          'DTSTAMP:20260101T000000Z',
          `DTSTART;TZID="${tzid}":20260410T100000`,
          'END:VEVENT',
          'END:VCALENDAR',
        ].join('\r\n'));

        assert.equal(data['eu-east@node-ical.test'].start.toISOString(), '2026-04-10T07:00:00.000Z', `${zone}, ${tzid}`);
      }
    });
  });

  it('reads an Outlook TZID like " 1" through its VTIMEZONE (test_with_int_tzid.ics)', () => {
    inEachHostZone(zone => {
      const data = ical.sync.parseFile('./test/fixtures/test_with_int_tzid.ics');
      const event = Object.values(data).find(component => component.summary === 'Atelier groupes portail/Nuage');

      // 11:00 in a +01:00/+02:00 zone in January
      assert.equal(event.start.toISOString(), '2024-01-08T10:00:00.000Z', zone);
      assert.equal(event.end.toISOString(), '2024-01-08T11:00:00.000Z', zone);
    });
  });
});
