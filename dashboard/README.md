# PainSense dashboard

The caregiver's screen. It shows every bed on the ward with a live pain score, and when the bedside phone raises a pain alert it shows it, says it out loud, and lets a nurse acknowledge it. It is built for a nurse who must notice an alert within 10 seconds, often at night, often without looking at the screen.

It talks to the backend only through the messages in [`shared/CONTRACT.md`](../shared/CONTRACT.md). It can also run entirely on its own with simulated patients (mock mode), so it can be demoed without the backend or a bedside phone.

## Run it

You need Node 20 or newer.

```powershell
cd dashboard
npm install
```

**Demo on its own (mock mode):**

```powershell
$env:VITE_USE_MOCK = 'true'; npm run dev
```

Open http://localhost:5173. You get the four sample patients from `shared/mock/`. About 12 s after loading, a patient starts rising, holds above 6 for 10 s, and raises an alert, and then another patient does the same every 45 s. Click **Enable sound** once, because browsers block audio until you interact with the page, and you will hear each alert.

**Against the backend:**

```powershell
Copy-Item .env.example .env.local   # then edit VITE_BACKEND_URL if the backend is not on localhost:8000
npm run dev
```

If the backend can't be reached, the dashboard does not sit on an empty screen. After two failed connection attempts it switches to mock mode and shows a banner saying so, with a **Try the backend again** button.

**Other commands:**

| Command | What it does |
|---|---|
| `npm run dev` | Development server on port 5173 with instant reload |
| `npm test` | Runs every test once (Vitest) |
| `npm run build` | Type-checks everything, then builds static files into `dist/` (for Vercel) |
| `npm run preview` | Serves the built `dist/` locally, to check the production build |

### Configuration (`.env.example`)

| Variable | Meaning |
|---|---|
| `VITE_BACKEND_URL` | Where FastAPI runs, e.g. `http://localhost:8000`. The WebSocket URL is made from it (`http` becomes `ws`, `https` becomes `wss`). |
| `VITE_USE_MOCK` | `true` means never contact the backend and use simulated data. Anything else means connect to the backend and fall back to mock mode if it isn't there. |

Vite reads only variables that start with `VITE_`, and bakes them into the page at build time. Set them in Vercel's project settings for the deployed version.

## What you see

- **Header:** the connection indicator (*Live*, *Connecting*, *Reconnecting in 4 s*, or *Demo data*, shown as a filled dot or hollow ring plus words), **Enable sound** when the browser still needs a click, the **Voice on/off** toggle, and the dark/light theme toggle. The browser tab title changes to `(2) Pain alert · PainSense ward`, so an alert is visible even when the tab is in the background.
- **Ward overview:** one card per bed, in a fixed order. Each shows the name, bed, condition, language, a 0–10 gauge with the band in words (*Calm*, *Watch*, *Pain*), the current pain cues in plain English with an icon for where they came from (face, body or sound), whether the bedside phone is online, and how long ago the last reading arrived. A card with an open alert gets a solid yellow header and a thick yellow frame. It is the only yellow surface on the grid.
- **Open alerts (right column, or on top on a tablet):** every open alert, oldest first, because the patient who has waited longest should be seen first. Each shows the patient, score, the English explanation, the explanation in the patient's language, whether the patient confirmed by blinking, the pain cues, how long the signs lasted, and how long the alert has been waiting. Below that is **Acknowledge**, followed by the last five acknowledgements with who acknowledged and the response time.
- **Patient page** (click a card, `#/patient/bed-01`): the score over the last 10 minutes as a line chart, with the alert level (6) and alert moments marked in yellow, plus the alert history from `GET /api/alerts?patient_id=…` with the response time of each (`acked_at − created_at`) and the average.

### Alerts you can hear

1. A short two-tone chime, made in the browser with Web Audio, so there is no sound file to load.
2. Then the alert's `audio_url` (the ElevenLabs voice clip) if the backend sent one. If not, or if the clip fails, the browser's built-in voice (`speechSynthesis`) reads *"Ward 3, Bed 1, Lakshmi R. Possible pain: …"*. The bed and name come first so a nurse in the corridor knows where to go.
3. While an alert stays open, it is announced again every 60 s.
4. Browsers refuse to play sound until the person has clicked or pressed a key on the page (the "autoplay policy"). Until then the header shows **Enable sound**. Alerts that arrive before that are queued and played the moment sound is enabled. Any click on the page also counts.
5. **Voice off** stops speech immediately. Turning it back on announces any alerts that are still open.

