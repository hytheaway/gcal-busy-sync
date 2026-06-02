/**
 * This is useful for sharing a single calendar with friends, family, or clients when you personally use many calendars.
 *
 * This is a Google Apps script, which is to be used with Google Calendar. For more information about Google Apps scripts: https://developers.google.com/apps-script
 * Scripts live inside of projects, found at: https://script.google.com/home/
 * 
 * This script does the following:
 * - Checks events in each of the source calendars (populated in sourceCalendarIds) and mirrors them into destinationCalendarId.
 * - Checks to see if events have been changed, and if so, mirrors the change (kinda jank, but it works).
 * - Optionally anonymizes events with various parameters (default = true)
 * - If an event has already been created, skip it and go to the next one (prevents overloading the API).
 * - If two events start at the same time and have the same name, only create one mirrored event for it.
 * - User-configurable lookBackDays, searchHorizonDays (how many days to look ahead), number of events to create, update, or delete per run (also prevents overloading the API).
 * - Debug-ish function called "previewSyncSummary" which gives an overview of what will happen if you run the main part of the script (syncBusyCalendar)
 *
 * To set up:
 * 1. Create an Apps Script project in https://script.google.com/home and name it something you'll remember (like Sync Calendars)
 * 2. Copy/paste or upload this .gs file into that project
 * 3. Add your source calendars (subscriptions, for example) to sourceCalendarIds and your destination calendar (like your main calendar) to destinationCalendarId
 * 4. Create a new trigger that runs syncBusyCalendar under the conditions you'd like (I recommend: deploy from HEAD, time-driven event source, on an hour timer, every hour, and notify immediately or daily for the first few days you try this)
 *
 * Notes/Warnings:
 * - Trying to create too many events in one run _will_ result in a failure. Over time, this script propagates more and more unique events, farther and farther into the future to overcome this, but it still takes time.
 * - When an event is changed, it _should_ be reflected in the mirror calendar, but it's a finicky process and may result in duplicated events.
 * - Recurring events are recreated/mirrored as individual events, so they're treated a little bit differently.
 * - There's no handling for declined events. Un-accepted invitations are treated as accepted invitations. 
 * - All-day events are not properly mirrored.
 */

// Calendar IDs can be found in Settings -> [select your calendar] -> Integrate calendar -> Calendar ID
const CONFIG = {
  sourceCalendarIds: [
    // 'primary',
    // 'your_name@gmail.com',
    // 'abcdef123456@group.calendar.google.com',
  ],

  destinationCalendarId: '',

  // You can fiddle with these, but too many events created in a single run _will_ result in a failure, and you will need to wait ~30min to try again.
  lookBackDays: 30,
  searchHorizonDays: 730,
  maxEventsToCreatePerRun: 100,
  maxUpdatesPerRun: 200,
  maxDeletesPerRun: 200,

  anonymize: true,
  anonymizedTitle: 'Busy',
  copyDescription: false,
  copyLocation: false,
  copyGuests: false,
  copyReminders: false,
  copyColor: false,

  includeAllDayEvents: true,
  includeTransparentEvents: false,

  skipIfTitleMatches: [
    // /^Free$/i,
  ],

  syncTagKey: 'merged_by_script',
  syncTagValue: 'busy-calendar-sync-v4',
};

function syncBusyCalendar() {
  validateConfig_();

  const destination = CalendarApp.getCalendarById(CONFIG.destinationCalendarId);
  if (!destination) {
    throw new Error('Destination calendar not found: ' + CONFIG.destinationCalendarId);
  }

  const now = new Date();
  const managedStart = now;
  const managedEnd = endOfDay_(addDays_(now, CONFIG.searchHorizonDays));
  const destinationWindowStart = startOfDay_(addDays_(now, -CONFIG.lookBackDays));
  const destinationWindowEnd = managedEnd;

  const sourceState = collectSourceState_(managedStart, managedEnd, CONFIG.maxEventsToCreatePerRun);
  const managedSourceUidSet = new Set(sourceState.orderedUids);
  const destinationState = collectDestinationState_(destination, destinationWindowStart, destinationWindowEnd);

  const stats = {
    sourceUniqueManaged: sourceState.orderedUids.length,
    destinationMirroredInWindow: destinationState.byUid.size,
    created: 0,
    updated: 0,
    deleted: 0,
    skippedCreateExisting: 0,
    duplicateDestinationTagged: destinationState.duplicateCount,
  };

  for (const uid of destinationState.orderedUids) {
    if (stats.deleted >= CONFIG.maxDeletesPerRun) break;
    if (!managedSourceUidSet.has(uid)) continue;
    if (!sourceState.byUid.has(uid)) {
      const event = destinationState.byUid.get(uid);
      event.deleteEvent();
      stats.deleted++;
    }
  }

  for (const uid of sourceState.orderedUids) {
    if (stats.updated >= CONFIG.maxUpdatesPerRun) break;
    if (!destinationState.byUid.has(uid)) continue;

    const sourceRecord = sourceState.byUid.get(uid);
    const destEvent = destinationState.byUid.get(uid);
    const desired = buildDesiredMirrorState_(sourceRecord.event);
    const currentHash = destEvent.getTag('source_hash') || '';

    if (currentHash !== desired.hash) {
      updateMirroredEvent_(destEvent, desired);
      stats.updated++;
    }
  }

  for (const uid of sourceState.orderedUids) {
    if (stats.created >= CONFIG.maxEventsToCreatePerRun) break;
    if (destinationState.byUid.has(uid)) {
      stats.skippedCreateExisting++;
      continue;
    }

    const sourceRecord = sourceState.byUid.get(uid);
    const created = createMirroredEvent_(destination, sourceRecord.event, uid);
    destinationState.byUid.set(uid, created);
    stats.created++;
  }

  Logger.log(JSON.stringify(stats, null, 2));
}

