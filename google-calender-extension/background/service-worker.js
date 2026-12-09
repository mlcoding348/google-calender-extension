/**
 * google-calender-extension — MV3 Background Service Worker
 *
 * Responsibilities:
 * - OAuth2 token acquisition & silent refresh via chrome.identity
 * - Google Calendar API polling (calendarList.list & events.list)
 * - Persistent desktop notifications (requireInteraction: true) per event reminder offsets
 * - Dedicated focused popup window launched 1 minute (60s) before timed events
 * - Master ON/OFF state enforcement, snooze/dismiss handling, and live action badge countdown
 */

const STORAGE_KEYS = {
  MASTER_ENABLED: 'masterEnabled',
  AUTH_STATE: 'authState',
  CALENDARS: 'calendars',
  ENABLED_CALENDAR_IDS: 'enabledCalendarIds',
  EVENTS: 'events',
  FIRED_TRIGGERS: 'firedTriggers',
  ACTIVE_REMINDERS: 'activeReminders',
  LAST_SYNC_AT: 'lastSyncAt',
  LAST_SYNC_ERROR: 'lastSyncError',
};

const ALARM_SYNC = 'gcal-periodic-sync';
const ALARM_BADGE = 'gcal-badge-tick';
const ALARM_EVENT_PREFIX = 'gcal-evt::';
const ALARM_SNOOZE_PREFIX = 'gcal-snooze::';
const NOTIF_PREFIX = 'gcal-notif::';

const SYNC_PERIOD_MINUTES = 5;
const SCHEDULE_HORIZON_MS = 48 * 60 * 60 * 1000;
const REMINDER_GRACE_MS = 90 * 1000;
const T_MINUS_ONE_MS = 60 * 1000;
const DEFAULT_SNOOZE_MINUTES = 5;
const FIRED_RETENTION_MS = 48 * 60 * 60 * 1000;

let activeSyncPromise = null;

class AuthError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AuthError';
  }
}

/* -------------------------------------------------------------------------- */
/* Chrome API Promise Wrappers                                                */
/* -------------------------------------------------------------------------- */

function getStorage(keys) {
  return new Promise((resolve) => {
    chrome.storage.local.get(keys, (items) => {
      resolve(items || {});
    });
  });
}

function setStorage(values) {
  return new Promise((resolve) => {
    chrome.storage.local.set(values, () => resolve());
  });
}

function getAuthToken(interactive) {
  return new Promise((resolve, reject) => {
    chrome.identity.getAuthToken({ interactive: Boolean(interactive) }, (token) => {
      if (chrome.runtime.lastError || !token) {
        const msg = chrome.runtime.lastError
          ? chrome.runtime.lastError.message
          : 'No OAuth token returned.';
        reject(new AuthError(msg));
        return;
      }
      resolve(token);
    });
  });
}

function removeCachedAuthToken(token) {
  return new Promise((resolve) => {
    if (!token) {
      resolve();
      return;
    }
    chrome.identity.removeCachedAuthToken({ token }, () => resolve());
  });
}

function getAllAlarms() {
  return new Promise((resolve) => {
    chrome.alarms.getAll((alarms) => resolve(alarms || []));
  });
}

function clearAlarm(name) {
  return new Promise((resolve) => {
    chrome.alarms.clear(name, () => resolve());
  });
}

function getAllNotifications() {
  return new Promise((resolve) => {
    chrome.notifications.getAll((notifs) => resolve(notifs || {}));
  });
}

function clearNotification(notifId) {
  return new Promise((resolve) => {
    chrome.notifications.clear(notifId, () => resolve());
  });
}

function createNotification(notifId, options) {
  return new Promise((resolve, reject) => {
    chrome.notifications.create(notifId, options, (createdId) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(createdId);
    });
  });
}

/* -------------------------------------------------------------------------- */
/* Date, Timezone & Formatting Utilities                                      */
/* -------------------------------------------------------------------------- */

function parseLocalDateStart(dateStr) {
  const parts = String(dateStr).split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) {
    return Date.now();
  }
  const [y, m, d] = parts;
  return new Date(y, m - 1, d, 0, 0, 0, 0).getTime();
}

function formatTimeRange(event) {
  if (event.isAllDay) {
    const startDate = new Date(event.startMs);
    return `All day • ${startDate.toLocaleDateString([], {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
    })}`;
  }
  const start = new Date(event.startMs);
  const end = new Date(event.endMs);
  const timeOpts = { hour: 'numeric', minute: '2-digit' };
  const startStr = start.toLocaleTimeString([], timeOpts);
  const endStr = end.toLocaleTimeString([], timeOpts);
  const today = new Date();
  const isSameDay =
    start.getFullYear() === today.getFullYear() &&
    start.getMonth() === today.getMonth() &&
    start.getDate() === today.getDate();

  if (isSameDay) {
    return `${startStr} – ${endStr}`;
  }
  const dayStr = start.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
  return `${dayStr}, ${startStr} – ${endStr}`;
}

