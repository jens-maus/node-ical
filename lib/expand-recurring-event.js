import {getDateKey, localDate, utcDateMs} from './date-utils.js';
import {applyDurationToDate, cloneDateWithMeta, getDurationString} from './ical-parser-utils.js';
import {Temporal} from './temporal.js';
import tzUtil from './tz-utils.js';

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

// Shared recurring expansion implementation used by both CJS and ESM entrypoints.

/**
 * Generate date key for EXDATE/RECURRENCE-ID lookups from an RRULE-generated date.
 * RRULE-generated dates carry no .tz or .dateOnly metadata, so isFullDay must be
 * passed explicitly to decide between local-time and UTC-based key extraction.
 * (For parsed calendar dates that carry .tz/.dateOnly, use getDateKey directly.)
 * @param {Date} date - RRULE-generated Date (no .tz, no .dateOnly)
 * @param {boolean} isFullDay
 * @returns {string} Date key in YYYY-MM-DD format
 */
function generateDateKey(date, isFullDay) {
  if (isFullDay) {
    // Full-day events: use local getters - RRULE returns local-midnight dates
    const year = date.getFullYear();
    const month = date.getMonth() + 1;
    const day = date.getDate();
    return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  // Timed events: UTC date portion
  return date.toISOString().slice(0, 10);
}

/**
 * Copy timezone metadata (tz, dateOnly) from source Date to target Date.
 * @param {Date} target - Target Date object to copy metadata to
 * @param {Date} source - Source Date object to copy metadata from
 * @returns {Date} Target Date with copied metadata
 */
function copyDateMeta(target, source) {
  const copyMetaProperty = (name, value) => {
    if (value === undefined) {
      return;
    }

    const descriptor = Object.getOwnPropertyDescriptor(target, name);
    if (descriptor?.writable === false) {
      // ESM runs in strict mode, so reassigning an existing read-only metadata property throws.
      if (descriptor.value === value) {
        return;
      }

      if (descriptor.configurable) {
        Object.defineProperty(target, name, {...descriptor, value});
      }

      return;
    }

    target[name] = value;
  };

  if (source?.tz) {
    copyMetaProperty('tz', source.tz);
  }

  if (source?.dateOnly) {
    copyMetaProperty('dateOnly', source.dateOnly);
  }

  return target;
}

/**
 * Create date from UTC components to avoid DST issues for full-day events.
 * This ensures that a DATE value of 20250107 stays as January 7th regardless of timezone.
 * For dateOnly events, uses local components (DATE values are timezone-independent).
 * @param {Date} utcDate - Date from RRULE (UTC midnight) or dateOnly event
 * @returns {Date} Date representing the same calendar day at local midnight
 */
function createLocalDateFromUTC(utcDate) {
  if (utcDate?.dateOnly) {
    const year = utcDate.getFullYear();
    const month = utcDate.getMonth();
    const day = utcDate.getDate();
    return localDate(year, month, day, 0, 0, 0, 0);
  }

  const year = utcDate.getUTCFullYear();
  const month = utcDate.getUTCMonth();
  const day = utcDate.getUTCDate();
  return localDate(year, month, day, 0, 0, 0, 0);
}

function getFullDaySpanDays(eventData) {
  if (eventData?.start && eventData.end) {
    const startDate = new Date(eventData.start);
    const endDate = new Date(eventData.end);
    const startDay = utcDateMs(startDate.getFullYear(), startDate.getMonth(), startDate.getDate());
    const endDay = utcDateMs(endDate.getFullYear(), endDate.getMonth(), endDate.getDate());
    return Math.max(1, Math.round((endDay - startDay) / (24 * 60 * 60 * 1000)));
  }

  return 1;
}

/**
 * Get event duration in milliseconds.
 * @param {object} eventData - The event data (original or override)
 * @param {boolean} isFullDay - Whether this is a full-day event
 * @returns {number} Duration in milliseconds
 */
function getEventDurationMs(eventData, isFullDay) {
  if (isFullDay) {
    return getFullDaySpanDays(eventData) * 24 * 60 * 60 * 1000;
  }

  return eventData?.start && eventData.end ? new Date(eventData.end).getTime() - new Date(eventData.start).getTime() : 0;
}

/**
 * Get the end of a timed instance from the event's DURATION. RFC 5545 §3.8.5.3 gives every
 * instance the same nominal duration, so days and weeks keep the wall-clock time of the
 * instance's own start across a DST change, as they do for the event's end.
 * @param {Date} start - The start time of this specific instance
 * @param {object} eventData - The event data (original or override)
 * @returns {Date|undefined} End time, or undefined when the event's end does not come from a DURATION
 */
function getDurationEndTime(start, eventData) {
  if (eventData?.duration === undefined || !(eventData.start instanceof Date) || !(eventData.end instanceof Date)) {
    return undefined;
  }

  const durationString = getDurationString(eventData.duration);
  // An event with both DTEND and DURATION (not allowed by RFC 5545) keeps its exact length
  // when the two disagree; when they agree, the DURATION is used like for any other event
  const isEndFromDuration = applyDurationToDate(eventData.start, durationString, tzUtil.utcAdd)?.getTime() === eventData.end.getTime();
  return isEndFromDuration ? applyDurationToDate(cloneDateWithMeta(eventData.start, start), durationString, tzUtil.utcAdd) : undefined;
}

/**
 * Calculate end time for an event instance.
 * @param {Date} start - The start time of this specific instance
 * @param {object} eventData - The event data (original or override)
 * @param {boolean} isFullDay - Whether this is a full-day event
 * @param {number} [baseDurationMs] - Base duration (used when override lacks end)
 * @returns {Date} End time for this instance
 */
function calculateEndTime(start, eventData, isFullDay, baseDurationMs) {
  if (isFullDay) {
    const daySpan = eventData?.start && eventData.end
      ? getFullDaySpanDays(eventData)
      : Math.max(1, Math.round((baseDurationMs ?? (24 * 60 * 60 * 1000)) / (24 * 60 * 60 * 1000)));

    return localDate(start.getFullYear(), start.getMonth(), start.getDate() + daySpan, 0, 0, 0, 0);
  }

  const durationEnd = getDurationEndTime(start, eventData);
  if (durationEnd) {
    return durationEnd;
  }

  const durationMs = (eventData?.start && eventData.end)
    ? getEventDurationMs(eventData, isFullDay)
    : (baseDurationMs ?? 0);

  return new Date(start.getTime() + durationMs);
}

/**
 * Check if an override is a full-day event. An override has its own DTSTART, so one occurrence
 * of a full-day series can be moved to a time of day, and one of a timed series to a whole day.
 * @param {object} overrideEvent - The RECURRENCE-ID override
 * @param {boolean} isSeriesFullDay - Used when the override does not say it itself
 * @returns {boolean} Whether the override is a full-day event
 */
function isFullDayOverride(overrideEvent, isSeriesFullDay) {
  const {start, datetype} = overrideEvent;
  return start && datetype ? datetype === 'date' : isSeriesFullDay;
}

function getOverrideRecurrenceKey(overrideEvent) {
  if (!(overrideEvent?.recurrenceid instanceof Date)) {
    return undefined;
  }

  return overrideEvent.recurrenceid.dateOnly === true
    ? getDateKey(overrideEvent.recurrenceid)
    : overrideEvent.recurrenceid.toISOString();
}

function buildOverrideInstance(overrideEvent, event, isSeriesFullDay, baseDurationMs) {
  if (!(overrideEvent?.start instanceof Date) && !(overrideEvent?.start)) {
    return null;
  }

  const isFullDay = isFullDayOverride(overrideEvent, isSeriesFullDay);
  let start = overrideEvent.start instanceof Date ? overrideEvent.start : new Date(overrideEvent.start);
  if (isFullDay) {
    start = createLocalDateFromUTC(start);
  }

  const end = calculateEndTime(start, overrideEvent, isFullDay, baseDurationMs);
  const instance = {
    start,
    end,
    summary: overrideEvent.summary || event.summary || '',
    isFullDay,
    isRecurring: true,
    isOverride: true,
    event: overrideEvent,
  };

  copyDateMeta(instance.start, overrideEvent.start);
  copyDateMeta(instance.end, overrideEvent.end || event.end);

  return instance;
}

/**
 * Check if EXDATE excludes the occurrence that an override replaces.
 * @param {object} overrideEvent - The RECURRENCE-ID override
 * @param {object} event - The base VEVENT
 * @param {boolean} isSeriesFullDay - Whether the series is a full-day event
 * @param {Array<[number, number]>} dateOnlyRanges - From getDateOnlyExdateRanges(), for a timed series
 * @returns {boolean} True if the original occurrence is excluded
 */
function isOverrideExcluded(overrideEvent, event, isSeriesFullDay, dateOnlyRanges) {
  const {recurrenceid} = overrideEvent;
  const dateKey = getDateKey(recurrenceid);

  // A DATE value has no time to compare in a timed series, so only a DATE EXDATE can match it
  return !isSeriesFullDay && recurrenceid.dateOnly
    ? event.exdate?.[dateKey]?.dateOnly === true
    : isExcludedByExdate(recurrenceid, event, dateKey, isSeriesFullDay, dateOnlyRanges);
}

function collectOverrideInstances(event, {
  isFullDay,
  baseDurationMs,
  excludeExdates,
  dateOnlyRanges,
  from,
  to,
  expandOngoing,
  seenKeys,
}) {
  if (!event.recurrences) {
    return [];
  }

  const overrideEvents = new Set(Object.values(event.recurrences));
  const instances = [];

  for (const overrideEvent of overrideEvents) {
    const recurrenceKey = getOverrideRecurrenceKey(overrideEvent);
    if (
      !recurrenceKey
      || seenKeys.has(recurrenceKey)
      || (excludeExdates && isOverrideExcluded(overrideEvent, event, isFullDay, dateOnlyRanges))
    ) {
      continue;
    }

    const instance = buildOverrideInstance(overrideEvent, event, isFullDay, baseDurationMs);
    if (!instance || !isInstanceInRange(instance, from, to, expandOngoing)) {
      continue;
    }

    if (recurrenceKey) {
      seenKeys.add(recurrenceKey);
    }

    instances.push(instance);
  }

  return instances;
}

/**
 * Process a non-recurring event.
 * @param {object} event
 * @param {object} options
 * @returns {Array<object>} Array of event instances
 */
function processNonRecurringEvent(event, options) {
  const {from, to, expandOngoing} = options;
  const isFullDay = event.datetype === 'date' || Boolean(event.start?.dateOnly);
  const baseDurationMs = getEventDurationMs(event, isFullDay);

  let eventStart = event.start instanceof Date ? event.start : new Date(event.start);

  if (isFullDay) {
    eventStart = createLocalDateFromUTC(eventStart);
  }

  const eventEnd = calculateEndTime(eventStart, event, isFullDay, baseDurationMs);

  const isInRange = expandOngoing
    ? (eventEnd >= from && eventStart <= to)
    : (eventStart >= from && eventStart <= to);

  if (!isInRange) {
    return [];
  }

  const instance = {
    start: eventStart,
    end: eventEnd,
    summary: event.summary || '',
    isFullDay,
    isRecurring: false,
    isOverride: false,
    event,
  };

  copyDateMeta(instance.start, event.start);
  copyDateMeta(instance.end, event.end);

  return [instance];
}

/**
 * Check if a date is excluded by EXDATE rules.
 * @param {Date} date - The instance date to check
 * @param {object} event - The calendar event
 * @param {string} dateKey - Pre-computed date key
 * @param {boolean} isFullDay - Whether the event is a full-day event
 * @param {Array<[number, number]>} [dateOnlyRanges] - From getDateOnlyExdateRanges(), for a timed event
 * @returns {boolean} True if the date is excluded
 */
function isExcludedByExdate(date, event, dateKey, isFullDay, dateOnlyRanges = []) {
  if (!event.exdate) {
    return false;
  }

  if (isFullDay) {
    for (const exdateValue of new Set(Object.values(event.exdate))) {
      if (exdateValue instanceof Date && getDateKey(exdateValue) === dateKey) {
        return true;
      }
    }

    return false;
  }

  if (Object.hasOwn(event.exdate, date.toISOString())) {
    return true;
  }

  // A DATE EXDATE excludes the occurrence on that calendar day in the zone of the series,
  // which is not the UTC day of the occurrence when its local time is near midnight
  // The spans are sorted and do not overlap: find the last one that starts by then
  const time = date.getTime();
  let low = 0;
  let high = dateOnlyRanges.length;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (dateOnlyRanges[middle][0] <= time) {
      low = middle + 1;
    } else {
      high = middle;
    }
  }

  return low > 0 && time < dateOnlyRanges[low - 1][1];
}