### Acknowledging

The first time, **Acknowledge** asks for the nurse's name and remembers it on this device (`localStorage`). After that, one click acknowledges, with "As Nurse Priya · Change" underneath so the next shift can switch names. The dashboard calls `POST /api/alerts/{id}/ack` and updates the screen from the response at once, so it does not wait for the backend's `alert_ack` broadcast. Applying the same ack twice is harmless, so the broadcast that follows changes nothing. If the call fails, the error is shown and the button can be pressed again.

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
| **IBM Plex Sans + Plex Mono** (`@fontsource`) | Clear, clinical-looking type. The mono face, with tabular figures, keeps changing numbers from jittering sideways. The fonts are bundled with the app, so they work on a hospital network without internet. Tamil and Hindi text fall back to the system's Indic fonts. |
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
| `index.html` | The page shell. Dark theme by default. |
| `vite.config.ts` | Vite and test setup, port 5173, and the `@shared` alias that imports `../shared` (mock data, schema) directly instead of copying it. |
| `.env.example` | The two settings above. |
| `src/main.tsx` | Loads the fonts and CSS and starts React. |
| `src/index.css` | Tailwind and the design tokens: dark and light colour sets, fonts, easing, the single entrance animation, and the focus ring. |
| `src/App.tsx` | Page layout: header, mock banner, ward or patient page, and the alert column. Also sets the tab title and the theme. |
| `src/types.ts` | The contract as TypeScript types, with `snake_case` field names exactly as on the wire. |
| `src/state/ward.ts` | `wardReducer` for `snapshot`, `tick`, `alert`, `alert_ack` and `bedside_status`. Keeps the last 10 minutes of scores per patient. Selectors: open alerts oldest first, recently acked, and bedside connectivity (online / no signal for 5 s or more / offline / not seen yet). |
| `src/api/backend.ts` | The `Backend` interface that both the real and the mock backend implement. |
| `src/api/socket.ts` | WebSocket client: reconnects forever with backoff of 1, 2, 4, 8, then 15 s maximum, ±20% jitter so many screens don't reconnect at once, and resets after a successful connection. It ignores malformed frames. |
| `src/api/rest.ts` | `fetch` wrappers for patients, alerts, ack and health. Shows FastAPI's `{ detail }` message on errors. |
| `src/api/live.ts` | The real backend: the socket plus REST. It reports "unreachable" after two failed first attempts, which triggers mock mode. |
| `src/mock/mockBackend.ts` | The simulated ward. It starts from `shared/mock/`, with sample times shifted to "now", backfills 3 minutes of readings so the chart isn't empty, then ticks every second. It raises an alert about every 45 s, taking patients in turn and following the real 10-second rule, and writes explanations in English plus Tamil or Hindi. Bed 4's phone drops offline for 8 s now and then. Acks work and broadcast `alert_ack`. |
| `src/hooks/useWard.ts` | Chooses mock or live, connects, and runs the reducer. Exposes `ack()`. |
| `src/hooks/useAnnouncer.ts` | Chime, voice clip or browser voice, reminders, the autoplay unlock, and mute. |
| `src/hooks/useNow.ts`, `useLocalStorage.ts`, `useHashRoute.ts` | A ticking clock for "time since" labels, settings that survive reloads (nurse name, theme, voice), and the two-screen hash route. |
| `src/lib/reasons.ts` | Every reason code mapped to short English ("Brows pulled down") plus its source (face, body or sound). Unknown future codes are still shown, as words. |
| `src/lib/bands.ts` | Score bands: calm < 4, watch 4–6, pain ≥ 6 (the same 6 the bedside uses for alerts). |
| `src/lib/labels.ts`, `time.ts`, `config.ts` | Display names for conditions, languages and confirmation; duration formatting and response time; env settings and URL building. |
| `src/components/Header.tsx`, `ConnectionIndicator.tsx`, `ModeBanner.tsx` | The top bar, the live/reconnecting/demo indicator, and the "this is demo data" banner. |
| `src/components/WardGrid.tsx`, `PatientCard.tsx` | The ward overview and one bed's card. |
| `src/components/ScoreGauge.tsx` | The half-circle 0–10 gauge with the band in words and an icon. It is an ARIA `meter`, so screen readers read "Pain score 7.1 out of 10, Pain". |
| `src/components/Reasons.tsx`, `BedsideStatus.tsx` | Pain-cue chips; online/offline as icon plus words. |
| `src/components/AlertQueue.tsx`, `AlertPanel.tsx`, `AckControl.tsx` | The alert column, one alert, and the acknowledge button with the remembered name. |
| `src/components/PatientDetail.tsx` | Patient page: the chart and alert history with response times. |
| `src/**/*.test.ts(x)` | Tests (see below). |

