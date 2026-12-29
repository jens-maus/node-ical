import windowsZones from '../windowsZones.json' with {type: 'json'};
import {utcDateMs} from './date-utils.js';
import {Temporal} from './temporal.js';

// Thin abstraction over Intl to centralize all timezone logic
// This simplifies swapping libraries later and is easy to mock in tests.

// Minimal alias map to emulate the subset of moment.tz.link behavior tests rely on
const aliasMap = new Map();

/**
 * Normalize a Windows timezone display label so that visually similar strings compare equally.
 * Collapses whitespace, trims the result, and lowercases the value for case-insensitive lookups.
 *
 * @param {string} label
 * @returns {string} Normalized label
 */
function normalizeWindowsLabel(label) {
  return String(label)
    .replaceAll(/\s+/gv, ' ')
    .trim()
    .toLowerCase();
}

/**
 * Build an index of normalized Windows timezone labels (and common variants) to their data entries.
 * This lets us resolve the canonical IANA identifier without relying on fuzzy substring matching.
 *
 * @param {Record<string, {iana: string[]}>} source
 * @returns {Map<string, {iana: string[]}>} Index map of normalized labels to data
 */
function buildWindowsLabelIndex(source) {
  const index = new Map();

  const addVariant = (label, data) => {
    const normalized = normalizeWindowsLabel(label);
    if (!normalized || index.has(normalized)) {
      return;
    }

    index.set(normalized, data);
  };

  for (const [label, data] of Object.entries(source)) {
    addVariant(label, data);

    const withoutOffset = label.replace(/^\(utc[^\)]*\)\s*/iv, '').replace(/^\(gmt[^\)]*\)\s*/iv, '');
    if (withoutOffset === label) {
      continue;
    }

    addVariant(withoutOffset, data);

    if (withoutOffset.includes(',')) {
      for (const segment of withoutOffset.split(',')) {
        addVariant(segment, data);
      }
    }
  }

  return index;
}

const windowsLabelIndex = buildWindowsLabelIndex(windowsZones);

/**
 * Resolve a Windows/legacy timezone label to the canonical IANA identifier exported in windowsZones.json.
 *
 * @param {string} label
 * @returns {string|null} IANA zone or null if not found
 */
function mapWindowsZone(label) {
  const exact = windowsZones[label];
  if (exact && Array.isArray(exact.iana) && exact.iana.length > 0) {
    return exact.iana[0];
  }

  const normalized = normalizeWindowsLabel(label);
  const indexed = windowsLabelIndex.get(normalized);
  if (indexed && Array.isArray(indexed.iana) && indexed.iana.length > 0) {
    return indexed.iana[0];
  }

  if (label.includes(',')) {
    // Some feeds pass comma-separated display names; try each segment individually.
    for (const segment of label.split(',')) {
      const variant = windowsLabelIndex.get(normalizeWindowsLabel(segment));
      if (variant && Array.isArray(variant.iana) && variant.iana.length > 0) {
        return variant.iana[0];
      }
    }
  }

  return null;
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

// Abbreviations that ICU, and so Intl, still accepts as zones although they are no IANA names.
// ICU reads BST as Asia/Dhaka and AST as America/Anchorage, and temporal-polyfill throws on them.
const ICU_ABBREVIATIONS = new Set([
  'ACT',
  'AET',
  'AGT',
  'ART',
  'AST',
  'BET',
  'BST',
  'CAT',
  'CNT',
  'CST',
  'CTT',
  'EAT',
  'ECT',
  'IET',
  'IST',
  'JST',
  'MIT',
  'NET',
  'NST',
  'PLT',
  'PNT',
  'PRT',
  'PST',
  'SST',
  'VST',
]);

// Memoize IANA zone validity checks to avoid repeated Intl constructor throws
const validIanaCache = new Map();

/**
 * Convert textual UTC offsets ("+05:30", "UTC-4", "(UTC+02:00)") into signed minute counts.
 *
 * @param {string} offset
 * @returns {number|undefined} Total minutes or undefined if invalid
 */
function offsetLabelToMinutes(offset) {
  if (!offset) {
    return undefined;
  }

  const trimmed = String(offset)
    .trim()
    .replace(/^\(?(?:utc|gmt)\)?\s*/iv, '')
    .replace(/\)$/v, '')
    .trim();
  const match = /^([+\-])(\d{1,2})(?::?(\d{2}))?$/v.exec(trimmed);
  if (!match) {
    return undefined;
  }

  const [, sign, hoursPart, minutesPart] = match;
  const hours = Number(hoursPart);
  const minutes = minutesPart ? Number(minutesPart) : 0;
  // Minutes must be < 60; IANA/ICS max absolute offset is 14:00
  if (Number.isNaN(hours) || Number.isNaN(minutes) || minutes >= 60 || hours > 14 || (hours === 14 && minutes !== 0)) {
    return undefined;
  }

  const total = (hours * 60) + minutes;
  return sign === '-' ? -total : total;
}

function minutesToOffset(totalMinutes) {
  if (!Number.isFinite(totalMinutes)) {
    return undefined;
  }

  const sign = totalMinutes < 0 ? '-' : '+';
  const absolute = Math.abs(totalMinutes);
  const hours = Math.floor(absolute / 60);
  const minutes = absolute % 60;
  return `${sign}${pad2(hours)}:${pad2(minutes)}`;
}

function minutesToEtcZone(totalMinutes) {
  if (!Number.isFinite(totalMinutes)) {
    return undefined;
  }

  if (totalMinutes === 0) {
    return 'Etc/GMT';
  }

  if (totalMinutes % 60 !== 0) {
    return undefined;
  }

  const hours = Math.abs(totalMinutes) / 60;
  const sign = totalMinutes > 0 ? '-' : '+'; // Etc/GMT zones invert sign
  return `Etc/GMT${sign}${hours}`;
}

/**
 * Interpret a TZID value (IANA, Windows display name, or offset label) and return structured metadata.
 *
 * @param {string} value
 * @returns {{original: string|undefined, iana: string|undefined, offset: string|undefined, offsetMinutes: number|undefined, etc: string|undefined}} Resolved timezone metadata
 */
