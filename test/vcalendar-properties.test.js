import assert from 'node:assert/strict';
import {describe, it} from 'mocha';
import ical from 'node-ical';

// The properties of a calendar belong into data.vcalendar whatever their shape, so the
// other entries of the result are components only

describe('Calendar properties', () => {
  const data = ical.sync.parseFile('./test/fixtures/vcalendar-parameters.ics');

  it('moves properties with parameters to vcalendar', () => {
    assert.deepEqual(data.vcalendar['WR-CALNAME'], {params: {LANGUAGE: 'de'}, val: 'Kalender'});
    assert.deepEqual(data.vcalendar['refresh-interval'], {params: {VALUE: 'DURATION'}, val: 'PT1H'});
  });

  it('moves repeated, date and list properties to vcalendar', () => {
    assert.deepEqual(data.vcalendar.name, ['Calendar', {params: {LANGUAGE: 'de'}, val: 'Kalender'}]);
    assert.equal(data.vcalendar.lastmodified.toISOString(), '2026-01-01T12:00:00.000Z');
    assert.deepEqual(data.vcalendar.categories, ['work', 'team']);
  });

  it('keeps plain properties in vcalendar', () => {
    assert.equal(data.vcalendar.type, 'VCALENDAR');
    assert.equal(data.vcalendar.method, 'PUBLISH');
    assert.equal(data.vcalendar['WR-TIMEZONE'], 'Europe/Berlin');
  });

  it('leaves only components next to vcalendar', () => {
    const components = Object.entries(data).filter(([key]) => key !== 'vcalendar').map(([, component]) => component);
    assert.equal(components.length, 2);
    assert.equal(components.find(component => component.type === 'VTIMEZONE').tzid, 'Europe/Berlin');
    // A TYPE property makes the type of the event a list, but it stays a component
    assert.equal(data['event@node-ical.test'].summary, 'Planning');
  });

  it('gives the same result in async mode', async () => {
    const {parseFile} = ical.async;
    const asyncData = await parseFile('./test/fixtures/vcalendar-parameters.ics');
    assert.deepEqual(asyncData.vcalendar, data.vcalendar);
  });

  it('keeps vcalendar when END:VCALENDAR is repeated without a BEGIN', () => {
    const repeated = ical.sync.parseICS('X-WR-CALNAME;LANGUAGE=de:Kalender\r\nEND:VCALENDAR\r\nEND:VCALENDAR');
    assert.deepEqual(Object.keys(repeated), ['vcalendar']);
    assert.equal(Object.hasOwn(repeated.vcalendar, 'vcalendar'), false);
  });
});
