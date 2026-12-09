import assert from 'node:assert/strict';
import {describe, it} from 'mocha';
import ical from 'node-ical';

// Parameter values are kept as written unless they are a plain number

function parseEvent(...lines) {
  const ics = [
    'BEGIN:VCALENDAR',
    'BEGIN:VEVENT',
    'UID:parameter-values@node-ical.test',
    'DTSTART:20260101T100000Z',
    ...lines,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');
  return ical.sync.parseICS(ics)['parameter-values@node-ical.test'];
}

describe('parameter values', () => {
  it('keeps a property with an empty parameter value', () => {
    const event = parseEvent('ATTENDEE;CN=;ROLE=REQ-PARTICIPANT:mailto:a@example.com');
    assert.deepEqual(event.attendee.params, {CN: '', ROLE: 'REQ-PARTICIPANT'});
    assert.equal(event.attendee.val, 'mailto:a@example.com');
  });

  it('keeps an empty parameter value at the end of the parameters', () => {
    const event = parseEvent('SUMMARY;LANGUAGE=en;X-NOTE=:Meeting');
    assert.deepEqual(event.summary.params, {LANGUAGE: 'en', 'X-NOTE': ''});
    assert.equal(event.summary.val, 'Meeting');
  });

  it('keeps an empty parameter value on a line with a TZID', () => {
    const event = parseEvent('DTEND;TZID=Europe/Berlin;X-NOTE=:20260101T120000');
    assert.equal(event.end.toISOString(), '2026-01-01T11:00:00.000Z');
  });

  it('keeps leading zeros, a plus sign and long digit strings', () => {
    const event = parseEvent(
      'ORGANIZER;CN=007:mailto:bond@example.com',
      'ATTENDEE;CN=+491701234567;X-ID=0042;X-BIG=12345678901234567890:mailto:a@example.com',
    );
    assert.deepEqual(event.organizer.params, {CN: '007'});
    assert.deepEqual(event.attendee.params, {CN: '+491701234567', 'X-ID': '0042', 'X-BIG': '12345678901234567890'});
  });

  it('does not read hex, exponent or Infinity as a number', () => {
    const event = parseEvent('ATTENDEE;CN=0x1F;X-A=1e3;X-B=Infinity;X-C=NaN:mailto:a@example.com');
    assert.deepEqual(event.attendee.params, {
      CN: '0x1F', 'X-A': '1e3', 'X-B': 'Infinity', 'X-C': 'NaN',
    });
  });

  it('still reads plain numbers as numbers', () => {
    const event = parseEvent('ATTENDEE;X-NUM-GUESTS=0;X-A=12;X-B=-3;X-C=1.5:mailto:a@example.com');
    assert.deepEqual(event.attendee.params, {
      'X-NUM-GUESTS': 0, 'X-A': 12, 'X-B': -3, 'X-C': 1.5,
    });
  });

  it('still reads SEQUENCE as a number', () => {
    assert.equal(parseEvent('SEQUENCE:02').sequence, 2);
    assert.equal(parseEvent('SEQUENCE:3').sequence, 3);
  });
});

// Parameter values with ^ escapes (RFC 6868 §3)
describe('parameter values with ^ escapes', () => {
  it('decodes ^\' into a double quote in an unquoted value', () => {
    const event = parseEvent('ATTENDEE;CN=George Herman ^\'Babe^\' Ruth;X-A=^\'Babe^\':mailto:babe@example.com');
    assert.deepEqual(event.attendee.params, {CN: 'George Herman "Babe" Ruth', 'X-A': '"Babe"'});
  });

  it('decodes ^\' and ^n in a quoted value', () => {
    const event = parseEvent(
      'ORGANIZER;CN="Ann ^\'Annie^\' Lee":mailto:ann@example.com',
      'LOCATION;X-ADDRESS="Pittsburgh Pirates^n115 Federal St^nPitt',
      ' sburgh, PA 15212":Stadium',
    );
    assert.deepEqual(event.organizer.params, {CN: 'Ann "Annie" Lee'});
    assert.deepEqual(event.location.params, {'X-ADDRESS': 'Pittsburgh Pirates\n115 Federal St\nPittsburgh, PA 15212'});
  });

  it('decodes ^^ once, so ^^n and ^^\' keep their second character', () => {
    const event = parseEvent('ATTENDEE;X-A=a^^b;X-B=^^n;X-C=^^\';X-D=^^^n:mailto:a@example.com');
    assert.deepEqual(event.attendee.params, {
      'X-A': 'a^b', 'X-B': '^n', 'X-C': '^\'', 'X-D': '^\n',
    });
  });

  it('keeps a ^ before any other character and at the end of a value', () => {
    const event = parseEvent('ATTENDEE;X-A=^a^N;X-B="end^";X-C=^:mailto:a@example.com');
    assert.deepEqual(event.attendee.params, {'X-A': '^a^N', 'X-B': 'end^', 'X-C': '^'});
  });

  it('decodes each value of a list of quoted values', () => {
    const event = parseEvent('ATTENDEE;MEMBER="mailto:^^a@example.com","mailto:b@example.com^";X-TAGS="say ^\'hi^\'",x^n:mailto:a@example.com');
    assert.deepEqual(event.attendee.params, {
      MEMBER: 'mailto:^a@example.com,mailto:b@example.com^',
      'X-TAGS': 'say "hi",x\n',
    });
  });

  it('decodes after splitting, so an encoded quote does not join parameters', () => {
    const event = parseEvent('ATTENDEE;CN=^\'Ann;ROLE=CHAIR^\':mailto:a@example.com');
    assert.deepEqual(event.attendee.params, {CN: '"Ann', ROLE: 'CHAIR"'});
    assert.equal(event.attendee.val, 'mailto:a@example.com');
  });

  it('keeps reading numbers and booleans', () => {
    const event = parseEvent('ATTENDEE;RSVP=TRUE;X-NUM-GUESTS=2;X-A=^^1;X-B=TRUE^n:mailto:a@example.com');
    assert.deepEqual(event.attendee.params, {
      RSVP: true, 'X-NUM-GUESTS': 2, 'X-A': '^1', 'X-B': 'TRUE\n',
    });
  });

  it('decodes a TZID only once', () => {
    const event = parseEvent('DTEND;TZID=Zone^^n:20260101T120000');
    assert.equal(event.end.tz, 'Zone^n');
    assert.equal(parseEvent('DTEND;TZID=^\'a^\',b^^n:20260101T120000').end.tz, '"a",b^n');
  });
});