function resolveTZID(value) {
  if (typeof value !== 'string' || value.length === 0) {
    return {
      original: undefined,
      iana: undefined,
      offset: undefined,
      offsetMinutes: undefined,
      etc: undefined,
    };
  }

  let tz = value;
  if (tz === 'tzone://Microsoft/Custom' || tz.startsWith('Customized Time Zone') || tz.startsWith('tzone://Microsoft/')) {
    tz = guessLocalZone();
  }

  tz = tz.replace(/^"(.*)"$/v, '$1');
  const original = tz;

  if (tz && (tz.includes(' ') || tz.includes(','))) {
    const mapped = mapWindowsZone(tz);
    if (mapped) {
      tz = mapped;
    }
  }

  let offsetMinutes;
  if (tz && tz.startsWith('(')) {
    const offsetMatch = tz.match(/([+\-]\d{1,2}:\d{2})/v);
    if (offsetMatch) {
      offsetMinutes = offsetLabelToMinutes(offsetMatch[1]);
    }

    tz = null;
  }

  if (offsetMinutes === undefined && tz) {
    // Handle raw offset TZIDs like "UTC+02:00", "+0530", or "GMT-4" that skip the
    // Windows-style parentheses but still represent fixed offsets.
    const mins = offsetLabelToMinutes(tz);
    if (Number.isFinite(mins)) {
      offsetMinutes = mins;
      tz = null;
    }
  }

  const exact = findExactZoneMatch(tz);
  const iana = exact || (tz && isValidIana(tz) ? tz : undefined);
  const offset = minutesToOffset(offsetMinutes);
  const etc = minutesToEtcZone(offsetMinutes);

  return {
    original,
    iana,
    offset,
    offsetMinutes,
    etc,
  };
}

/**
 * Format a Date as a local wall-time string (`YYYYMMDDTHHmmss`) suitable for RRULE DTSTART emission.
 * Converts the UTC instant to the given timezone using Temporal, then formats the wall-clock fields.
 * Accepts either an IANA zone name (via `tzInfo.iana`) or a UTC-offset zone derived from
 * `tzInfo.offsetMinutes` (e.g. `+01:00`).
 *
 * @param {Date} date
 * @param {{iana?: string, offsetMinutes?: number}} tzInfo
 * @returns {string|undefined} Formatted wall-time string or undefined if invalid
 */
function formatDateForRrule(date, tzInfo = {}) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) {
    return undefined;
  }

  const tzId
    = tzInfo.iana && isValidIana(tzInfo.iana)
      ? tzInfo.iana
      : (Number.isFinite(tzInfo.offsetMinutes)
        ? minutesToOffset(tzInfo.offsetMinutes)
        : undefined);

  if (!tzId) {
    return undefined;
  }

  const {year, month, day, hour, minute, second} = Temporal.Instant.fromEpochMilliseconds(date.getTime())
    .toZonedDateTimeISO(tzId);
  return `${year}${pad2(month)}${pad2(day)}T${pad2(hour)}${pad2(minute)}${pad2(second)}`;
}

/**
 * Attach non-enumerable timezone metadata to a Date instance so downstream consumers
 * can recover the originating TZID without leaking it into JSON/string output.
 *
 * @param {Date} date
 * @param {string|undefined} tzid
 * @returns {Date|undefined} Date with attached timezone metadata
 */
function attachTz(date, tzid) {
  if (!date || !tzid) {
    return date;
  }

  const hasSameValue = date.tz === tzid;
  const isEnumerable = Object.prototype.propertyIsEnumerable.call(date, 'tz');
  if (!hasSameValue || isEnumerable) {
    Object.defineProperty(date, 'tz', {
      value: tzid,
      enumerable: false,
      configurable: true,
      writable: false,
    });
  }

  return date;
}

function resolveZone(zone) {
  return zone ? aliasMap.get(zone) || zone : zone;
}