function formatReminderOffset(minutes) {
  if (minutes <= 0) return 'Starting now';
  if (minutes === 1) return 'In 1 minute';
  if (minutes < 60) return `In ${minutes} minutes`;
  const hours = Math.floor(minutes / 60);
  const remMins = minutes % 60;
  if (remMins === 0) {
    return hours === 1 ? 'In 1 hour' : `In ${hours} hours`;
  }
  return `In ${hours}h ${remMins}m`;
}

function formatCountdownHuman(diffMs) {
  if (diffMs <= 0) return 'now';
  const totalMinutes = Math.ceil(diffMs / 60000);
  if (totalMinutes < 60) {
    return `${totalMinutes}m`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  if (hours < 24) {
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  }
  const days = Math.floor(hours / 24);
  return `${days}d`;
}

function formatBadgeCountdown(diffMs) {
  if (!Number.isFinite(diffMs) || diffMs <= 0) {
    return '';
  }
  const totalMinutes = Math.ceil(diffMs / 60000);
  if (totalMinutes <= 0) {
    return '';
  }
  if (totalMinutes >= 60) {
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    return `${hours}h${String(minutes).padStart(2, '0')}`;
  }
  return `${totalMinutes}m`;
}

/* -------------------------------------------------------------------------- */
/* Google Calendar API Client                                                 */
/* -------------------------------------------------------------------------- */

async function calendarApiFetch(url, interactive = false) {
  let token = await getAuthToken(interactive);
  let response = await fetch(url, {
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });

  if (response.status === 401) {
    await removeCachedAuthToken(token);
    token = await getAuthToken(false);
    response = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
    });
  }

  if (response.status === 401 || response.status === 403) {
    const errText = await response.text().catch(() => '');
    if (response.status === 401) {
      await removeCachedAuthToken(token);
      throw new AuthError('Google session expired or unauthorized. Please reconnect.');
    }
    throw new Error(`Calendar API permission error (${response.status}): ${errText || 'Forbidden'}`);
  }

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`Google Calendar API error (${response.status}): ${errText || response.statusText}`);
  }

  return response.json();
}

async function fetchAllCalendars() {
  const calendars = [];
  let pageToken = '';

  do {
    const params = new URLSearchParams({
      minAccessRole: 'reader',
      showHidden: 'false',
      maxResults: '250',
    });
    if (pageToken) {
      params.set('pageToken', pageToken);
    }
    const url = `https://www.googleapis.com/calendar/v3/users/me/calendarList?${params.toString()}`;
    const data = await calendarApiFetch(url, false);

    if (Array.isArray(data.items)) {
      for (const cal of data.items) {
        calendars.push({
          id: cal.id,
          summary: cal.summaryOverride || cal.summary || cal.id,
          backgroundColor: cal.backgroundColor || '#2563EB',
          foregroundColor: cal.foregroundColor || '#FFFFFF',
          primary: Boolean(cal.primary),
          selected: cal.selected !== false,
          accessRole: cal.accessRole || 'reader',
          defaultReminders: Array.isArray(cal.defaultReminders) ? cal.defaultReminders : [],
        });
      }
    }
    pageToken = data.nextPageToken || '';
  } while (pageToken);

  calendars.sort((a, b) => {
    if (a.primary !== b.primary) return a.primary ? -1 : 1;
    return a.summary.localeCompare(b.summary);
  });

  return calendars;
}