/**
 * Get the span of each DATE EXDATE of a timed series as epoch milliseconds: from the start of
 * that calendar day in the zone of the series to the start of the next. A floating series is
 * read in the host zone; a TZID that cannot be resolved falls back to the UTC day, as
 * getDateKey() does.
 * @param {object} event - The calendar event
 * @returns {Array<[number, number]>} Start (inclusive) and end (exclusive) of each day, sorted
 */
function getDateOnlyExdateRanges(event) {
  // The day of a DATE value is the key it was stored under: reading it from the Date again
  // would give another day once the host zone differs from the one it was parsed in
  const days = new Set();
  for (const [key, value] of Object.entries(event.exdate ?? {})) {
    if (value instanceof Date && value.dateOnly === true && /^\d{4}-\d{2}-\d{2}$/v.test(key)) {
      days.add(key);
    }
  }

  if (days.size === 0) {
    return [];
  }

  let zone;
  if (event.start?.tz) {
    const resolved = tzUtil.resolveTZID(event.start.tz);
    zone = resolved?.iana || resolved?.offset || 'UTC';
  }

  return [...days].map(day => {
    const [year, month, dayOfMonth] = day.split('-').map(Number);
    if (zone === undefined) {
      return [localDate(year, month - 1, dayOfMonth).getTime(), localDate(year, month - 1, dayOfMonth + 1).getTime()];
    }

    const plainDate = Temporal.PlainDate.from({year, month, day: dayOfMonth});
    return [
      plainDate.toZonedDateTime(zone).epochMilliseconds,
      plainDate.add({days: 1}).toZonedDateTime(zone).epochMilliseconds,
    ];
  })
    // A day the zone skipped (Pacific/Apia, Dec 30, 2011) has an empty span. It starts where
    // the next day starts, so it must not be the span the binary search lands on
    .filter(([start, end]) => start < end)
    .toSorted((a, b) => a[0] - b[0]);
}