function guessLocalZone() {
  return new Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/**
 * Resolve the zone the host reads floating values in, as `Date` does.
 *
 * The zone that Intl reports does not always fit: with TZ="GMT+3" it is +03:00 while `Date`
 * uses UTC-3 (POSIX counts west as positive), and with an empty TZ it is "Etc/Unknown". The
 * offset that `Date` has at the given time is used then.
 * @param {Date} date - A date that was read in the host zone.
 * @returns {object} The zone, in the form resolveTZID() returns.
 */
function resolveHostZone(date) {
  const offsetMinutes = -date.getTimezoneOffset();
  const hostZone = resolveTZID(guessLocalZone());
  const zone = hostZone.iana || hostZone.offset;

  if (zone && Number.isFinite(offsetMinutes)) {
    const zoneMinutes = Temporal.Instant.fromEpochMilliseconds(date.getTime()).toZonedDateTimeISO(zone).offsetNanoseconds / 60_000_000_000;
    // Before standard time, offsets have seconds, which getTimezoneOffset() leaves out
    if (Math.abs(zoneMinutes - offsetMinutes) < 1) {
      return hostZone;
    }
  }

  return resolveTZID(offsetMinutes === 0 ? 'UTC' : minutesToOffset(offsetMinutes));
}

/**
 * Return the full list of IANA time zone names known to the runtime.
 *
 * We depend on Node 20+, so `Intl.supportedValuesOf('timeZone')` is guaranteed
 * to exist and yields the canonical list without requiring extra guards.
 *
 * @returns {string[]} Array of IANA timezone names
 */
function getZoneNames() {
  return Intl.supportedValuesOf('timeZone');
}

function findExactZoneMatch(tz) {
  if (!tz) {
    return undefined;
  }

  const z = resolveZone(tz);
  return isValidIana(z) ? z : undefined;
}

function isValidIana(zone) {
  if (!zone) {
    return false;
  }

  // Normalize any aliases before validation so cache keys stay consistent
  const tz = resolveZone(zone);
  if (!tz || ICU_ABBREVIATIONS.has(String(tz).toUpperCase())) {
    return false;
  }

  // Memoized hits avoid repeated Intl constructor work and exception cost
  if (validIanaCache.has(tz)) {
    return validIanaCache.get(tz);
  }

  try {
    // Rely on Intl throwing for invalid timeZone identifiers
    // This is more portable across Node builds than Temporal alone
    new Intl.DateTimeFormat('en-US', {timeZone: tz}).format(new Date(0));
    validIanaCache.set(tz, true);
    return true;
  } catch {
    validIanaCache.set(tz, false);
    return false;
  }
}

function parseDateTimeInZone(yyyymmddThhmmss, zone) {
  // Interpret the provided local wall time in the given IANA zone
  // and return a JS Date in UTC representing that instant.
  const s = String(yyyymmddThhmmss);
  // Support basic and extended forms
  // Try extended first: YYYY-MM-DDTHH:mm:ss
  let m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/v.exec(s);
  let fields;
  if (m) {
    fields = {
      year: Number(m[1]),
      month: Number(m[2]),
      day: Number(m[3]),
      hour: Number(m[4]),
      minute: Number(m[5]),
      second: Number(m[6] || 0),
    };
  } else {
    // Basic form: YYYYMMDDTHHmmss or YYYYMMDDTHHmm
    m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?$/v.exec(s);
    if (m) {
      fields = {
        year: Number(m[1]),
        month: Number(m[2]),
        day: Number(m[3]),
        hour: Number(m[4]),
        minute: Number(m[5]),
        second: Number(m[6] || 0),
      };
    }
  }

  if (!fields) {
    return undefined;
  }

  const tz = resolveZone(zone);
  // Defensive: bail out early if the zone can't be resolved to a valid IANA identifier
  if (!isValidIana(tz)) {
    return undefined;
  }

  // Temporal rejects a zero month or day, which would abort parsing the whole calendar,
  // so it rolls back the way Date does for every other DATE-TIME form. Year 0 counts
  // from 1900 here, as an UNTIL can't be written back with a negative year.
  if (fields.month === 0 || fields.day === 0) {
    const rolledBack = new Date(utcDateMs(fields.year || 1900, fields.month - 1, fields.day));
    fields = {
      ...fields,
      year: rolledBack.getUTCFullYear(),
      month: rolledBack.getUTCMonth() + 1,
      day: rolledBack.getUTCDate(),
    };
  }

  // Use Temporal to convert local wall-clock time in the given zone to a UTC instant,
  // as RFC 5545 §3.3.5 interprets a DATE-TIME with a TZID:
  // For DST gaps (missing hour, e.g. spring-forward): shifts forward by the length of the gap.
  // For DST folds (repeated hour, e.g. fall-back): picks the first occurrence, the instant
  // rrule-temporal also generates there, so EXDATE and RECURRENCE-ID match it.
  const epochMs = Temporal.PlainDateTime.from(fields)
    .toZonedDateTime(tz, {disambiguation: 'compatible'})
    .epochMilliseconds;

  return attachTz(new Date(epochMs), zone);
}

/**
 * Find the later instant of the wall-clock time a Date shows in its zone, for a time that
 * occurs twice when clocks fall back – the occurrence parseDateTimeInZone() passes over.
 *
 * @param {Date} date - Date carrying its IANA zone as `tz` metadata
 * @returns {number|undefined} Epoch milliseconds of the later instant, or undefined when
 *   the time occurs only once or the zone is unknown
 */
function findLaterOccurrence(date) {
  const tz = resolveZone(date?.tz);
  if (!isValidIana(tz)) {
    return undefined;
  }

  const laterMs = Temporal.Instant.fromEpochMilliseconds(date.getTime())
    .toZonedDateTimeISO(tz)
    .toPlainDateTime()
    .toZonedDateTime(tz, {disambiguation: 'later'})
    .epochMilliseconds;

  return laterMs > date.getTime() ? laterMs : undefined;
}

function parseWithOffset(yyyymmddThhmmss, offset) {
  // Offset like +hh:mm, -hh:mm, +hhmm, -hhmm, optionally prefixed by UTC/GMT
  const s = String(yyyymmddThhmmss);
  let m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?$/v.exec(s);
  // Some feeds emit extended ISO `YYYY-MM-DD[T ]HH:mm[:ss]` strings alongside numeric offsets.
  // Mirror parseDateTimeInZone by accepting that form too so we don't fall back to local Date semantics.
  m ||= /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/v.exec(s);

  if (!m) {
    return undefined;
  }

  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  const second = Number(m[6] || 0);
  const totalMinutes = offsetLabelToMinutes(offset);
  if (!Number.isFinite(totalMinutes)) {
    throw new TypeError('Invalid offset string: ' + offset);
  }

  const utcMs = utcDateMs(year, month - 1, day, hour, minute, second) - (totalMinutes * 60_000);
  const normalizedOffset = minutesToOffset(totalMinutes);
  // Preserve original offset metadata so downstream consumers can recover it
  return attachTz(new Date(utcMs), normalizedOffset);
}

function utcAdd(date, amount, unit) {
  if (!(date instanceof Date)) {
    return undefined;
  }

  const msPer = {
    weeks: 7 * 24 * 60 * 60 * 1000,
    days: 24 * 60 * 60 * 1000,
    hours: 60 * 60 * 1000,
    minutes: 60 * 1000,
    seconds: 1000,
  };
  const factor = msPer[unit];
  if (!factor) {
    throw new Error('Unsupported unit: ' + unit);
  }

  return new Date(date.getTime() + (amount * factor));
}

function linkAlias(arg1, arg2) {
  // Support both linkAlias('Etc/Unknown|Etc/GMT') and linkAlias('Etc/Unknown','Etc/GMT')
  if (arg2 === undefined) {
    const [a, b] = String(arg1).split('|', 2);
    if (a && b) {
      aliasMap.set(a, b);
    }

    return;
  }

  aliasMap.set(String(arg1), String(arg2));
}

// Memoize VTIMEZONE→IANA lookups keyed by offsets, year and transition instants. The keys
// come from calendar data, so the oldest entries are dropped once the cache is full.
const vtimezoneIanaCache = new Map();
const VTIMEZONE_CACHE_LIMIT = 500;

// A key grows with the observance blocks of a VTIMEZONE; longer ones are not kept
const VTIMEZONE_CACHE_KEY_LIMIT = 1024;

function cacheVtimezoneResult(key, result) {
  if (key.length > VTIMEZONE_CACHE_KEY_LIMIT) {
    return result;
  }

  if (vtimezoneIanaCache.size >= VTIMEZONE_CACHE_LIMIT) {
    vtimezoneIanaCache.delete(vtimezoneIanaCache.keys().next().value);
  }

  vtimezoneIanaCache.set(key, result);
  return result;
}

/**
 * Pick the STANDARD or DAYLIGHT sub-component that applies to a given reference year.
 * A VTIMEZONE may carry multiple historic observance blocks (e.g. the US rule changed in 2007).
 * We want the block whose DTSTART year is the largest one that is ≤ refYear — i.e. the most
 * recent rule that has already come into effect.
 *
 * @param {Array} blocks - Array of STANDARD or DAYLIGHT components (all same type)
 * @param {number} refYear - The event year to look up the rule for
 * @returns {object | undefined} Applicable observance block or undefined
 */
function pickApplicableBlock(blocks, refYear) {
  if (blocks.length === 0) {
    return undefined;
  }

  if (blocks.length === 1) {
    return blocks[0];
  }

  // Sort descending by the DTSTART year of each observance block.
  // "start" is the parsed Date for the DTSTART field inside STANDARD/DAYLIGHT.
  const getYear = block => (block.start instanceof Date ? block.start.getFullYear() : 0);
  const sorted = [...blocks].toSorted((a, b) => getYear(b) - getYear(a));

  // Take the first block whose DTSTART year is ≤ refYear (most recent applicable rule).
  // Fall back to the oldest block if all blocks start after refYear (future-only rules).
  return sorted.find(b => getYear(b) <= refYear) ?? sorted.at(-1);
}

const WEEKDAY_INDEX = {
  SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6,
};

/**
 * Find the day of a month that a yearly BYDAY rule part (with BYMONTHDAY, if any) selects.
 * @param {number} year - Full year
 * @param {number} monthIndex - Month, 0-based
 * @param {string} byDay - BYDAY value like "-1SU", "2SU" or "SU"
 * @param {string} [byMonthDay] - BYMONTHDAY value like "8,9,10,11,12,13,14"
 * @returns {number|undefined} Day of the month, or undefined if the rule is not supported
 */
function ruleDayOfMonth(year, monthIndex, byDay, byMonthDay) {
  const match = /^([+\-]?\d)?(SU|MO|TU|WE|TH|FR|SA)$/v.exec(byDay);
  if (!match) {
    return undefined;
  }

  const weekday = WEEKDAY_INDEX[match[2]];
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const weekdayOf = day => new Date(Date.UTC(year, monthIndex, day)).getUTCDay();
  // Negative BYMONTHDAY values count from the end of the month
  const monthDays = byMonthDay === undefined
    ? undefined
    : byMonthDay.split(',').map(Number).map(day => (day < 0 ? daysInMonth + day + 1 : day));
  const isAllowed = day => day >= 1 && day <= daysInMonth && (monthDays === undefined || monthDays.includes(day));

  if (match[1] === undefined) {
    // "BYMONTHDAY=8,...,14;BYDAY=SU" style: the first listed day that falls on the weekday
    return (monthDays ?? []).find(day => isAllowed(day) && weekdayOf(day) === weekday);
  }

  const ordinal = Number(match[1]);
  let day;
  if (ordinal > 0) {
    day = 1 + ((weekday - weekdayOf(1) + 7) % 7) + ((ordinal - 1) * 7);
  } else if (ordinal < 0) {
    day = daysInMonth - ((weekdayOf(daysInMonth) - weekday + 7) % 7) + ((ordinal + 1) * 7);
  }

  return day !== undefined && isAllowed(day) ? day : undefined;
}

/**
 * Get the local wall time of the transition that the DTSTART of an observance block holds.
 * @param {object} block - Parsed STANDARD or DAYLIGHT block
 * @returns {{year: number, monthIndex: number, day: number, hour: number, minute: number, second: number}|undefined} The DTSTART as written in the calendar
 */
function observanceWallTime(block) {
  const {start} = block;
  if (start?.wallTime) {
    return start.wallTime;
  }

  return start instanceof Date
    ? {
      year: start.getFullYear(), monthIndex: start.getMonth(), day: start.getDate(), hour: start.getHours(), minute: start.getMinutes(), second: start.getSeconds(),
    }
    : undefined;
}

/**
 * Read the UNTIL of an observance rule: a UTC value, or a local one in the offset before the change.
 * @param {string} until - UNTIL value like "20061029T060000Z" or "20061029T020000"
 * @param {number} fromMinutes - The block's TZOFFSETFROM in minutes
 * @returns {number} Epoch milliseconds, NaN for a value that cannot be read
 */
function untilEpochMs(until, fromMinutes) {
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/v.exec(until);
  if (!match) {
    return NaN;
  }

  const [, y, mo, d, h = '23', mi = '59', se = '59', utc] = match;
  const local = Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(se));
  return utc ? local : local - (fromMinutes * 60_000);
}