async function fetchEventsForCalendar(calendar, timeMinIso, timeMaxIso) {
  const events = [];
  let pageToken = '';

  do {
    const params = new URLSearchParams({
      singleEvents: 'true',
      orderBy: 'startTime',
      timeMin: timeMinIso,
      timeMax: timeMaxIso,
      maxResults: '250',
    });
    if (pageToken) {
      params.set('pageToken', pageToken);
    }

    const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(
      calendar.id
    )}/events?${params.toString()}`;
    const data = await calendarApiFetch(url, false);

    if (Array.isArray(data.items)) {
      for (const item of data.items) {
        if (!item || item.status === 'cancelled') continue;

        const isAllDay = Boolean(item.start && item.start.date && !item.start.dateTime);
        const startIso = isAllDay ? item.start.date : item.start && item.start.dateTime;
        const endIso = isAllDay
          ? (item.end && item.end.date) || startIso
          : (item.end && item.end.dateTime) || startIso;

        if (!startIso) continue;

        const startMs = isAllDay ? parseLocalDateStart(startIso) : Date.parse(startIso);
        const endMs = isAllDay ? parseLocalDateStart(endIso) : Date.parse(endIso);
        if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) continue;

        const rawReminders =
          item.reminders && item.reminders.useDefault === false
            ? item.reminders.overrides || []
            : calendar.defaultReminders || [];

        const popupMinutes = [
          ...new Set(
            rawReminders
              .filter((r) => r && r.method === 'popup' && Number.isFinite(Number(r.minutes)) && Number(r.minutes) >= 0)
              .map((r) => Math.round(Number(r.minutes)))
          ),
        ].sort((a, b) => b - a);

        const uid = `${calendar.id}::${item.id}::${startMs}`;

        events.push({
          id: item.id,
          uid,
          calendarId: calendar.id,
          calendarSummary: calendar.summary,
          calendarColor: calendar.backgroundColor,
          title: (item.summary && item.summary.trim()) || '(No title)',
          location: typeof item.location === 'string' ? item.location.trim() : '',
          isAllDay,
          startIso,
          endIso,
          startMs,
          endMs,
          reminderMinutes: popupMinutes,
        });
      }
    }

    pageToken = data.nextPageToken || '';
  } while (pageToken);

  return events;
}

/* -------------------------------------------------------------------------- */
/* Sync, Alarm Scheduling & Master Switch Logic                               */
/* -------------------------------------------------------------------------- */

async function ensurePeriodicAlarms() {
  const alarms = await getAllAlarms();
  const names = new Set(alarms.map((a) => a.name));

  if (!names.has(ALARM_SYNC)) {
    chrome.alarms.create(ALARM_SYNC, { periodInMinutes: SYNC_PERIOD_MINUTES });
  }
  if (!names.has(ALARM_BADGE)) {
    chrome.alarms.create(ALARM_BADGE, { periodInMinutes: 1 });
  }
}

async function clearDynamicEventAlarms({ includeSnoozes = false } = {}) {
  const alarms = await getAllAlarms();
  const toClear = alarms.filter((a) => {
    if (a.name.startsWith(ALARM_EVENT_PREFIX)) return true;
    if (includeSnoozes && a.name.startsWith(ALARM_SNOOZE_PREFIX)) return true;
    return false;
  });
  await Promise.all(toClear.map((a) => clearAlarm(a.name)));
}

async function clearAllActiveNotifications() {
  const notifs = await getAllNotifications();
  const ids = Object.keys(notifs).filter((id) => id.startsWith(NOTIF_PREFIX));
  await Promise.all(ids.map((id) => clearNotification(id)));
}

async function pruneFiredTriggers(firedTriggers) {
  const now = Date.now();
  const pruned = {};
  for (const [key, ts] of Object.entries(firedTriggers || {})) {
    if (typeof ts === 'number' && now - ts < FIRED_RETENTION_MS) {
      pruned[key] = ts;
    }
  }
  return pruned;
}

async function rescheduleEventAlarms() {
  const data = await getStorage([
    STORAGE_KEYS.MASTER_ENABLED,
    STORAGE_KEYS.EVENTS,
    STORAGE_KEYS.ENABLED_CALENDAR_IDS,
    STORAGE_KEYS.FIRED_TRIGGERS,
  ]);

  const masterEnabled = data[STORAGE_KEYS.MASTER_ENABLED] !== false;
  await clearDynamicEventAlarms({ includeSnoozes: !masterEnabled });

  if (!masterEnabled) {
    await updateActionBadge();
    return;
  }

  const events = Array.isArray(data[STORAGE_KEYS.EVENTS]) ? data[STORAGE_KEYS.EVENTS] : [];
  const enabledMap = data[STORAGE_KEYS.ENABLED_CALENDAR_IDS] || {};
  const firedTriggers = await pruneFiredTriggers(data[STORAGE_KEYS.FIRED_TRIGGERS]);
  const now = Date.now();
  const horizonMs = now + SCHEDULE_HORIZON_MS;

  const immediateTriggers = [];
  let alarmCount = 0;
  const MAX_EVENT_ALARMS = 420;

  for (const event of events) {
    if (!enabledMap[event.calendarId]) continue;
    if (event.endMs <= now) continue;

    // 1. Schedule Google Calendar per-event reminder offsets (desktop notifications)
    const reminderMinutesList = Array.isArray(event.reminderMinutes) ? event.reminderMinutes : [];
    for (const mins of reminderMinutesList) {
      const triggerMs = event.startMs - mins * 60 * 1000;
      const fireKey = `${event.uid}::rem::${mins}::${event.startMs}`;

      if (firedTriggers[fireKey]) continue;

      if (triggerMs > now && triggerMs <= horizonMs && alarmCount < MAX_EVENT_ALARMS) {
        const alarmName = `${ALARM_EVENT_PREFIX}rem::${mins}::${encodeURIComponent(event.uid)}`;
        chrome.alarms.create(alarmName, { when: triggerMs });
        alarmCount += 1;
      } else if (triggerMs <= now && now - triggerMs <= REMINDER_GRACE_MS && event.startMs > now) {
        immediateTriggers.push({ kind: 'rem', minutes: mins, event, fireKey });
      }
    }

    // 2. Schedule mandatory 1-minute pre-start popup window for timed events
    if (!event.isAllDay) {
      const t1mTriggerMs = event.startMs - T_MINUS_ONE_MS;
      const t1mFireKey = `${event.uid}::t1m::${event.startMs}`;

      if (!firedTriggers[t1mFireKey]) {
        if (t1mTriggerMs > now && t1mTriggerMs <= horizonMs && alarmCount < MAX_EVENT_ALARMS) {
          const alarmName = `${ALARM_EVENT_PREFIX}t1m::${encodeURIComponent(event.uid)}`;
          chrome.alarms.create(alarmName, { when: t1mTriggerMs });
          alarmCount += 1;
        } else if (t1mTriggerMs <= now && event.startMs > now) {
          immediateTriggers.push({ kind: 't1m', minutes: 1, event, fireKey: t1mFireKey });
        }
      }
    }
  }

  await setStorage({ [STORAGE_KEYS.FIRED_TRIGGERS]: firedTriggers });

  for (const item of immediateTriggers) {
    if (item.kind === 'rem') {
      await triggerDesktopNotification(item.event, item.minutes, item.fireKey);
    } else if (item.kind === 't1m') {
      await triggerPreStartPopup(item.event, item.fireKey);
    }
  }

  await updateActionBadge();
}

async function syncAllCalendarsAndEvents({ interactive = false } = {}) {
  if (activeSyncPromise) {
    return activeSyncPromise;
  }

  activeSyncPromise = (async () => {
    try {
      // Check token availability before fetching
      await getAuthToken(interactive);

      const calendars = await fetchAllCalendars();
      const primaryCal = calendars.find((c) => c.primary) || calendars[0];
      const userEmail = primaryCal ? primaryCal.id : null;

      const stored = await getStorage([
        STORAGE_KEYS.ENABLED_CALENDAR_IDS,
        STORAGE_KEYS.EVENTS,
      ]);
      const prevEnabled = stored[STORAGE_KEYS.ENABLED_CALENDAR_IDS];
      const isFirstInit = !prevEnabled || Object.keys(prevEnabled).length === 0;

      const enabledCalendarIds = {};
      for (const cal of calendars) {
        if (isFirstInit) {
          enabledCalendarIds[cal.id] = cal.primary || cal.selected;
        } else if (Object.prototype.hasOwnProperty.call(prevEnabled, cal.id)) {
          enabledCalendarIds[cal.id] = Boolean(prevEnabled[cal.id]);
        } else {
          enabledCalendarIds[cal.id] = cal.primary;
        }
      }

      const now = new Date();
      const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
      const timeMinIso = new Date(startOfToday.getTime() - 60 * 60 * 1000).toISOString();
      const timeMaxIso = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();

      const activeCalendars = calendars.filter((c) => enabledCalendarIds[c.id]);
      const results = await Promise.allSettled(
        activeCalendars.map((cal) => fetchEventsForCalendar(cal, timeMinIso, timeMaxIso))
      );

      let mergedEvents = [];
      let partialError = null;

      results.forEach((res, idx) => {
        if (res.status === 'fulfilled') {
          mergedEvents = mergedEvents.concat(res.value);
        } else {
          const reason = res.reason;
          if (reason instanceof AuthError) {
            throw reason;
          }
          const calName = activeCalendars[idx] ? activeCalendars[idx].summary : 'calendar';
          partialError = `Failed to sync ${calName}: ${reason && reason.message ? reason.message : 'Unknown error'}`;
          // Preserve previously cached events for any calendar that transiently failed
          const prevEvents = Array.isArray(stored[STORAGE_KEYS.EVENTS]) ? stored[STORAGE_KEYS.EVENTS] : [];
          const calId = activeCalendars[idx] && activeCalendars[idx].id;
          if (calId) {
            mergedEvents = mergedEvents.concat(prevEvents.filter((ev) => ev.calendarId === calId));
          }
        }
      });

      mergedEvents.sort((a, b) => a.startMs - b.startMs);

      await setStorage({
        [STORAGE_KEYS.AUTH_STATE]: {
          signedIn: true,
          email: userEmail,
          lastAuthError: null,
        },
        [STORAGE_KEYS.CALENDARS]: calendars,
        [STORAGE_KEYS.ENABLED_CALENDAR_IDS]: enabledCalendarIds,
        [STORAGE_KEYS.EVENTS]: mergedEvents,
        [STORAGE_KEYS.LAST_SYNC_AT]: Date.now(),
        [STORAGE_KEYS.LAST_SYNC_ERROR]: partialError,
      });

      await rescheduleEventAlarms();
      return { ok: true, calendarsCount: calendars.length, eventsCount: mergedEvents.length, partialError };
    } catch (err) {
      if (err instanceof AuthError) {
        await setStorage({
          [STORAGE_KEYS.AUTH_STATE]: {
            signedIn: false,
            email: null,
            lastAuthError: err.message,
          },
          [STORAGE_KEYS.LAST_SYNC_ERROR]: err.message,
        });
        await clearDynamicEventAlarms({ includeSnoozes: true });
        await updateActionBadge();
        return { ok: false, authError: true, error: err.message };
      }

      const msg = err && err.message ? err.message : 'Sync failed.';
      await setStorage({
        [STORAGE_KEYS.LAST_SYNC_ERROR]: msg,
      });
      await rescheduleEventAlarms();
      return { ok: false, authError: false, error: msg };
    } finally {
      activeSyncPromise = null;
    }
  })();

  return activeSyncPromise;
}

/* -------------------------------------------------------------------------- */
/* Notification & 1-Minute Pre-Start Popup Triggers                           */
/* -------------------------------------------------------------------------- */

async function triggerDesktopNotification(event, reminderMinutes, fireKey, { isSnooze = false } = {}) {
  const data = await getStorage([
    STORAGE_KEYS.MASTER_ENABLED,
    STORAGE_KEYS.ENABLED_CALENDAR_IDS,
    STORAGE_KEYS.FIRED_TRIGGERS,
    STORAGE_KEYS.ACTIVE_REMINDERS,
  ]);

  if (data[STORAGE_KEYS.MASTER_ENABLED] === false) return;
  const enabledMap = data[STORAGE_KEYS.ENABLED_CALENDAR_IDS] || {};
  if (!enabledMap[event.calendarId]) return;

  const firedTriggers = data[STORAGE_KEYS.FIRED_TRIGGERS] || {};
  if (!isSnooze && firedTriggers[fireKey]) return;

  if (!isSnooze) {
    firedTriggers[fireKey] = Date.now();
  }

  const alertKey = isSnooze ? `snooze-rem-${Date.now()}-${Math.random().toString(36).slice(2, 7)}` : fireKey;
  const activeReminders = data[STORAGE_KEYS.ACTIVE_REMINDERS] || {};
  activeReminders[alertKey] = {
    alertKey,
    kind: 'rem',
    reminderMinutes,
    event,
    triggeredAt: Date.now(),
  };

  await setStorage({
    [STORAGE_KEYS.FIRED_TRIGGERS]: firedTriggers,
    [STORAGE_KEYS.ACTIVE_REMINDERS]: activeReminders,
  });

  const relativeLabel = isSnooze
    ? 'Snoozed reminder'
    : formatReminderOffset(reminderMinutes);
  const timeRangeLabel = formatTimeRange(event);
  const notifId = `${NOTIF_PREFIX}${alertKey}`;

  try {
    await createNotification(notifId, {
      type: 'basic',
      iconUrl: chrome.runtime.getURL('icons/icon128.png'),
      title: event.title,
      message: `${relativeLabel} • ${timeRangeLabel}`,
      contextMessage: event.calendarSummary,
      requireInteraction: true,
      priority: 2,
      buttons: [{ title: 'Snooze 5 min' }, { title: 'Dismiss' }],
    });
  } catch (err) {
    console.error('Failed to create notification:', err);
  }
}

async function triggerPreStartPopup(event, fireKey, { isSnooze = false } = {}) {
  const data = await getStorage([
    STORAGE_KEYS.MASTER_ENABLED,
    STORAGE_KEYS.ENABLED_CALENDAR_IDS,
    STORAGE_KEYS.FIRED_TRIGGERS,
    STORAGE_KEYS.ACTIVE_REMINDERS,
  ]);

  if (data[STORAGE_KEYS.MASTER_ENABLED] === false) return;
  const enabledMap = data[STORAGE_KEYS.ENABLED_CALENDAR_IDS] || {};
  if (!enabledMap[event.calendarId]) return;

  const firedTriggers = data[STORAGE_KEYS.FIRED_TRIGGERS] || {};
  if (!isSnooze && firedTriggers[fireKey]) return;

  if (!isSnooze) {
    firedTriggers[fireKey] = Date.now();
  }

  const alertKey = isSnooze ? `snooze-t1m-${Date.now()}-${Math.random().toString(36).slice(2, 7)}` : fireKey;
  const activeReminders = data[STORAGE_KEYS.ACTIVE_REMINDERS] || {};
  activeReminders[alertKey] = {
    alertKey,
    kind: 't1m',
    reminderMinutes: 1,
    event,
    triggeredAt: Date.now(),
    isSnooze,
  };

  await setStorage({
    [STORAGE_KEYS.FIRED_TRIGGERS]: firedTriggers,
    [STORAGE_KEYS.ACTIVE_REMINDERS]: activeReminders,
  });

  const reminderUrl = chrome.runtime.getURL(
    `reminder/reminder.html?alertKey=${encodeURIComponent(alertKey)}`
  );

  try {
    await chrome.windows.create({
      url: reminderUrl,
      type: 'popup',
      focused: true,
      width: 440,
      height: 360,
    });
  } catch (err) {
    console.error('Failed to launch T-1min popup window:', err);
  }
}

async function snoozeAlert(alertKey, snoozeMinutes = DEFAULT_SNOOZE_MINUTES) {
  const data = await getStorage([
    STORAGE_KEYS.MASTER_ENABLED,
    STORAGE_KEYS.ACTIVE_REMINDERS,
  ]);
  const activeReminders = data[STORAGE_KEYS.ACTIVE_REMINDERS] || {};
  const payload = activeReminders[alertKey];
  if (!payload || !payload.event) return { ok: false, error: 'Reminder payload not found.' };

  if (data[STORAGE_KEYS.MASTER_ENABLED] === false) {
    return { ok: false, error: 'Alerts are paused.' };
  }

  const kind = payload.kind === 't1m' ? 't1m' : 'rem';
  const snoozeKey = `snooze-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const snoozePayload = {
    ...payload,
    alertKey: snoozeKey,
    isSnooze: true,
    snoozedUntil: Date.now() + snoozeMinutes * 60 * 1000,
  };

  delete activeReminders[alertKey];
  activeReminders[snoozeKey] = snoozePayload;
  await setStorage({ [STORAGE_KEYS.ACTIVE_REMINDERS]: activeReminders });

  await clearNotification(`${NOTIF_PREFIX}${alertKey}`);

  const alarmName = `${ALARM_SNOOZE_PREFIX}${kind}::${encodeURIComponent(snoozeKey)}`;
  chrome.alarms.create(alarmName, { when: snoozePayload.snoozedUntil });

  return { ok: true, snoozedUntil: snoozePayload.snoozedUntil };
}

