# PainSense dashboard

The caregiver's screen. It shows every bed on the ward with a live pain score, and when the bedside phone raises a pain alert it shows it, says it out loud, lets a nurse say "I'm on my way", and then asks what they found. It is built for a nurse who must notice an alert within 10 seconds, often at night, often without looking at the screen.

It talks to the backend only through the messages in [`shared/CONTRACT.md`](../shared/CONTRACT.md). It can also run on its own with simulated patients, without the backend or a phone.

## Run it

You need Node 20 or newer.

```powershell
cd dashboard
npm install
```

**Presenting (the demo page):** open `#/demo` (the **Demo** link in the header). It plays three scripted Track 03 stories through the real backend, or through the demo data when no backend is running. The code is in `src/demo/`: `engine.ts` applies the bedside's exact scoring and alert rules second by second, `scenarios.ts` holds the three stories and their captions, `sink.ts` sends ticks and the pain event like a bedside phone, `PhoneFace.tsx` draws the animated face, and `DemoStage.tsx` is the page. The script to present it is in [`docs/DEMO.md`](../docs/DEMO.md).

**Demo on its own (mock mode):**

```powershell
$env:VITE_USE_MOCK = 'true'; npm run dev
```

Open http://localhost:5173. You get the four sample patients from `shared/mock/`. About 12 s after loading, a patient starts rising, holds above 6 for 10 s, and raises an alert, and then another patient does the same every 45 s. Click **Turn on sound** once, because browsers block audio until you interact with the page, and you will hear each alert.

**With the backend** (on port 8000):

```powershell
npm run dev
```

Nurses sign in first (`docs/LIVE_WARD.md`). If the backend can't be reached, the page says so and keeps trying. It never shows sample patients by itself: someone has to press **Look around with sample patients**.

**Other commands:**

| Command | What it does |
|---|---|
| `npm run dev` | Development server on port 5173 with instant reload |
| `npm test` | Runs every test once (Vitest) |
| `npm run build` | Type-checks everything, then builds static files into `dist/`, which the backend serves when hosted (`docs/HOSTING.md`) |
| `npm run preview` | Serves the built `dist/` locally, to check the production build |

### Configuration (`.env.example`)

| Variable | Meaning |
|---|---|
| `VITE_BACKEND_URL` | Only for the dev server: where it forwards `/api` and `/ws`. Default `http://127.0.0.1:8000`. Set it in the terminal, not in a file. The page itself always uses its own address, because the sign-in cookie needs that. |
| `VITE_USE_MOCK` | `true` means never contact the backend and use simulated data. |

Vite bakes variables that start with `VITE_` into the page at build time.

## What you see

- **Summary:** one sentence that answers "is anyone waiting?", how the other beds are, the average response time, how many alerts were real pain, and who is on duty. The nurse's name is set here once per shift, so nobody types while a patient waits.
- **Needs help (left, or first on a phone):** every open alert, longest wait first. Each starts with the bed, because that is where to go, then the name, the time waited, the explanation in English and in the patient's language, and the patient's answer (*Asking the patient now*, *Patient confirmed by blinking*, *Patient answered no. Please still check*, *No response*). One large button, **I'm on my way**, tells every screen that someone is going. Below it is the evidence: how strongly face, body and sound showed pain, and the signs seen.
- **What did you find?** After a visit: **Real pain** or **False alarm**, one press.
- **All beds:** search, **Alerts only** and **Add patient**, then one card per bed, in a fixed order: name, bed, condition, score on a calm/watch/pain scale, the last 10 minutes as a small line, the signs seen now, and whether the bedside phone is online. A card with an open alert gets a solid red top and frame.
- **Patient page** (click a card, `#/patient/bed-01`): the current reading, the last 10 minutes as a chart with the alert level and alerts marked, and past alerts with the answer, the nurse, the response time and what was found. If another patient needs help, a red bar at the top says so.
- **Header:** the connection (*Live*, *Connecting*, *Reconnecting in 4 s* or *Demo*), **Turn on sound** while the browser still needs a click, the voice toggle and the light/dark toggle. The browser tab title changes to `(2) Pain alert · PainSense ward`.