/**
 * Work out when a STANDARD or DAYLIGHT block takes effect in a given year, from its yearly
 * RRULE (FREQ=YEARLY;BYMONTH=...;BYDAY=..., the form almost every VTIMEZONE uses).
 * @param {object} block - Parsed STANDARD or DAYLIGHT block
 * @param {number} year - Full year
 * @returns {number|undefined} The transition as epoch milliseconds, or undefined if unknown
 */
function observanceTransition(block, year) {
  if (!block) {
    return undefined;
  }

  const fromMinutes = offsetLabelToMinutes(block.tzoffsetfrom);
  const wallTime = observanceWallTime(block);
  if (!wallTime || !Number.isFinite(fromMinutes)) {
    return undefined;
  }

  const toEpochMs = (monthIndex, day) => Date.UTC(year, monthIndex, day, wallTime.hour, wallTime.minute, wallTime.second ?? 0) - (fromMinutes * 60_000);

  // Without an RRULE, a block that starts in this year changes the offset at its DTSTART
  if (typeof block.rrule !== 'string') {
    return wallTime.year === year ? toEpochMs(wallTime.monthIndex, wallTime.day) : undefined;
  }

  const parts = {};
  for (const part of block.rrule.replace(/^rrule:/iv, '').split(';')) {
    const [key, value] = part.split('=', 2);
    if (key && value) {
      parts[key.trim().toUpperCase()] = value.trim().toUpperCase();
    }
  }

  const monthIndex = Number(parts.BYMONTH) - 1;
  if (parts.FREQ !== 'YEARLY' || !Number.isSafeInteger(monthIndex) || monthIndex < 0 || monthIndex > 11 || !parts.BYDAY) {
    return undefined;
  }

  // The rule only recurs from its DTSTART year, every INTERVAL years, COUNT times
  const yearsSinceStart = year - wallTime.year;
  const interval = parts.INTERVAL === undefined ? 1 : Number(parts.INTERVAL);
  const count = parts.COUNT === undefined ? Infinity : Number(parts.COUNT);
  if (yearsSinceStart < 0 || !(interval >= 1) || yearsSinceStart % interval !== 0 || !(yearsSinceStart / interval < count)) {
    return undefined;
  }

  const day = ruleDayOfMonth(year, monthIndex, parts.BYDAY, parts.BYMONTHDAY);
  const transition = day === undefined ? undefined : toEpochMs(monthIndex, day);

  // ... and up to UNTIL
  const until = parts.UNTIL ? untilEpochMs(parts.UNTIL, fromMinutes) : undefined;
  return transition !== undefined && (until === undefined || transition <= until) ? transition : undefined;
}

