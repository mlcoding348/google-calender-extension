/**
 * google-calender-extension — 1-Minute Pre-Start Reminder Window
 */

const els = {
  accentBar: document.getElementById('accentBar'),
  calendarDot: document.getElementById('calendarDot'),
  calendarName: document.getElementById('calendarName'),
  countdownPill: document.getElementById('countdownPill'),
  statusKicker: document.getElementById('statusKicker'),
  eventTitle: document.getElementById('eventTitle'),
  eventTimeRange: document.getElementById('eventTimeRange'),
  locationRow: document.getElementById('locationRow'),
  eventLocation: document.getElementById('eventLocation'),
  snoozeBtn: document.getElementById('snoozeBtn'),
  dismissBtn: document.getElementById('dismissBtn'),
};

const params = new URLSearchParams(window.location.search);
const alertKey = params.get('alertKey') || '';

let currentEvent = null;
let countdownTimer = null;

function sendMessage(msg) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(msg, (res) => {
      if (chrome.runtime.lastError) {
        resolve({ ok: false, error: chrome.runtime.lastError.message });
        return;
      }
      resolve(res || { ok: false });
    });
  });
}

function readActiveReminder(key) {
  return new Promise((resolve) => {
    chrome.storage.local.get(['activeReminders'], (data) => {
      const map = (data && data.activeReminders) || {};
      resolve(map[key] || null);
    });
  });
}

function formatEventTimeRange(ev) {
  if (ev.isAllDay) {
    const d = new Date(ev.startMs);
    return `All day • ${d.toLocaleDateString([], {
      weekday: 'long',
      month: 'short',
      day: 'numeric',
    })}`;
  }
  const start = new Date(ev.startMs);
  const end = new Date(ev.endMs);
  const dayStr = start.toLocaleDateString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
  const startStr = start.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const endStr = end.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return `${dayStr} • ${startStr} – ${endStr}`;
}

function updateCountdown() {
  if (!currentEvent) return;
  const now = Date.now();
  const diffMs = currentEvent.startMs - now;

  els.countdownPill.classList.remove('is-live');

  if (diffMs > 60 * 1000) {
    const mins = Math.floor(diffMs / 60000);
    const secs = Math.floor((diffMs % 60000) / 1000);
    els.countdownPill.textContent = `Starts in ${mins}m ${secs}s`;
  } else if (diffMs > 0) {
    const secs = Math.ceil(diffMs / 1000);
    els.countdownPill.textContent = `Starts in ${secs}s`;
  } else if (currentEvent.endMs > now) {
    const elapsedSec = Math.floor((now - currentEvent.startMs) / 1000);
    els.countdownPill.classList.add('is-live');
    if (elapsedSec < 60) {
      els.countdownPill.textContent = elapsedSec <= 3 ? 'Starting now' : `Started ${elapsedSec}s ago`;
    } else {
      els.countdownPill.textContent = `In progress (${Math.floor(elapsedSec / 60)}m)`;
    }
  } else {
    els.countdownPill.textContent = 'Ended';
  }
}

function renderMissingState() {
  document.title = 'Reminder Dismissed';
  els.statusKicker.textContent = 'ALERT STATUS';
  els.eventTitle.textContent = 'This reminder is no longer active.';
  els.eventTimeRange.textContent = 'It may have already been dismissed or snoozed.';
  els.countdownPill.textContent = 'Closed';
  els.snoozeBtn.disabled = true;
}

async function handleSnooze() {
  els.snoozeBtn.disabled = true;
  els.dismissBtn.disabled = true;
  await sendMessage({ type: 'SNOOZE_ALERT', alertKey, minutes: 5 });
  window.close();
}

async function handleDismiss() {
  els.snoozeBtn.disabled = true;
  els.dismissBtn.disabled = true;
  if (alertKey) {
    await sendMessage({ type: 'DISMISS_ALERT', alertKey });
  }
  window.close();
}

els.snoozeBtn.addEventListener('click', handleSnooze);
els.dismissBtn.addEventListener('click', handleDismiss);

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    handleDismiss();
  }
});

(async function init() {
  if (!alertKey) {
    renderMissingState();
    return;
  }

  const payload = await readActiveReminder(alertKey);
  if (!payload || !payload.event) {
    renderMissingState();
    return;
  }

  currentEvent = payload.event;
  const color = currentEvent.calendarColor || '#2563EB';
  els.accentBar.style.backgroundColor = color;
  els.calendarDot.style.backgroundColor = color;
  els.calendarName.textContent = currentEvent.calendarSummary || 'Google Calendar';

  els.statusKicker.textContent = payload.isSnooze
    ? 'SNOOZED CALENDAR REMINDER'
    : '1-MINUTE PRE-START ALERT';

  els.eventTitle.textContent = currentEvent.title;
  document.title = `Starting Soon: ${currentEvent.title}`;
  els.eventTimeRange.textContent = formatEventTimeRange(currentEvent);

  if (currentEvent.location) {
    els.eventLocation.textContent = currentEvent.location;
    els.locationRow.classList.remove('hidden');
  }

  updateCountdown();
  countdownTimer = setInterval(updateCountdown, 1000);
})();

window.addEventListener('beforeunload', () => {
  if (countdownTimer) {
    clearInterval(countdownTimer);
  }
});