/**
 * Validate that from/to are proper Dates in the right order.
 * @param {Date} from
 * @param {Date} to
 */
function validateDateRange(from, to) {
  if (!(from instanceof Date) || Number.isNaN(from.getTime())) {
    throw new TypeError('options.from must be a valid Date object');
  }

  if (!(to instanceof Date) || Number.isNaN(to.getTime())) {
    throw new TypeError('options.to must be a valid Date object');
  }

  if (from > to) {
    throw new RangeError('options.from must be before or equal to options.to');
  }
}

/**
 * Validate the optional iteration cap for RRULE expansion.
 * @param {number|undefined} maxIterations
 * @returns {void}
 */
function validateMaxIterations(maxIterations) {
  if (maxIterations !== undefined && !(Number.isSafeInteger(maxIterations) && maxIterations > 0)) {
    throw new TypeError('options.maxIterations must be a positive integer');
  }
}

/**
 * Return the recurrence rule with a different iteration cap.
 * rrule-temporal stops after 10,000 recurrence periods by default, which a wide window
 * or a COUNT that takes more periods to reach exceeds. The rule is copied through the constructors of the
 * parsed instances, so the ESM and CommonJS builds each keep using their own classes.
 * @param {object} rrule - Recurrence wrapper of a parsed event
 * @param {number|undefined} maxIterations - Cap to apply, or undefined to keep the default
 * @returns {object} The same rule, or a copy with the given cap
 */