const HOUR_MS = 60 * 60 * 1000;

/**
 * Check that an IANA zone changes its offset around the same time as the given observance
 * blocks. Blocks whose transition cannot be worked out are not checked.
 * @param {string} zone - IANA zone name
 * @param {object[]} blocks - Applicable STANDARD and DAYLIGHT blocks
 * @param {number} year - Full year
 * @param {number} toleranceMs - How far the zone's transition may be from the block's
 * @returns {boolean} True when every known transition matches
 */
function matchesObservanceTransitions(zone, blocks, year, toleranceMs) {
  const offsetAt = epochMs => Temporal.Instant.fromEpochMilliseconds(epochMs).toZonedDateTimeISO(zone).offsetNanoseconds / 60_000_000_000;

  return blocks.every(block => {
    const transition = observanceTransition(block, year);
    if (transition === undefined) {
      return true;
    }

    // Just before the window, so a zone that changes exactly at its start still matches
    return offsetAt(transition - toleranceMs - 1) === offsetLabelToMinutes(block.tzoffsetfrom)
      && offsetAt(transition + toleranceMs) === offsetLabelToMinutes(block.tzoffsetto);
  });
}

/**
 * Read the values of an observance's RDATE property: local DATE-TIME or DATE values.
 * @param {string|string[]|{val: string}|undefined} rdate - The parsed property: a comma-separated string, or a list of them
 * @returns {object[]|undefined} Wall times like observanceWallTime(), or undefined if a value
 *   cannot be read (a UTC time or a PERIOD, for example)
 */
function readRdateWallTimes(rdate) {
  const wallTimes = [];
  for (const entry of Array.isArray(rdate) ? rdate : [rdate]) {
    const text = typeof entry === 'string' ? entry : entry?.val;
    if (typeof text !== 'string') {
      return undefined;
    }

    for (const value of text.split(',')) {
      const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2}))?$/v.exec(value.trim());
      if (!match) {
        return undefined;
      }

      const [, year, month, day, hour = '0', minute = '0', second = '0'] = match;
      wallTimes.push({
        year: Number(year), monthIndex: Number(month) - 1, day: Number(day), hour: Number(hour), minute: Number(minute), second: Number(second),
      });
    }
  }

  return wallTimes;
}

/**
 * Get the STANDARD and DAYLIGHT blocks of a VTIMEZONE, with one block without RRULE added for
 * each RDATE value, so a change on such a date is read like one at a DTSTART.
 * @param {object} vTimezone - Parsed VTIMEZONE
 * @returns {object[]|undefined} The blocks, or undefined if an RDATE value cannot be read
 */
function observanceBlocks(vTimezone) {
  const blocks = [];
  for (const block of Object.values(vTimezone)) {
    if (block?.type !== 'STANDARD' && block?.type !== 'DAYLIGHT') {
      continue;
    }

    if (block.rdate === undefined) {
      blocks.push(block);
      continue;
    }

    const wallTimes = readRdateWallTimes(block.rdate);
    if (!wallTimes) {
      return undefined;
    }

    blocks.push({...block, rdate: undefined});
    for (const wallTime of wallTimes) {
      const start = new Date(wallTime.year, wallTime.monthIndex, wallTime.day, wallTime.hour, wallTime.minute, wallTime.second);
      start.setFullYear(wallTime.year);
      Object.defineProperty(start, 'wallTime', {value: wallTime, enumerable: false});
      // Marked, so it adds its change without taking the place of a block with a yearly rule
      blocks.push({
        type: block.type, start, tzoffsetfrom: block.tzoffsetfrom, tzoffsetto: block.tzoffsetto, isRdate: true,
      });
    }
  }

  return blocks;
}

/**
 * Get the blocks of a VTIMEZONE that change the offset once, at their DTSTART, without RRULE,
 * such as a zone moving from +04:00 to +03:00 in 2014. Outlook's 1601 placeholders are left out.
 * @param {object[]} components - STANDARD and DAYLIGHT blocks
 * @returns {object[]} Blocks that mark the start of an era
 */
function fixedEraBlocks(components) {
  return components.filter(block => typeof block.rrule !== 'string' && (observanceWallTime(block)?.year ?? 0) >= 1970);
}

/**
 * Check that a zone changes its offset on the same day as each fixed era block.
 * @param {string} zone - IANA zone name
 * @param {object[]} eraBlocks - Blocks from fixedEraBlocks()
 * @returns {boolean} True when the zone follows every era change
 */
function matchesEraTransitions(zone, eraBlocks) {
  return eraBlocks.every(block => matchesObservanceTransitions(zone, [block], observanceWallTime(block).year, 12 * HOUR_MS));
}

function eraKey(eraBlocks) {
  return eraBlocks.map(block => `${observanceTransition(block, observanceWallTime(block).year)}@${offsetLabelToMinutes(block.tzoffsetfrom)}>${offsetLabelToMinutes(block.tzoffsetto)}`).join(',');
}

