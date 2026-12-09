/**
 * google-calender-extension — Popup Controller
 */

const STORAGE_KEYS = [
  'masterEnabled',
  'authState',
  'calendars',
  'enabledCalendarIds',
  'events',
  'activeReminders',
  'lastSyncAt',
  'lastSyncError',
];

const els = {
  accountSubtitle: document.getElementById('accountSubtitle'),
  syncBtn: document.getElementById('syncBtn'),
  masterSwitch: document.getElementById('masterSwitch'),
  masterLabel: document.getElementById('masterLabel'),
  masterToggleLabel: document.querySelector('.master-toggle'),
  pausedBanner: document.getElementById('pausedBanner'),
  allEventsCount: document.getElementById('allEventsCount'),
  nextCountdownBadge: document.getElementById('nextCountdownBadge'),
  allEventsList: document.getElementById('allEventsList'),
  authCard: document.getElementById('authCard'),
  authDesc: document.getElementById('authDesc'),
  connectBtn: document.getElementById('connectBtn'),
  errorBanner: document.getElementById('errorBanner'),
  errorText: document.getElementById('errorText'),
  retrySyncBtn: document.getElementById('retrySyncBtn'),
  activeAlertsSection: document.getElementById('activeAlertsSection'),
  activeAlertsList: document.getElementById('activeAlertsList'),
  viewTabs: document.getElementById('viewTabs'),
  tabAgenda: document.getElementById('tabAgenda'),
  tabCalendars: document.getElementById('tabCalendars'),
  todayCountChip: document.getElementById('todayCountChip'),
  calendarsCountChip: document.getElementById('calendarsCountChip'),
  agendaView: document.getElementById('agendaView'),
  calendarsView: document.getElementById('calendarsView'),
  todayDateLabel: document.getElementById('todayDateLabel'),
  lastSyncLabel: document.getElementById('lastSyncLabel'),
  todayAgendaList: document.getElementById('todayAgendaList'),
  enabledCalSummary: document.getElementById('enabledCalSummary'),
  calendarsList: document.getElementById('calendarsList'),
  accountFooter: document.getElementById('accountFooter'),
  footerEmail: document.getElementById('footerEmail'),
  disconnectBtn: document.getElementById('disconnectBtn'),
};

let currentState = {
  masterEnabled: true,
  authState: { signedIn: false, email: null, lastAuthError: null },
  calendars: [],
  enabledCalendarIds: {},
  events: [],
  activeReminders: {},
  lastSyncAt: null,
  lastSyncError: null,
};

let activeTab = 'agenda';

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

function sendMessage(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (response) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message });
        return;
      }
      resolve(response || { ok: false });
    });
  });
}

function readStorage() {
  return new Promise((resolve) => {
    chrome.storage.local.get(STORAGE_KEYS, (data) => resolve(data || {}));
  });
}

