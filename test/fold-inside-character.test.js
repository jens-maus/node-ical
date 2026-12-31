import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import {describe, it} from 'mocha';
import ical from 'node-ical';

// RFC 5545 §3.1 folds lines at 75 octets, so a fold can fall inside a multi-byte UTF-8
// character. The character has to be restored instead of turning into replacement characters.

const FIXTURE = './test/fixtures/fold-inside-character.ics';
const UID = 'fold@node-ical.test';

function assertEvent(data) {
  assert.equal(data[UID].summary, 'Café € 😀');
  assert.equal(data[UID].description, 'Grüße');
}

describe('fold inside a multi-byte character', () => {
  it('restores the character in sync.parseFile()', () => {
    assertEvent(ical.sync.parseFile(FIXTURE));
  });

  it('restores the character in async.parseFile()', async () => {
    assertEvent(await ical.async.parseFile(FIXTURE));
  });

  it('restores the character in fromURL()', async () => {
    const body = fs.readFileSync(FIXTURE);
    const server = http.createServer((request, response) => {
      response.writeHead(200, {'Content-Type': 'text/calendar; charset=utf-8'});
      response.end(body);
    });
    await new Promise(resolve => {
      server.listen(0, '127.0.0.1', resolve);
    });

    try {
      const {port} = server.address();
      assertEvent(await ical.fromURL(`http://127.0.0.1:${port}/calendar.ics`));
    } finally {
      await new Promise(resolve => {
        server.close(resolve);
      });
    }
  });
});
