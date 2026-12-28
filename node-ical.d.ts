/* eslint-disable @typescript-eslint/naming-convention */

/**
   * Compatibility wrapper returned by node-ical (RRULE results are Date-based).
   * Mirrors the public surface of the internal RRuleCompatWrapper.
   */
export type RRule = {
  options: Record<string, unknown> & {byweekday?: Array<string | number>};
  between: (after: Date, before: Date, inclusive?: boolean) => Date[];
  all: (iterator?: (date: Date, index: number) => boolean | void) => Date[];
  before: (date: Date, inclusive?: boolean) => Date | undefined;
  after: (date: Date, inclusive?: boolean) => Date | undefined;
  toText: (locale?: string) => string;
  toString: () => string;
};

/**
   * Minimal Fetch options type (subset of RequestInit) to avoid requiring DOM lib.
   */
export type FetchOptions = {
  method?: string;
  /**
     * Accept common header container shapes without depending on DOM lib types.
     * - Plain object map
     * - Any iterable of [key,value] tuples (covers Arrays and WHATWG Headers at runtime)
     */
  headers?: Record<string, string> | Iterable<[string, string]>;
  /**
    Request body (caller supplied)
    */
  body?: unknown;
  /**
    Additional fetch options (e.g. agent, redirect, follow, timeout, signal, etc.)
    */
  [key: string]: unknown;
};

/**
     * Methods (Sync)
     */
export type NodeICalSync = {
  parseICS: (body: string) => CalendarResponse;

  parseFile: (file: string) => CalendarResponse;
};

export const sync: NodeICalSync;

/**
     * Methods (Async)
     */
export type NodeICalAsync = {
  fromURL:
      ((url: string, callback: NodeIcalCallback) => void)
      & ((url: string, options: FetchOptions | NodeIcalCallback, callback?: NodeIcalCallback) => void)
      & ((url: string) => Promise<CalendarResponse>);

  parseICS: ((body: string, callback: NodeIcalCallback) => void) & ((body: string) => Promise<CalendarResponse>);

  parseFile: ((file: string, callback: NodeIcalCallback) => void) & ((file: string) => Promise<CalendarResponse>);
};

export const async: NodeICalAsync;

/**
     * Methods (Autodetect)
     */
export function fromURL(url: string, callback: NodeIcalCallback): void;

export function fromURL(url: string, options: FetchOptions | NodeIcalCallback, callback?: NodeIcalCallback): void;

export function fromURL(url: string): Promise<CalendarResponse>;

/**
   * Parse iCalendar data in async mode and report the result to a callback.
   *
   * @deprecated Calling `parseICS()` with a callback is deprecated and will stop working in node-ical 1.0.
   * Use `ical.async.parseICS()` for a Promise or a callback, or `ical.sync.parseICS()` for a direct result.
   */
export function parseICS(body: string, callback: NodeIcalCallback): void;

export function parseICS(body: string): CalendarResponse;

/**
   * Read and parse an iCalendar file in async mode and report the result to a callback.
   *
   * @deprecated Calling `parseFile()` with a callback is deprecated and will stop working in node-ical 1.0.
   * Use `ical.async.parseFile()` for a Promise or a callback, or `ical.sync.parseFile()` for a direct result.
   */
export function parseFile(file: string, callback: NodeIcalCallback): void;

export function parseFile(file: string): CalendarResponse;

/**
   * Expand a recurring event into individual instances within a date range.
   *
   * @param event - The VEVENT component to expand
   * @param options - Expansion options
   * @param options.from - Start of date range (inclusive)
   * @param options.to - End of date range (inclusive)
   * @param options.includeOverrides - Whether to apply RECURRENCE-ID overrides (default: true)
   * @param options.excludeExdates - Whether to exclude EXDATE dates (default: true)
   * @param options.expandOngoing - Whether to include events that started before range but are still ongoing (default: false)
   * @param options.maxIterations - Cap on recurrence periods walked during expansion (default: 10,000)
   * @returns Array of event instances sorted by start date
   *
   * @example
   * ```typescript
   * const events = ical.sync.parseFile('calendar.ics');
   * const event = Object.values(events).find(e => e.type === 'VEVENT' && e.rrule);
   *
   * const instances = ical.expandRecurringEvent(event, {
   *   from: new Date('2024-01-01'),
   *   to: new Date('2024-12-31')
   * });
   *
   * instances.forEach(instance => {
   *   console.log(`${instance.summary}: ${instance.start} - ${instance.end}`);
   *   console.log(`Full-day: ${instance.isFullDay}, Recurring: ${instance.isRecurring}`);
   * });
   * ```
   */
