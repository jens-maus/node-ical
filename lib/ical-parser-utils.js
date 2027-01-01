import {addCalendarDays, localDate, utcDateMs} from './date-utils.js';
import {mergeUidComponent} from './uid-revision-merge.js';

// Decode each TEXT escape once so escaped backslashes cannot become newlines.
function text(t = '') {
  return t
    .replaceAll(/\\[,;n\\]/giv, match => (match[1].toLowerCase() === 'n' ? '\n' : match[1]))
    // Remove one pair of double quotes around the whole value, like "mailto:a@b.c". A value
    // like "a" or "b" only starts and ends with a quote, so it is kept as written.
    .replace(/^"([^\n"]*)"$/v, '$1');
}

// A parameter value: quoted strings and other characters except ";" and ":", so that a
// quoted value may contain them and a list like "a","b" stays one value (RFC 5545 §3.1)
const PARAMETER_VALUE = '(?:"[^"]*"|[^":;])*';

// A list of parameter values with at least one quoted value, like "mailto:a","mailto:b"
const QUOTED_VALUE_LIST = /^(?:"[^"]*"|[^",]*)(?:,(?:"[^"]*"|[^",]*))+$/v;
// One value of such a list, also an empty one, starting at the beginning or after a comma
const LIST_VALUE = /(?<=^|,)(?:"([^"]*)"|([^",]*))/gv;

/**
 * Convert common iCalendar parameter values to booleans or numbers.
 * @param {string|number|boolean} value - Raw parameter value.
 * @returns {string|number|boolean} Normalized parameter value.
 */
function parseValue(value) {
  if (typeof value === 'string') {
    const upperValue = value.toUpperCase();
    if (upperValue === 'TRUE') {
      return true;
    }

    if (upperValue === 'FALSE') {
      return false;
    }
  }

  // Unquote each value of a list, so it reads like an unquoted list: a,b
  if (typeof value === 'string' && value.includes('"') && QUOTED_VALUE_LIST.test(value)) {
    return Array.from(value.matchAll(LIST_VALUE), match => match[1] ?? match[2]).join(',');
  }

  // Only a value written the way JavaScript writes the number becomes a number, so values
  // like 007, +4930123, 0x1F, 1e3 or an empty value are kept as written
  const number = Number(value);
  if (Number.isFinite(number) && String(number) === String(value)) {
    return number;
  }

  // Remove quotes if found
  return typeof value === 'string' ? value.replace(/^"(.*)"$/v, '$1') : value;
}

const PARAMETER_ESCAPES = {'^n': '\n', '^\'': '"', '^^': '^'};

/**
 * Decode the ^ escapes of a parameter value (RFC 6868 §3) in one pass, so ^^n becomes ^n.
 * A ^ before any other character is kept as written.
 * @param {string} value - Parameter value without its quotes.
 * @returns {string} Decoded parameter value.
 */
