import {Buffer, isUtf8} from 'node:buffer';

const isContinuationByte = byte => byte >= 0x80 && byte < 0xC0;

/**
 * The number of bytes of the UTF-8 character a lead byte starts.
 * @param {number} byte - Lead byte
 * @returns {number} 1 to 4
 */
function utf8SequenceLength(byte) {
  if (byte >= 0xF0) {
    return 4;
  }

  if (byte >= 0xE0) {
    return 3;
  }

  return byte >= 0xC0 ? 2 : 1;
}

/**
 * Whether a fold cuts a UTF-8 character that the bytes after it complete.
 * @param {Uint8Array} before - Data before the fold, with earlier folds of the character removed
 * @param {number} end - Index after the last byte before the fold
 * @param {Uint8Array} bytes - Raw data
 * @param {number} next - Index in the raw data of the first byte after the fold
 * @returns {boolean} True when joining both sides gives a valid character
 */
function isFoldInsideCharacter(before, end, bytes, next) {
  let lead = end - 1;
  while (lead > end - 4 && lead >= 0 && isContinuationByte(before[lead])) {
    lead--;
  }

  if (lead < 0) {
    return false;
  }

  const character = [...before.subarray(lead, end)];
  const size = utf8SequenceLength(character[0]);
  if (character.length >= size) {
    return false;
  }

  while (character.length < size) {
    // Another fold can cut the same character again
    const lineFeed = bytes[next] === 0x0D ? next + 1 : next;
    if (bytes[lineFeed] === 0x0A && (bytes[lineFeed + 1] === 0x20 || bytes[lineFeed + 1] === 0x09)) {
      next = lineFeed + 2;
    }

    if (!isContinuationByte(bytes[next])) {
      return false;
    }

    character.push(bytes[next]);
    next++;
  }

  return isUtf8(Buffer.from(character));
}

/**
 * Rejoin folded lines that split a multi-byte UTF-8 character, before the bytes are decoded.
 * RFC 5545 §3.1 folds lines at 75 octets and asks parsers to restore such a split character,
 * which decoding each half on its own would turn into two replacement characters.
 * @param {Uint8Array} bytes - Raw iCalendar data
 * @returns {Uint8Array} The data, with only those folds removed
 */
function joinFoldsInsideCharacters(bytes) {
  let output;
  let length = 0;
  let copied = 0;

  for (let index = bytes.indexOf(0x0A); index !== -1; index = bytes.indexOf(0x0A, index + 1)) {
    const next = bytes[index + 1];
    if ((next !== 0x20 && next !== 0x09) || !isContinuationByte(bytes[index + 2])) {
      continue;
    }

    const lineEnd = index > 0 && bytes[index - 1] === 0x0D ? index - 1 : index;
    output ??= new Uint8Array(bytes.length);
    output.set(bytes.subarray(copied, lineEnd), length);
    length += lineEnd - copied;
    copied = lineEnd;
    if (isFoldInsideCharacter(output, length, bytes, index + 2)) {
      // Drop the line ending and the space or tab that starts the continuation line
      copied = index + 2;
    }
  }

  if (!output) {
    return bytes;
  }

  output.set(bytes.subarray(copied), length);
  return Buffer.from(output.buffer, output.byteOffset, length + bytes.length - copied);
}

/**
 * Build core parse/fetch APIs shared by CJS and ESM entrypoints.
 *
 * @param {object} options
 * @param {(ics: string, cb?: (error: Error | null, parsedData: object) => void) => object | void} options.parseICSImpl - Calendar parser function.
 * @param {object} options.fsModule - fs module implementation.
 * @param {(url: string, options?: object) => Promise<{ok: boolean, status: number, statusText: string, text: () => Promise<string>}>} [options.fetchImpl] - Fetch implementation (defaults to global fetch).
 * @returns {{
 *   syncApi: object,
 *   asyncApi: object,
 *   autodetectApi: object,
 *   fromURL: (...args: Array<unknown>) => unknown,
 *   parseFile: (...args: Array<unknown>) => unknown,
 *   parseICS: (...args: Array<unknown>) => unknown,
 * }} Shared API object parts.
 */
function createCoreApi({parseICSImpl, fsModule, fetchImpl = fetch}) {
  // Bridge promise-based internals to callback APIs while preserving callback error behavior.
  function promiseCallback(promise, callback) {
    if (!callback) {
      return promise;
    }

    const callCallback = (error, result) => {
      try {
        callback(error, result);
      } catch (callbackError) {
        queueMicrotask(() => {
          throw callbackError;
        });
      }
    };

    promise
      .then(returnValue => {
        callCallback(null, returnValue);
      })
      .catch(error => {
        callCallback(error, null);
      });
  }

  function parseICSAsync(data) {
    return new Promise((resolve, reject) => {
      parseICSImpl(data, (error, parsedData) => {
        if (error) {
          reject(error);
          return;
        }

        resolve(parsedData);
      });
    });
  }

  async function parseFileAsync(filename) {
    const data = joinFoldsInsideCharacters(await fsModule.promises.readFile(filename)).toString('utf8');
    return parseICSAsync(data);
  }

  async function fromURLAsync(url, options) {
    const fetchOptions = (options && typeof options === 'object') ? {...options} : {};
    const response = await fetchImpl(url, fetchOptions);
    if (!response.ok) {
      throw new Error(`${response.status} ${response.statusText}`);
    }

    // Decode the bytes as response.text() would, after rejoining characters split by a fold
    let data;
    if (typeof response.arrayBuffer === 'function') {
      const bytes = new Uint8Array(await response.arrayBuffer());
      data = new TextDecoder().decode(joinFoldsInsideCharacters(bytes));
    } else {
      data = await response.text();
    }

    return parseICSAsync(data);
  }

  const syncApi = {};
  const asyncApi = {};
  const autodetectApi = {};

  asyncApi.fromURL = function (url, options, callback) {
    if (typeof options === 'function' && callback === undefined) {
      callback = options;
      options = undefined;
    }

    return promiseCallback(fromURLAsync(url, options), callback);
  };

  asyncApi.parseFile = function (filename, callback) {
    return promiseCallback(parseFileAsync(filename), callback);
  };

  asyncApi.parseICS = function (data, callback) {
    return promiseCallback(parseICSAsync(data), callback);
  };

  syncApi.parseFile = function (filename) {
    const data = joinFoldsInsideCharacters(fsModule.readFileSync(filename)).toString('utf8');
    return parseICSImpl(data);
  };

  syncApi.parseICS = function (data) {
    return parseICSImpl(data);
  };

  autodetectApi.parseFile = function (filename, callback) {
    if (!callback) {
      return syncApi.parseFile(filename);
    }

    asyncApi.parseFile(filename, callback);
  };

  autodetectApi.parseICS = function (data, callback) {
    if (!callback) {
      return syncApi.parseICS(data);
    }

    asyncApi.parseICS(data, callback);
  };

  const {fromURL} = asyncApi;
  const {parseFile, parseICS} = autodetectApi;

  return {
    syncApi,
    asyncApi,
    autodetectApi,
    fromURL,
    parseFile,
    parseICS,
  };
}

export {createCoreApi};