/**
 * Check that a zone changes its offset only around the given changes, from the first one up
 * to now: probes in January and July do not see a change for some weeks, such as Ramadan.
 * @param {string} zone - IANA zone name
 * @param {{at: number}[]} transitions - Sorted changes as epoch milliseconds
 * @returns {boolean} True when every change of the zone is within 12 hours of one of them
 */
function hasOnlyEraChanges(zone, transitions) {
  if (transitions.length === 0) {
    return true;
  }

  const end = Date.now();
  let current = Temporal.Instant.fromEpochMilliseconds(transitions[0].at - (24 * HOUR_MS)).toZonedDateTimeISO(zone);
  // A zone with more changes than this does not follow a few fixed ones
  for (let count = 0; count < 1000; count++) {
    current = current.getTimeZoneTransition('next');
    if (!current || current.epochMilliseconds > end) {
      return true;
    }

    const at = current.epochMilliseconds;
    if (transitions.every(transition => !(Math.abs(transition.at - at) <= 12 * HOUR_MS))) {
      return false;
    }
  }

  return false;
}

/**
 * Find a zone without DST in the given year that follows all era changes of a VTIMEZONE.
 * @param {number} offsetMinutes - Offset of the zone in that year
 * @param {number} year - Full year
 * @param {object[]} eraBlocks - Blocks from fixedEraBlocks()
 * @param {boolean} isOnlyEras - Whether the VTIMEZONE consists of era blocks only
 * @returns {string|undefined} The first matching zone
 */
function findEraZone(offsetMinutes, year, eraBlocks, isOnlyEras) {
  // Without yearly rules, the VTIMEZONE defines the offset at any time, so a zone must also
  // keep it between and after the changes (sampled each January and July up to this year).
  // The result is then the same for every year, so it is looked up once.
  // Without spreading, as a VTIMEZONE can have more blocks than a call takes arguments
  let firstYear = Infinity;
  for (const block of eraBlocks) {
    firstYear = Math.min(firstYear, observanceWallTime(block).year);
  }

  const cacheKey = isOnlyEras ? `era|only|${eraKey(eraBlocks)}` : `era|${offsetMinutes}|${year}|${eraKey(eraBlocks)}`;
  if (vtimezoneIanaCache.has(cacheKey)) {
    return vtimezoneIanaCache.get(cacheKey);
  }

  const probes = [];
  if (isOnlyEras) {
    for (let sampleYear = firstYear; sampleYear <= new Date().getUTCFullYear(); sampleYear++) {
      probes.push(Date.UTC(sampleYear, 0, 15, 12), Date.UTC(sampleYear, 6, 15, 12));
    }
  } else {
    const probeYear = String(Math.max(year, 1970)).padStart(4, '0');
    probes.push(...[`${probeYear}-01-15T12:00:00Z`, `${probeYear}-07-15T12:00:00Z`].map(iso => Date.parse(iso)));
  }

  const transitions = eraBlocks
    .map(block => ({at: observanceTransition(block, observanceWallTime(block).year), from: offsetLabelToMinutes(block.tzoffsetfrom), to: offsetLabelToMinutes(block.tzoffsetto)}))
    .filter(era => era.at !== undefined)
    .toSorted((a, b) => a.at - b.at);
  const expectedAt = epochMs => {
    const era = transitions.findLast(candidate => candidate.at <= epochMs);
    return era ? era.to : transitions[0]?.from;
  };

  let found;
  for (const zone of getZoneNames()) {
    try {
      const offsetAt = epochMs => Temporal.Instant.fromEpochMilliseconds(epochMs).toZonedDateTimeISO(zone).offsetNanoseconds / 60_000_000_000;
      // Without yearly rules, every probe, also those in the year of a change, is compared with
      // the offset of its own era, not the one of the last block of that year
      const isOffsetMatch = isOnlyEras
        ? probes.every(probe => offsetAt(probe) === expectedAt(probe))
        : probes.every(probe => offsetAt(probe) === offsetMinutes);
      if (isOffsetMatch && matchesEraTransitions(zone, eraBlocks) && (!isOnlyEras || hasOnlyEraChanges(zone, transitions))) {
        found = zone;
        break;
      }
    } catch {
      // Skip zones that Temporal/Intl cannot resolve
    }
  }

  return cacheVtimezoneResult(cacheKey, found);
}

/**
 * Attempt to match a parsed VTIMEZONE (with STANDARD/DAYLIGHT sub-components) to a
 * known IANA timezone by comparing UTC offsets at two probe dates (January and July).
 *
 * This resolves Outlook's "Customized Time Zone" and similar Microsoft-generated
 * identifiers to a real IANA zone so that recurring events that span DST boundaries
 * are handled correctly by rrule-temporal.
 *
 * Return value shape — three possible cases:
 *
 *   1. IANA zone found (DST zone):  { iana: string, offset: string }
 *      Both fields are set; `offset` holds the STANDARD (winter) offset as a
 *      convenience for callers that prefer a fixed-offset representation.
 *
 *   2. Non-DST VTIMEZONE (no DAYLIGHT block):  { iana: string|undefined, offset: string }
 *      `offset` is always the raw fixed UTC offset (e.g. "-05:00").  `iana` is
 *      set to an Etc/GMT-style zone when one maps exactly, otherwise undefined.
 *
 *   3. DST zone but no IANA match:  { iana: undefined, offset: undefined }
 *      No reliable representation is available; callers should fall back to
 *      floating/local time rather than returning a confidently wrong offset.
 *
 * @param {object} vTimezone - Parsed VTIMEZONE object (from the node-ical parser stack)
 * @param {number} year - Reference year used to select the applicable observance block
 *   and to probe the IANA database (DST boundaries can change historically).
 * @param {{monthIndex: number, day: number, hour: number, minute: number, second?: number}} [wallTime] - Local
 *   time of the date, to use the fixed offset that holds then when the VTIMEZONE changes it within a year
 * @returns {{ iana: string|undefined, offset: string|undefined }} IANA zone and/or fixed offset
 */
// Per parsed VTIMEZONE: the results per year, so its rules are not read again for every date,
// and its offset changes if it has only fixed ones
const resolvedByVtimezone = new WeakMap();