export function expandRecurringEvent(
  event: VEvent,
  options: ExpandRecurringEventOptions,
): EventInstance[];

declare const _default: {
  fromURL: typeof fromURL;
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- only the callback overload is deprecated
  parseFile: typeof parseFile;
  // eslint-disable-next-line @typescript-eslint/no-deprecated -- only the callback overload is deprecated
  parseICS: typeof parseICS;
  sync: typeof sync;
  async: typeof async;
  expandRecurringEvent: typeof expandRecurringEvent;
  /**
    Internal compatibility hooks; intentionally left loose to avoid encouraging direct use.
    */
  objectHandlers: unknown;
  /**
    Internal compatibility hooks; intentionally left loose to avoid encouraging direct use.
    */
  handleObject: unknown;
  /**
    Internal compatibility hooks; intentionally left loose to avoid encouraging direct use.
    */
  parseLines: unknown;
};

export default _default;

/**
   * Options for expanding recurring events
   */
export type ExpandRecurringEventOptions = {
  /**
    Start of date range (inclusive)
    */
  from: Date;
  /**
    End of date range (inclusive)
    */
  to: Date;
  /**
    Whether to apply RECURRENCE-ID overrides (default: true)
    */
  includeOverrides?: boolean;
  /**
    Whether to exclude EXDATE dates (default: true)
    */
  excludeExdates?: boolean;
  /**
    Whether to include events that started before range but are still ongoing (default: false)
    */
  expandOngoing?: boolean;
  /**
    Cap on recurrence periods walked during expansion (default: 10,000).
    Expansion throws once a rule needs more, e.g. a window spanning more than 10,000 periods
    or a window past a COUNT that takes more than 10,000 periods to reach. Must be a positive integer.
    */
  maxIterations?: number;
};

/**
   * An individual instance of a recurring or non-recurring event
   */
export type EventInstance = {
  /**
    Start date/time of this instance
    */
  start: DateWithTimeZone;
  /**
    End date/time of this instance
    */
  end: DateWithTimeZone;
  /**
    Event summary/title - copied from event, may include params
    */
  summary: ParameterValue;
  /**
    Whether this is a full-day event (date-only, no time component)
    */
  isFullDay: boolean;
  /**
    Whether this instance came from a recurring rule
    */
  isRecurring: boolean;
  /**
    Whether this instance is a RECURRENCE-ID override of the base event
    */
  isOverride: boolean;
  /**
    The VEVENT object for this instance (base event or override)
    */
  event: VEvent;
};

/**
     * Response objects
     */
export type NodeIcalCallback = (error: any, data: CalendarResponse | undefined) => void;

/**
   * Response from parsing an iCalendar file.
   * Contains calendar components indexed by UID, plus an optional vcalendar object
   * with VCALENDAR-level properties (e.g., WR-CALNAME, WR-TIMEZONE, method, version).
   */
export type CalendarResponse = {
  /**
    VCALENDAR-level properties (calendar metadata)
    */
  vcalendar?: VCalendar;
  /**
    Calendar components (events, todos, etc.) indexed by UID
    */
  [uid: string]: CalendarComponent | VCalendar | undefined;
};

export type CalendarComponent = VTimeZone | VEvent | VTodo | VJournal | VFreebusy | VCalendar;

export type VTimeZone = TimeZoneProps & TimeZoneDictionary;

type TimeZoneProps = BaseComponent & {
  type: 'VTIMEZONE';
  tzid: string;
  /**
    May come with VALUE=URI, then as `{params: {VALUE: 'URI'}, val}`
    */
  tzurl?: ParameterValue;
};

type TimeZoneDictionary = Record<string, TimeZoneDef | undefined>;

/**
   * Example :
   * TRIGGER:-P15M
   * TRIGGER;RELATED=END:P5M
   * TRIGGER;VALUE=DATE-TIME:19980101T050000Z
   *
   * With parameters it comes back as `{params, val}`, e.g. `{params: {RELATED: 'END'}, val: 'P5M'}`.
   */
type Trigger = ParameterValue;

/**
   * https://www.kanzaki.com/docs/ical/valarm.html
   */
