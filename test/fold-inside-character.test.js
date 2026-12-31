import assert from 'node:assert/strict';
import {Buffer} from 'node:buffer';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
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

  it('restores only characters that the next line completes', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'node-ical-'));
    const file = path.join(directory, 'fold.ics');
    const summaryOf = bytes => {
      fs.writeFileSync(file, Buffer.concat([
        Buffer.from(`BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:${UID}\r\nSUMMARY:`),
        Buffer.from(bytes),
        Buffer.from('\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n'),
      ]));
      return ical.sync.parseFile(file)[UID].summary;
    };

    try {
      // Cut by two folds
      assert.equal(summaryOf([0xE2, 0x0D, 0x0A, 0x20, 0x82, 0x0D, 0x0A, 0x20, 0xAC]), '€');
      // Still incomplete without the fold
      assert.equal(summaryOf([0xE1, 0x0D, 0x0A, 0x20, 0x80]), '\u{FFFD}\u{FFFD}');
      // Complete, but a surrogate, which UTF-8 does not allow
      assert.equal(summaryOf([0xED, 0x0D, 0x0A, 0x20, 0xA0, 0x80]), '\u{FFFD}\u{FFFD}\u{FFFD}');
    } finally {
      fs.rmSync(directory, {recursive: true});
    }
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