function isSameLocalDay(msA, msB) {
  const a = new Date(msA);
  const b = new Date(msB);
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function overlapsToday(event, startOfTodayMs, endOfTodayMs) {
  if (event.isAllDay) {
    return event.startMs < endOfTodayMs && event.endMs > startOfTodayMs;
  }
  return event.startMs < endOfTodayMs && event.endMs > startOfTodayMs;
}

function formatClock(ms) {
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function formatShortHeaderTime(event, nowMs) {
  if (event.isAllDay) {
    return isSameLocalDay(event.startMs, nowMs)
      ? 'All day'
      : new Date(event.startMs).toLocaleDateString([], { month: 'short', day: 'numeric' });
  }
  if (isSameLocalDay(event.startMs, nowMs)) {
    return formatClock(event.startMs);
  }
  const day = new Date(event.startMs).toLocaleDateString([], { weekday: 'short' });
  return `${day} ${formatClock(event.startMs)}`;
}

function formatRelativeCountdown(event, nowMs) {
  if (event.isAllDay) {
    if (event.startMs <= nowMs && event.endMs > nowMs) return { text: 'Today', state: 'live' };
    const days = Math.ceil((event.startMs - nowMs) / 86400000);
    return { text: days <= 1 ? 'Tomorrow' : `In ${days}d`, state: 'future' };
  }
  if (event.endMs <= nowMs) {
    return { text: 'Ended', state: 'past' };
  }
  if (event.startMs <= nowMs && event.endMs > nowMs) {
    return { text: 'Live now', state: 'live' };
  }
  const diffMs = event.startMs - nowMs;
  if (diffMs < 60 * 1000) {
    return { text: `In ${Math.max(1, Math.ceil(diffMs / 1000))}s`, state: 'soon' };
  }
  const mins = Math.ceil(diffMs / 60000);
  if (mins < 60) {
    return { text: `In ${mins}m`, state: mins <= 15 ? 'soon' : 'future' };
  }
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours < 24) {
    return { text: remMins > 0 ? `In ${hours}h ${remMins}m` : `In ${hours}h`, state: 'future' };
  }
  const days = Math.floor(hours / 24);
  return { text: `In ${days}d`, state: 'future' };
}

function formatLastSync(ts) {
  if (!ts) return 'Not synced yet';
  const diffSec = Math.floor((Date.now() - ts) / 1000);
  if (diffSec < 15) return 'Synced just now';
  if (diffSec < 60) return `Synced ${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `Synced ${mins}m ago`;
  return `Synced ${formatClock(ts)}`;
}

function formatReminderBadges(event) {
  const badges = [];
  if (Array.isArray(event.reminderMinutes)) {
    for (const m of event.reminderMinutes) {
      badges.push(m === 0 ? 'At start' : `${m}m alert`);
    }
  }
  if (!event.isAllDay) {
    badges.push('1m popup');
  }
  return badges;
}

/* -------------------------------------------------------------------------- */
/* Render Functions                                                           */
/* -------------------------------------------------------------------------- */

function renderHeaderAndMaster() {
  const enabled = currentState.masterEnabled !== false;
  els.masterSwitch.checked = enabled;
  els.masterLabel.textContent = enabled ? 'ON' : 'OFF';
  els.masterToggleLabel.classList.toggle('is-off', !enabled);
  els.pausedBanner.classList.toggle('hidden', enabled);

  const auth = currentState.authState || { signedIn: false };
  if (auth.signedIn) {
    els.accountSubtitle.textContent = auth.email || 'Google account connected';
    els.authCard.classList.add('hidden');
    els.viewTabs.classList.remove('hidden');
  } else {
    els.accountSubtitle.textContent = 'Not connected';
    els.authCard.classList.remove('hidden');
    if (auth.lastAuthError) {
      els.authDesc.textContent = auth.lastAuthError;
    }
  }

  if (currentState.lastSyncError && auth.signedIn) {
    els.errorText.textContent = currentState.lastSyncError;
    els.errorBanner.classList.remove('hidden');
  } else {
    els.errorBanner.classList.add('hidden');
  }
}

function renderPersistentHeaderEvents() {
  const nowMs = Date.now();
  const enabledMap = currentState.enabledCalendarIds || {};
  const visibleEvents = (currentState.events || [])
    .filter((ev) => enabledMap[ev.calendarId])
    .sort((a, b) => a.startMs - b.startMs);

  els.allEventsCount.textContent = String(visibleEvents.length);

  // Next event countdown badge in persistent header
  const masterEnabled = currentState.masterEnabled !== false;
  const nextTimed = visibleEvents.find((ev) => !ev.isAllDay && ev.endMs > nowMs);

  els.nextCountdownBadge.className = 'next-countdown-chip';
  if (!masterEnabled) {
    els.nextCountdownBadge.textContent = 'Paused';
    els.nextCountdownBadge.classList.add('is-paused');
  } else if (!nextTimed) {
    els.nextCountdownBadge.textContent = visibleEvents.length > 0 ? 'All day' : 'No upcoming';
  } else if (nextTimed.startMs <= nowMs) {
    els.nextCountdownBadge.textContent = 'Live now';
    els.nextCountdownBadge.classList.add('is-live');
  } else {
    const rel = formatRelativeCountdown(nextTimed, nowMs);
    els.nextCountdownBadge.textContent = `Next ${rel.text.toLowerCase()}`;
    if (nextTimed.startMs - nowMs <= 5 * 60 * 1000) {
      els.nextCountdownBadge.classList.add('is-urgent');
    }
  }

  els.allEventsList.innerHTML = '';
  if (visibleEvents.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'header-events-empty';
    empty.textContent = currentState.authState?.signedIn
      ? 'No events found in enabled calendars for the next 7 days.'
      : 'Connect your Google account to display upcoming events here.';
    els.allEventsList.appendChild(empty);
    return;
  }

  for (const ev of visibleEvents) {
    const row = document.createElement('div');
    const rel = formatRelativeCountdown(ev, nowMs);
    row.className = `header-event-row${rel.state === 'past' ? ' is-past' : ''}`;

    const left = document.createElement('div');
    left.className = 'header-event-left';

    const dot = document.createElement('span');
    dot.className = 'cal-dot';
    dot.style.backgroundColor = ev.calendarColor || '#2563EB';

    const time = document.createElement('span');
    time.className = 'header-event-time';
    time.textContent = formatShortHeaderTime(ev, nowMs);

    const title = document.createElement('span');
    title.className = 'header-event-title';
    title.textContent = ev.title;
    title.title = ev.title;

    left.append(dot, time, title);

    const badge = document.createElement('span');
    badge.className = 'header-event-badge';
    if (rel.state === 'live') badge.classList.add('is-live');
    if (rel.state === 'soon') badge.classList.add('is-soon');
    badge.textContent = rel.text;

    row.append(left, badge);
    els.allEventsList.appendChild(row);
  }
}

function renderActiveAlerts() {
  const entries = Object.values(currentState.activeReminders || {});
  els.activeAlertsList.innerHTML = '';

  if (entries.length === 0) {
    els.activeAlertsSection.classList.add('hidden');
    return;
  }

  els.activeAlertsSection.classList.remove('hidden');
  for (const item of entries) {
    if (!item || !item.event) continue;
    const card = document.createElement('div');
    card.className = 'active-alert-card';

    const info = document.createElement('div');
    info.className = 'active-alert-info';

    const title = document.createElement('div');
    title.className = 'active-alert-title';
    title.textContent = item.event.title;

    const meta = document.createElement('div');
    meta.className = 'active-alert-meta';
    meta.textContent = item.snoozedUntil
      ? `Snoozed until ${formatClock(item.snoozedUntil)}`
      : item.kind === 't1m'
      ? '1-minute pre-start alert'
      : 'Calendar reminder';

    info.append(title, meta);

    const actions = document.createElement('div');
    actions.className = 'active-alert-actions';

    const snoozeBtn = document.createElement('button');
    snoozeBtn.type = 'button';
    snoozeBtn.className = 'mini-btn';
    snoozeBtn.textContent = 'Snooze 5m';
    snoozeBtn.addEventListener('click', async () => {
      await sendMessage({ type: 'SNOOZE_ALERT', alertKey: item.alertKey, minutes: 5 });
      await loadAndRender();
    });

    const dismissBtn = document.createElement('button');
    dismissBtn.type = 'button';
    dismissBtn.className = 'mini-btn';
    dismissBtn.textContent = 'Dismiss';
    dismissBtn.addEventListener('click', async () => {
      await sendMessage({ type: 'DISMISS_ALERT', alertKey: item.alertKey });
      await loadAndRender();
    });

    actions.append(snoozeBtn, dismissBtn);
    card.append(info, actions);
    els.activeAlertsList.appendChild(card);
  }
}

function renderTodayAgenda() {
  const now = new Date();
  const nowMs = now.getTime();
  const startOfTodayMs = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime();
  const endOfTodayMs = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0).getTime();

  els.todayDateLabel.textContent = now.toLocaleDateString([], {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });
  els.lastSyncLabel.textContent = formatLastSync(currentState.lastSyncAt);

  const enabledMap = currentState.enabledCalendarIds || {};
  const todayEvents = (currentState.events || [])
    .filter((ev) => enabledMap[ev.calendarId] && overlapsToday(ev, startOfTodayMs, endOfTodayMs))
    .sort((a, b) => a.startMs - b.startMs);

  els.todayCountChip.textContent = String(todayEvents.length);
  els.todayAgendaList.innerHTML = '';

  if (todayEvents.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = currentState.authState?.signedIn
      ? 'No events scheduled for today across your enabled calendars.'
      : 'Sign in above to view today’s Google Calendar agenda.';
    els.todayAgendaList.appendChild(empty);
    return;
  }

  for (const ev of todayEvents) {
    const isEnded = !ev.isAllDay && ev.endMs <= nowMs;
    const isLive = !ev.isAllDay && ev.startMs <= nowMs && ev.endMs > nowMs;
    const isSoon = !ev.isAllDay && ev.startMs > nowMs && ev.startMs - nowMs <= 15 * 60 * 1000;

    const card = document.createElement('article');
    card.className = `agenda-card${isEnded ? ' is-ended' : ''}${isLive ? ' is-live' : ''}`;

    const bar = document.createElement('div');
    bar.className = 'agenda-bar';
    bar.style.backgroundColor = ev.calendarColor || '#2563EB';

    const content = document.createElement('div');
    content.className = 'agenda-content';

    const topRow = document.createElement('div');
    topRow.className = 'agenda-top-row';

    const timeSpan = document.createElement('span');
    timeSpan.className = 'agenda-time';
    timeSpan.textContent = ev.isAllDay
      ? 'All day'
      : `${formatClock(ev.startMs)} – ${formatClock(ev.endMs)}`;
    topRow.appendChild(timeSpan);

    if (isLive) {
      const tag = document.createElement('span');
      tag.className = 'status-tag live';
      tag.textContent = 'Live';
      topRow.appendChild(tag);
    } else if (isSoon) {
      const tag = document.createElement('span');
      tag.className = 'status-tag soon';
      tag.textContent = formatRelativeCountdown(ev, nowMs).text;
      topRow.appendChild(tag);
    } else if (isEnded) {
      const tag = document.createElement('span');
      tag.className = 'status-tag ended';
      tag.textContent = 'Ended';
      topRow.appendChild(tag);
    }

    const titleDiv = document.createElement('div');
    titleDiv.className = 'agenda-title';
    titleDiv.textContent = ev.title;

    const metaRow = document.createElement('div');
    metaRow.className = 'agenda-meta-row';

    const calChip = document.createElement('span');
    calChip.className = 'cal-chip';
    calChip.textContent = ev.calendarSummary;
    metaRow.appendChild(calChip);

    if (ev.location) {
      const locSpan = document.createElement('span');
      locSpan.textContent = ev.location;
      metaRow.appendChild(locSpan);
    }

    if (currentState.masterEnabled !== false) {
      for (const badgeLabel of formatReminderBadges(ev)) {
        const remChip = document.createElement('span');
        remChip.className = 'reminder-chip';
        remChip.textContent = badgeLabel;
        metaRow.appendChild(remChip);
      }
    }

    content.append(topRow, titleDiv, metaRow);
    card.append(bar, content);
    els.todayAgendaList.appendChild(card);
  }
}

function renderCalendars() {
  const calendars = currentState.calendars || [];
  const enabledMap = currentState.enabledCalendarIds || {};
  const enabledCount = calendars.filter((c) => enabledMap[c.id]).length;

  els.calendarsCountChip.textContent = String(calendars.length);
  els.enabledCalSummary.textContent = `${enabledCount} of ${calendars.length} active`;
  els.calendarsList.innerHTML = '';

  if (calendars.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = currentState.authState?.signedIn
      ? 'No calendars returned for this Google account.'
      : 'Connect your Google account to select calendars.';
    els.calendarsList.appendChild(empty);
  } else {
    for (const cal of calendars) {
      const row = document.createElement('div');
      row.className = 'calendar-row';

      const info = document.createElement('div');
      info.className = 'calendar-info';

      const swatch = document.createElement('span');
      swatch.className = 'calendar-swatch';
      swatch.style.backgroundColor = cal.backgroundColor || '#2563EB';

      const text = document.createElement('div');
      text.className = 'calendar-text';

      const name = document.createElement('div');
      name.className = 'calendar-name';
      name.textContent = cal.primary ? `${cal.summary} (Primary)` : cal.summary;
      name.title = cal.summary;

      const popupDefaults = (cal.defaultReminders || [])
        .filter((r) => r.method === 'popup')
        .map((r) => `${r.minutes}m`);
      const sub = document.createElement('div');
      sub.className = 'calendar-sub';
      sub.textContent =
        popupDefaults.length > 0
          ? `Default alerts: ${popupDefaults.join(', ')} + 1m popup`
          : '1m pre-start popup enabled';

      text.append(name, sub);
      info.append(swatch, text);

      const toggleLabel = document.createElement('label');
      toggleLabel.className = 'cal-switch';
      toggleLabel.title = `Toggle alerts for ${cal.summary}`;

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.className = 'sr-only';
      checkbox.checked = Boolean(enabledMap[cal.id]);
      checkbox.addEventListener('change', async () => {
        checkbox.disabled = true;
        await sendMessage({
          type: 'TOGGLE_CALENDAR',
          calendarId: cal.id,
          enabled: checkbox.checked,
        });
        await loadAndRender();
        checkbox.disabled = false;
      });

      const track = document.createElement('span');
      track.className = 'cal-switch-track';
      const thumb = document.createElement('span');
      thumb.className = 'cal-switch-thumb';
      track.appendChild(thumb);

      toggleLabel.append(checkbox, track);
      row.append(info, toggleLabel);
      els.calendarsList.appendChild(row);
    }
  }

  if (currentState.authState?.signedIn) {
    els.accountFooter.classList.remove('hidden');
    els.footerEmail.textContent = currentState.authState.email || 'Connected';
  } else {
    els.accountFooter.classList.add('hidden');
  }
}

function renderAll() {
  renderHeaderAndMaster();
  renderPersistentHeaderEvents();
  renderActiveAlerts();
  renderTodayAgenda();
  renderCalendars();
}

async function loadAndRender() {
  const data = await readStorage();
  currentState = {
    masterEnabled: data.masterEnabled !== false,
    authState: data.authState || { signedIn: false, email: null, lastAuthError: null },
    calendars: Array.isArray(data.calendars) ? data.calendars : [],
    enabledCalendarIds: data.enabledCalendarIds || {},
    events: Array.isArray(data.events) ? data.events : [],
    activeReminders: data.activeReminders || {},
    lastSyncAt: data.lastSyncAt || null,
    lastSyncError: data.lastSyncError || null,
  };
  renderAll();
}

function switchTab(tab) {
  activeTab = tab;
  const isAgenda = tab === 'agenda';
  els.tabAgenda.classList.toggle('active', isAgenda);
  els.tabCalendars.classList.toggle('active', !isAgenda);
  els.agendaView.classList.toggle('hidden', !isAgenda);
  els.calendarsView.classList.toggle('hidden', isAgenda);
}

/* -------------------------------------------------------------------------- */
/* Event Listeners                                                            */
/* -------------------------------------------------------------------------- */

els.masterSwitch.addEventListener('change', async () => {
  const enabled = els.masterSwitch.checked;
  els.masterSwitch.disabled = true;
  await sendMessage({ type: 'SET_MASTER_ENABLED', enabled });
  await loadAndRender();
  els.masterSwitch.disabled = false;
});

async function runSync() {
  els.syncBtn.classList.add('spinning');
  els.syncBtn.disabled = true;
  await sendMessage({ type: 'SYNC_NOW' });
  await loadAndRender();
  els.syncBtn.classList.remove('spinning');
  els.syncBtn.disabled = false;
}

els.syncBtn.addEventListener('click', runSync);
els.retrySyncBtn.addEventListener('click', runSync);

els.connectBtn.addEventListener('click', async () => {
  els.connectBtn.disabled = true;
  els.connectBtn.textContent = 'Connecting…';
  await sendMessage({ type: 'CONNECT_ACCOUNT' });
  await loadAndRender();
  els.connectBtn.disabled = false;
  els.connectBtn.textContent = 'Connect Google Account';
});

els.disconnectBtn.addEventListener('click', async () => {
  els.disconnectBtn.disabled = true;
  await sendMessage({ type: 'DISCONNECT_ACCOUNT' });
  await loadAndRender();
  els.disconnectBtn.disabled = false;
});

els.tabAgenda.addEventListener('click', () => switchTab('agenda'));
els.tabCalendars.addEventListener('click', () => switchTab('calendars'));

chrome.storage.onChanged.addListener((_changes, areaName) => {
  if (areaName === 'local') {
    loadAndRender();
  }
});

/* -------------------------------------------------------------------------- */
/* Init                                                                       */
/* -------------------------------------------------------------------------- */

(async function init() {
  await loadAndRender();

  // Trigger fresh sync on popup open if signed in and last sync is > 30s old
  if (currentState.authState?.signedIn) {
    const ageMs = Date.now() - (currentState.lastSyncAt || 0);
    if (ageMs > 30 * 1000) {
      runSync();
    }
  }
  sendMessage({ type: 'REFRESH_BADGE' });

  // Live countdown refresh while popup remains open
  setInterval(() => {
    renderPersistentHeaderEvents();
    renderTodayAgenda();
  }, 15000);
})();
