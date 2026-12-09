# MASTER_PROJECT_RECORD — google-calender-extension

## 1. Project Summary
**google-calender-extension** is a Manifest V3 Chrome Extension built for Windows 11 (loaded unpacked in Chrome Developer Mode) to prevent missed Google Calendar events by combining:
1. **Persistent desktop notifications** (`chrome.notifications.create` with `requireInteraction: true`) honoring each event's Google Calendar reminder offsets.
2. **Focused 1-minute pre-start pop-up windows** (`chrome.windows.create` with `type: 'popup'`, `focused: true`) triggered 60 seconds before timed events start.
3. **Single-account OAuth2 + multi-calendar toggles**, a **global ON/OFF master switch**, a **persistent All Events header section**, a **live toolbar badge countdown**, and **Today's Agenda**.

---

## 2. Confirmed Requirements & Explicit Exclusions
### Included
- Single Google account authentication via `chrome.identity.getAuthToken` (`https://www.googleapis.com/auth/calendar.readonly`) with silent refresh on `401` and disconnect/revoke support.
- Calendar discovery via `users.calendarList.list` with independent per-calendar toggles saved in `chrome.storage.local`.
- Periodic background sync via `chrome.alarms` (5-minute interval) plus on-demand sync when the popup opens or settings change.
- Event scheduling via `chrome.alarms` (no `setInterval` dependency in the MV3 service worker) for:
  - Google Calendar `popup` reminder offsets (`event.reminders.overrides` or `calendar.defaultReminders`).
  - Mandatory `T - 60 seconds` focused popup reminder window for timed events.
- Deduplication via persisted `firedTriggers` keys (`${uid}::${kind}::${startMs}`) and 48-hour pruning.
- Snooze (`+5 min`) and Dismiss controls from both Windows 11 notification buttons and `reminder/reminder.html`.
- Persistent sticky header in `popup/popup.html` containing the global ON/OFF master switch and the **All Events** list.
- Live toolbar badge (`NOW`, `<1m`, `Xm`, `Xh`, `OFF`, `!`).

### Explicitly Excluded
- No video conferencing / meeting URL parsing (Google Meet, Zoom, Teams) or "Join Meeting" buttons.
- No quick event creation forms or write scopes (`calendar.events`).
- No audio chime playback or sound synthesis settings.

---

## 3. Architecture & File Inventory
| File | Purpose |
| :--- | :--- |
| `manifest.json` | MV3 manifest (`alarms`, `notifications`, `storage`, `identity`, `oauth2`, service worker, popup, icons). |
| `background/service-worker.js` | OAuth token lifecycle, Calendar API v3 fetching, `chrome.alarms` scheduler, persistent notifications, `T-1m` popup launcher, snooze/dismiss handlers, master switch enforcement, and badge updater. |
| `popup/popup.html`, `popup.css`, `popup.js` | Extension popup UI with sticky header (Master Switch + All Events list), Today's Agenda, and Calendars toggle tab. |
| `reminder/reminder.html`, `reminder.css`, `reminder.js` | Dedicated focused popup window launched at `T - 1 min` with live second-by-second countdown, Snooze 5 min, and Dismiss. |
| `icons/icon16.png`, `icon48.png`, `icon128.png` | Generated RGBA PNG extension icons with calendar + alert badge motif. |
| `README.md` | Windows 11 Chrome Developer Mode & Google Cloud OAuth2 setup instructions and test plan. |
| `MASTER_PROJECT_RECORD.md` | Project continuity record. |

---

## 4. Technical Decisions
- **Omitted invalid `"key"` placeholder in `manifest.json`:** Chrome rejects unpacked manifests with non-RSA `"key"` strings. `README.md` documents how Chrome preserves the Extension ID for a fixed folder path on Windows 11 and how to extract an RSA public `"key"` if cross-machine ID pinning is desired.
- **All-Day Event Timezone Safety:** `YYYY-MM-DD` strings are parsed explicitly using local `new Date(y, m - 1, d, 0, 0, 0, 0)` instead of `Date.parse("YYYY-MM-DD")` (which interprets dates as UTC midnight and shifts backward in US/negative-offset timezones).
- **Minimal OAuth Scope:** Uses only `https://www.googleapis.com/auth/calendar.readonly`; the connected Google account email is read from the `primary: true` entry in `calendarList.list`.

---

## 5. Open Setup & Verification Items (User Side on Windows 11)
1. Replace `YOUR_GOOGLE_CLIENT_ID.apps.googleusercontent.com` in `manifest.json` with a real **Chrome Extension** OAuth 2.0 Client ID from Google Cloud Console matching the unpacked Extension ID.
2. Execute the 5 manual browser verification tests documented in `README.md` on Windows 11 Chrome.