function previewSyncSummary() {
  validateConfig_();

  const destination = CalendarApp.getCalendarById(CONFIG.destinationCalendarId);
  if (!destination) {
    throw new Error('Destination calendar not found: ' + CONFIG.destinationCalendarId);
  }

  const now = new Date();
  const managedStart = now;
  const managedEnd = endOfDay_(addDays_(now, CONFIG.searchHorizonDays));
  const destinationWindowStart = startOfDay_(addDays_(now, -CONFIG.lookBackDays));
  const destinationWindowEnd = managedEnd;

  const sourceState = collectSourceState_(managedStart, managedEnd, CONFIG.maxEventsToCreatePerRun);
  const managedSourceUidSet = new Set(sourceState.orderedUids);
  const destinationState = collectDestinationState_(destination, destinationWindowStart, destinationWindowEnd);

  const creates = [];
  const updates = [];
  const deletes = [];

  for (const uid of destinationState.orderedUids) {
    if (!managedSourceUidSet.has(uid)) continue;
    if (!sourceState.byUid.has(uid)) {
      deletes.push(uid);
    }
  }

  for (const uid of sourceState.orderedUids) {
    const sourceRecord = sourceState.byUid.get(uid);
    const desired = buildDesiredMirrorState_(sourceRecord.event);
    const destEvent = destinationState.byUid.get(uid);

    if (!destEvent) {
      creates.push({ uid, title: desired.title, start: desired.start, end: desired.end });
    } else {
      const currentHash = destEvent.getTag('source_hash') || '';
      if (currentHash !== desired.hash) {
        updates.push({ uid, title: desired.title, start: desired.start, end: desired.end });
      }
    }
  }

  Logger.log(JSON.stringify({
    sourceUniqueManaged: sourceState.orderedUids.length,
    destinationMirroredInWindow: destinationState.byUid.size,
    creates,
    updates,
    deletes,
  }, null, 2));
}

function collectSourceState_(fromTime, windowEnd, limit) {
  const uniqueBySemantic = new Map();

  for (const sourceId of CONFIG.sourceCalendarIds) {
    const source = CalendarApp.getCalendarById(sourceId);
    if (!source) {
      Logger.log('Source calendar not found: %s', sourceId);
      continue;
    }

    const events = source.getEvents(fromTime, windowEnd);
    for (const event of events) {
      if (!shouldIncludeEvent_(event)) continue;

      const semanticKey = semanticDedupKey_(event);
      if (uniqueBySemantic.has(semanticKey)) continue;

      const uid = sourceUid_(sourceId, event);
      uniqueBySemantic.set(semanticKey, {
        uid,
        sourceId,
        sourceName: source.getName(),
        event,
        sortStart: event.isAllDayEvent() ? event.getAllDayStartDate() : event.getStartTime(),
      });
    }
  }

  const ordered = Array.from(uniqueBySemantic.values()).sort((a, b) => a.sortStart - b.sortStart);
  const limited = ordered.slice(0, limit);

  const byUid = new Map();
  const orderedUids = [];
  for (const item of limited) {
    byUid.set(item.uid, item);
    orderedUids.push(item.uid);
  }

  return { byUid, orderedUids };
}

function collectDestinationState_(calendar, start, end) {
  const byUid = new Map();
  const ordered = [];
  let duplicateCount = 0;

  const events = calendar.getEvents(start, end);
  for (const event of events) {
    if (event.getTag(CONFIG.syncTagKey) !== CONFIG.syncTagValue) continue;

    const uid = event.getTag('source_uid');
    if (!uid) continue;

    if (byUid.has(uid)) {
      duplicateCount++;
      continue;
    }

    byUid.set(uid, event);
    ordered.push({
      uid,
      sortStart: event.isAllDayEvent() ? event.getAllDayStartDate() : event.getStartTime(),
    });
  }

  ordered.sort((a, b) => a.sortStart - b.sortStart);
  return {
    byUid,
    orderedUids: ordered.map(x => x.uid),
    duplicateCount,
  };
}

function createMirroredEvent_(destinationCalendar, sourceEvent, uid) {
  const desired = buildDesiredMirrorState_(sourceEvent);
  const options = buildOptions_(sourceEvent, desired);

  let newEvent;
  if (desired.allDay) {
    newEvent = destinationCalendar.createAllDayEvent(desired.title, desired.start, desired.end, options);
  } else {
    newEvent = destinationCalendar.createEvent(desired.title, desired.start, desired.end, options);
  }

  finalizeMirroredEvent_(newEvent, sourceEvent, uid, desired.hash);
  return newEvent;
}