async function dismissAlert(alertKey) {
  const data = await getStorage([STORAGE_KEYS.ACTIVE_REMINDERS]);
  const activeReminders = data[STORAGE_KEYS.ACTIVE_REMINDERS] || {};
  if (activeReminders[alertKey]) {
    delete activeReminders[alertKey];
    await setStorage({ [STORAGE_KEYS.ACTIVE_REMINDERS]: activeReminders });
  }
  await clearNotification(`${NOTIF_PREFIX}${alertKey}`);
  return { ok: true };
}

/* -------------------------------------------------------------------------- */
/* Extension Action Badge Countdown                                           */
/* -------------------------------------------------------------------------- */

async function updateActionBadge() {
  const data = await getStorage([
    STORAGE_KEYS.MASTER_ENABLED,
    STORAGE_KEYS.AUTH_STATE,
    STORAGE_KEYS.EVENTS,
    STORAGE_KEYS.ENABLED_CALENDAR_IDS,
  ]);

  const masterEnabled = data[STORAGE_KEYS.MASTER_ENABLED] !== false;
  const authState = data[STORAGE_KEYS.AUTH_STATE] || { signedIn: false };

  if (!masterEnabled) {
    chrome.action.setBadgeText({ text: '' });
    chrome.action.setTitle({
      title: 'google-calender-extension — Paused (Global switch OFF)',
    });
    return;
  }

  if (!authState.signedIn) {
    chrome.action.setBadgeText({ text: '!' });
    chrome.action.setBadgeBackgroundColor({ color: '#D97706' });
    chrome.action.setTitle({
      title: 'google-calender-extension — Connect your Google account',
    });
    return;
  }

  const events = Array.isArray(data[STORAGE_KEYS.EVENTS]) ? data[STORAGE_KEYS.EVENTS] : [];
  const enabledMap = data[STORAGE_KEYS.ENABLED_CALENDAR_IDS] || {};
  const now = Date.now();

  const relevantTimed = events
    .filter((ev) => enabledMap[ev.calendarId] && !ev.isAllDay && ev.endMs > now)
    .sort((a, b) => a.startMs - b.startMs);

  const nextUpcoming = relevantTimed.find((ev) => ev.startMs > now) || null;
  const ongoing = relevantTimed.find((ev) => ev.startMs <= now && ev.endMs > now) || null;

  if (!nextUpcoming) {
    chrome.action.setBadgeText({ text: '' });
    if (ongoing) {
      const ongoingStartStr = new Date(ongoing.startMs).toLocaleTimeString([], {
        hour: 'numeric',
        minute: '2-digit',
      });
      chrome.action.setTitle({
        title: `google-calender-extension — In progress: ${ongoing.title} (started ${ongoingStartStr})`,
      });
    } else {
      chrome.action.setTitle({
        title: 'google-calender-extension — No upcoming events',
      });
    }
    return;
  }

  const diffMs = nextUpcoming.startMs - now;
  const badgeText = formatBadgeCountdown(diffMs);

  if (!badgeText) {
    chrome.action.setBadgeText({ text: '' });
    chrome.action.setTitle({
      title: 'google-calender-extension — No upcoming events',
    });
    return;
  }

  const badgeColor = diffMs < 5 * 60 * 1000 ? '#DC2626' : '#2563EB';
  chrome.action.setBadgeText({ text: badgeText });
  chrome.action.setBadgeBackgroundColor({ color: badgeColor });

  const startStr = new Date(nextUpcoming.startMs).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
  chrome.action.setTitle({
    title: `google-calender-extension — Next in ${formatCountdownHuman(diffMs)}: ${nextUpcoming.title} (${startStr})`,
  });
}

