import { AlertTriangle, Bell, Calendar, CheckCircle2, Clock, FolderTree, ShieldCheck, ToggleRight } from 'lucide-react';

const EXTENSION_FILES = [
  { path: 'manifest.json', role: 'Manifest V3 configuration, permissions, icons & OAuth2 client setup' },
  { path: 'background/service-worker.js', role: 'OAuth refresh, Calendar API sync, chrome.alarms scheduler, T-1m window & badge countdown' },
  { path: 'popup/popup.html / .css / .js', role: 'Sticky Master Switch & All Events header, Today’s Agenda, and per-calendar toggles' },
  { path: 'reminder/reminder.html / .css / .js', role: 'Dedicated focused popup window launched 60 seconds before event start' },
  { path: 'icons/icon16.png, icon48.png, icon128.png', role: 'Extension action & Windows 11 notification icons' },
  { path: 'README.md & MASTER_PROJECT_RECORD.md', role: 'Windows 11 Developer Mode + Google Cloud OAuth setup & continuity docs' },
];

const VERIFICATION_STEPS = [
  'Load the workspace root unpacked in chrome://extensions (Developer mode ON) on Windows 11.',
  'Copy the generated 32-char Extension ID into Google Cloud Console (Chrome Extension OAuth Client ID) with Calendar API enabled.',
  'Replace YOUR_GOOGLE_CLIENT_ID.apps.googleusercontent.com in manifest.json and reload the extension.',
  'Connect your Google account in the popup and toggle calendars independently.',
  'Verify persistent desktop notification (requireInteraction: true) at event reminder offset and focused popup window at T - 1 minute.',
];

export default function App() {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <div className="mx-auto max-w-4xl px-6 py-10">
        <header className="mb-8 flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-6">
          <div className="flex items-center gap-3.5">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm">
              <Calendar className="h-6 w-6" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                google-calender-extension
              </h1>
              <p className="text-sm text-slate-600">
                Manifest V3 Chrome Extension for Windows 11 — Setup &amp; Architecture Companion
              </p>
            </div>
          </div>

          <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700">
            <CheckCircle2 className="h-4 w-4" />
            MV3 Extension Files Ready
          </span>
        </header>

        <section className="mb-8 grid gap-4 sm:grid-cols-3">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Bell className="h-4 w-4 text-blue-600" />
              Persistent Alerts
            </div>
            <p className="text-xs leading-relaxed text-slate-600">
              Respects Google Calendar per-event reminder offsets with <code className="rounded bg-slate-100 px-1 py-0.5">requireInteraction: true</code> and Snooze/Dismiss buttons.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Clock className="h-4 w-4 text-red-600" />
              1-Minute Focused Popup
            </div>
            <p className="text-xs leading-relaxed text-slate-600">
              Opens a focused <code className="rounded bg-slate-100 px-1 py-0.5">chrome.windows.create</code> popup 60 seconds before timed events start.
            </p>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-900">
              <ToggleRight className="h-4 w-4 text-emerald-600" />
              Master Switch &amp; Header
            </div>
            <p className="text-xs leading-relaxed text-slate-600">
              Persistent global ON/OFF toggle, pinned All Events header section, live toolbar countdown badge, and per-calendar switches.
            </p>
          </div>
        </section>

        <section className="mb-8 rounded-xl border border-amber-200 bg-amber-50 p-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
            <div className="text-sm text-amber-950">
              <p className="font-semibold">Chrome Extension Runtime Notice</p>
              <p className="mt-1 text-xs leading-relaxed text-amber-900">
                Chrome Extension APIs (<code className="rounded bg-amber-100 px-1">chrome.identity</code>,{' '}
                <code className="rounded bg-amber-100 px-1">chrome.alarms</code>,{' '}
                <code className="rounded bg-amber-100 px-1">chrome.notifications</code>, and{' '}
                <code className="rounded bg-amber-100 px-1">chrome.windows</code>) run inside Chrome when loaded unpacked via{' '}
                <code className="rounded bg-amber-100 px-1">chrome://extensions</code> on Windows 11, not inside a browser preview tab.
              </p>
            </div>
          </div>
        </section>

        <div className="grid gap-6 md:grid-cols-2">
          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-900">
              <FolderTree className="h-4 w-4 text-blue-600" />
              Extension File Manifest
            </div>
            <ul className="space-y-3">
              {EXTENSION_FILES.map((item) => (
                <li key={item.path} className="border-b border-slate-100 pb-2.5 last:border-none last:pb-0">
                  <div className="font-mono text-xs font-semibold text-slate-900">{item.path}</div>
                  <div className="mt-0.5 text-xs text-slate-600">{item.role}</div>
                </li>
              ))}
            </ul>
          </section>

          <section className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="mb-3 flex items-center gap-2 text-sm font-bold text-slate-900">
              <ShieldCheck className="h-4 w-4 text-emerald-600" />
              Windows 11 Setup &amp; Test Steps
            </div>
            <ol className="space-y-2.5 text-xs leading-relaxed text-slate-700">
              {VERIFICATION_STEPS.map((step, index) => (
                <li key={step} className="flex gap-2.5">
                  <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-100 text-[11px] font-bold text-slate-700">
                    {index + 1}
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
          </section>
        </div>
      </div>
    </div>
  );
}
