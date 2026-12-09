# google-calender-extension

A Manifest V3 Chrome Extension for **Windows 11** that connects to your single Google account, lets you toggle alerts per calendar, fires persistent desktop notifications (`requireInteraction: true`) according to each event's Google Calendar reminder settings, and opens a focused pop-up reminder window **1 minute (60 seconds) before** each timed event starts.

---

## Features
- **Single-Account OAuth2 (`chrome.identity`)**: Connects to Google Calendar with read-only scope (`calendar.readonly`) and silent token refresh.
- **Multi-Calendar Selection**: Lists all accessible calendars (`users.calendarList.list`) with independent per-calendar alert toggles persisted in `chrome.storage.local`.
- **Per-Event Persistent Notifications**: Respects each event's Google Calendar reminder offsets (`popup` overrides or calendar defaults) and displays persistent Chrome notifications (`requireInteraction: true`) with **Snooze 5 min** and **Dismiss** buttons.
- **1-Minute Pre-Start Pop-up Window**: Automatically launches a focused Chrome popup window (`chrome.windows.create`, `type: 'popup'`, `focused: true`) 60 seconds before every timed event on enabled calendars.
- **Persistent Header & Master Switch**: Keeps a global **ON/OFF** master switch and a pinned **All Events** header strip visible at the top of the popup above Today's Agenda and Calendars tabs.
- **Live Badge Countdown**: Updates the toolbar extension icon badge (`NOW`, `<1m`, `12m`, `2h`, `OFF`, `!`) dynamically.

> **Scope Notes:** By design, this extension does not parse video-call/meeting URLs, render "Join Meeting" buttons, create new calendar events, or play audio chimes.

---

## Windows 11 Setup Guide (Unpacked Chrome Developer Mode)

### Step 1 — Load the Extension Once to Get Your Extension ID
1. Download or clone this repository to a permanent folder on Windows 11 (for example, `C:\Extensions\google-calender-extension`).
2. Open Chrome and navigate to `chrome://extensions`.
3. Enable **Developer mode** (toggle in the top-right corner).
4. Click **Load unpacked** and select the folder containing `manifest.json`.
5. Locate **google-calender-extension** in the list and copy its **ID** (a 32-character string such as `abcdefghijklmnopqrstuvwxyzabcdef`).

> **Note on Locking the Extension ID (`"key"` field):**  
> `manifest.json` intentionally omits a placeholder `"key"` field because Chrome rejects unpacked manifests containing invalid RSA public keys. As long as you keep the extension in the same folder path on Windows 11, Chrome preserves the generated Extension ID across reloads. If you want an identical Extension ID across multiple PCs, click **Pack extension** in `chrome://extensions`, load the generated `.crx` or extract the base64 public key from the `.pem` file (`openssl rsa -in key.pem -pubout -outform DER | openssl base64 -A`), and add `"key": "<BASE64_PUBLIC_KEY>"` to `manifest.json`.

---

### Step 2 — Configure Google Cloud OAuth 2.0
1. Open [Google Cloud Console](https://console.cloud.google.com/) and create (or select) a project.
2. Go to **APIs & Services → Library**, search for **Google Calendar API**, and click **Enable**.
3. Go to **APIs & Services → OAuth consent screen**:
   - Choose **External** (or **Internal** if using a Workspace org), enter an app name (e.g., `google-calender-extension`) and support email.
   - Under **Scopes**, add `https://www.googleapis.com/auth/calendar.readonly`.
   - Under **Test users**, add your Google account email address (required while Publishing status is **Testing**).
4. Go to **APIs & Services → Credentials → Create Credentials → OAuth client ID**:
   - **Application type:** `Chrome Extension`
   - **Name:** `google-calender-extension (Windows 11)`
   - **Item ID:** Paste the 32-character **Extension ID** copied in Step 1.
   - Click **Create** and copy the generated **Client ID** (`...apps.googleusercontent.com`).

---

### Step 3 — Update `manifest.json` & Reload
1. Open `manifest.json` and replace `YOUR_GOOGLE_CLIENT_ID.apps.googleusercontent.com` inside `"oauth2"."client_id"` with your real Client ID:
   ```json
   "oauth2": {
     "client_id": "123456789012-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx.apps.googleusercontent.com",
     "scopes": [
       "https://www.googleapis.com/auth/calendar.readonly"
     ]
   }
   ```
2. Return to `chrome://extensions` and click the **Reload** icon on **google-calender-extension**.

---

### Step 4 — Windows 11 Notification Settings Check
To ensure Chrome desktop notifications stay visible on Windows 11:
1. Open **Windows Settings → System → Notifications**.
2. Ensure **Notifications** is **On** globally and **Google Chrome** is **On** in the app list.
3. Ensure **Do Not Disturb** / Focus sessions are not suppressing Chrome notifications when testing.

---

## Manual Verification Checklist (Chrome on Windows 11)

1. **Extension Load & OAuth Sign-In**
   - Load unpacked in `chrome://extensions` and pin the icon to the Chrome toolbar.
   - Click the toolbar icon → click **Connect Google Account** → complete Google OAuth consent.
   - Verify your account email appears in the header, **All Events** populates, and **Calendars** lists your accessible calendars.
2. **Per-Calendar Alert Toggles**
   - Switch to the **Calendars** tab and toggle one calendar OFF and back ON.
   - Verify events in the persistent **All Events** header and **Today's Agenda** update immediately.
3. **Persistent Reminder Notification (`requireInteraction: true`)**
   - Create a test event in Google Calendar starting in ~12 minutes with a **10-minute popup notification** reminder.
   - Click the sync button in the extension popup.
   - Wait until `T - 10 min` and confirm a persistent Chrome desktop notification appears on Windows 11 and remains visible until you click **Snooze 5 min** or **Dismiss**.
4. **1-Minute Pre-Start Pop-up Window**
   - Wait until `T - 1 min` (60 seconds before the test event starts).
   - Confirm a focused Chrome popup window (`reminder/reminder.html`) opens automatically showing the event title, time range, calendar badge, live countdown, **Snooze 5 min**, and **Dismiss** buttons.
   - Test **Snooze 5 min** (verify the popup re-opens 5 minutes later) and **Dismiss** (verify it closes cleanly without duplicate triggers).
5. **Global ON/OFF Master Switch**
   - Toggle the master switch in the popup header to **OFF**.
   - Verify the toolbar badge displays `OFF`, the paused banner appears in the popup, and upcoming notifications / 1-minute popups are suppressed until toggled back **ON**.