function updateMirroredEvent_(destEvent, desired) {
  if (desired.allDay) {
    destEvent.setAllDayDates(desired.start, desired.end);
  } else {
    destEvent.setTime(desired.start, desired.end);
  }

  destEvent.setTitle(desired.title);
  destEvent.setDescription(desired.description || '');
  destEvent.setLocation(desired.location || '');
  destEvent.setTag('source_hash', desired.hash);
}

function finalizeMirroredEvent_(newEvent, sourceEvent, uid, hash) {
  if (CONFIG.copyColor && sourceEvent.getColor) {
    try { newEvent.setColor(sourceEvent.getColor()); } catch (e) {}
  }

  if (CONFIG.copyReminders) {
    try {
      newEvent.removeAllReminders();
      const emailMinutes = sourceEvent.getEmailReminders();
      const popupMinutes = sourceEvent.getPopupReminders();
      emailMinutes.forEach(m => newEvent.addEmailReminder(m));
      popupMinutes.forEach(m => newEvent.addPopupReminder(m));
    } catch (e) {}
  }

  newEvent.setTag(CONFIG.syncTagKey, CONFIG.syncTagValue);
  newEvent.setTag('source_uid', uid);
  newEvent.setTag('source_event_id', safeEventId_(sourceEvent));
  newEvent.setTag('source_hash', hash);
}

function buildDesiredMirrorState_(sourceEvent) {
  const title = CONFIG.anonymize ? CONFIG.anonymizedTitle : sourceEvent.getTitle();
  const allDay = sourceEvent.isAllDayEvent();
  const start = allDay ? sourceEvent.getAllDayStartDate() : sourceEvent.getStartTime();
  const end = allDay ? sourceEvent.getAllDayEndDate() : sourceEvent.getEndTime();
  const description = CONFIG.copyDescription ? (sourceEvent.getDescription() || '') : '';
  const location = CONFIG.copyLocation ? (sourceEvent.getLocation() || '') : '';

  const normalized = {
    title: title || '',
    allDay,
    start: start.toISOString(),
    end: end.toISOString(),
    description,
    location,
  };

  return {
    title: normalized.title,
    allDay,
    start,
    end,
    description,
    location,
    hash: Utilities.base64EncodeWebSafe(JSON.stringify(normalized)),
  };
}

function buildOptions_(sourceEvent, desired) {
  const options = {};
  if (desired.description) options.description = desired.description;
  if (desired.location) options.location = desired.location;
  
  if (CONFIG.copyGuests) {
    try {
      const guests = sourceEvent.getGuestList().map(g => g.getEmail()).filter(Boolean);
      if (guests.length) options.guests = guests.join(',');
    } catch (e) {}
  }

  return options;
}

function shouldIncludeEvent_(event) {
  if (!CONFIG.includeAllDayEvents && event.isAllDayEvent()) return false;

  if (!CONFIG.includeTransparentEvents) {
    try {
      if (event.getTransparency && String(event.getTransparency()).toLowerCase() === 'transparent') {
        return false;
      }
    } catch (e) {}
  }

  const title = event.getTitle() || '';
  for (const pattern of CONFIG.skipIfTitleMatches) {
    if (pattern.test(title)) return false;
  }

  return true;
}

function semanticDedupKey_(event) {
  const title = (event.getTitle() || '').trim().toLowerCase();
  const start = event.isAllDayEvent() ? event.getAllDayStartDate().toISOString() : event.getStartTime().toISOString();
  const end = event.isAllDayEvent() ? event.getAllDayEndDate().toISOString() : event.getEndTime().toISOString();
  return [title, start, end].join('||');
}

function sourceUid_(sourceId, event) {
  const eventId = safeEventId_(event);
  if (eventId && eventId !== 'unknown') {
    return sourceId + '||' + eventId;
  }

  return sourceId + '||fallback||' + semanticDedupKey_(event);
}

function safeEventId_(event) {
  try {
    return event.getId();
  } catch (e) {
    return 'unknown';
  }
}

function validateConfig_() {
  if (!Array.isArray(CONFIG.sourceCalendarIds) || CONFIG.sourceCalendarIds.length === 0) {
    throw new Error('CONFIG.sourceCalendarIds must contain at least one calendar ID.');
  }
  if (!CONFIG.destinationCalendarId) {
    throw new Error('CONFIG.destinationCalendarId must be set.');
  }
  if (!CONFIG.maxEventsToCreatePerRun || CONFIG.maxEventsToCreatePerRun < 1) {
    throw new Error('CONFIG.maxEventsToCreatePerRun must be >= 1.');
  }
}

function addDays_(date, days) {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

function startOfDay_(date) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  return d;
}

function endOfDay_(date) {
  const d = new Date(date);
  d.setHours(23, 59, 59, 999);
  return d;
}