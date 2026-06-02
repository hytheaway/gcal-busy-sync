# gcal-busy-sync
Google Apps script that mirrors multiple source calendars to a single destination calendar.

_A (probably) working demo can be found by searching garrett@garrettreanor.com in the left-hand search bar of the Google Calendar webpage._

"Merging" multiple calendars into one is a messy and cumbersome process, and automation services like [OneCal](https://www.onecal.io/pricing), [CalendarBridge](https://calendarbridge.com/pricing-individual/), [SyncThemCalendars](https://syncthemcalendars.com/#pricing), and [SyncGene](https://www.syncgene.com/pricing) are needlessly expensive with frustrating limitations (limiting the number of calendars to sync, locking you into their app/service, etc.).

**gcal-busy-sync** is a quick Google Apps script that unidirectionally mirrors multiple source calendars into one destination calendar, all through Google Calendar. Easily create a unified calendar to share with friends, family, or clients when you personally use multiple calendars. Set it, forget it, and don't pay a dime for trying to keep your life in check.

## Features
- Automatically mirror created, updated, or deleted events into one sharable calendar
- Works with user-created calendars _and_ subscribed calendars
- User-configurable levels of anonymity
- Duplicate source event handling
- Runs entirely within Google Workspace

## Setup
1. Create an Apps Script project in https://script.google.com/home and name it something you'll remember (like Sync Calendars)
2. Copy/paste or upload calendar_sync.gs into that project
3. Add your source calendars (subscriptions, for example) to sourceCalendarIds and your destination calendar (like your main calendar) to destinationCalendarId
4. Create a new trigger that runs syncBusyCalendar under the conditions you'd like (I recommend: deploy from HEAD, time-driven event source, on an hour timer, every hour, and notify immediately or daily for the first few days you try this)

## Known issues
- Trying to create too many events in one run _will_ result in a failure. This is a limitation of the API. Over time, this script propagates more and more unique events, farther and farther into the future to overcome this, but it still takes time.
- When an event is changed, it _should_ be reflected in the mirror calendar, but it's a finicky process and may result in duplicated events.
- Recurring events are recreated/mirrored as individual events, so they may be treated by GCal a little differently.
- There's no handling for declined events. Un-accepted invitations are treated as accepted invitations. 
- All-day events are not properly mirrored.