### Alerts you can hear

1. A short two-tone chime, made in the browser with Web Audio, so there is no sound file to load.
2. Then the alert's `audio_url` (the ElevenLabs voice clip) if the backend sent one. If not, or if the clip fails, the browser's built-in voice (`speechSynthesis`) reads *"Ward 3, Bed 1, Lakshmi R. Possible pain: …"*. The bed and name come first so a nurse in the corridor knows where to go.
3. While an alert stays open, it is announced again every 60 s.
4. Browsers refuse to play sound until the person has clicked or pressed a key on the page (the "autoplay policy"). Until then the header shows **Turn on sound**. Alerts that arrive before that are queued and played the moment sound is enabled. Any click on the page also counts.
5. **Voice off** stops speech immediately. Turning it back on announces any alerts that are still open.

### Acknowledging

**I'm on my way** uses the signed-in nurse's name. Without sign-in, it asks for a name the first time and remembers it on this device (`localStorage`). After that, one click acknowledges, with "As Nurse Priya · Change" underneath so the next shift can switch names. The dashboard calls `POST /api/alerts/{id}/ack` and updates the screen from the response at once, so it does not wait for the backend's `alert_ack` broadcast. Applying the same ack twice is harmless, so the broadcast that follows changes nothing. If the call fails, the error is shown and the button can be pressed again.

## How it's built

### Why each library

| Library | Why |
|---|---|
| **Vite** | Starts in under a second and reloads instantly while editing. It builds to plain static files that Vercel can host for free. |
| **React 19** | The screen has many parts that update every second (four gauges, timers, the queue). React redraws only the parts whose data changed. |
| **TypeScript** | The contract types live in `src/types.ts`. If a field is misspelled or a message type isn't handled, the build fails instead of the ward screen breaking at 3 a.m. |
| **Tailwind CSS 4** | Styles are written next to the markup, and the colours are defined once as theme tokens in `src/index.css`. Version 4 installs as a Vite plugin with no config file. |
| **Recharts** | A React charting library that is simple for one line chart with marker lines. It is only loaded when a patient page is opened, so the ward screen stays light. |
| **lucide-react** | One consistent set of line icons, and only the icons that are used get bundled. |
| **IBM Plex Sans** (`@fontsource`) | Clear, clinical-looking type with tabular figures, so changing numbers do not jump. Bundled with the app, so it works on a hospital network without internet. Tamil and Hindi text fall back to the system's Indic fonts. |
| **Vitest + Testing Library** | Vitest runs with the same setup as Vite, so tests need no separate build config. Testing Library tests components the way a nurse uses them: by visible text and roles, not internal details. |
| **ajv** | Checks the mock data and every simulated message against `shared/contract.schema.json`, so the demo can't drift from the contract. |

There is no router library and no state library. There are only two screens, so a hash URL (`#/patient/bed-01`) is enough, and it keeps the browser's Back button working with no server setup. A single `useReducer` holds all live state.

### How data flows

```
WebSocket /ws/dashboard ─┐                         ┌─→ ward grid, gauges
   (or MockBackend)      ├─→ wardReducer(state) ───┼─→ open-alert queue ─→ announcer (chime + voice)
REST ack response ───────┘     src/state/ward.ts   └─→ patient page (chart from kept ticks)
```

Every message from the backend goes through one pure function, `wardReducer`. Given the same state and message, it always returns the same new state, which is why it can be tested message by message without a browser or server.

### Files