## Tests

`npm test` runs 64 tests:

- **`state/ward.test.ts`:** the reducer for every message type: snapshot (initial load, and a reconnect keeping chart history while dropping stale alerts), tick (history, the 10-minute trim, out-of-order ticks, unknown patients), alert (queue order, duplicates), alert_ack (and unknown ids), bedside_status, reset, plus the connectivity rules.
- **`lib/reasons.test.ts`:** every reason code in the contract schema has a short label with no underscores and a source, with no extras, and unknown codes are still readable.
- **`lib/bands.test.tsx`:** band boundaries at 4 and 6, score formatting and clamping, and that the gauge states the band in words.
- **`components/AckControl.test.tsx`:** the alert panel's content (both explanations, confirmation wording, age), and the ack flow: first-time name prompt, remembered name with one click, "Change", and a failed ack followed by a retry.
- **`api/socket.test.ts`:** backoff timing and jitter, and reconnecting after a failure and after a drop (only the never-connected case counts as unreachable), with no reconnect after stopping.
- **`test/contract.test.ts`:** with ajv, every patient, tick and alert in `shared/mock/` validates against `shared/contract.schema.json`, and so does everything the mock backend emits over 200 simulated seconds (snapshot, ticks, alerts, bedside_status, alert_ack, ack responses).

## Design decisions

**Blue and yellow, each with one job.**
- **Yellow means a patient needs someone:** open-alert headers and frames, the pain band of the gauge, the alert level on the chart, and the "Open" tag in the history. It is used nowhere else, so when yellow appears, it means something.
- **Blue is the single accent:** the Acknowledge and Enable sound buttons, the live dot, and the watch band.
- **Everything else is a neutral graphite grey.** The demo banner is deliberately blue and grey, not yellow, because demo data is not an emergency.

**Dark by default.** A bright screen in a dark ward at night is glaring and wakes patients, and at night the yellow alert stands out more against dark grey. Depth comes from small steps in surface colour and hairline borders instead of shadows. The light theme (sun/moon button) is for daytime and bright rooms, and the choice is remembered.

**Readable from across the room.** Scores are 40px mono numbers with tabular figures, alert names are 24px, and the alert header is a solid yellow band whose shape can be seen before the text can be read.

**Never colour alone.** Bands are written out (*Calm*, *Watch*, *Pain*) with an icon. Online/offline uses Wi-Fi icons and words. The live indicator is a filled dot or a hollow ring plus words. Confirmation uses an open or crossed-out eye plus words. Blue and yellow were checked to stay distinct under protanopia, deuteranopia and tritanopia.

**Contrast.** Body text is #ededed on #19191b, roughly 15:1. Muted text is #85858b, above 4.5:1. Yellow text is used on dark only; in the light theme it becomes a dark amber (#8a5a00), because bright yellow text on white is unreadable. Text on yellow surfaces is near-black.

**Keyboard.** Everything is a real link or button in a sensible order. There is a "Skip to content" link, a visible focus ring everywhere, Enter submits the name, and the name field is focused as soon as it appears.

**Screen readers.** A live region announces new alerts, the gauge is a `meter` with a spoken value, Tamil and Hindi text carry a `lang` attribute so they are read in the right voice, and the chart has a text summary.

