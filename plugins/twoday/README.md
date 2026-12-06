# TwoDay (plugin)

Space-scoped local calendars and events — the plugin port of `apps/twoday` (kept for reference only; no
data migration: the plugin starts from a clean `plugin_twoday` schema).

- Timed events with offset-aware input normalized to UTC; all-day events with date-only start and
  exclusive end.
- Bounded overlapping-event queries (`events.list`, from/to UTC date boundaries, at most 366 days,
  limit/offset pagination).
- React agenda by month, calendar creation, event editor, deletion confirmation — the apps/twoday webapp
  running as a `ConsolePluginView` in the TwoDB Console (route `/twoday`).

## Not implemented (parity with the legacy app)

Provider connections/sync, recurrence, invitations/RSVP, reminders, free/busy, trash, calendar
editing/deletion, ICS import/export, contact integration. Event deletion is permanent. The agenda displays
up to 500 events per month and uses browser-local time; the API range boundaries are UTC dates.

## Verify

```sh
pnpm --filter @twodb/plugin-twoday lint && pnpm --filter @twodb/plugin-twoday build && pnpm --filter @twodb/plugin-twoday test
TWODB_INTEGRATION=true pnpm --filter @twodb/twodb-console exec tsx --test test/twoday-plugin.test.ts
```
