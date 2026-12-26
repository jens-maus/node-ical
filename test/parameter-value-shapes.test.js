import assert from 'node:assert/strict';
import {describe, it} from 'mocha';
import ical from 'node-ical';

// The shapes node-ical.d.ts describes as ParameterValue: a string as written in the file,
// or {params, val} when the property has parameters (#620)

function parseComponent(type, ...properties) {
  const data = ical.sync.parseICS([
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    `BEGIN:${type}`,
    ...properties,
    `END:${type}`,
    'END:VCALENDAR',
  ].join('\r\n'));
  return Object.values(data).find(component => component.type === type);
}

function parseAlarm(...properties) {
  const event = parseComponent(
    'VEVENT',
    'UID:event@node-ical.test',
    'DTSTAMP:20261201T000000Z',
    'DTSTART:20261201T150000Z',
    'BEGIN:VALARM',
    ...properties,
    'END:VALARM',
  );
  return event.alarms[0];
}

describe('Shapes of properties typed as ParameterValue', () => {
  it('keeps priority and completion of a todo as strings', () => {
    const plain = parseComponent('VTODO', 'UID:todo@node-ical.test', 'PRIORITY:5', 'PERCENT-COMPLETE:40');
    assert.equal(plain.priority, '5');
    assert.equal(plain.completion, '40');

    const parameterized = parseComponent('VTODO', 'UID:todo@node-ical.test', 'PRIORITY;X-NOTE=1:5', 'PERCENT-COMPLETE;X-NOTE=1:40');
    assert.deepEqual(parameterized.priority, {params: {'X-NOTE': 1}, val: '5'});
    assert.deepEqual(parameterized.completion, {params: {'X-NOTE': 1}, val: '40'});
  });

  it('returns the properties of an alarm as the typings describe them', () => {
    const display = parseAlarm('ACTION:DISPLAY', 'TRIGGER:-PT15M', 'REPEAT:2', 'DURATION:PT5M', 'DESCRIPTION:Soon');
    assert.equal(display.trigger, '-PT15M');
    assert.equal(display.repeat, '2');
    assert.equal(display.attach, undefined);

    const email = parseAlarm(
      'ACTION;X-NOTE=1:EMAIL',
      'TRIGGER;RELATED=END:-PT5M',
      'ATTENDEE:mailto:a@example.com',
      'ATTENDEE:mailto:b@example.com',
    );
    assert.deepEqual(email.action, {params: {'X-NOTE': 1}, val: 'EMAIL'});
    assert.deepEqual(email.trigger, {params: {RELATED: 'END'}, val: '-PT5M'});
    assert.deepEqual(email.attendee, ['mailto:a@example.com', 'mailto:b@example.com']);
  });

  it('keeps the parameters of a VFREEBUSY URL and a TZURL', () => {
    const freebusy = parseComponent('VFREEBUSY', 'UID:freebusy@node-ical.test', 'URL;VALUE=URI:https://example.com/fb');
    assert.deepEqual(freebusy.url, {params: {VALUE: 'URI'}, val: 'https://example.com/fb'});

    const timezone = parseComponent('VTIMEZONE', 'TZID:Europe/Berlin', 'TZURL;VALUE=URI:https://example.com/tz');
    assert.deepEqual(timezone.tzurl, {params: {VALUE: 'URI'}, val: 'https://example.com/tz'});
  });
});