/* -------------------------------------------------------------------------- */
/* Lifecycle & Event Listeners                                                */
/* -------------------------------------------------------------------------- */

chrome.runtime.onInstalled.addListener(async () => {
  const data = await getStorage([STORAGE_KEYS.MASTER_ENABLED, STORAGE_KEYS.AUTH_STATE]);
  const updates = {};
  if (typeof data[STORAGE_KEYS.MASTER_ENABLED] !== 'boolean') {
    updates[STORAGE_KEYS.MASTER_ENABLED] = true;
  }
  if (!data[STORAGE_KEYS.AUTH_STATE]) {
    updates[STORAGE_KEYS.AUTH_STATE] = { signedIn: false, email: null, lastAuthError: null };
  }
  if (Object.keys(updates).length > 0) {
    await setStorage(updates);
  }
  await ensurePeriodicAlarms();
  await syncAllCalendarsAndEvents({ interactive: false });
});

chrome.runtime.onStartup.addListener(async () => {
  await ensurePeriodicAlarms();
  await syncAllCalendarsAndEvents({ interactive: false });
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (!alarm || !alarm.name) return;

  if (alarm.name === ALARM_SYNC) {
    await syncAllCalendarsAndEvents({ interactive: false });
    return;
  }

  if (alarm.name === ALARM_BADGE) {
    await updateActionBadge();
    return;
  }

  if (alarm.name.startsWith(ALARM_EVENT_PREFIX)) {
    const rest = alarm.name.slice(ALARM_EVENT_PREFIX.length);
    const parts = rest.split('::');
    const kind = parts[0];

    const data = await getStorage([STORAGE_KEYS.EVENTS]);
    const events = Array.isArray(data[STORAGE_KEYS.EVENTS]) ? data[STORAGE_KEYS.EVENTS] : [];

    if (kind === 'rem' && parts.length >= 3) {
      const minutes = Number(parts[1]);
      const uid = decodeURIComponent(parts.slice(2).join('::'));
      const event = events.find((ev) => ev.uid === uid);
      if (event) {
        const fireKey = `${event.uid}::rem::${minutes}::${event.startMs}`;
        await triggerDesktopNotification(event, minutes, fireKey);
      }
    } else if (kind === 't1m' && parts.length >= 2) {
      const uid = decodeURIComponent(parts.slice(1).join('::'));
      const event = events.find((ev) => ev.uid === uid);
      if (event) {
        const fireKey = `${event.uid}::t1m::${event.startMs}`;
        await triggerPreStartPopup(event, fireKey);
      }
    }
    await updateActionBadge();
    return;
  }

  if (alarm.name.startsWith(ALARM_SNOOZE_PREFIX)) {
    const rest = alarm.name.slice(ALARM_SNOOZE_PREFIX.length);
    const sepIdx = rest.indexOf('::');
    if (sepIdx === -1) return;
    const kind = rest.slice(0, sepIdx);
    const snoozeKey = decodeURIComponent(rest.slice(sepIdx + 2));

    const data = await getStorage([STORAGE_KEYS.ACTIVE_REMINDERS]);
    const activeReminders = data[STORAGE_KEYS.ACTIVE_REMINDERS] || {};
    const payload = activeReminders[snoozeKey];
    if (!payload || !payload.event) return;

    delete activeReminders[snoozeKey];
    await setStorage({ [STORAGE_KEYS.ACTIVE_REMINDERS]: activeReminders });

    if (kind === 't1m') {
      await triggerPreStartPopup(payload.event, snoozeKey, { isSnooze: true });
    } else {
      await triggerDesktopNotification(payload.event, payload.reminderMinutes || 0, snoozeKey, {
        isSnooze: true,
      });
    }
  }
});