function withMaxIterations(rrule, maxIterations) {
  const rruleTemporal = rrule._rrule;
  if (maxIterations === undefined || typeof rruleTemporal?.options !== 'function') {
    return rrule;
  }

  const RRuleTemporal = rruleTemporal.constructor;
  const RRuleCompatWrapper = rrule.constructor;
  return new RRuleCompatWrapper(new RRuleTemporal({...rruleTemporal.options(), maxIterations}), rrule._dateOnly);
}

/**
 * Compute the effective RRULE search window from the user-facing range.
 * @param {Date} from
 * @param {Date} to
 * @param {object} options
 * @param {object} options.rrule - Recurrence wrapper; the rule of a DATE event reads dates in the host timezone
 * @param {boolean} options.isFullDay
 * @param {boolean} options.expandOngoing
 * @param {number} options.baseDurationMs
 * @returns {{searchFrom: Date, searchTo: Date}} Adjusted search range bounds
 */
function adjustSearchRange(from, to, {rrule, isFullDay, expandOngoing, baseDurationMs}) {
  let searchFrom;
  let searchTo;

  if (isFullDay) {
    const createDate = rrule._dateOnly ? localDate : (...fields) => new Date(utcDateMs(...fields));
    const ongoingDays = expandOngoing ? baseDurationMs / ONE_DAY_MS : 0;
    searchFrom = createDate(from.getFullYear(), from.getMonth(), from.getDate() - ongoingDays);
    searchTo = createDate(to.getFullYear(), to.getMonth(), to.getDate(), 23, 59, 59, 999);
  } else {
    const isMidnight = to.getHours() === 0 && to.getMinutes() === 0 && to.getSeconds() === 0;
    searchFrom = from;
    searchTo = isMidnight
      ? localDate(to.getFullYear(), to.getMonth(), to.getDate(), 23, 59, 59, 999)
      : to;

    if (expandOngoing) {
      searchFrom = new Date(searchFrom.getTime() - baseDurationMs);
    }
  }

  return {searchFrom, searchTo};
}

