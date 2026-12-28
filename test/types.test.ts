/**
 * TypeScript type tests to prevent regressions in type definitions.
 * These tests verify that required fields remain required and optional fields remain optional.
 * This file is compiled with `tsc --noEmit` but never executed.
 */

/* eslint-disable @typescript-eslint/naming-convention */

import type * as ical from 'node-ical';

type VEventRRule = NonNullable<ical.VEvent['rrule']>;

declare const stubRRule: VEventRRule;

// ============================================================================
// VEvent Type Tests
// ============================================================================

// Test: VEvent required fields must be provided
const validEvent: ical.VEvent = {
  type: 'VEVENT',
  uid: 'event-123',
  dtstamp: new Date(),
  start: new Date(),
  datetype: 'date-time',
  summary: 'Team Meeting',
};

// Test: VEvent required fields cannot be undefined
const eventUid: string = validEvent.uid;
const eventDtstamp: Date = validEvent.dtstamp;
const eventStart: Date = validEvent.start;
const eventDatetype: ical.DateType = validEvent.datetype;
const eventSummary: ical.ParameterValue = validEvent.summary;

// Test: VEvent optional fields can be undefined
const eventMethod: ical.Method | undefined = validEvent.method;
const eventLocation: ical.ParameterValue | undefined = validEvent.location;
const eventEnd: ical.DateWithTimeZone | undefined = validEvent.end;
const eventDescription: ical.ParameterValue | undefined = validEvent.description;
const eventOrganizer: ical.Organizer | undefined = validEvent.organizer;
const eventSequence: number | undefined = validEvent.sequence;
const eventClass: ical.ParameterValue<ical.Class> | undefined = validEvent.class;
const eventUrl: ical.ParameterValue | undefined = validEvent.url;
const eventCreated: ical.DateWithTimeZone | undefined = validEvent.created;
const eventLastmodified: ical.DateWithTimeZone | undefined = validEvent.lastmodified;

// Test: VEvent with all optional fields
const fullEvent: ical.VEvent = {
  type: 'VEVENT',
  uid: 'event-456',
  dtstamp: new Date(),
  start: new Date(),
  datetype: 'date-time',
  summary: 'Conference',
  method: 'PUBLISH',
  location: 'Room 123',
  end: new Date(),
  description: 'Annual conference',
  organizer: {params: {}, val: 'mailto:admin@example.com'},
  sequence: 1,
  class: 'PUBLIC',
  url: 'https://example.com/event',
  created: new Date(),
  lastmodified: new Date(),
  rrule: stubRRule,
  status: 'CONFIRMED',
  transparency: 'OPAQUE',
  attendee: [],
  categories: ['Meeting'],
  recurrences: {},
  alarms: [],
};

// ============================================================================
// VTodo Type Tests
// ============================================================================

// Test: VTodo required fields must be provided
const validTodo: ical.VTodo = {
  type: 'VTODO',
  uid: 'todo-123',
  dtstamp: new Date(),
};

// Test: VTodo required fields cannot be undefined
const todoUid: string = validTodo.uid;
const todoDtstamp: Date = validTodo.dtstamp;

// Test: VTodo optional fields can be undefined
const todoSummary: ical.ParameterValue | undefined = validTodo.summary;
const todoDescription: ical.ParameterValue | undefined = validTodo.description;
const todoStart: ical.DateWithTimeZone | undefined = validTodo.start;
const todoDue: ical.DateWithTimeZone | undefined = validTodo.due;
const todoCompleted: ical.DateWithTimeZone | undefined = validTodo.completed;
const todoCompletion: ical.ParameterValue | undefined = validTodo.completion;
const todoStatus: ical.ParameterValue<ical.VTodoStatus> | undefined = validTodo.status;
const todoPriority: ical.ParameterValue | undefined = validTodo.priority;

// Test: VTodo with all optional fields
const fullTodo: ical.VTodo = {
  type: 'VTODO',
  uid: 'todo-456',
  dtstamp: new Date(),
  summary: 'Fix bug',
  description: 'Fix the login issue',
  start: new Date(),
  due: new Date(),
  completed: new Date(),
  completion: '50',
  status: 'IN-PROCESS',
  priority: '1',
  sequence: 0,
  class: 'PUBLIC',
  organizer: {params: {}, val: 'mailto:admin@example.com'},
  categories: ['Bug'],
  recurrences: {},
  alarms: [],
};

// ============================================================================
// VJournal Type Tests
// ============================================================================

// Test: VJournal required fields must be provided
const validJournal: ical.VJournal = {
  type: 'VJOURNAL',
  uid: 'journal-123',
  dtstamp: new Date(),
};

// Test: VJournal required fields cannot be undefined
const journalUid: string = validJournal.uid;
const journalDtstamp: Date = validJournal.dtstamp;

