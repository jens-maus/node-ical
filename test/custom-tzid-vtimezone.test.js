import assert from 'node:assert/strict';
import process from 'node:process';
import {describe, it} from 'mocha';
import {findVtimezoneInStack} from '../lib/ical-parser-utils.js';
import ical from 'node-ical';

// A TZID that is no IANA or Windows name and no offset label is resolved through its own
// VTIMEZONE block, so the result does not depend on the time zone of the host

// Antarctica/Troll changes by two hours at 01:00 UTC, so 02:30 local time does not exist there
const HOST_ZONES = ['Etc/UTC', 'Europe/Berlin', 'America/New_York', 'Asia/Tokyo', 'Antarctica/Troll'];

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

function parseEasternEuropean(tzid, {daylightStart = '19700329T030000', standardFrom = '+0300', ruleSuffix = ''}, start) {
  const data = ical.sync.parseICS([
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'BEGIN:VTIMEZONE',
    `TZID:${tzid}`,
    'BEGIN:STANDARD',
    'DTSTART:19701025T040000',
    `RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU${ruleSuffix}`,
    `TZOFFSETFROM:${standardFrom}`,
    'TZOFFSETTO:+0200',
    'END:STANDARD',
    'BEGIN:DAYLIGHT',
    `DTSTART:${daylightStart}`,
    `RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU${ruleSuffix}`,
    'TZOFFSETFROM:+0200',
    'TZOFFSETTO:+0300',
    'END:DAYLIGHT',
    'END:VTIMEZONE',
    'BEGIN:VEVENT',
    'UID:eu-east@node-ical.test',
    'DTSTAMP:20260101T000000Z',
    `DTSTART;TZID="${tzid}":${start}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n'));

  return data['eu-east@node-ical.test'].start;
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

  it('applies the daylight offset of the VTIMEZONE to a TZID with an offset label', () => {
    const parse = (tzid, vtimezone) => ical.sync.parseICS([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      ...vtimezone,
      'BEGIN:VEVENT',
      'UID:offset-label@node-ical.test',
      'DTSTAMP:20260101T000000Z',
      `DTSTART;TZID="${tzid}":20260306T100000`,
      `DTEND;TZID="${tzid}":20260306T110000`,
      'RRULE:FREQ=DAILY;COUNT=5',
      `EXDATE;TZID="${tzid}":20260309T100000`,
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n'))['offset-label@node-ical.test'];
    const expand = event => ical.expandRecurringEvent(event, {
      from: new Date('2026-03-01T00:00:00Z'),
      to: new Date('2026-03-31T00:00:00Z'),
    }).map(instance => instance.start.toISOString());

    inEachHostZone(zone => {
      for (const tzid of ['(GMT-05:00) Eastern Time (US & Canada)', 'GMT-0500']) {
        const label = `${zone}, ${tzid}`;
        const event = parse(tzid, [
          'BEGIN:VTIMEZONE',
          `TZID:${tzid}`,
          'BEGIN:STANDARD',
          'DTSTART:16011104T020000',
          'RRULE:FREQ=YEARLY;BYDAY=1SU;BYMONTH=11',
          'TZOFFSETFROM:-0400',
          'TZOFFSETTO:-0500',
          'END:STANDARD',
          'BEGIN:DAYLIGHT',
          'DTSTART:16010311T020000',
          'RRULE:FREQ=YEARLY;BYDAY=2SU;BYMONTH=3',
          'TZOFFSETFROM:-0500',
          'TZOFFSETTO:-0400',
          'END:DAYLIGHT',
          'END:VTIMEZONE',
        ]);

        // 10:00 local time is 15:00Z before and 14:00Z after the change on 8 March
        assert.deepEqual(expand(event), ['2026-03-06T15:00:00.000Z', '2026-03-07T15:00:00.000Z', '2026-03-08T14:00:00.000Z', '2026-03-10T14:00:00.000Z'], label);

        // Without a VTIMEZONE, the offset in the label is all there is
        const withoutVtimezone = parse(tzid, []);
        assert.deepEqual(expand(withoutVtimezone), ['06', '07', '08', '10'].map(day => `2026-03-${day}T15:00:00.000Z`), label);
        assert.equal(withoutVtimezone.start.tz, tzid, label);
      }
    });
  });

  it('keeps the offset in the label after the last daylight saving time of the VTIMEZONE', () => {
    // Mexico City, which has had no daylight saving time since October 2022
    const tzid = '(GMT-06:00) Central Mexico';
    const ended = [
      'BEGIN:STANDARD',
      'DTSTART:19961027T020000',
      'RRULE:FREQ=YEARLY;BYDAY=-1SU;BYMONTH=10;UNTIL=20221030T070000Z',
      'TZOFFSETFROM:-0500',
      'TZOFFSETTO:-0600',
      'END:STANDARD',
      'BEGIN:DAYLIGHT',
      'DTSTART:19960407T020000',
      'RRULE:FREQ=YEARLY;BYDAY=1SU;BYMONTH=4;UNTIL=20220403T080000Z',
      'TZOFFSETFROM:-0600',
      'TZOFFSETTO:-0500',
      'END:DAYLIGHT',
    ];
    const listed = [
      'BEGIN:STANDARD',
      'DTSTART:20211031T020000',
      'RDATE:20221030T020000',
      'TZOFFSETFROM:-0500',
      'TZOFFSETTO:-0600',
      'END:STANDARD',
      'BEGIN:DAYLIGHT',
      'DTSTART:20210404T020000',
      'RDATE:20220403T020000',
      'TZOFFSETFROM:-0600',
      'TZOFFSETTO:-0500',
      'END:DAYLIGHT',
    ];

    inEachHostZone(zone => {
      const counted = ended.map(line => line.replace(/UNTIL=.*/v, 'COUNT=27'));
      for (const blocks of [ended, counted, listed]) {
        const event = ical.sync.parseICS([
          'BEGIN:VCALENDAR',
          'VERSION:2.0',
          'BEGIN:VTIMEZONE',
          `TZID:${tzid}`,
          ...blocks,
          'END:VTIMEZONE',
          'BEGIN:VEVENT',
          'UID:mexico@node-ical.test',
          'DTSTAMP:20260101T000000Z',
          `DTSTART;TZID="${tzid}":20220115T100000`,
          'RRULE:FREQ=YEARLY;BYMONTH=7;BYMONTHDAY=15',
          'END:VEVENT',
          'END:VCALENDAR',
        ].join('\r\n'))['mexico@node-ical.test'];
        const [july] = ical.expandRecurringEvent(event, {from: new Date('2026-07-01T00:00:00Z'), to: new Date('2026-07-31T00:00:00Z')});
        assert.equal(july.start.toISOString(), '2026-07-15T16:00:00.000Z', zone);
      }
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
    inEachHostZone(zone => {
      for (const tzid of ['GMT +0200 (Standard) / GMT +0300 (Daylight)', 'Customized Time Zone']) {
        // The daylight rule as usual, at 04:00 like the standard rule, and in a year whose
        // 02:30 does not exist on some hosts
        for (const daylightStart of ['19700329T030000', '19700329T040000', '20260329T023000']) {
          const label = `${zone}, ${tzid}, ${daylightStart}`;
          assert.equal(parseEasternEuropean(tzid, {daylightStart}, '20260410T100000').toISOString(), '2026-04-10T07:00:00.000Z', label);
          // Still summer time on the morning of the change back, unlike in Beirut (DST ends at 00:00)
          assert.equal(parseEasternEuropean(tzid, {daylightStart}, '20261025T020000').toISOString(), '2026-10-24T23:00:00.000Z', label);
        }
      }
    });
  });

  it('reads a negative BYMONTHDAY next to an ordinal BYDAY', () => {
    const start = parseEasternEuropean('GMT +0200 (Standard) / GMT +0300 (Daylight)', {ruleSuffix: ';BYMONTHDAY=-7,-6,-5,-4,-3,-2,-1'}, '20260410T100000');
    assert.equal(start.toISOString(), '2026-04-10T07:00:00.000Z');
  });

  it('resolves each EXDATE value of one property for its own year', () => {
    // A zone without DST that moved from +04:00 to +03:00 in 2014
    const data = ical.sync.parseICS([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VTIMEZONE',
      'TZID:Private/Moscow',
      'BEGIN:STANDARD',
      'DTSTART:20110327T020000',
      'TZOFFSETFROM:+0300',
      'TZOFFSETTO:+0400',
      'END:STANDARD',
      'BEGIN:STANDARD',
      'DTSTART:20141026T020000',
      'TZOFFSETFROM:+0400',
      'TZOFFSETTO:+0300',
      'END:STANDARD',
      'END:VTIMEZONE',
      'BEGIN:VEVENT',
      'UID:moscow@node-ical.test',
      'DTSTAMP:20260101T000000Z',
      'DTSTART;TZID=Private/Moscow:20130601T100000',
      'RRULE:FREQ=YEARLY;COUNT=3',
      'EXDATE;TZID=Private/Moscow:20130601T100000,20150601T100000',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n'));

    const exdates = Object.keys(data['moscow@node-ical.test'].exdate).filter(key => key.includes('T'));
    assert.deepEqual(exdates, ['2013-06-01T06:00:00.000Z', '2015-06-01T07:00:00.000Z']);
  });

  it('expands a series in a zone that changed its offset like the VTIMEZONE', () => {
    inEachHostZone(zone => {
      const data = ical.sync.parseICS([
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VTIMEZONE',
        'TZID:Private/Moscow',
        'BEGIN:STANDARD',
        'DTSTART:20110327T020000',
        'TZOFFSETFROM:+0300',
        'TZOFFSETTO:+0400',
        'END:STANDARD',
        'BEGIN:STANDARD',
        'DTSTART:20141026T020000',
        'TZOFFSETFROM:+0400',
        'TZOFFSETTO:+0300',
        'END:STANDARD',
        'END:VTIMEZONE',
        'BEGIN:VEVENT',
        'UID:eras@node-ical.test',
        'DTSTAMP:20260101T000000Z',
        'DTSTART;TZID=Private/Moscow:20130601T100000',
        'RRULE:FREQ=YEARLY;COUNT=4',
        'EXDATE;TZID=Private/Moscow:20150601T100000',
        'END:VEVENT',
        'BEGIN:VEVENT',
        'UID:eras@node-ical.test',
        'DTSTAMP:20260101T000000Z',
        'RECURRENCE-ID;TZID=Private/Moscow:20160601T100000',
        'DTSTART;TZID=Private/Moscow:20160602T100000',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n'));

      const instances = ical.expandRecurringEvent(data['eras@node-ical.test'], {
        from: new Date('2013-01-01T00:00:00Z'),
        to: new Date('2017-12-31T00:00:00Z'),
      }).map(instance => instance.start.toISOString());

      // 10:00 at +04:00 until 2014, at +03:00 after: 2015 is excluded and 2016 is moved
      assert.deepEqual(instances, ['2013-06-01T06:00:00.000Z', '2014-06-01T06:00:00.000Z', '2016-06-02T07:00:00.000Z'], zone);

      // A date in the year of the change, before it, still has the earlier offset
      const inChangeYear = ical.sync.parseICS([
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VTIMEZONE',
        'TZID:Private/Moscow',
        'BEGIN:STANDARD',
        'DTSTART:20110327T020000',
        'TZOFFSETFROM:+0300',
        'TZOFFSETTO:+0400',
        'END:STANDARD',
        'BEGIN:STANDARD',
        'DTSTART:20141026T020000',
        'TZOFFSETFROM:+0400',
        'TZOFFSETTO:+0300',
        'END:STANDARD',
        'END:VTIMEZONE',
        'BEGIN:VEVENT',
        'UID:change-year@node-ical.test',
        'DTSTAMP:20260101T000000Z',
        'DTSTART;TZID=Private/Moscow:20140601T100000',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n'))['change-year@node-ical.test'];
      assert.equal(inChangeYear.start.toISOString(), '2014-06-01T06:00:00.000Z', zone);
    });
  });

  it('reads every value of an EXDATE with a tzone:// TZID', () => {
    inEachHostZone(zone => {
      const data = ical.sync.parseICS([
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VTIMEZONE',
        'TZID:tzone://Microsoft/Custom',
        'BEGIN:STANDARD',
        'DTSTART:16010101T000000',
        'TZOFFSETFROM:+0200',
        'TZOFFSETTO:+0200',
        'END:STANDARD',
        'END:VTIMEZONE',
        'BEGIN:VEVENT',
        'UID:tzone-exdate@node-ical.test',
        'DTSTAMP:20260101T000000Z',
        'DTSTART;TZID=tzone://Microsoft/Custom:20260105T100000',
        'RRULE:FREQ=DAILY;COUNT=4',
        'EXDATE;TZID=tzone://Microsoft/Custom:20260106T100000,20260107T100000',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n'));

      const exdates = Object.keys(data['tzone-exdate@node-ical.test'].exdate).filter(key => key.includes('T'));
      assert.deepEqual(exdates, ['2026-01-06T08:00:00.000Z', '2026-01-07T08:00:00.000Z'], zone);
    });
  });

  it('runs a handler added to objectHandlers once when it reads a later VTIMEZONE', () => {
    const tzidValues = [];
    ical.objectHandlers.TZID = (value, parameters, curr) => {
      tzidValues.push(value);
      curr.tzid = value;
      return curr;
    };

    try {
      const data = ical.sync.parseICS([
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VEVENT',
        'UID:later-zone@node-ical.test',
        'DTSTAMP:20260101T000000Z',
        'DTSTART;TZID=Later Zone:20260410T100000',
        'END:VEVENT',
        'BEGIN:VTIMEZONE',
        'TZID:Later Zone',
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
        'END:VCALENDAR',
      ].join('\r\n'));

      assert.equal(data['later-zone@node-ical.test'].start.toISOString(), '2026-04-10T07:00:00.000Z');
      assert.deepEqual(tzidValues, ['Later Zone']);
    } finally {
      delete ical.objectHandlers.TZID;
    }
  });

  it('uses the DTSTART of a block without RRULE as its transition', () => {
    inEachHostZone(zone => {
      const data = ical.sync.parseICS([
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VTIMEZONE',
        'TZID:My Zone',
        'BEGIN:DAYLIGHT',
        'DTSTART:20260329T030000',
        'TZOFFSETFROM:+0200',
        'TZOFFSETTO:+0300',
        'END:DAYLIGHT',
        'BEGIN:STANDARD',
        'DTSTART:20261025T040000',
        'TZOFFSETFROM:+0300',
        'TZOFFSETTO:+0200',
        'END:STANDARD',
        'END:VTIMEZONE',
        'BEGIN:VEVENT',
        'UID:no-rrule@node-ical.test',
        'DTSTAMP:20260101T000000Z',
        'DTSTART;TZID=My Zone:20260410T100000',
        'END:VEVENT',
        'END:VCALENDAR',
      ].join('\r\n'));

      assert.equal(data['no-rrule@node-ical.test'].start.toISOString(), '2026-04-10T07:00:00.000Z', zone);
    });
  });

  it('does not reuse the zone of a VTIMEZONE with other transitions', () => {
    // Only the offset the standard rule changes from differs, so no zone matches the
    // transitions and the first zone with the same offsets is used, whatever came before
    const tzid = 'GMT +0200 (Standard) / GMT +0300 (Daylight)';
    assert.equal(parseEasternEuropean(tzid, {}, '20260410T100000').toISOString(), '2026-04-10T07:00:00.000Z');
    assert.equal(parseEasternEuropean(tzid, {standardFrom: '+0400'}, '20260410T100000').tz, 'Africa/Cairo');
  });

  it('finds a VTIMEZONE that comes after the event using it', async () => {
    const calendar = tzid => [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:vtimezone-after@node-ical.test',
      'DTSTAMP:20260101T000000Z',
      `DTSTART;TZID="${tzid}":20260105T100000`,
      'RRULE:FREQ=DAILY;COUNT=3',
      `EXDATE;TZID="${tzid}":20260106T100000`,
      'END:VEVENT',
      'BEGIN:VTIMEZONE',
      `TZID:${tzid}`,
      'BEGIN:STANDARD',
      'DTSTART:19701025T030000',
      'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
      'TZOFFSETFROM:+0200',
      'TZOFFSETTO:+0100',
      'END:STANDARD',
      'BEGIN:DAYLIGHT',
      'DTSTART:19700329T020000',
      'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU',
      'TZOFFSETFROM:+0100',
      'TZOFFSETTO:+0200',
      'END:DAYLIGHT',
      'END:VTIMEZONE',
      'END:VCALENDAR',
    ].join('\r\n');

    const previousTZ = process.env.TZ;
    try {
      for (const zone of HOST_ZONES) {
        process.env.TZ = zone;
        for (const tzid of ['GMT +0100 (Standard) / GMT +0200 (Daylight)', 'Customized Time Zone']) {
          const label = `${zone}, ${tzid}`;
          const text = calendar(tzid);
          // eslint-disable-next-line no-await-in-loop -- one host zone at a time, as TZ is process-wide
          const results = [ical.sync.parseICS(text), await ical.async.parseICS(text), ical.parseLines(text.split('\r\n'))];

          for (const data of results) {
            const event = data['vtimezone-after@node-ical.test'];
            assert.equal(event.start.toISOString(), '2026-01-05T09:00:00.000Z', label);
            assert.deepEqual(Object.keys(event.exdate), ['2026-01-06', '2026-01-06T09:00:00.000Z'], label);
            // The VTIMEZONE read in advance does not show up in the result a second time
            assert.equal(Object.values(data).filter(component => component.type === 'VTIMEZONE').length, 1, label);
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

  it('skips a later VTIMEZONE that the built-in handlers reject', () => {
    const builtInDtstart = ical.objectHandlers.DTSTART;
    // A caller that drops a second DTSTART instead of failing
    ical.objectHandlers.DTSTART = (value, parameters, curr, stack, line) => (
      curr.start === undefined ? builtInDtstart(value, parameters, curr, stack, line) : curr
    );

    try {
      const data = ical.sync.parseICS([
        'BEGIN:VCALENDAR',
        'VERSION:2.0',
        'BEGIN:VEVENT',
        'UID:rejected-zone@node-ical.test',
        'DTSTAMP:20260101T000000Z',
        'DTSTART;TZID=Later Zone:20260410T100000',
        'END:VEVENT',
        'BEGIN:VTIMEZONE',
        'TZID:Broken Zone',
        'BEGIN:STANDARD',
        'DTSTART:19700101T000000',
        'DTSTART:19710101T000000',
        'TZOFFSETFROM:+0300',
        'TZOFFSETTO:+0300',
        'END:STANDARD',
        'END:VTIMEZONE',
        'BEGIN:VTIMEZONE',
        'TZID:Later Zone',
        'BEGIN:STANDARD',
        'DTSTART:19700101T000000',
        'TZOFFSETFROM:+0500',
        'TZOFFSETTO:+0500',
        'END:STANDARD',
        'END:VTIMEZONE',
        'END:VCALENDAR',
      ].join('\r\n'));

      assert.equal(data['rejected-zone@node-ical.test'].start.toISOString(), '2026-04-10T05:00:00.000Z');
    } finally {
      ical.objectHandlers.DTSTART = builtInDtstart;
    }
  });

  it('applies the fixed offset that holds at the date, also between changes in one year', () => {
    // No IANA zone has these offsets, so the VTIMEZONE resolves to fixed offsets
    const change = (start, from, to) => ['BEGIN:STANDARD', `DTSTART:${start}`, `TZOFFSETFROM:${from}`, `TZOFFSETTO:${to}`, 'END:STANDARD'];
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VTIMEZONE',
      'TZID:Private/Quarter',
      ...change('20141026T020030', '+0215', '+0315'),
      ...change('20110327T020000', '+0015', '+0115'),
      ...change('20140330T020000', '+0115', '+0215'),
      'END:VTIMEZONE',
    ];
    const expected = {
      '20100601T100000': '2010-06-01T09:45:00.000Z', // Before the first change
      '20130601T100000': '2013-06-01T08:45:00.000Z',
      '20140201T100000': '2014-02-01T08:45:00.000Z',
      '20140601T100000': '2014-06-01T07:45:00.000Z',
      '20141026T020015': '2014-10-25T23:45:15.000Z', // 15 seconds before the last change
      '20141201T100000': '2014-12-01T06:45:00.000Z',
    };
    for (const [index, start] of Object.keys(expected).entries()) {
      lines.push('BEGIN:VEVENT', `UID:quarter-${index}@node-ical.test`, 'DTSTAMP:20260101T000000Z', `DTSTART;TZID=Private/Quarter:${start}`, 'END:VEVENT');
    }

    lines.push('END:VCALENDAR');

    inEachHostZone(zone => {
      const data = ical.sync.parseICS(lines.join('\r\n'));
      const starts = Object.keys(expected).map((start, index) => data[`quarter-${index}@node-ical.test`].start.toISOString());
      assert.deepEqual(starts, Object.values(expected), zone);
    });
  });

  it('keeps the offset before a single fixed change and inside the gap it opens', () => {
    // No IANA zone has these offsets, so the VTIMEZONE resolves to fixed offsets
    const parse = (changes, starts) => {
      const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VTIMEZONE', 'TZID:Private/Gap'];
      for (const [start, from, to] of changes) {
        lines.push('BEGIN:STANDARD', `DTSTART:${start}`, `TZOFFSETFROM:${from}`, `TZOFFSETTO:${to}`, 'END:STANDARD');
      }

      lines.push('END:VTIMEZONE');
      for (const [index, start] of starts.entries()) {
        lines.push('BEGIN:VEVENT', `UID:gap-${index}@node-ical.test`, 'DTSTAMP:20260101T000000Z', `DTSTART;TZID=Private/Gap:${start}`, 'END:VEVENT');
      }

      lines.push('END:VCALENDAR');
      const data = ical.sync.parseICS(lines.join('\r\n'));
      return starts.map((start, index) => data[`gap-${index}@node-ical.test`].start.toISOString());
    };

    inEachHostZone(zone => {
      // A single change: before it, the offset it changes from
      assert.deepEqual(
        parse([['20141026T020030', '+0545', '+0645']], ['20130601T100000', '20150601T100000']),
        ['2013-06-01T04:15:00.000Z', '2015-06-01T03:15:00.000Z'],
        zone,
      );

      // 02:00:45 does not exist after the change at 02:00:30, so it is read with the earlier
      // offset; 03:01 comes after the gap
      assert.deepEqual(
        parse([['20110327T020000', '+0445', '+0545'], ['20141026T020030', '+0545', '+0645']], ['20141026T020015', '20141026T020045', '20141026T030100']),
        ['2014-10-25T20:15:15.000Z', '2014-10-25T20:15:45.000Z', '2014-10-25T20:16:00.000Z'],
        zone,
      );

      // A gap across the end of a month
      assert.deepEqual(
        parse([['20140430T233000', '+0545', '+0645']], ['20140501T000000', '20140501T003100']),
        ['2014-04-30T18:15:00.000Z', '2014-04-30T17:46:00.000Z'],
        zone,
      );

      // Years before 100 keep their order
      assert.deepEqual(parse([['01000101T000000', '+0545', '+0645']], ['00990601T100000']), ['0099-06-01T04:15:00.000Z'], zone);
    });
  });

  it('reads the RDATE values of an observance as further changes', () => {
    // Fixed offsets that change on each DTSTART and RDATE
    const data = ical.sync.parseICS([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VTIMEZONE',
      'TZID:Private/Rdate',
      'BEGIN:STANDARD',
      'DTSTART:20141026T030000',
      'RDATE:20161030T030000',
      'TZOFFSETFROM:+0200',
      'TZOFFSETTO:+0100',
      'END:STANDARD',
      'BEGIN:STANDARD',
      'DTSTART:20140330T020000',
      'RDATE:20160327T020000',
      'TZOFFSETFROM:+0100',
      'TZOFFSETTO:+0200',
      'END:STANDARD',
      'END:VTIMEZONE',
      ...['20150601T100000', '20160601T100000', '20161201T100000'].flatMap((start, index) => [
        'BEGIN:VEVENT', `UID:rdate-${index}@node-ical.test`, 'DTSTAMP:20260101T000000Z', `DTSTART;TZID=Private/Rdate:${start}`, 'END:VEVENT',
      ]),
      'END:VCALENDAR',
    ].join('\r\n'));

    const starts = [0, 1, 2].map(index => data[`rdate-${index}@node-ical.test`].start.toISOString());
    assert.deepEqual(starts, ['2015-06-01T09:00:00.000Z', '2016-06-01T08:00:00.000Z', '2016-12-01T09:00:00.000Z']);
  });

  it('does not let an RDATE take the place of the yearly rule of its block', () => {
    const parse = rdate => ical.sync.parseICS([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VTIMEZONE',
      'TZID:Private/Levant',
      'BEGIN:STANDARD',
      'DTSTART:19701025T000000',
      'RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU',
      ...rdate,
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
      'BEGIN:VEVENT',
      'UID:levant@node-ical.test',
      'DTSTAMP:20260101T000000Z',
      'DTSTART;TZID=Private/Levant:20180601T100000',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n'))['levant@node-ical.test'].start;

    // The RDATE repeats a change of the rule, so the zone stays the same
    const withRdate = parse(['RDATE:20161030T000000']);
    const withoutRdate = parse([]);
    assert.equal(withRdate.toISOString(), '2018-06-01T07:00:00.000Z');
    assert.equal(withRdate.tz, withoutRdate.tz);
  });

  it('gives a series a zone that follows a single fixed change', () => {
    const data = ical.sync.parseICS([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VTIMEZONE',
      'TZID:Customized Time Zone',
      'BEGIN:STANDARD',
      'DTSTART:20141026T020000',
      'TZOFFSETFROM:+0400',
      'TZOFFSETTO:+0300',
      'END:STANDARD',
      'END:VTIMEZONE',
      'BEGIN:VEVENT',
      'UID:single-change@node-ical.test',
      'DTSTAMP:20260101T000000Z',
      'DTSTART;TZID="Customized Time Zone":20130601T100000',
      'RRULE:FREQ=YEARLY;COUNT=3',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n'));

    const instances = ical.expandRecurringEvent(data['single-change@node-ical.test'], {from: new Date('2013-01-01T00:00:00Z'), to: new Date('2016-01-01T00:00:00Z')});
    // 10:00 at +04:00 until October 2014, at +03:00 after
    assert.deepEqual(instances.map(instance => instance.start.toISOString()), ['2013-06-01T06:00:00.000Z', '2014-06-01T06:00:00.000Z', '2015-06-01T07:00:00.000Z']);
  });

  it('does not take a zone with further changes for a single fixed change', () => {
    // Africa/Casablanca has +01:00 in January and July since 2018, but +00:00 during Ramadan
    const data = ical.sync.parseICS([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VTIMEZONE',
      'TZID:Customized Time Zone',
      'BEGIN:STANDARD',
      'DTSTART:20180617T020000',
      'TZOFFSETFROM:+0000',
      'TZOFFSETTO:+0100',
      'END:STANDARD',
      'END:VTIMEZONE',
      'BEGIN:VEVENT',
      'UID:ramadan@node-ical.test',
      'DTSTAMP:20260101T000000Z',
      'DTSTART;TZID="Customized Time Zone":20260301T100000',
      'END:VEVENT',
      'END:VCALENDAR',
    ].join('\r\n'));

    assert.equal(data['ramadan@node-ical.test'].start.toISOString(), '2026-03-01T09:00:00.000Z');
  });

  it('keeps the offset before the first fixed change where the zone found has another one', () => {
    const data = ical.sync.parseICS([
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VTIMEZONE',
      'TZID:Private/One',
      'BEGIN:STANDARD',
      'DTSTART:20141026T020000',
      'TZOFFSETFROM:+0400',
      'TZOFFSETTO:+0300',
      'END:STANDARD',
      'END:VTIMEZONE',
      ...['20100115T100000', '20100715T100000'].flatMap((start, index) => [
        'BEGIN:VEVENT', `UID:before-${index}@node-ical.test`, 'DTSTAMP:20260101T000000Z', `DTSTART;TZID=Private/One:${start}`, 'END:VEVENT',
      ]),
      'END:VCALENDAR',
    ].join('\r\n'));

    // +04:00 before the change, also in January 2010, when the zone that follows it was at +03:00
    assert.deepEqual([0, 1].map(index => data[`before-${index}@node-ical.test`].start.toISOString()), ['2010-01-15T06:00:00.000Z', '2010-07-15T06:00:00.000Z']);
  });

  it('does not keep the input reachable through a stack a handler keeps', async () => {
    const builtInSummary = ical.objectHandlers.SUMMARY;
    let keptStack;
    ical.objectHandlers.SUMMARY = (value, parameters, curr, stack) => {
      keptStack = stack;
      return builtInSummary(value, parameters, curr, stack);
    };

    const text = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:kept-by-handler@node-ical.test',
      'DTSTAMP:20260101T000000Z',
      'SUMMARY:Kept',
      'DTSTART;TZID=Later Zone:20260410T100000',
      'END:VEVENT',
      'BEGIN:VTIMEZONE',
      'TZID:Later Zone',
      'BEGIN:STANDARD',
      'DTSTART:19700101T000000',
      'TZOFFSETFROM:+0500',
      'TZOFFSETTO:+0500',
      'END:STANDARD',
      'END:VTIMEZONE',
      'END:VCALENDAR',
    ].join('\r\n');

    try {
      // Check each parse before the next one replaces the kept stack
      for (const parse of [() => ical.sync.parseICS(text), () => ical.async.parseICS(text)]) {
        keptStack = undefined;
        // eslint-disable-next-line no-await-in-loop -- one parse at a time, as both set keptStack
        const data = await parse();
        assert.equal(data['kept-by-handler@node-ical.test'].start.toISOString(), '2026-04-10T05:00:00.000Z');
        assert.ok(keptStack);
        assert.equal(findVtimezoneInStack(keptStack, 'Later Zone'), undefined);
      }
    } finally {
      ical.objectHandlers.SUMMARY = builtInSummary;
    }
  });

  it('does not keep the input reachable through a stack passed to parseLines', () => {
    const stack = [];
    const lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'BEGIN:VEVENT',
      'UID:kept-stack@node-ical.test',
      'DTSTAMP:20260101T000000Z',
      'DTSTART;TZID=Later Zone:20260410T100000',
      'END:VEVENT',
      'BEGIN:VTIMEZONE',
      'TZID:Later Zone',
      'BEGIN:STANDARD',
      'DTSTART:19700101T000000',
      'TZOFFSETFROM:+0500',
      'TZOFFSETTO:+0500',
      'END:STANDARD',
      'END:VTIMEZONE',
      'END:VCALENDAR',
    ];
    const data = ical.parseLines(lines, 0, {}, stack);
    assert.equal(data['kept-stack@node-ical.test'].start.toISOString(), '2026-04-10T05:00:00.000Z');

    // A later lookup on the same stack no longer finds the blocks of the finished parse
    assert.equal(findVtimezoneInStack(stack, 'Later Zone'), undefined);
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