/**
 * Build a single recurring event instance for an RRULE-generated date.
 * @param {Date} date - RRULE-generated Date
 * @param {object} event - The base VEVENT
 * @param {boolean} isSeriesFullDay - Pre-computed full-day flag of the series
 * @param {number} baseDurationMs - Pre-computed base duration
 * @param {{excludeExdates: boolean, includeOverrides: boolean, dateOnlyRanges?: Array<[number, number]>}} options
 * @returns {object|null} Event instance or null if excluded
 */
function buildRecurringInstance(date, event, isSeriesFullDay, baseDurationMs, options) {
  const {excludeExdates, includeOverrides, dateOnlyRanges} = options;
  const dateKey = generateDateKey(date, isSeriesFullDay);

  if (excludeExdates && isExcludedByExdate(date, event, dateKey, isSeriesFullDay, dateOnlyRanges)) {
    return null;
  }

  const isoKey = isSeriesFullDay ? null : date.toISOString();
  const overrideEvent = includeOverrides
    && (isoKey ? event.recurrences?.[isoKey] : event.recurrences?.[dateKey]);
  const isOverride = Boolean(overrideEvent);
  const instanceEvent = isOverride ? overrideEvent : event;
  const isFullDay = isOverride ? isFullDayOverride(overrideEvent, isSeriesFullDay) : isSeriesFullDay;

  let start = (isOverride && instanceEvent.start)
    ? (instanceEvent.start instanceof Date ? instanceEvent.start : new Date(instanceEvent.start))
    : date;

  if (isFullDay) {
    start = createLocalDateFromUTC(start);
  }

  const end = calculateEndTime(start, instanceEvent, isFullDay, baseDurationMs);
  const instance = {
    start,
    end,
    summary: instanceEvent.summary || event.summary || '',
    isFullDay,
    isRecurring: true,
    isOverride,
    event: instanceEvent,
  };

  copyDateMeta(instance.start, (isOverride ? instanceEvent : event).start);
  copyDateMeta(instance.end, instanceEvent.end || event.end);

  return instance;
}

/**
 * Check if an event instance is within the specified date range.
 * @param {object} instance - Event instance with start, end, isFullDay
 * @param {Date} from - Range start
 * @param {Date} to - Range end
 * @param {boolean} expandOngoing - Whether to include ongoing events
 * @returns {boolean} Whether instance is in range
 */