// Test: VJournal optional fields can be undefined
const journalSummary: ical.ParameterValue | undefined = validJournal.summary;
const journalDescription: ical.ParameterValue | ical.ParameterValue[] | undefined = validJournal.description;
const journalStart: ical.DateWithTimeZone | undefined = validJournal.start;
const journalStatus: ical.ParameterValue<ical.VJournalStatus> | undefined = validJournal.status;

// Test: VJournal with all optional fields
const fullJournal: ical.VJournal = {
  type: 'VJOURNAL',
  uid: 'journal-456',
  dtstamp: new Date(),
  summary: 'Daily log',
  description: 'Notes from today',
  start: new Date(),
  status: 'FINAL',
  sequence: 0,
  class: 'PRIVATE',
  organizer: {params: {}, val: 'mailto:admin@example.com'},
  categories: ['Log'],
  recurrences: {},
};

// ============================================================================
// Autodetect parseICS/parseFile Type Tests
// ============================================================================

/* eslint-disable @typescript-eslint/no-deprecated -- the deprecated callback overload must keep type-checking until 1.0 */
declare const autodetectParseICS: typeof ical.parseICS;
declare const autodetectParseFile: typeof ical.parseFile;

// Test: the sync form returns the calendar
const autodetectParsed: ical.CalendarResponse = autodetectParseICS('BEGIN:VCALENDAR\r\nEND:VCALENDAR');
const autodetectParsedFile: ical.CalendarResponse = autodetectParseFile('calendar.ics');

// Test: the deprecated callback form still type-checks until node-ical 1.0
autodetectParseICS('BEGIN:VCALENDAR\r\nEND:VCALENDAR', (error, data) => {
  const callbackData: ical.CalendarResponse | undefined = data;
});
autodetectParseFile('calendar.ics', (error, data) => {
  const callbackData: ical.CalendarResponse | undefined = data;
});
/* eslint-enable @typescript-eslint/no-deprecated */

// ============================================================================
// ExpandRecurringEventOptions Type Tests
// ============================================================================

// Test: from/to are enough, maxIterations is optional
const minimalExpandOptions: ical.ExpandRecurringEventOptions = {
  from: new Date(),
  to: new Date(),
};
const expandMaxIterations: number | undefined = minimalExpandOptions.maxIterations;

// Test: maxIterations accepts a number
const fullExpandOptions: ical.ExpandRecurringEventOptions = {
  from: new Date(),
  to: new Date(),
  includeOverrides: true,
  excludeExdates: true,
  expandOngoing: false,
  maxIterations: 50_000,
};

const invalidExpandOptions: ical.ExpandRecurringEventOptions = {
  from: new Date(),
  to: new Date(),
  // @ts-expect-error maxIterations must be a number
  maxIterations: '50000',
};

// ============================================================================
// CalendarResponse Type Tests
// ============================================================================

// Test: Parsed calendar response
const calendarData: ical.CalendarResponse = {
  vcalendar: {
    type: 'VCALENDAR',
    version: '2.0',
    prodid: '-//Test//Test//EN',
  },
  'event-123': validEvent,
  'todo-123': validTodo,
  'journal-123': validJournal,
};

// Test: the properties of a calendar can have parameters, other ones are unknown
const calendarWithParameters: ical.VCalendar = {
  type: 'VCALENDAR',
  version: '2.0',
  method: {params: {'X-NOTE': 1}, val: 'PUBLISH'},
  'WR-CALNAME': {params: {LANGUAGE: 'de'}, val: 'Kalender'},
  'refresh-interval': {params: {VALUE: 'DURATION'}, val: 'PT1H'},
};
const otherCalendarProperty: unknown = calendarWithParameters['ORIGINAL-URL'];
// @ts-expect-error the calendar name can be {params, val}
const plainCalendarName: string | undefined = calendarWithParameters['WR-CALNAME'];
// @ts-expect-error method must be a Method
const invalidCalendarMethod: ical.VCalendar = {type: 'VCALENDAR', method: 'MAYBE'};

function assertComponentRequiredFields(component: ical.CalendarComponent) {
  switch (component.type) {
    case 'VEVENT': {
      // Required fields must be accessible without null checks
      const eventId: string = component.uid;
      const eventTimestamp: Date = component.dtstamp;
      const eventStartTime: Date = component.start;
      break;
    }

    case 'VTODO': {
      // Required fields must be accessible without null checks
      const todoId: string = component.uid;
      const todoTimestamp: Date = component.dtstamp;
      break;
    }

    case 'VJOURNAL': {
      // Required fields must be accessible without null checks
      const journalId: string = component.uid;
      const journalTimestamp: Date = component.dtstamp;
      break;
    }

    case 'VCALENDAR':
    case 'VTIMEZONE':
    case 'VFREEBUSY': {
      // These component types don't have our required field constraints
      break;
    }
  }
}

// Test: Type guards work correctly
for (const component of Object.values(calendarData)) {
  if (component && typeof component === 'object' && 'type' in component) {
    assertComponentRequiredFields(component);
  }
}