function decodeParameterValue(value) {
  // Most values have no ^, so they skip the regex
  return value.includes('^') ? value.replaceAll(/\^['^n]/gv, match => PARAMETER_ESCAPES[match]) : value;
}

/**
 * Encode a parameter value with ^ escapes (RFC 6868 §3), the reverse of decodeParameterValue.
 * @param {string} value - Decoded parameter value.
 * @returns {string} Encoded parameter value.
 */
function encodeParameterValue(value) {
  return value.replaceAll('^', '^^').replaceAll('"', '^\'').replaceAll('\n', '^n');
}

/**
 * Parse semicolon-separated iCalendar parameters into a case-insensitive map.
 * @param {string[]} parameters - Raw parameter segments.
 * @returns {object} Parameter names mapped to normalized values.
 */
function parseParameters(parameters) {
  const out = {};
  for (const element of parameters) {
    if (!element.includes('=')) {
      continue;
    }

    const segs = element.split('=');
    const value = parseValue(segs.slice(1).join('='));
    // Parameter names are case-insensitive per RFC 5545; normalize to uppercase
    // so lookups like `p.TZID`/`p.FBTYPE`/`p.VALUE` work regardless of input casing.
    out[segs[0].toUpperCase()] = typeof value === 'string' ? decodeParameterValue(value) : value;
  }

  return out;
}

function isDefaultTextParameter(parameter) {
  if (typeof parameter !== 'string') {
    return false;
  }

  const index = parameter.indexOf('=');
  if (index === -1) {
    return false;
  }

  const nameLower = parameter.slice(0, index).toLowerCase();
  const normalizedValue = parameter.slice(index + 1).toLowerCase().replaceAll('-', '');

  return (nameLower === 'charset' && normalizedValue === 'utf8')
    || (nameLower === 'value' && normalizedValue === 'text');
}

/**
 * Split a property value on commas that are not escaped with a backslash.
 * @param {string} value - Property value containing comma-separated entries.
 * @returns {string[]} Unescaped property value segments.
 */
function splitUnescapedCommas(value) {
  if (!value) {
    return [];
  }

  const parts = [];
  let current = '';
  let backslashRun = 0;

  for (const character of value) {
    if (character === '\\') {
      backslashRun++;
      current += character;
      continue;
    }

    if (character === ',' && backslashRun % 2 === 0) {
      parts.push(current);
      current = '';
      backslashRun = 0;
      continue;
    }

    backslashRun = 0;
    current += character;
  }

  parts.push(current);
  return parts;
}

/**
 * Whether an entry of a parsed calendar is a component. Only components have a `type` of
 * their own; a property is a string, `{params, val}`, a Date or a list.
 * @param {unknown} value - Entry of the calendar.
 * @returns {boolean} True for a component such as VEVENT or VTIMEZONE.
 */
function isComponentEntry(value) {
  return typeof value === 'object' && value !== null && Object.hasOwn(value, 'type');
}

/**
 * Move the properties of a parsed calendar to its `vcalendar` entry, away from the components.
 * @param {object} entry - Parsed calendar holding its properties and components.
 * @returns {object} The same entry.
 */
function splitVCalendarProperties(entry) {
  const vcalendarProps = {};

  for (const key in entry) {
    if (!Object.hasOwn(entry, key)) {
      continue;
    }

    const value = entry[key];
    // A calendar without a BEGIN line has a vcalendar without a type, which a repeated END must keep
    if (isComponentEntry(value) || (key === 'vcalendar' && typeof value === 'object')) {
      continue;
    }

    vcalendarProps[key] = value;
    delete entry[key];
  }

  if (Object.keys(vcalendarProps).length > 0) {
    entry.vcalendar = vcalendarProps;
  }

  return entry;
}

function handleNonUidEntryInParent(parentEntry, sourceEntry, component, randomIdFactory) {
  if (component === 'VALARM' && (parentEntry.type === 'VEVENT' || parentEntry.type === 'VTODO')) {
    parentEntry.alarms ||= [];
    parentEntry.alarms.push(sourceEntry);
    return parentEntry;
  }

  const id = randomIdFactory();
  parentEntry[id] = sourceEntry;

  if (parentEntry.method) {
    parentEntry[id].method = parentEntry.method;
  }

  return parentEntry;
}

function cloneDateWithMeta(source, newTime = source) {
  const cloned = new Date(newTime);

  if (source?.tz) {
    cloned.tz = source.tz;
  }

  if (source?.dateOnly) {
    cloned.dateOnly = source.dateOnly;
  }

  return cloned;
}

function getDurationString(duration) {
  if (typeof duration === 'object' && duration?.val) {
    return String(duration.val);
  }

  return duration ? String(duration) : '';
}

const DURATION_UNITS = {
  W: 'weeks',
  D: 'days',
  H: 'hours',
  M: 'minutes',
  S: 'seconds',
};

// Time-only designators (RFC 5545 §3.3.6 dur-time). "M" means minutes here,
// but means months in ISO 8601's date part - which RFC 5545 DURATION doesn't
// support at all. Requiring these to appear after a "T" is what disambiguates
// "P1M" (invalid - bare "M" has no valid meaning) from "PT1M" (1 minute).
const TIME_ONLY_UNITS = new Set(['H', 'M', 'S']);
const NOMINAL_UNITS = new Set(['W', 'D']);

// A single "<digits><unit>" token, e.g. "1D" or "30M".
const DURATION_TOKEN_PATTERN = /^(\d{1,10})([dhmsw])/iv;

/**
 * Apply an RFC 5545 duration to a date, including tolerated vendor formats.
 * The value is parsed token by token after consuming the optional sign and
 * leading "P". This rejects trailing garbage such as "P1DXYZ" or
 * "garbage1D", as well as date-only time units such as the standalone "M" in
 * "P1M". Some real-world vendor formats remain supported, including a "T"
 * before a week count ("PT1W") and multiple units after one "T"
 * ("-PT1W1D2H3M4S").
 * @param {Date} start - Date from which the duration is evaluated.
 * @param {string} durationString - Raw iCalendar duration value.
 * @param {function(Date, number, string): Date} utcAdd - Date arithmetic function.
 * @returns {Date|undefined} Adjusted date, or undefined for invalid durations.
 */
function applyDurationToDate(start, durationString, utcAdd) {
  const trimmed = durationString.trim();
  const prefixMatch = /^([+\-]?)p/iv.exec(trimmed);
  if (!prefixMatch) {
    return undefined;
  }

  const sign = prefixMatch[1] === '-' ? -1 : 1;
  let rest = trimmed.slice(prefixMatch[0].length);
  let isSeenTimeDesignator = false;
  let hasComponent = false;
  let endTime = start;

  while (rest.length > 0) {
    if (/^t/iv.test(rest)) {
      isSeenTimeDesignator = true;
      rest = rest.slice(1);
      continue;
    }

    const tokenMatch = DURATION_TOKEN_PATTERN.exec(rest);
    if (!tokenMatch) {
      return undefined;
    }

    const unitLetter = tokenMatch[2].toUpperCase();
    if (!isSeenTimeDesignator && TIME_ONLY_UNITS.has(unitLetter)) {
      return undefined;
    }

    hasComponent = true;
    const amount = Number(tokenMatch[1]) * sign;
    // Days and weeks are nominal: they keep the start's wall-clock time across DST changes.
    const nominalEnd = NOMINAL_UNITS.has(unitLetter)
      ? addCalendarDays(endTime, unitLetter === 'W' ? amount * 7 : amount, start)
      : undefined;
    endTime = nominalEnd ?? utcAdd(endTime, amount, DURATION_UNITS[unitLetter]);
    rest = rest.slice(tokenMatch[0].length);
  }

  return hasComponent ? endTime : undefined;
}

/**
 * Read a DTEND in a repeated DST hour as that hour's second occurrence when its first
 * one isn't later than DTSTART, which RFC 5545 §3.8.2.2 requires DTEND to be. Google
 * writes an event from 02:30 CEST to 02:30 CET this way, with one clock time for both.
 *
 * @param {object} entry - Calendar component with `start` and possibly an explicit `end`
 * @param {(date: Date) => (number|undefined)} findLaterOccurrence - Returns a repeated time's later instant in epoch ms
 * @returns {object} The same entry, its end moved where needed
 */
function applyRepeatedHourEnd(entry, findLaterOccurrence) {
  if (!(entry.end instanceof Date) || entry.end.dateOnly || entry.end.getTime() > entry.start.getTime()) {
    return entry;
  }

  const laterMs = findLaterOccurrence(entry.end);
  if (laterMs !== undefined && laterMs > entry.start.getTime()) {
    entry.end = cloneDateWithMeta(entry.end, laterMs);
  }

  return entry;
}

function applyImplicitEndDate(entry, utcAdd) {
  if (entry.end) {
    return entry;
  }

  if (entry.duration === undefined) {
    entry.end = entry.datetype === 'date-time'
      ? cloneDateWithMeta(entry.start)
      : cloneDateWithMeta(
        entry.start,
        entry.start
          ? localDate(entry.start.getFullYear(), entry.start.getMonth(), entry.start.getDate() + 1)
          : entry.start,
      );
    return entry;
  }

  const durationString = getDurationString(entry.duration);
  const endTime = applyDurationToDate(entry.start, durationString, utcAdd);
  if (endTime !== undefined) {
    entry.end = cloneDateWithMeta(entry.start, endTime);
    return entry;
  }

  console.warn(`[node-ical] Ignoring malformed DURATION value: "${durationString}" – treating as zero duration`);
  entry.end = cloneDateWithMeta(entry.start);
  return entry;
}

const vtimezonesByParent = new WeakMap();

/**
 * Get the VTIMEZONE blocks of a parsed component, walking its entries only after a new block.
 * A calendar looks them up once per floating value, and can hold tens of thousands of events.
 * @param {object} parent - Component holding the VTIMEZONE blocks.
 * @returns {object[]} Its VTIMEZONE blocks, in the order they were parsed.
 */
function getVtimezones(parent) {
  let vtimezones = vtimezonesByParent.get(parent);
  if (!vtimezones) {
    vtimezones = Object.values(parent).filter(value => value?.type === 'VTIMEZONE');
    vtimezonesByParent.set(parent, vtimezones);
  }

  return vtimezones;
}

function finalizeEndedComponent(component, current, parentStack, {
  storeRecurrenceOverride,
  randomIdFactory,
  utcAdd,
  findLaterOccurrence,
}) {
  if (component === 'VCALENDAR') {
    return splitVCalendarProperties(current);
  }

  const parentEntry = parentStack.pop();

  if (current.type === 'VTIMEZONE') {
    vtimezonesByParent.delete(parentEntry);
  }

  // Implicit end derivation only applies to start-bearing VEVENT/VTODO components.
  // An explicit DTEND is settled first, so an event without one keeps its zero length.
  const isSupportsImplicitEnd = ['VEVENT', 'VTODO'].includes(component) && current.start instanceof Date;
  if (isSupportsImplicitEnd) {
    applyRepeatedHourEnd(current, findLaterOccurrence);
    applyImplicitEndDate(current, utcAdd);
  }

  return mergeUidComponent(parentEntry, current, storeRecurrenceOverride) ? parentEntry : handleNonUidEntryInParent(parentEntry, current, component, randomIdFactory);
}

function buildDateOnlyStamp(date) {
  // Zero-pad the year to 4 digits (RFC 5545 date-fullyear is exactly 4DIGIT).
  // Without this, a year like 935 serializes to "935" and the resulting
  // 7-char stamp (e.g. "9350928") is re-split at fixed 4/2/2 positions by
  // rrule-temporal into "9350-92-8", throwing RangeError: Cannot parse.
  // A zero date rolls back past year 0, which a stamp can't express either.
  const year = String(Math.max(date.getFullYear(), 0)).padStart(4, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}${month}${day}`;
}

/**
 * Resolve the zone a timed series recurs in. A floating DTSTART has no zone of its own and is
 * read in the host zone, so its occurrences have to be worked out there as well.
 * @param {Date} startDate - Event start date and timezone metadata.
 * @param {object} tzUtil - Timezone conversion utilities.
 * @returns {object} The zone of the start, or the host zone for a floating start, as tzUtil.resolveTZID() returns it.
 */
function resolveStartZone(startDate, tzUtil) {
  return startDate.tz ? tzUtil.resolveTZID(startDate.tz) : tzUtil.resolveHostZone(startDate);
}

/**
 * Normalize a local RRULE UNTIL value to the format expected by RRULE engines.
 * @param {string} rruleOnly - RRULE string without DTSTART metadata.
 * @param {Date} startDate - Event start date and timezone metadata.
 * @param {object|undefined} startZone - From resolveStartZone(), for a timed start.
 * @param {object} tzUtil - Timezone conversion utilities.
 * @returns {string} RRULE with a normalized UNTIL value.
 */
function normalizeRruleUntil(rruleOnly, startDate, startZone, tzUtil) {
  if (!rruleOnly.includes('UNTIL=')) {
    return rruleOnly;
  }

  const untilMatch = /UNTIL=(\d{8})(T\d{6})?(Z)?/v.exec(rruleOnly);
  if (!untilMatch) {
    return rruleOnly;
  }

  const [, datePart, timePart, zSuffix] = untilMatch;
  const untilStart = untilMatch.index;
  const untilEnd = untilStart + untilMatch[0].length;

  if (startDate.dateOnly) {
    if (timePart && zSuffix) {
      // When UNTIL is in UTC (e.g. from Outlook: UNTIL=20261019T230000Z for DTSTART=20261020),
      // the UTC timestamp reflects midnight in the creator's positive-offset timezone.
      const year = Number(datePart.slice(0, 4));
      const monthIndex = Number(datePart.slice(4, 6)) - 1;
      const day = Number(datePart.slice(6, 8));
      const hours = Number(timePart.slice(1, 3));
      const minutes = Number(timePart.slice(3, 5));
      const seconds = Number(timePart.slice(5, 7));
      const utcTimestamp = Date.UTC(year, monthIndex, day, hours, minutes, seconds);
      const dtstartTime = Date.UTC(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());

      // If UTC UNTIL is within 24h before dtstart due to timezone crossing midnight:
      const normalizedDate = (utcTimestamp < dtstartTime && (dtstartTime - utcTimestamp) < 86_400_000)
        ? buildDateOnlyStamp(startDate)
        : datePart;
      return rruleOnly.slice(0, untilStart) + `UNTIL=${normalizedDate}` + rruleOnly.slice(untilEnd);
    }

    return timePart ? rruleOnly.slice(0, untilStart) + `UNTIL=${datePart}` + rruleOnly.slice(untilEnd) : rruleOnly;
  }

  if (!timePart || zSuffix) {
    return rruleOnly;
  }

  let isConverted = false;
  if (startZone) {
    try {
      const untilLocal = datePart + timePart;
      let untilDateObject;

      if (startZone.iana && tzUtil.isValidIana(startZone.iana)) {
        untilDateObject = tzUtil.parseDateTimeInZone(untilLocal, startZone.iana);
      } else if (Number.isFinite(startZone.offsetMinutes)) {
        untilDateObject = tzUtil.parseWithOffset(untilLocal, startZone.offset);
      }

      // UNTIL=99991231T235959 ("no end") can fall in the year 10000 in UTC, and the first hours of the year 0
      // in the year -1. RRULE can express neither.
      const untilYear = untilDateObject?.getUTCFullYear();
      if (untilYear >= 0 && untilYear <= 9999) {
        const untilUtc = untilDateObject.toISOString().replaceAll(/[\-:]/gv, '').replaceAll(/\.\d{3}/gv, '');
        rruleOnly = rruleOnly.slice(0, untilStart) + `UNTIL=${untilUtc}` + rruleOnly.slice(untilEnd);
        isConverted = true;
      }
    } catch {
      // Fall through to append Z
    }
  }

  return isConverted ? rruleOnly : rruleOnly.replace(/UNTIL=(\d{8}T\d{6})(?!Z)/v, 'UNTIL=$1Z');
}

function buildRruleStringForTemporal(rule, startDate, startZone, tzUtil) {
  const rruleOnly = rule.split(';')
    .filter(segment =>
      !segment.startsWith('DTSTART')
      && !segment.startsWith('VALUE=')
      && !segment.startsWith('TZID='))
    .join(';');

  return normalizeRruleUntil(rruleOnly, startDate, startZone, tzUtil);
}

function buildDateOnlyRruleString(startDate, rruleOnly) {
  const dtstartString = `DTSTART;VALUE=DATE:${buildDateOnlyStamp(startDate)}`;
  return `${dtstartString}\nRRULE:${rruleOnly}`;
}

function buildTemporalDtstart(startDate, startZone, Temporal) {
  let timeZone = 'UTC';
  if (startZone?.iana || startZone?.offset) {
    timeZone = startZone.iana || startZone.offset;
  } else if (startZone) {
    console.warn('[node-ical] TZID resolved to neither IANA nor UTC offset; falling back to UTC for DTSTART conversion.');
  }

  try {
    return Temporal.Instant.fromEpochMilliseconds(startDate.getTime())
      .toZonedDateTimeISO(timeZone);
  } catch (error) {
    console.warn(`[node-ical] Failed to convert timezone "${timeZone}", falling back to UTC: ${error?.message ?? String(error)}`);
    return Temporal.Instant.fromEpochMilliseconds(startDate.getTime())
      .toZonedDateTimeISO('UTC');
  }
}

function buildRruleCompatWrapper(entry, rruleOnly, startZone, {
  RRuleTemporal,
  RRuleCompatWrapper,
  Temporal,
}) {
  if (entry.start.dateOnly) {
    const rruleTemporal = new RRuleTemporal({
      rruleString: buildDateOnlyRruleString(entry.start, rruleOnly),
    });

    return new RRuleCompatWrapper(rruleTemporal, true);
  }

  const rruleTemporal = new RRuleTemporal({
    rruleString: rruleOnly,
    dtstart: buildTemporalDtstart(entry.start, startZone, Temporal),
  });

  return new RRuleCompatWrapper(rruleTemporal, false);
}

// The property name and parameters at the start of a content line, up to the colon before the
// value, matched like the content-line parser does so a colon inside quotes does not end it
const CONTENT_LINE_PREFIX = new RegExp(String.raw`^(?:\w|-)+(?:;(?:\w|-)+=${PARAMETER_VALUE})*:`, 'v');

/**
 * Remove stray text glued in front of a rule part, like a repeated "RRULE:" or an "X-FOO:".
 * Text before a colon only counts as stray when it holds no "=", so a colon inside a value,
 * as in "UNTIL=2027-01-05T00:00:00Z", stays.
 * @param {string} part - One ";"-separated piece of the rule value
 * @returns {string} The piece without stray prefixes
 */
function stripStrayPrefixes(part) {
  let colon = part.indexOf(':');
  while (colon !== -1 && !part.slice(0, colon).includes('=')) {
    part = part.slice(colon + 1);
    colon = part.indexOf(':');
  }

  return part;
}

/**
 * Whether a rule part is the FREQ part, whatever its case. A part like X-FREQ=WEEKLY is not.
 * @param {string} part - A rule part with stray prefixes removed
 * @returns {boolean} True for FREQ=...
 */
function isFreqPart(part) {
  return part.slice(0, 5).toUpperCase() === 'FREQ=';
}

/**
 * Turn a raw RRULE content line into the rule value passed to rrule-temporal.
 *
 * RFC 5545 §3.3.10 lets rule parts come in any order, so parts before FREQ are kept. The
 * property name and its parameters are removed, as is stray text before the rule, like a
 * repeated "RRULE:" or a part without "=". When several FREQ parts show that rules were glued
 * together, the last rule counts and the parts before it are dropped. Without a FREQ part the
 * value is returned as it is, so rrule-temporal reports the invalid rule.
 * @param {string} line - The RRULE content line, e.g. "RRULE;X-FOO=BAR:COUNT=3;FREQ=DAILY"
 * @returns {string} The rule value, e.g. "COUNT=3;FREQ=DAILY"
 */
function normalizeRruleValue(line) {
  const value = line.replace(CONTENT_LINE_PREFIX, '');
  const parts = value.split(';');
  const cleanParts = parts.map(part => stripStrayPrefixes(part));
  const freqIndex = cleanParts.findLastIndex(part => isFreqPart(part));

  if (freqIndex === -1) {
    return value;
  }

  // Another FREQ part before it means glued rules, where only the last one counts
  const leading = cleanParts.slice(0, freqIndex);
  const keptLeading = leading.some(part => isFreqPart(part)) ? [] : leading.filter(part => part.includes('='));
  return [...keptLeading, cleanParts[freqIndex], ...parts.slice(freqIndex + 1)].join(';');
}

/**
 * Create the legacy-compatible recurrence wrapper for a parsed calendar entry.
 * @param {object} entry - Parsed calendar entry with a start date.
 * @param {string} rule - Raw RRULE value.
 * @param {object} dependencies - Temporal, timezone, and wrapper dependencies.
 * @returns {object|undefined} Recurrence wrapper exposing the legacy Date-based API,
 *   or undefined for an invalid rule, which leaves the entry as a single occurrence.
 */
function createTemporalRule(entry, rule, dependencies) {
  const {tzUtil} = dependencies;

  if (!entry.start || typeof entry.start.toISOString !== 'function') {
    throw new Error('No toISOString function in entry.start ' + entry.start);
  }

  const startZone = entry.start.dateOnly ? undefined : resolveStartZone(entry.start, tzUtil);
  const rruleOnly = buildRruleStringForTemporal(rule.replaceAll(/\.\d{3}/gv, ''), entry.start, startZone, tzUtil);

  try {
    return buildRruleCompatWrapper(entry, rruleOnly, startZone, dependencies);
  } catch (error) {
    console.warn(`[node-ical] Ignoring invalid RRULE "${rule}": ${error?.message ?? String(error)}`);
    return undefined;
  }
}

function storeValueParameter(name) {
  return function (value, curr) {
    const current = curr[name];

    if (Array.isArray(current)) {
      current.push(value);
      return curr;
    }

    curr[name] = current === undefined ? value : [current, value];
    return curr;
  };
}

function storeParameter(name) {
  return function (value, parameters, curr) {
    const data = parameters && parameters.length > 0
      && !(parameters.length === 1 && isDefaultTextParameter(parameters[0]))
      ? {params: parseParameters(parameters), val: text(value)}
      : text(value);

    return storeValueParameter(name)(data, curr);
  };
}

function isDateOnly(value, parameters) {
  if (parameters) {
    const valueParameter = parseParameters(parameters).VALUE;
    if (typeof valueParameter === 'string') {
      const normalized = valueParameter.toUpperCase();
      if (normalized === 'DATE') {
        return true;
      }

      if (normalized === 'DATE-TIME') {
        return false;
      }
    }
  }

  return /^\d{8}$/v.test(value);
}

function typeParameter(name) {
  return function (value, parameters, curr) {
    const returnValue = isDateOnly(value, parameters) ? 'date' : 'date-time';
    return storeValueParameter(name)(returnValue, curr);
  };
}

function addTZFactory(attachTz) {
  return function (dt, parameters) {
    if (!dt) {
      return dt;
    }

    const p = parseParameters(parameters);
    if (parameters && p && p.TZID !== undefined) {
      let tzid = p.TZID.toString();
      // Remove surrounding quotes if found at the beginning and at the end of the string
      // (Occurs when parsing Microsoft Exchange events containing TZID with Windows standard format instead IANA)
      tzid = tzid.replace(/^"(.*)"$/v, '$1');
      return attachTz(dt, tzid);
    }

    return dt.tz ? attachTz(dt, dt.tz) : dt;
  };
}

// Find a VTIMEZONE block in the parser stack. When tzid is given, only
// the block whose quote-stripped tzid matches is returned; without tzid
// the first VTIMEZONE found is returned.
function findVtimezoneInItem(item, tzid) {
  for (const value of getVtimezones(item)) {
    if (!tzid || hasTzid(value, tzid)) {
      return value;
    }
  }
}

function hasTzid(vtimezone, tzid) {
  const ids = Array.isArray(vtimezone.tzid) ? vtimezone.tzid : [vtimezone.tzid];
  return ids.some(id => String(id).replace(/^"(.*)"$/v, '$1') === tzid);
}

// A VTIMEZONE may also come after the events that use it. Each parse can register a loader
// that reads all VTIMEZONE blocks of its input; it runs once, on the first TZID not found yet.
const laterVtimezoneLoaders = new WeakMap();
const laterVtimezones = new WeakMap();

/**
 * Register how to read all VTIMEZONE blocks of the input a parser stack belongs to.
 * @param {object[]} stack - Parser stack of one parse
 * @param {function(): object[]} loader - Returns the parsed VTIMEZONE blocks of the whole input
 */
function registerVtimezoneLoader(stack, loader) {
  laterVtimezoneLoaders.set(stack, loader);
  laterVtimezones.delete(stack);
}

/**
 * Forget the loader and the VTIMEZONE blocks it read once the parse of a stack is done.
 * @param {object[]} stack - Parser stack of one parse
 */
function releaseVtimezoneLoader(stack) {
  laterVtimezoneLoaders.delete(stack);
  laterVtimezones.delete(stack);
}

function findLaterVtimezone(stack, tzid) {
  const loader = stack ? laterVtimezoneLoaders.get(stack) : undefined;
  if (!loader) {
    return undefined;
  }

  let vtimezones = laterVtimezones.get(stack);
  if (!vtimezones) {
    vtimezones = loader();
    laterVtimezones.set(stack, vtimezones);
  }

  return vtimezones.find(vtimezone => hasTzid(vtimezone, tzid));
}

/**
 * Find a matching VTIMEZONE component in the nested parser stack.
 * @param {object[]} stack - Parser stack containing calendar components.
 * @param {string} [tzid] - Optional timezone identifier to match.
 * @returns {object|undefined} Matching VTIMEZONE component, if present.
 */
function findVtimezoneInStack(stack, tzid) {
  for (const item of (stack || [])) {
    const vtimezone = findVtimezoneInItem(item, tzid);
    if (vtimezone) {
      return vtimezone;
    }
  }

  // Only a named TZID looks further: the floating fallback keeps using the blocks read so far
  return tzid ? findLaterVtimezone(stack, tzid) : undefined;
}

/**
 * Check if a VTIMEZONE has a yearly DAYLIGHT rule without an end. After changes that are only listed
 * by date, or a rule that has ended, a zone found for them may still have daylight saving time.
 * @param {object} vTimezone - Parsed VTIMEZONE component.
 * @returns {boolean} True if there is such a rule.
 */
function hasDaylightRule(vTimezone) {
  return Object.values(vTimezone).some(block =>
    block?.type === 'DAYLIGHT' && typeof block.rrule === 'string' && !/(?:until|count)=/iv.test(block.rrule));
}

/* eslint-disable complexity, max-depth -- extracted date parsing logic is intentionally kept structurally close to original implementation to minimize regression risk */
/**
 * Create a parser handler for date-valued iCalendar properties.
 * The handler resolves DATE, DATE-TIME, TZID, and VTIMEZONE fallback values
 * while preserving the metadata required by recurrence expansion.
 * @param {object} dependencies - Date attachment and timezone utilities.
 * @param {function(Date, string): Date} dependencies.addTZ - Attach timezone metadata to a date.
 * @param {object} dependencies.tzUtil - Timezone resolution and parsing utilities.
 * @returns {function(string): object} Property handler factory for date-valued fields.
 */
function createDateParameterFactory({addTZ, tzUtil}) {
  return function (name) {
    return function (value, parameters, curr, stack) {
      // A schemed TZID like "tzone://Microsoft/Utc" gets split at its "://" colon
      // by the line parser, so the scheme tail leaks into `value`. Repair both by
      // re-splitting `value` at the date's colon.
      const pi = Array.isArray(parameters)
        ? parameters.findIndex(parameter => {
          if (typeof parameter !== 'string') {
            return false;
          }

          const index = parameter.indexOf('=');
          if (index === -1) {
            return false;
          }

          const nameLower = parameter.slice(0, index).toLowerCase();
          const valueLower = parameter.slice(index + 1).toLowerCase();
          return nameLower === 'tzid' && valueLower === 'tzone';
        })
        : -1;
      if (pi !== -1) {
        const parameter = parameters[pi];
        const index = typeof parameter === 'string' ? parameter.indexOf('=') : -1;
        const firstColon = value.indexOf(':');
        const tzidRemainder = value.slice(0, firstColon);
        const dateValue = value.slice(firstColon + 1);

        if (index !== -1) {
          const parameterName = parameter.slice(0, index);
          const parameterValue = parameter.slice(index + 1);
          parameters[pi] = `${parameterName}=${parameterValue}:${tzidRemainder}`;
        }

        value = dateValue;
      }

      let newDate = text(value);

      // Process 'VALUE=DATE' and EXDATE
      if (isDateOnly(value, parameters)) {
        // Just Date

        const comps = /^(\d{4})(\d{2})(\d{2}).*$/v.exec(value);
        if (comps !== null) {
          // No TZ info - assume same timezone as this computer
          // Set all calendar fields together: the Date constructor maps
          // years 0-99 to 1900-1999 (and would normalize 0000-02-29).
          newDate = localDate(Number(comps[1]), Number(comps[2]) - 1, Number(comps[3]));

          newDate.dateOnly = true;

          // Store as string - worst case scenario
          return storeValueParameter(name)(newDate, curr);
        }
      }

      // Typical RFC date-time format
      const comps = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z)?$/v.exec(value);
      if (comps !== null) {
        const year = Number(comps[1]);
        const monthIndex = Number(comps[2]) - 1;
        const day = Number(comps[3]);
        const hour = Number(comps[4]);
        const minute = Number(comps[5]);
        const second = Number(comps[6]);

        if (comps[7] === 'Z') {
          // GMT
          newDate = new Date(utcDateMs(year, monthIndex, day, hour, minute, second));
          tzUtil.attachTz(newDate, 'Etc/UTC');
        } else if (curr.type === 'STANDARD' || curr.type === 'DAYLIGHT') {
          // Inside a VTIMEZONE observance block the DTSTART is a plain local
          // wall-clock time that defines when the rule takes effect - it must
          // NOT trigger timezone resolution (which would look up the *enclosing*
          // VTIMEZONE and could crash on exotic years like 0001).
          newDate = new Date(year, monthIndex, day, hour, minute, second);
          newDate.setFullYear(year);
          // Keep the wall time as written: a DST gap of the host zone can shift the Date above
          Object.defineProperty(newDate, 'wallTime', {
            value: {
              year, monthIndex, day, hour, minute, second,
            },
            enumerable: false,
            configurable: true,
          });
        } else {
          // Floating DATE-TIME values (no TZID parameter) are, per RFC 5545, meant to stay
          // in local wall-clock time with no timezone conversion. However, some very common
          // real-world exports (e.g. the WordPress "The Events Calendar" plugin) emit DTSTART
          // without a TZID *and* a single VTIMEZONE block that was clearly meant to apply to it
          // (see node-ical issue #305 / PR #307 - washougal.k12.wa.us school calendar). Borrowing
          // that VTIMEZONE keeps those calendars working correctly instead of silently reverting
          // to whatever timezone the host process happens to run in.
          const fallbackWithStackTimezone = () => {
            const vTimezone = findVtimezoneInStack(stack);

            // If the VTIMEZONE contains multiple TZIDs (against RFC), use last one
            const normalizedTzId = vTimezone
              ? (Array.isArray(vTimezone.tzid) ? vTimezone.tzid.at(-1) : vTimezone.tzid)
              : null;

            if (!normalizedTzId) {
              return localDate(year, monthIndex, day, hour, minute, second);
            }

            let resolvedTzId = String(normalizedTzId).replace(/^"(.*)"$/v, '$1');

            // When a VTIMEZONE block is present, prefer its STANDARD/DAYLIGHT offset data over
            // a pure string-based TZID lookup. This handles both well-known IANA names (where
            // the embedded rules may be more historically precise) and completely custom TZIDs
            // (e.g. Microsoft's "Customized Time Zone", "tzone://Microsoft/Custom") that
            // resolveTZID cannot look up at all.
            // Only replace resolvedTzId when resolution actually succeeds; otherwise keep the
            // original value so resolveTZID can make a best effort - never substitute the host
            // zone via guessLocalZone().
            if (vTimezone) {
              const resolved = tzUtil.resolveVTimezoneToIana(vTimezone, year);
              if (resolved.iana || resolved.offset) {
                resolvedTzId = resolved.iana || resolved.offset;
              }
            }

            const tzInfo = tzUtil.resolveTZID(resolvedTzId);
            const offsetString = typeof tzInfo.offset === 'string' ? tzInfo.offset : undefined;
            if (offsetString) {
              return tzUtil.parseWithOffset(value, offsetString);
            }

            return tzInfo.iana ? tzUtil.parseDateTimeInZone(value, tzInfo.iana) : localDate(year, monthIndex, day, hour, minute, second);
          };

          if (parameters) {
            const parameterMap = parseParameters(parameters);
            let tz = parameterMap.TZID;

            const findTZIDIndex = () => Array.isArray(parameters) ? parameters.findIndex(parameter => typeof parameter === 'string' && parameter.toUpperCase().startsWith('TZID=')) : -1;

            let tzParameterIndex = findTZIDIndex();
            const setTZIDParameter = newTZID => {
              if (!Array.isArray(parameters)) {
                return;
              }

              // Keep the raw parameters encoded, as addTZ() and later EXDATE/FREEBUSY values parse them again
              const normalized = 'TZID=' + encodeParameterValue(newTZID);
              if (tzParameterIndex >= 0) {
                parameters[tzParameterIndex] = normalized;
              } else {
                parameters.push(normalized);
                tzParameterIndex = parameters.length - 1;
              }
            };

            if (tz) {
              tz = tz.toString().replace(/^"(.*)"$/v, '$1');

              if (tz === 'tzone://Microsoft/Custom' || tz === '(no TZ description)' || tz.startsWith('Customized Time Zone') || tz.startsWith('tzone://Microsoft/')) {
                // Outlook and Exchange often emit custom TZID values (e.g. "Customized Time Zone")
                // together with a VTIMEZONE section that contains the real STANDARD/DAYLIGHT rules.
                // Try to match those rules to a known IANA zone so that recurring events that span
                // DST boundaries are handled correctly. Falls back to guessLocalZone() when no
                // VTIMEZONE is present or its offsets cannot be resolved.
                const originalTz = tz;
                const stackVTimezone = findVtimezoneInStack(stack, originalTz);

                if (stackVTimezone) {
                  const resolved = tzUtil.resolveVTimezoneToIana(stackVTimezone, year, {
                    monthIndex, day, hour, minute, second,
                  });
                  // Only override when resolution succeeds; keep the original tz otherwise
                  // so resolveTZID can make a best effort - never substitute guessLocalZone()
                  if (resolved.iana || resolved.offset) {
                    tz = resolved.iana || resolved.offset;
                  }
                } else {
                  tz = tzUtil.guessLocalZone();
                }
              }

              let tzInfo = tzUtil.resolveTZID(tz);

              // A TZID that is no IANA or Windows name (e.g. Lotus Notes' "GMT +0100 (Standard) /
              // GMT +0200 (Daylight)") can still have its own VTIMEZONE. Use its STANDARD/DAYLIGHT
              // rules instead of reading the time in the host's zone. An offset label like
              // "(GMT-05:00) Eastern Time (US & Canada)" leaves out daylight saving, so a DAYLIGHT
              // rule comes before it too.
              if (!tzInfo.iana) {
                const stackVTimezone = findVtimezoneInStack(stack, tz);
                if (stackVTimezone && (!tzInfo.offset || hasDaylightRule(stackVTimezone))) {
                  const resolved = tzUtil.resolveVTimezoneToIana(stackVTimezone, year, {
                    monthIndex, day, hour, minute, second,
                  });
                  if (resolved.iana || resolved.offset) {
                    tz = resolved.iana || resolved.offset;
                    tzInfo = tzUtil.resolveTZID(tz);
                  }
                }
              }

              const resolvedTZID = tzInfo.iana || tzInfo.original || tz;
              setTZIDParameter(resolvedTZID);

              // Prefer an explicit numeric offset because it keeps DTSTART wall-time semantics accurate across DST transitions.
              const offsetString = typeof tzInfo.offset === 'string' ? tzInfo.offset : undefined;
              if (offsetString) {
                newDate = tzUtil.parseWithOffset(value, offsetString);
              } else if (tzInfo.iana) {
                newDate = tzUtil.parseDateTimeInZone(value, tzInfo.iana);
              } else {
                newDate = localDate(year, monthIndex, day, hour, minute, second);
              }

              // Make sure to correct the parameters if the TZID= is changed
              newDate = addTZ(newDate, parameters);
            } else {
              newDate = fallbackWithStackTimezone();
            }
          } else {
            newDate = fallbackWithStackTimezone();
          }
        }
      }

      // Store as string - worst case scenario
      return storeValueParameter(name)(newDate, curr);
    };
  };
}
/* eslint-enable complexity, max-depth */

/**
 * Create handlers for component-specific iCalendar properties.
 * @param {object} dependencies - Date handler and UTC duration utilities.
 * @param {function(string): object} dependencies.dateParameter - Create a date property handler.
 * @param {function(Date, number, string): Date} dependencies.utcAdd - Apply UTC-based date arithmetic.
 * @returns {object} Handlers for GEO, CATEGORIES, recurrence, and FREEBUSY.
 */
// The CATEGORIES list the handler made for each component, which it may extend in place.
// Keyed by the component, so a list a caller keeps does not keep its component in memory.
const ownedCategoryLists = new WeakMap();

function createComponentParameterHandlers({dateParameter, utcAdd}) {
  const geoParameter = function (name) {
    return function (value, parameters, curr) {
      storeParameter(value, parameters, curr);
      const parts = value.split(';');
      curr[name] = {lat: Number(parts[0]), lon: Number(parts[1])};
      return curr;
    };
  };

  const categoriesParameter = function (name) {
    return function (value, parameters, curr) {
      storeParameter(value, parameters, curr);
      const parsedCategories = splitUnescapedCommas(value).map(category => text(category.trim()));
      if (curr[name] === undefined) {
        curr[name] = parsedCategories;
        ownedCategoryLists.set(curr, parsedCategories);
      } else if (value) {
        const current = curr[name];
        if (Array.isArray(current)) {
          // A list made for another component or passed in by a caller may be
          // shared or frozen: copy it once, then extend the copy
          if (ownedCategoryLists.get(curr) !== current || !Object.isExtensible(current)) {
            curr[name] = [...current];
          }
        } else if (typeof current !== 'string' && typeof current?.[Symbol.iterator] === 'function') {
          // Another iterable, such as a Set, keeps its entries as before
          curr[name] = [...current];
        } else {
          // A value stored by another handler, such as the generic one for a
          // lower-case "categories" line, becomes the first entry, unless empty.
          // Its text is taken as it is: that handler already unescaped it.
          const existing = typeof current === 'object' && current !== null ? current.val : current;
          curr[name] = existing === undefined || existing === '' ? [] : [String(existing)];
        }

        ownedCategoryLists.set(curr, curr[name]);

        // Append in place: rebuilding the array with a spread here copies the
        // whole accumulator on every CATEGORIES line, i.e. O(n^2) for feeds
        // with many CATEGORIES properties. A push loop keeps it linear and,
        // unlike push(...items), has no argument-count limit for huge lines.
        for (const category of parsedCategories) {
          curr[name].push(category);
        }
      }

      return curr;
    };
  };

  const recurrenceParameter = function (name) {
    return dateParameter(name);
  };

  const addFBType = function (fb, parameters) {
    const p = parseParameters(parameters);

    if (parameters && p) {
      // FBTYPE is an enumerated value (RFC 5545 §3.2.9); normalize to uppercase
      // so lowercase/mixed-case input behaves the same as the canonical form.
      fb.type = typeof p.FBTYPE === 'string' ? p.FBTYPE.toUpperCase() : 'BUSY';
    }

    return fb;
  };

  const freebusyParameter = function (name) {
    const storeFreebusyValue = storeParameter(name);
    const isDurationValue = value => /^[+\-]?p/iv.test(value);

    return function (value, parameters, curr) {
      curr[name] ||= [];

      // FREEBUSY may list multiple comma-separated periods on a single property line
      // (RFC 5545 §3.8.2.6); process each period independently.
      const periods = value.split(',').map(period => period.trim()).filter(Boolean);

      for (const period of periods) {
        const fb = addFBType({}, parameters);
        curr[name].push(fb);

        storeFreebusyValue(period, parameters, fb);

        const parts = period.split('/');
        dateParameter('start')(parts[0], parameters, fb);

        const secondPart = parts[1];
        if (secondPart && isDurationValue(secondPart)) {
          const durationEnd = applyDurationToDate(fb.start, secondPart, utcAdd);
          if (durationEnd === undefined) {
            console.warn(`[node-ical] Ignoring malformed FREEBUSY duration value: "${secondPart}" – end not set`);
          } else {
            fb.end = cloneDateWithMeta(fb.start, durationEnd);
          }
        } else {
          dateParameter('end')(secondPart, parameters, fb);
        }
      }

      return curr;
    };
  };

  return {
    geoParameter,
    categoriesParameter,
    recurrenceParameter,
    addFBType,
    freebusyParameter,
  };
}

/**
 * Create a handler factory for EXDATE properties.
 * The resulting handler stores date-only and date-time exclusions under keys
 * that support both calendar-date and exact-instance lookups.
 * @param {object} dependencies - Date parser and date-key utilities.
 * @param {function(string): object} dependencies.dateParameter - Create a date property handler.
 * @param {function(Date): string} dependencies.getDateKey - Create a lookup key for an exclusion date.
 * @returns {function(string): object} Property handler factory for EXDATE fields.
 */
function createExdateParameterFactory({dateParameter, getDateKey}) {
  return function (name) {
    return function (value, parameters, curr, stack) {
      curr[name] ||= {};

      // A schemed TZID like "tzone://Microsoft/Custom" gets split at its "://" colon by the
      // line parser, so its rest starts the value. Repair it once for all values of the list.
      let listValue = value;
      let listParameters = parameters;
      const schemeIndex = Array.isArray(parameters)
        ? parameters.findIndex(parameter => typeof parameter === 'string' && /^tzid=tzone$/iv.test(parameter))
        : -1;
      if (schemeIndex !== -1 && value?.includes(':')) {
        const colon = value.indexOf(':');
        listParameters = parameters.with(schemeIndex, `${parameters[schemeIndex]}:${value.slice(0, colon)}`);
        listValue = value.slice(colon + 1);
      }

      const dates = listValue ? listValue.split(',').map(s => s.trim()) : [];

      for (const entry of dates) {
        // Temporary container for dateParameter() to write to
        const temporaryContainer = {};
        // Pass the parser stack so custom TZIDs (e.g. Outlook's "Customized Time Zone")
        // resolve through their VTIMEZONE block, the same way DTSTART does.
        // Each value gets its own copy: resolving a TZID rewrites the parameters, and a
        // VTIMEZONE can resolve to another zone for the next value's year
        dateParameter(name)(entry, Array.isArray(listParameters) ? [...listParameters] : listParameters, temporaryContainer, stack);

        const dateValue = temporaryContainer[name];
        if (!dateValue) {
          continue;
        }

        if (typeof dateValue.toISOString !== 'function') {
          console.warn(`[node-ical] Invalid exdate value (no toISOString): ${dateValue}`);
          continue;
        }

        const isoString = dateValue.toISOString();

        // For date-only events, use local date components to avoid UTC timezone shift
        // (e.g., 2024-07-15 midnight in UTC+2 would be 2024-07-14T22:00Z, giving wrong dateKey)
        const dateKey = getDateKey(dateValue);

        // Always store with date-only key for backward compatibility and simple lookups.
        // A DATE entry on that day wins: a DATE-TIME on the same day keeps its ISO key below.
        if (!curr[name][dateKey]?.dateOnly) {
          curr[name][dateKey] = dateValue;
        }

        // For DATE-TIME entries, also store with full ISO string for precise matching
        // This enables excluding specific instances when events recur multiple times per day
        // Note: dateOnly is already set by dateParameter() which checks the raw value and parameters
        if (!dateValue.dateOnly) {
          curr[name][isoString] = dateValue;
        }
      }

      return curr;
    };
  };
}

export {
  text,
  applyDurationToDate,
  normalizeRruleValue,
  PARAMETER_VALUE,
  parseValue,
  parseParameters,
  splitVCalendarProperties,
  handleNonUidEntryInParent,
  cloneDateWithMeta,
  getDurationString,
  applyImplicitEndDate,
  finalizeEndedComponent,
  createTemporalRule,
  storeValueParameter,
  storeParameter,
  isDateOnly,
  typeParameter,
  addTZFactory,
  findVtimezoneInStack,
  registerVtimezoneLoader,
  releaseVtimezoneLoader,
  createDateParameterFactory,
  createComponentParameterHandlers,
  createExdateParameterFactory,
};