function resolveVTimezoneToIana(vTimezone, year, wallTime) {
  if (!vTimezone || typeof vTimezone !== 'object') {
    return {iana: undefined, offset: undefined};
  }

  let memo = resolvedByVtimezone.get(vTimezone);
  if (!memo) {
    memo = {byYear: new Map(), fixedChanges: fixedOffsetChanges(vTimezone)};
    resolvedByVtimezone.set(vTimezone, memo);
  }

  if (!memo.byYear.has(year)) {
    memo.byYear.set(year, resolveVTimezoneToIanaUncached(vTimezone, year));
  }

  const result = memo.byYear.get(year);

  if (!wallTime || !memo.fixedChanges) {
    return result;
  }

  // A fixed offset holds for the whole year. Without a zone that follows the changes, use the
  // offset that the last change before the date set, so a change within the year is kept.
  const fixed = fixedOffsetAt(memo.fixedChanges, Number(year), wallTime);
  const isFixedOffset = result.offset !== undefined && (result.iana === undefined || result.iana.startsWith('Etc/'));
  if (isFixedOffset) {
    return fixed;
  }

  // A zone found for changes without DST was only checked from the first change on. Before it,
  // the offset the first change starts from holds, so keep the zone only where it has that offset.
  const {before, beforeMinutes, hasDaylight} = memo.fixedChanges;
  if (hasDaylight || fixed !== before) {
    return result;
  }

  try {
    const epochMs = utcDateMs(Number(year), wallTime.monthIndex, wallTime.day, wallTime.hour, wallTime.minute, wallTime.second ?? 0) - (beforeMinutes * 60_000);
    const zoneMinutes = Temporal.Instant.fromEpochMilliseconds(epochMs).toZonedDateTimeISO(result.iana).offsetNanoseconds / 60_000_000_000;
    return zoneMinutes === beforeMinutes ? result : before;
  } catch {
    return before;
  }
}

// Seconds of a local time as if it were UTC, so the length of a gap can be added to it
function wallTimeKey(year, {monthIndex, day, hour, minute, second = 0}) {
  return utcDateMs(year, monthIndex, day, hour, minute, second) / 1000;
}

function offsetResult(minutes) {
  return {iana: minutesToEtcZone(minutes) || undefined, offset: minutesToOffset(minutes)};
}

/**
 * Read the offset changes of a VTIMEZONE whose observance blocks have no RRULE.
 * @param {object} vTimezone - Parsed VTIMEZONE
 * @returns {{before: object, beforeMinutes: number, changes: {at: number, gapEnd: number, from: object, result: object}[], hasDaylight: boolean}|undefined}
 *   The result before the first change and before and after each change, sorted by time, and
 *   whether a DAYLIGHT block is among them, or undefined if the VTIMEZONE has yearly rules or
 *   never changes its offset
 */
function fixedOffsetChanges(vTimezone) {
  const components = observanceBlocks(vTimezone);
  if (!components || components.some(block => typeof block.rrule === 'string')) {
    return undefined;
  }

  const changes = components
    .map(block => ({wallTime: observanceWallTime(block), from: offsetLabelToMinutes(block.tzoffsetfrom), to: offsetLabelToMinutes(block.tzoffsetto)}))
    .filter(change => change.wallTime && Number.isFinite(change.from) && Number.isFinite(change.to))
    .map(change => {
      const at = wallTimeKey(change.wallTime.year, change.wallTime);
      // A change to a later offset skips local times; one in that gap keeps the earlier offset
      // and so moves forward, as Temporal's "compatible" disambiguation does
      const gapEnd = at + (Math.max(change.to - change.from, 0) * 60);
      return {
        at, gapEnd, from: offsetResult(change.from), result: offsetResult(change.to),
      };
    })
    .toSorted((a, b) => a.at - b.at);
  const offsets = new Set(changes.flatMap(change => [change.from.offset, change.result.offset]));
  return offsets.size < 2
    ? undefined
    : {
      before: changes[0].from, beforeMinutes: offsetLabelToMinutes(changes[0].from.offset), changes, hasDaylight: components.some(block => block.type === 'DAYLIGHT'),
    };
}

/**
 * Find the offset that holds at a local time, from the changes of fixedOffsetChanges().
 * @param {{before: object, changes: {at: number, gapEnd: number, from: object, result: object}[]}} fixedChanges - Sorted changes
 * @param {number} year - Full year
 * @param {{monthIndex: number, day: number, hour: number, minute: number, second?: number}} wallTime - Local time
 * @returns {{iana: string|undefined, offset: string}} The fixed offset, with its Etc/GMT zone if any
 */
function fixedOffsetAt({before, changes}, year, wallTime) {
  const key = wallTimeKey(year, wallTime);
  let low = 0;
  let high = changes.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (changes[middle].at <= key) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }

  if (low === 0) {
    return before;
  }

  const change = changes[low - 1];
  return key < change.gapEnd ? change.from : change.result;
}