export type VAlarm = BaseComponent & {
  type: 'VALARM';
  action: ParameterValue<'AUDIO' | 'DISPLAY' | 'EMAIL' | 'PROCEDURE'>;
  trigger: Trigger;
  description?: ParameterValue;
  /**
     * Number of extra repetitions, as the string written (`'2'`)
     * https://www.kanzaki.com/docs/ical/repeat.html
     */
  repeat?: ParameterValue;
  /**
     * Time between repeated alarms (if repeat is set)
     * DURATION:PT15M
     */
  duration?: unknown;
  /**
     * Everything except DISPLAY
     * https://www.kanzaki.com/docs/ical/attach.html
     */
  attach?: unknown;
  /**
     * For action = email
     */
  summary?: ParameterValue;

  /**
     * For action = email, an array when there is more than one
     */
  attendee?: Attendee[] | Attendee;

};

/**
   * Common properties shared by calendar components (VEVENT, VTODO, VJOURNAL)
   * that support recurrence and scheduling.
   */
type CalendarComponentCommon = {
  uid?: string;
  dtstamp?: DateWithTimeZone;
  sequence?: number;
  summary?: ParameterValue;
  description?: ParameterValue;
  start?: DateWithTimeZone;
  datetype?: DateType;
  created?: DateWithTimeZone;
  lastmodified?: DateWithTimeZone;
  class?: ParameterValue<Class>;
  /**
    Often comes with VALUE=URI, then as `{params: {VALUE: 'URI'}, val}`
    */
  url?: ParameterValue;
  organizer?: Organizer;
  attendee?: Attendee[] | Attendee;
  categories?: string[];
  rrule?: RRule;
  recurrenceid?: DateWithTimeZone;
  exdate?: Record<string, DateWithTimeZone>;
};

// Omit loses named fields on components with a string index signature.
type RecurrenceOverride<T> = {
  [K in keyof T as Exclude<K, 'recurrences'>]: T[K];
};

export type VEvent = CalendarComponentCommon & BaseComponent & {
  type: 'VEVENT';
  // RFC 5545 required fields (override optional from CalendarComponentCommon)
  uid: string;
  dtstamp: DateWithTimeZone;
  start: DateWithTimeZone;
  datetype: DateType;
  summary: ParameterValue;
  // VEvent-specific fields
  method?: Method;
  /**
    Event location – may include params (e.g., LANGUAGE, ALTREP)
    */
  location?: ParameterValue;
  end?: DateWithTimeZone;
  transparency?: ParameterValue<Transparency>;
  completion?: ParameterValue;
  geo?: any;
  status?: ParameterValue<VEventStatus>;
  /**
     * Modified instances of recurring events (RECURRENCE-ID overrides).
     * Uses dual-key approach for RFC 5545 compliance:
     * - Date-only key (YYYY-MM-DD) for simple lookups
     * - Full ISO timestamp key for DATE-TIME recurrence instances
     * Both keys reference the same event object.
     *
     * @example
     * // Access recurrence by date
     * const override = event.recurrences?.['2024-07-15'];
     * // Access recurrence by specific time
     * const override = event.recurrences?.['2024-07-15T14:00:00.000Z'];
     */
  recurrences?: Record<string, RecurrenceOverride<VEvent>>;
  alarms?: VAlarm[];
};

/**
   * Todo status values as defined in RFC 5545
   */
export type VTodoStatus = 'NEEDS-ACTION' | 'COMPLETED' | 'IN-PROCESS' | 'CANCELLED';

/**
   * Journal status values as defined in RFC 5545
   */
export type VJournalStatus = 'DRAFT' | 'FINAL' | 'CANCELLED';

/**
   * VTODO component representing a task or to-do item.
   *
   * @example
   * const data = ical.parseICS(icsString);
   * const todos = Object.values(data).filter(item => item.type === 'VTODO');
   * todos.forEach(todo => {
   *   console.log(`Task: ${todo.summary}`);
   *   console.log(`Due: ${todo.due}`);
   *   console.log(`Completed: ${todo.completion}%`);
   * });
   */
export type VTodo = CalendarComponentCommon & BaseComponent & {
  type: 'VTODO';
  // RFC 5545 required fields (override optional from CalendarComponentCommon)
  uid: string;
  dtstamp: DateWithTimeZone;
  // VTodo-specific fields
  method?: Method;
  /**
    Task location – may include params (e.g., LANGUAGE, ALTREP)
    */
  location?: ParameterValue;
  /**
    When this task is due
    */
  due?: DateWithTimeZone;
  /**
    When this task was completed
    */
  completed?: DateWithTimeZone;
  /**
    Percentage of task completion (0-100), as the string written (`'40'`)
    */
  completion?: ParameterValue;
  status?: ParameterValue<VTodoStatus>;
  /**
    Task priority (0 = undefined, 1 = highest, 9 = lowest), as the string written (`'1'`)
    */
  priority?: ParameterValue;
  /**
     * Modified instances of recurring todos (RECURRENCE-ID overrides).
     * Uses dual-key approach (date and ISO timestamp).
     */
  recurrences?: Record<string, RecurrenceOverride<VTodo>>;
  alarms?: VAlarm[];
};