// Test: recurrence overrides retain component fields without nesting recurrences
const movedEvent = Object.values(validEvent.recurrences ?? {})[0];
const movedStart: Date | undefined = movedEvent?.start;
const movedLocation: ical.ParameterValue | undefined = movedEvent?.location;
const movedDue: ical.DateWithTimeZone | undefined = validTodo.recurrences?.['2024-07-15']?.due;
const movedStatus: ical.ParameterValue<ical.VJournalStatus> | undefined = validJournal.recurrences?.['2024-07-15']?.status;
// @ts-expect-error an override does not have its own typed recurrence map
const nestedRecurrences: typeof validEvent.recurrences = movedEvent?.recurrences;

// Test: attendee parameters that are not plain numbers or TRUE/FALSE stay strings
const numberOfGuests: ical.Attendee = {val: 'mailto:a@example.com', params: {'X-NUM-GUESTS': 2, RSVP: true}};
const textOfGuests: ical.Attendee = {val: 'mailto:a@example.com', params: {'X-NUM-GUESTS': '02', RSVP: '', PARTSTAT: ''}};

// ============================================================================
// Properties that can carry parameters (#620)
// ============================================================================

// Test: these properties accept the plain value and {params, val}
const eventWithParameters: ical.VEvent = {
  ...validEvent,
  url: {params: {VALUE: 'URI'}, val: 'https://example.com/meeting'},
  status: {params: {'X-REASON': 'moved'}, val: 'CONFIRMED'},
  transparency: {params: {'X-NOTE': 1}, val: 'OPAQUE'},
  class: {params: {'X-NOTE': 1}, val: 'PRIVATE'},
};
const todoWithParameters: ical.VTodo = {...validTodo, status: {params: {'X-NOTE': 1}, val: 'NEEDS-ACTION'}};
const alarmWithParameters: ical.VAlarm = {
  type: 'VALARM',
  action: 'EMAIL',
  trigger: '-PT15M',
  summary: {params: {LANGUAGE: 'en-US'}, val: 'Reminder'},
  description: {params: {LANGUAGE: 'en-US'}, val: 'Starts soon'},
};

// Test: the value type of a ParameterValue is kept
// @ts-expect-error status must be a VEventStatus
const invalidStatus: ical.VEvent = {...validEvent, status: {params: {}, val: 'MAYBE'}};

// Test: the value narrows to a string on both sides
function urlOf(event: ical.VEvent): string | undefined {
  return typeof event.url === 'object' ? event.url.val : event.url;
}

// Test: a plain string no longer covers url or status
// @ts-expect-error url can be {params, val}
const plainUrl: string | undefined = validEvent.url;

// Test: parameter values can be numbers and booleans
const summaryWithNumbers: ical.ParameterValue = {params: {'X-COUNT': 1, 'X-FLAG': true, 'X-ID': '007'}, val: 'Planning'};
const parameterPrimitive: ical.ParameterPrimitive = 1;

// Test: an organizer's extra parameters can be numbers and booleans, like an attendee's
const organizerWithNumbers: ical.Organizer = {params: {CN: 'Jane', 'X-NUM': 1, 'X-FLAG': true}, val: 'mailto:jane@example.com'};

// Test: a journal entry can have more than one description
const journalWithDescriptions: ical.VJournal = {...validJournal, description: ['First line', {params: {LANGUAGE: 'en'}, val: 'Second'}]};

// Test: a trigger, action and repeat count can have parameters, and an alarm more than one attendee
const alarmWithRelatedTrigger: ical.VAlarm = {
  type: 'VALARM',
  action: {params: {'X-NOTE': 1}, val: 'EMAIL'},
  trigger: {params: {RELATED: 'END'}, val: '-PT5M'},
  repeat: '2',
  attendee: ['mailto:a@example.com', {params: {CN: 'B'}, val: 'mailto:b@example.com'}],
};
// @ts-expect-error trigger can be {params, val}
const plainTrigger: string = alarmWithRelatedTrigger.trigger;
// @ts-expect-error action must be one of the known actions
const invalidAction: ical.VAlarm = {...alarmWithRelatedTrigger, action: 'BEEP'};

// Test: priority, completion and repeat are the strings written in the file, not numbers
const todoWithStrings: ical.VTodo = {...validTodo, priority: '1', completion: {params: {'X-NOTE': 1}, val: '40'}};
// @ts-expect-error priority is not a number
const numericPriority: ical.VTodo = {...validTodo, priority: 1};
// @ts-expect-error repeat is not a number
const numericRepeat: ical.VAlarm = {...alarmWithRelatedTrigger, repeat: 2};

// Test: the URLs of a VFREEBUSY and a VTIMEZONE can have parameters
declare const freebusy: ical.VFreebusy;
declare const timezone: ical.VTimeZone;
const freebusyUrl: ical.ParameterValue | undefined = freebusy.url;
const timezoneUrl: ical.ParameterValue | undefined = timezone.tzurl;
// @ts-expect-error url can be {params, val}
const plainFreebusyUrl: string | undefined = freebusy.url;

// If this file compiles, all type constraints are correct.