function resolveVTimezoneToIanaUncached(vTimezone, year) {
  if (!vTimezone || typeof vTimezone !== 'object') {
    return {iana: undefined, offset: undefined};
  }

  // Reject unusable year values before they can corrupt the cache key or cause
  // Temporal.Instant.from() to throw on a malformed ISO string.
  const yearNumber = Number(year);
  if (!Number.isFinite(yearNumber) || !Number.isSafeInteger(yearNumber)) {
    return {iana: undefined, offset: undefined};
  }

  // Collect STANDARD and DAYLIGHT sub-components, a change on each RDATE as a block of its own.
  // Without being able to read an RDATE, no zone or offset would be reliable.
  const components = observanceBlocks(vTimezone) ?? [];

  if (components.length === 0) {
    return {iana: undefined, offset: undefined};
  }

  // When multiple observance blocks exist (e.g. US pre-/post-2007 DST rule change),
  // pick the one whose DTSTART year is the newest that is still ≤ the event year.
  // The blocks of RDATE values only add their own changes and take part in the era checks.
  const standard = pickApplicableBlock(components.filter(c => c.type === 'STANDARD' && !c.isRdate), yearNumber);
  const daylight = pickApplicableBlock(components.filter(c => c.type === 'DAYLIGHT' && !c.isRdate), yearNumber);

  const stdMins = standard ? offsetLabelToMinutes(standard.tzoffsetto) : undefined;
  const dstMins = daylight ? offsetLabelToMinutes(daylight.tzoffsetto) : undefined;

  // Need at least a STANDARD offset to do anything useful
  if (!Number.isFinite(stdMins)) {
    return {iana: undefined, offset: undefined};
  }

  const stdOffset = minutesToOffset(stdMins);

  // A VTIMEZONE that changed its offset in some years should get a zone that follows those
  // changes, so dates in every year, and a series across them, use the same zone
  const eraBlocks = fixedEraBlocks(components);
  const hasEras = new Set(eraBlocks.flatMap(block => [offsetLabelToMinutes(block.tzoffsetfrom), offsetLabelToMinutes(block.tzoffsetto)])).size > 1;

  // No DST component or equal offsets → fixed-offset zone; try Etc/GMT mapping or return raw offset
  if (stdMins === dstMins || !Number.isFinite(dstMins)) {
    const eraZone = hasEras ? findEraZone(stdMins, yearNumber, eraBlocks, eraBlocks.length === components.length) : undefined;
    const etc = minutesToEtcZone(stdMins);
    return {iana: eraZone ?? (etc || undefined), offset: stdOffset};
  }

  // Cache key: everything the result depends on - the offsets, the year (DST boundaries can
  // change historically) and, as zones with the same offsets can change them on other days,
  // each block's transition instant and the offset it changes from
  const transitionYear = Math.max(yearNumber, 1970);
  const transitionKey = block => `${observanceTransition(block, transitionYear) ?? ''}@${offsetLabelToMinutes(block?.tzoffsetfrom) ?? ''}`;
  const cacheKey = `${stdMins}|${dstMins}|${yearNumber}|${transitionKey(standard)}|${transitionKey(daylight)}|${hasEras ? eraKey(eraBlocks) : ''}`;
  if (vtimezoneIanaCache.has(cacheKey)) {
    return vtimezoneIanaCache.get(cacheKey);
  }

  // Probe two dates: mid-January (winter in NH / summer in SH) and mid-July (inverse).
  // Clamp to 1970: IANA zone data is unreliable before then (DST wasn't widely observed),
  // and ISO 8601 requires a 4-digit year — years < 1000 would produce a malformed string
  // (e.g. "1-01-15T12:00:00Z") that Temporal.Instant.from() cannot parse.
  const probeYear = String(Math.max(yearNumber, 1970)).padStart(4, '0');
  const probeJan = Temporal.Instant.from(`${probeYear}-01-15T12:00:00Z`);
  const probeJul = Temporal.Instant.from(`${probeYear}-07-15T12:00:00Z`);

  // Of the zones whose probe offsets match, prefer the first one that also changes its offset
  // when the VTIMEZONE does (e.g. an EU zone rather than Africa/Cairo for +02:00/+03:00 with EU
  // rules): within an hour, else on the same day, which tolerates an imprecise transition hour.
  // The first offset match stays the fallback.
  // Rank the zones: following the era changes first, then changing within the hour, on the
  // same day, or only having the same offsets. The best zone of each rank is kept.
  const best = [];
  for (const zone of getZoneNames()) {
    try {
      const janOffset = probeJan.toZonedDateTimeISO(zone).offsetNanoseconds / 60_000_000_000;
      const julOffset = probeJul.toZonedDateTimeISO(zone).offsetNanoseconds / 60_000_000_000;

      // Match: both probe offsets must equal one of {stdMins, dstMins} (in either order,
      // to handle both northern and southern hemisphere DST conventions)
      const offsets = new Set([stdMins, dstMins]);
      if (janOffset !== julOffset && offsets.has(janOffset) && offsets.has(julOffset)) {
        let rank = 2;
        if (matchesObservanceTransitions(zone, [standard, daylight], transitionYear, HOUR_MS)) {
          rank = 0;
        } else if (matchesObservanceTransitions(zone, [standard, daylight], transitionYear, 12 * HOUR_MS)) {
          rank = 1;
        }

        if (hasEras && !matchesEraTransitions(zone, eraBlocks)) {
          rank += 3;
        }

        if (rank === 0) {
          return cacheVtimezoneResult(cacheKey, {iana: zone, offset: stdOffset});
        }

        best[rank] ??= zone;
      }
    } catch {
      // Skip zones that Temporal/Intl cannot resolve
    }
  }

  const match = best.find(Boolean);
  if (match) {
    return cacheVtimezoneResult(cacheKey, {iana: match, offset: stdOffset});
  }

  // No IANA zone matched both probe offsets.
  // Returning stdOffset here would be silently wrong for ~50 % of timestamps
  // (those that fall in the DST period).  Return undefined instead so callers
  // fall back to floating/local time rather than applying a confident wrong offset.
  // This path should be unreachable in practice because every real DST zone is
  // present in the Temporal/Intl database; the warning is here to surface any
  // exception quickly.
  console.warn(`[node-ical] resolveVTimezoneToIana: no IANA zone matched STD=${stdMins} DST=${dstMins} for year ${yearNumber}; falling back to floating time`);
  return cacheVtimezoneResult(cacheKey, {iana: undefined, offset: undefined});
}

// Public API
const __test__ = {
  isUtcTimezone,
};

const tzUtil = {
  guessLocalZone,
  resolveHostZone,
  getZoneNames,
  findExactZoneMatch,
  isValidIana,
  parseDateTimeInZone,
  findLaterOccurrence,
  parseWithOffset,
  utcAdd,
  linkAlias,
  resolveTZID,
  resolveVTimezoneToIana,
  formatDateForRrule,
  attachTz,
  isUtcTimezone,
  __test__,
};

export {
  guessLocalZone,
  resolveHostZone,
  getZoneNames,
  findExactZoneMatch,
  isValidIana,
  parseDateTimeInZone,
  findLaterOccurrence,
  parseWithOffset,
  utcAdd,
  linkAlias,
  resolveTZID,
  resolveVTimezoneToIana,
  formatDateForRrule,
  attachTz,
  isUtcTimezone,
  __test__,
};

export default tzUtil;

function isUtcTimezone(tz) {
  if (!tz) {
    return false;
  }

  const tzLower = tz.toLowerCase();
  return ['etc/utc', 'utc', 'etc/gmt'].includes(tzLower);
}