**Calm motion.** A new alert rises 8px and fades in once (360 ms). Nothing pulses or loops: a constantly blinking card is tiring on a night shift and soon gets ignored. The sound and the reminders do the job of getting attention. Motion is turned off for people who have asked their system for reduced motion.

**Stable layout.** Cards never re-sort when scores change, so a nurse's memory of "bed 2 is top right" stays true. On a laptop, alerts are in a fixed right column that stays visible while scrolling. On a tablet (under 1024px), the alert column moves above the ward grid.

### unslop guide, what was applied

The look follows [unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky (CC BY 4.0). Applied:

- **Spacing:** a 4px grid only, with no arbitrary pixel values for spacing. Cards have 20px padding, page edges 24–32px, gaps between groups 16–24px, and the header is 64px tall. Sibling cards share padding and row heights.
- **Colour:** one neutral graphite ramp for every surface, border and text, taken from the guide's dark ramp (#0f0f10 bar, #141415 page, #19191b card, #232325 raised). There are three text roles only (primary, secondary, muted), hairline borders at about 8% opacity, and one accent (blue) with yellow as a reserved status colour. There are no gradients, glows, coloured shadows or blobs.
- **Type:** one family (IBM Plex Sans) plus a mono for figures (Plex Mono, tabular). Weights are 400 and 500, with 600 only for the alert header. Hierarchy comes from size and colour. Everything is sentence case, with no uppercase tracked labels, no italics and no negative letter spacing on small text.
- **Icons:** one set (lucide) at 14–18px with a thin stroke, coloured with the text roles. There are no emoji anywhere.
- **Copy:** plain, specific labels ("Ward overview", "Open alerts", "No patient is waiting for help"). There are no exclamation marks, no greetings and no trailing periods on labels or buttons. Changes say what they compare ("Average response 1 min 28 s over 3 acknowledged"). Mock data uses realistic names, beds and sentences.
- **Components:** controls have a 10px radius, cards 16px and tags 6px, with no pill-shaped everything. The primary button is a solid accent with a subtle inset top highlight, and secondary controls are hairline-bordered. Active states are a small surface step.
- **Charts:** one main chart, a line for a trend, a muted grid with muted mono axis labels, and one colour on the series that matters. There is no legend for a single series.
- **Motion:** one easing curve (`cubic-bezier(0.22, 1, 0.36, 1)`), 150 ms for hover and press, and one entrance. There is no `animate-pulse`, no `transition-all` and no scale on hover. Press is a 0.98 scale.
- **"Would it fit another product?" check:** the signature is the solid yellow alert band and the bed-and-name voice line. Both come from this product's job, not a template.

## Known gaps and contract notes

These are things the contract does not say, and how the dashboard handles them for now:

- **No display bands in the contract.** The calm/watch/pain thresholds (4 and 6) are the dashboard's own choice; 6 matches the alert rule.
- **The snapshot has no bedside online status and no last tick.** After a reload, every card shows "Bedside not seen yet" until the first tick or `bedside_status` arrives. Adding `online` (and maybe `last_tick`) per patient to the snapshot would fix this.
- **No message for a new patient.** `POST /api/patients` doesn't broadcast anything. If a tick arrives for an unknown `patient_id`, the dashboard shows a placeholder card named by its id until the next snapshot. A `patient_added` message, or including patients in a reconnect, would fill in the name.
- **The snapshot has no recently acknowledged alerts,** so after a reload "Recently acknowledged" starts empty. The patient page still loads the full history over REST.
- **Re-acking an already acked alert** is not specified (200 with the existing alert, or 409?). The dashboard handles either: it shows the error message, or applies the returned alert.
- **`GET /api/audio/{id}.mp3`** is implied by `audio_url` but not listed in the REST table.
- **Schema strictness:** the `ws_dashboard_message` variants for snapshot, alert, alert_ack and bedside_status don't set `additionalProperties: false`, unlike tick and alert.

Not yet tested against the real backend: the live WebSocket, REST, CORS, ElevenLabs `audio_url` playback, and the reconnect behaviour against a restarting server. All of it is covered with fakes and the mock backend only.