| File | What it does |
|---|---|
| `index.html` | The page shell. Light theme by default. |
| `vite.config.ts` | Vite and test setup, port 5173, and the `@shared` alias that imports `../shared` (mock data, schema) directly instead of copying it. |
| `.env.example` | The two settings above. |
| `src/main.tsx` | Loads the fonts and CSS and starts React. |
| `src/index.css` | Tailwind and the design tokens: dark and light colour sets, fonts, easing, the single entrance animation, and the focus ring. |
| `src/App.tsx` | Page layout: header, mock banner, summary, work list and beds, or the patient page. Also sets the tab title and the theme. |
| `src/types.ts` | The contract as TypeScript types, with `snake_case` field names exactly as on the wire. |
| `src/state/ward.ts` | `wardReducer` for `snapshot` (including each bedside's online state and last tick), `tick`, `alert`, `alert_update`, `alert_ack`, `patient` and `bedside_status`, plus past alerts loaded over REST. Keeps the last 10 minutes of scores per patient. Selectors: open alerts oldest first, visits waiting for an outcome, recently acked, response and real-pain numbers, and bedside connectivity (online / no signal for 5 s or more / offline / not seen yet). |
| `src/api/backend.ts` | The `Backend` interface that both the real and the mock backend implement. |
| `src/api/socket.ts` | WebSocket client: reconnects forever with backoff of 1, 2, 4, 8, then 15 s maximum, ±20% jitter so many screens don't reconnect at once, and resets after a successful connection. It ignores malformed frames. |
| `src/api/rest.ts` | `fetch` wrappers for patients, alerts, ack, outcome and health. Shows FastAPI's `{ detail }` message on errors. |
| `src/api/live.ts` | The real backend: the socket plus REST. |
| `src/api/request.ts`, `src/components/AuthGate.tsx` | Sign-in, and the calls only the real backend has. |
| `src/components/PatientRegistration.tsx`, `IntegrationPanel.tsx` | Add a patient. Test the AI keys. |
| `src/mock/mockBackend.ts` | The simulated ward. It starts from `shared/mock/`, with sample times shifted to "now", backfills 3 minutes of readings so the chart isn't empty, then ticks every second. It raises an alert about every 45 s, taking patients in turn and following the real 10-second rule, adds the patient's answer 9 s later like the real bedside, and writes explanations in English plus Tamil or Hindi. Bed 4's phone drops offline for 8 s now and then. Acks and outcomes work and are broadcast. |
| `src/hooks/useWard.ts` | Connects to the real backend or the sample patients, loads past alerts, and runs the reducer. Exposes `ack()` and `recordOutcome()`. |
| `src/hooks/useAnnouncer.ts` | Chime, voice clip or browser voice, reminders, the autoplay unlock, and mute. |
| `src/hooks/useNow.ts`, `useLocalStorage.ts`, `useHashRoute.ts` | A ticking clock for "time since" labels, settings that survive reloads (nurse name, theme, voice), and the two-screen hash route. |
| `src/lib/reasons.ts` | Every reason code mapped to short English ("Brows pulled down") plus its source (face, body or sound). Unknown future codes are still shown, as words. |
| `src/lib/bands.ts` | Score bands: calm < 4, watch 4–6, pain ≥ 6 (the same 6 the bedside uses for alerts). |
| `src/lib/labels.ts`, `time.ts`, `config.ts` | Display names for conditions, languages and confirmation; duration formatting and response time; env settings and URL building. |
| `src/components/Header.tsx`, `ConnectionIndicator.tsx`, `ModeBanner.tsx` | The top bar, the live/reconnecting/demo indicator, and the "this is demo data" banner. |
| `src/components/WardSummary.tsx`, `NurseName.tsx` | The sentence and numbers at the top; who is on duty. |
| `src/components/WardGrid.tsx`, `PatientCard.tsx`, `Sparkline.tsx` | The beds, one bed's card, and its 10-minute line. |
| `src/components/Button.tsx` | The one button, in three kinds and three sizes. |
| `src/components/ScoreGauge.tsx` | The score as a number, a word and a place on the 0-10 scale. It is an ARIA `meter`, so screen readers read "Pain score 7.1 out of 10, Pain". |
| `src/components/Reasons.tsx`, `SignalBars.tsx`, `BedsideStatus.tsx` | The signs seen; how strong face, body and sound were; phone online or offline. |
| `src/components/AlertQueue.tsx`, `AlertPanel.tsx`, `AckControl.tsx`, `OutcomeControl.tsx` | The work list, one alert, "I'm on my way" with the remembered name, and real pain / false alarm. |
| `src/components/PatientDetail.tsx` | Patient page: the chart and alert history with response times. |
| `src/**/*.test.ts(x)` | Tests (see below). |

## Tests

`npm test` runs 75 tests:

- **`state/ward.test.ts`:** the reducer for every message type: snapshot (initial load, and a reconnect keeping chart history while dropping stale alerts), tick (history, the 10-minute trim, out-of-order ticks, unknown patients), alert (queue order, duplicates), alert_update, alert_ack (and unknown ids), past alerts, outcomes and the numbers made from them, bedside_status, reset, plus the connectivity rules.
- **`lib/reasons.test.ts`:** every reason code in the contract schema has a short label with no underscores and a source, with no extras, and unknown codes are still readable.
- **`lib/bands.test.tsx`:** band boundaries at 4 and 6, score formatting and clamping, and that the gauge states the band in words.
- **`components/AckControl.test.tsx`:** the alert panel's content (both explanations, confirmation wording, age), and the ack flow: first-time name prompt, remembered name with one click, "Change", and a failed ack followed by a retry. Also the "still asking" wording and the outcome buttons.
- **`api/socket.test.ts`:** backoff timing and jitter, and reconnecting after a failure and after a drop (only the never-connected case counts as unreachable), with no reconnect after stopping.
- **`test/contract.test.ts`:** with ajv, every patient, tick and alert in `shared/mock/` validates against `shared/contract.schema.json`, and so does everything the mock backend emits over 200 simulated seconds (snapshot, ticks, alerts, answers, outcomes, bedside_status, alert_ack, ack responses).

## Design decisions

**A work list, not a wall of numbers.** The page is ordered by what a nurse does: see who is waiting, go, say what was found. The beds come second. Everything needed to act is above the button, and the evidence is below it.

**Three colours with one meaning each.** Green is calm, amber is watch, red is pain, the same on the bedside phone. A solid red surface means a patient is waiting, and nothing else uses it. Blue is for things you can press. Navy and yellow are the brand: the header, the logo, the demo notice.

**Never colour alone.** Bands are written out (*Calm*, *Watch*, *Pain*) with an icon and a position on the scale. Online and offline use icons and words. The connection is a filled dot or a hollow ring plus words.

**Light by default, dark for the night.** The light theme is easier to read in a bright ward and on a projector. The dark theme (moon button) is for a ward at night. The choice is remembered.

**Readable from a distance.** Beds in alerts are 26px on solid red, scores 40px, normal text 16px. Nothing is smaller than 13px.

**Big targets.** "I'm on my way" is 56px tall and most other buttons 44px. A nurse may have gloves on, or be walking.

**Keyboard and screen readers.** Everything is a real link or button in a sensible order, with a "Skip to content" link and a visible focus ring. A live region announces new alerts, the score is a `meter` with a spoken value, Tamil and Hindi text carry a `lang` attribute, and the chart has a text summary.

**Calm motion.** A new alert rises 8px and fades in once. Nothing pulses or loops: a blinking card is tiring on a night shift and soon gets ignored. The sound and the reminders do the job of getting attention. Motion is off for people who asked their system for reduced motion.

**Stable layout.** Beds never re-sort when scores change, so a nurse's memory of "bed 2 is next to bed 1" stays true.

The look follows the [unslop](https://github.com/heydamir/unslop) guide by Damir Sokolovsky (CC BY 4.0): one type family, a 4px grid, no decoration without a job, plain labels.

## Known gaps and contract notes

These are things the contract does not say, and how the dashboard handles them for now:

- **Fixed in the contract since:** display bands, bedside online state and last tick in the snapshot, a `patient` message for new patients, re-ack behaviour (200 with the first ack), the audio endpoint, and strict WebSocket message schemas. The dashboard now uses the snapshot's `bedsides` list and the `patient` message.
- **The snapshot lists open alerts only,** so the dashboard loads past ones from `GET /api/alerts` when it connects. Visits without an outcome, the finished list and the numbers survive a reload.

Checked against the real backend: the live WebSocket, REST, CORS, alerts arriving and acknowledging. Not yet checked: ElevenLabs `audio_url` playback (needs a key) and reconnecting while the server restarts.