/**
   * VJOURNAL component representing a journal entry or note.
   *
   * @example
   * const data = ical.parseICS(icsString);
   * const journals = Object.values(data).filter(item => item.type === 'VJOURNAL');
   * journals.forEach(journal => {
   *   console.log(`Entry: ${journal.summary}`);
   *   console.log(`Description: ${journal.description}`);
   * });
   */
export type VJournal = Omit<CalendarComponentCommon, 'description'> & BaseComponent & {
  type: 'VJOURNAL';
  // RFC 5545 required fields (override optional from CalendarComponentCommon)
  uid: string;
  dtstamp: DateWithTimeZone;
  // VJournal-specific fields
  method?: Method;
  status?: ParameterValue<VJournalStatus>;
  /**
    RFC 5545 allows more than one DESCRIPTION in a journal entry; they come as an array
    */
  description?: ParameterValue | ParameterValue[];
  /**
     * Modified instances of recurring journals (RECURRENCE-ID overrides).
     * Uses dual-key approach (date and ISO timestamp).
     */
  recurrences?: Record<string, RecurrenceOverride<VJournal>>;
};

/**
   * Free/busy time type as defined in RFC 5545
   */
export type FreebusyType = 'FREE' | 'BUSY' | 'BUSY-UNAVAILABLE' | 'BUSY-TENTATIVE';

/**
   * Free/busy period with start and end times
   */
export type FreebusyPeriod = {
  /**
    Free/busy period type
    */
  type: FreebusyType;
  /**
    Start time of the period
    */
  start: DateWithTimeZone;
  /**
    End time of the period
    */
  end: DateWithTimeZone;
};

/**
   * VFREEBUSY component representing free/busy time information.
   * Used to publish or request free/busy time for calendar users.
   *
   * @example
   * const data = ical.parseICS(icsString);
   * const freebusy = Object.values(data).find(item => item.type === 'VFREEBUSY');
   * if (freebusy) {
   *   console.log(`Free/busy for: ${freebusy.organizer}`);
   *   freebusy.freebusy?.forEach(period => {
   *     console.log(`${period.type}: ${period.start} - ${period.end}`);
   *   });
   * }
   */
export type VFreebusy = BaseComponent & {
  type: 'VFREEBUSY';
  method?: Method;
  uid?: string;
  /**
    Organizer of the free/busy time (optional, not always present)
    */
  organizer?: Organizer;
  /**
    Start of free/busy period
    */
  start?: DateWithTimeZone;
  /**
    End of free/busy period
    */
  end?: DateWithTimeZone;
  dtstamp?: DateWithTimeZone;
  /**
    URL to access the free/busy information.
    May come with VALUE=URI, then as `{params: {VALUE: 'URI'}, val}`
    */
  url?: ParameterValue;
  /**
    Array of free/busy time periods
    */
  freebusy?: FreebusyPeriod[];
  /**
    Attendee information
    */
  attendee?: Attendee[] | Attendee;
};

/**
   * VCALENDAR component containing calendar-level metadata.
   * Accessible via data.vcalendar after parsing.
   *
   * Note: X-prefixed properties (e.g., X-WR-CALNAME) have the 'X-' prefix removed
   * by node-ical, so X-WR-CALNAME becomes WR-CALNAME in the parsed output.
   * Like other properties, they come back as `{params, val}` when they have parameters.
   *
   * @example
   * const data = ical.parseICS(icsString);
   * const calendarName = data.vcalendar?.['WR-CALNAME'];
   * const timezone = data.vcalendar?.['WR-TIMEZONE'];
   */
export type VCalendar = BaseComponent & {
  type: 'VCALENDAR';
  prodid?: ParameterValue;
  version?: ParameterValue;
  calscale?: ParameterValue;
  method?: ParameterValue<Method>;
  /**
    Calendar name (X-WR-CALNAME in ICS file)
    */
  'WR-CALNAME'?: ParameterValue;
  /**
    Calendar description (X-WR-CALDESC in ICS file)
    */
  'WR-CALDESC'?: ParameterValue;
  /**
    Default timezone (X-WR-TIMEZONE in ICS file)
    */
  'WR-TIMEZONE'?: ParameterValue;
  /**
    Suggested interval for polling the calendar (RFC 7986), usually with VALUE=DURATION,
    then as `{params: {VALUE: 'DURATION'}, val: 'PT1H'}`
    */
  'refresh-interval'?: ParameterValue;
};