function isInstanceInRange(instance, from, to, expandOngoing) {
  if (instance.isFullDay) {
    const instanceDate = localDate(instance.start.getFullYear(), instance.start.getMonth(), instance.start.getDate());
    const fromDate = localDate(from.getFullYear(), from.getMonth(), from.getDate());
    const toDate = localDate(to.getFullYear(), to.getMonth(), to.getDate());
    const instanceEndDate = localDate(instance.end.getFullYear(), instance.end.getMonth(), instance.end.getDate());

    return expandOngoing
      ? (instanceEndDate >= fromDate && instanceDate <= toDate)
      : (instanceDate >= fromDate && instanceDate <= toDate);
  }

  return expandOngoing
    ? (instance.end >= from && instance.start <= to)
    : (instance.start >= from && instance.start <= to);
}

/**
 * Expand a recurring event into individual instances within a date range.
 * Handles RRULE expansion, EXDATE filtering, and RECURRENCE-ID overrides.
 * Also works for non-recurring events (returns a single instance if within range).
 * @param {object} event - The VEVENT object (with or without rrule)
 * @param {object} options - Expansion options
 * @param {Date} options.from - Start of date range (inclusive)
 * @param {Date} options.to - End of date range (inclusive)
 * @param {boolean} [options.includeOverrides=true] - Apply RECURRENCE-ID overrides
 * @param {boolean} [options.excludeExdates=true] - Filter out EXDATE exclusions, with their overrides
 * @param {boolean} [options.expandOngoing=false] - Include ongoing events
 * @param {number} [options.maxIterations] - Cap on recurrence periods walked by rrule-temporal (its default: 10,000)
 * @returns {Array<object>} Sorted array of event instances
 */
export default function expandRecurringEvent(event, options) {
  const {
    from,
    to,
    includeOverrides = true,
    excludeExdates = true,
    expandOngoing = false,
    maxIterations,
  } = options;

  validateDateRange(from, to);
  validateMaxIterations(maxIterations);

  if (!event.rrule) {
    return processNonRecurringEvent(event, {from, to, expandOngoing});
  }

  const isFullDay = event.datetype === 'date' || Boolean(event.start?.dateOnly);
  const baseDurationMs = getEventDurationMs(event, isFullDay);
  // Days and weeks in a DURATION are nominal, so a later instance can be longer than the first
  // one across a DST change. Exact units (hours, minutes, seconds) never change length.
  const hasNominalDuration = !isFullDay
    && /\d[dw]/iv.test(getDurationString(event.duration))
    && getDurationEndTime(event.start, event) !== undefined;
  const searchDurationMs = hasNominalDuration ? baseDurationMs + ONE_DAY_MS : baseDurationMs;
  const {searchFrom, searchTo} = adjustSearchRange(from, to, {
    rrule: event.rrule, isFullDay, expandOngoing, baseDurationMs: searchDurationMs,
  });
  const dates = withMaxIterations(event.rrule, maxIterations).between(searchFrom, searchTo, true);
  const instances = [];
  const seenRecurrenceKeys = new Set();
  // Worked out once per expansion, so EXDATE values added since the last one count too
  const dateOnlyRanges = excludeExdates && !isFullDay ? getDateOnlyExdateRanges(event) : [];

  for (const date of dates) {
    const instance = buildRecurringInstance(date, event, isFullDay, baseDurationMs, {excludeExdates, includeOverrides, dateOnlyRanges});
    if (!(instance && isInstanceInRange(instance, from, to, expandOngoing))) {
      continue;
    }

    seenRecurrenceKeys.add(instance.isOverride ? getOverrideRecurrenceKey(instance.event) : date.toISOString());
    instances.push(instance);
  }

  if (includeOverrides) {
    instances.push(...collectOverrideInstances(event, {
      isFullDay,
      baseDurationMs,
      excludeExdates,
      dateOnlyRanges,
      from,
      to,
      expandOngoing,
      seenKeys: seenRecurrenceKeys,
    }));
  }

  return instances.toSorted((a, b) => a.start - b.start);
}