chrome.notifications.onButtonClicked.addListener(async (notifId, buttonIndex) => {
  if (!notifId.startsWith(NOTIF_PREFIX)) return;
  const alertKey = notifId.slice(NOTIF_PREFIX.length);

  if (buttonIndex === 0) {
    await snoozeAlert(alertKey, DEFAULT_SNOOZE_MINUTES);
  } else {
    await dismissAlert(alertKey);
  }
});

chrome.notifications.onClicked.addListener(async (notifId) => {
  if (!notifId.startsWith(NOTIF_PREFIX)) return;
  const alertKey = notifId.slice(NOTIF_PREFIX.length);
  const data = await getStorage([STORAGE_KEYS.ACTIVE_REMINDERS]);
  const activeReminders = data[STORAGE_KEYS.ACTIVE_REMINDERS] || {};
  if (activeReminders[alertKey]) {
    await chrome.windows.create({
      url: chrome.runtime.getURL(`reminder/reminder.html?alertKey=${encodeURIComponent(alertKey)}`),
      type: 'popup',
      focused: true,
      width: 440,
      height: 360,
    });
  }
  await clearNotification(notifId);
});

chrome.notifications.onClosed.addListener(async (notifId, byUser) => {
  if (!notifId.startsWith(NOTIF_PREFIX) || !byUser) return;
  const alertKey = notifId.slice(NOTIF_PREFIX.length);
  await dismissAlert(alertKey);
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || !message.type) return false;

  (async () => {
    switch (message.type) {
      case 'CONNECT_ACCOUNT': {
        try {
          await getAuthToken(true);
          const result = await syncAllCalendarsAndEvents({ interactive: false });
          sendResponse({ ok: result.ok, result });
        } catch (err) {
          const msg = err && err.message ? err.message : 'Google sign-in failed.';
          await setStorage({
            [STORAGE_KEYS.AUTH_STATE]: {
              signedIn: false,
              email: null,
              lastAuthError: msg,
            },
          });
          await updateActionBadge();
          sendResponse({ ok: false, error: msg });
        }
        break;
      }

      case 'DISCONNECT_ACCOUNT': {
        let token = null;
        try {
          token = await getAuthToken(false);
        } catch {
          token = null;
        }
        if (token) {
          await fetch(`https://accounts.google.com/o/oauth2/revoke?token=${encodeURIComponent(token)}`).catch(
            () => {}
          );
          await removeCachedAuthToken(token);
        }
        await clearDynamicEventAlarms({ includeSnoozes: true });
        await clearAllActiveNotifications();
        await setStorage({
          [STORAGE_KEYS.AUTH_STATE]: { signedIn: false, email: null, lastAuthError: null },
          [STORAGE_KEYS.CALENDARS]: [],
          [STORAGE_KEYS.ENABLED_CALENDAR_IDS]: {},
          [STORAGE_KEYS.EVENTS]: [],
          [STORAGE_KEYS.FIRED_TRIGGERS]: {},
          [STORAGE_KEYS.ACTIVE_REMINDERS]: {},
          [STORAGE_KEYS.LAST_SYNC_AT]: null,
          [STORAGE_KEYS.LAST_SYNC_ERROR]: null,
        });
        await updateActionBadge();
        sendResponse({ ok: true });
        break;
      }

      case 'SYNC_NOW': {
        await ensurePeriodicAlarms();
        const result = await syncAllCalendarsAndEvents({ interactive: false });
        sendResponse(result);
        break;
      }

      case 'SET_MASTER_ENABLED': {
        const enabled = Boolean(message.enabled);
        await setStorage({ [STORAGE_KEYS.MASTER_ENABLED]: enabled });
        if (!enabled) {
          await clearDynamicEventAlarms({ includeSnoozes: true });
          await clearAllActiveNotifications();
          await updateActionBadge();
        } else {
          await ensurePeriodicAlarms();
          await rescheduleEventAlarms();
          const stored = await getStorage([STORAGE_KEYS.LAST_SYNC_AT]);
          const lastSyncAt = stored[STORAGE_KEYS.LAST_SYNC_AT] || 0;
          if (Date.now() - lastSyncAt > 60 * 1000) {
            await syncAllCalendarsAndEvents({ interactive: false });
          }
        }
        sendResponse({ ok: true, masterEnabled: enabled });
        break;
      }

      case 'TOGGLE_CALENDAR': {
        const { calendarId, enabled } = message;
        const stored = await getStorage([STORAGE_KEYS.ENABLED_CALENDAR_IDS]);
        const enabledMap = { ...(stored[STORAGE_KEYS.ENABLED_CALENDAR_IDS] || {}) };
        enabledMap[calendarId] = Boolean(enabled);
        await setStorage({ [STORAGE_KEYS.ENABLED_CALENDAR_IDS]: enabledMap });
        if (enabled) {
          await syncAllCalendarsAndEvents({ interactive: false });
        } else {
          await rescheduleEventAlarms();
        }
        sendResponse({ ok: true, enabledCalendarIds: enabledMap });
        break;
      }

      case 'SNOOZE_ALERT': {
        const res = await snoozeAlert(
          message.alertKey,
          Number(message.minutes) || DEFAULT_SNOOZE_MINUTES
        );
        sendResponse(res);
        break;
      }

      case 'DISMISS_ALERT': {
        const res = await dismissAlert(message.alertKey);
        sendResponse(res);
        break;
      }

      case 'REFRESH_BADGE': {
        await updateActionBadge();
        sendResponse({ ok: true });
        break;
      }

      default:
        sendResponse({ ok: false, error: `Unknown message type: ${message.type}` });
    }
  })();

  return true;
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return;
  if (
    changes[STORAGE_KEYS.MASTER_ENABLED] ||
    changes[STORAGE_KEYS.EVENTS] ||
    changes[STORAGE_KEYS.ENABLED_CALENDAR_IDS] ||
    changes[STORAGE_KEYS.AUTH_STATE]
  ) {
    updateActionBadge();
  }
});