export type BaseComponent = Record<string, unknown>;

export type TimeZoneDef = {
  type: 'DAYLIGHT' | 'STANDARD';
  params: any[];
  tzoffsetfrom: string;
  tzoffsetto: string;
  tzname: string;
  start: DateWithTimeZone;
  dateType: DateType;
  rrule: string;
  rdate: string | string[];
};

/**
   * A parameter value as node-ical returns it: a string, or a number or boolean when it looks like one.
   */
export type ParameterPrimitive = string | number | boolean;

/**
   * A property value that may include iCalendar parameters.
   *
   * When an iCalendar property has parameters (e.g., `SUMMARY;LANGUAGE=de:Restmuell`),
   * node-ical returns an object with `params` and `val`. Without parameters, it returns
   * the plain value directly.
   *
   * @example
   * // Without parameters: string
   * event.summary // => "Meeting"
   *
   * // With parameters: object
   * event.summary // => { params: { LANGUAGE: "de" }, val: "Besprechung" }
   *
   * // Safe access pattern:
   * const title = typeof event.summary === 'string'
   *   ? event.summary
   *   : event.summary.val;
   *
   * Parameter values that look like a number or TRUE/FALSE come back as a number or boolean
   * (`X-COUNT=1` gives `1`), others as the string written (`X-ID=007` gives `'007'`).
   */
export type ParameterValue<T = string, P = Record<string, ParameterPrimitive>> = T | {
  /**
    The actual property value
    */
  val: T;
  /**
    ICalendar parameters (e.g., LANGUAGE, ENCODING)
    */
  params: P;
};

export type Organizer = ParameterValue<string, {
  /**
    Common Name - display name of the organizer
    */
  CN?: string;
  /**
    Directory entry reference
    */
  DIR?: string;
  /**
    Sent by delegate
    */
  'SENT-BY'?: string;
  /**
    Language for text values
    */
  LANGUAGE?: string;
  /**
    Schedule agent
    */
  'SCHEDULE-AGENT'?: string;
  /**
    Allow additional parameters from parseParameters(), which can be numbers or booleans
    */
  [key: string]: ParameterPrimitive | undefined;
}>;

export type Attendee = ParameterValue<string, {
  /**
    Calendar user type
    */
  CUTYPE?: AttendeeCUType;
  /**
    Participation role
    */
  ROLE?: AttendeeRole;
  /**
    Participation status
    */
  PARTSTAT?: AttendeePartStat | '';
  /**
    RSVP expectation
    */
  RSVP?: boolean | string;
  /**
    Common Name - display name of attendee
    */
  CN?: string;
  /**
    Number of guests (non-standard)
    */
  'X-NUM-GUESTS'?: number | string;
  /**
    Delegated to
    */
  'DELEGATED-TO'?: string;
  /**
    Delegated from
    */
  'DELEGATED-FROM'?: string;
  /**
    Group membership
    */
  MEMBER?: string;
  /**
    Directory entry reference
    */
  DIR?: string;
  /**
    Language for text values
    */
  LANGUAGE?: string;
  /**
    Allow additional parameters from parseParameters()
    */
  [key: string]: string | number | boolean | undefined;
}>;

export type AttendeeCUType = 'INDIVIDUAL' | 'UNKNOWN' | 'GROUP' | 'ROOM' | string;
export type AttendeeRole = 'CHAIR' | 'REQ-PARTICIPANT' | 'NON-PARTICIPANT' | string;
export type AttendeePartStat = 'NEEDS-ACTION' | 'ACCEPTED' | 'DECLINED' | 'TENTATIVE' | 'DELEGATED';

export type DateWithTimeZone = Date & {tz?: string; dateOnly?: true};
export type DateType = 'date-time' | 'date';
export type Transparency = 'TRANSPARENT' | 'OPAQUE';
export type Class = 'PUBLIC' | 'PRIVATE' | 'CONFIDENTIAL';
export type Method = 'PUBLISH' | 'REQUEST' | 'REPLY' | 'ADD' | 'CANCEL' | 'REFRESH' | 'COUNTER' | 'DECLINECOUNTER';
export type VEventStatus = 'TENTATIVE' | 'CONFIRMED' | 'CANCELLED';
