# PainSense message contract

This file is the single source of truth for every message between **bedside**, **backend** and **dashboard**.
If code and this file disagree, the code is wrong. To change a message, change this file and
[`contract.schema.json`](contract.schema.json) first, in the same commit.

## General rules

- JSON everywhere, with `snake_case` field names.
- Times are ISO 8601 UTC strings, e.g. `"2026-12-15T21:04:05.123Z"`.
- `score` is a number from 0 to 10 (one decimal place). Signal values are numbers from 0 to 1.
- IDs are strings. `patient_id` is short and readable: lowercase letters, digits and `-`, 1–32 characters (`"bed-01"`). The same rule applies wherever a `patient_id` appears. `alert_id` is a UUID made by the backend.
- `reasons` lists never repeat a code.
- `language` is one of `"en"`, `"ta"` (Tamil), `"hi"` (Hindi).
- Every WebSocket message has a `type` field that says which message it is.

## Shared objects

### Patient
```json
{
  "patient_id": "bed-01",
  "name": "Lakshmi R",
  "bed": "Ward 3 · Bed 1",
  "language": "ta",
  "condition": "dementia"
}
```
`condition` is one of `"stroke"`, `"dementia"`, `"autism"`, `"icu"`, `"other"`.

### Signals
```json
{ "face": 0.72, "body": 0.35, "sound": 0.80 }
```
Each value is the 0–1 strength of pain cues from that source over the last second.

### Reason codes
A short, fixed list, so Gemini and the dashboard always receive the same words:

| code | meaning |
|---|---|
| `brow_lowering` | Brows pulled down |
| `eye_tightening` | Eyes squeezed / narrowed |
| `nose_wrinkle` | Nose wrinkled |
| `lip_raise` | Upper lip raised |
| `mouth_open_tense` | Mouth open and tense |
| `restlessness` | A lot of body movement |
| `guarding` | Hand held on one body area |
| `rocking` | Repeated rocking movement |
| `groaning` | Groaning or moaning |
| `crying` | Crying or whimpering |
| `screaming` | Screaming or shouting |
| `heavy_breathing` | Gasping or wheezing |

### Confirmation
`"pending"` (the patient is being asked right now), `"yes"` (patient blinked twice), `"no"` (patient closed the eyes for about two seconds and opened them again) or `"no_response"`. A `"no"` never closes the alert: the caregiver still goes and looks.

### Outcome
What the caregiver found at the bedside: `"real_pain"` or `"false_alarm"`. `null` until someone answers.

## 1. Bedside → backend

### WebSocket `ws://<backend>/ws/bedside/{patient_id}`: live tick, once per second
```json
{
  "type": "tick",
  "patient_id": "bed-01",
  "ts": "2026-12-15T21:04:05.123Z",
  "score": 6.4,
  "signals": { "face": 0.72, "body": 0.35, "sound": 0.80 },
  "reasons": ["brow_lowering", "groaning"],
  "available": { "face": true, "body": true, "sound": true }
}
```
`available` (optional) says which senses the phone could use at that moment. A signal of 0 with `false` here means "could not see or hear", not "no pain", and the dashboard shows it that way. When it is missing, all three are taken as working.

The backend does not store ticks. It forwards each one to dashboards so the live gauge moves, and remembers only the latest tick per patient for the dashboard snapshot.

Rules:
- The `patient_id` in the tick must equal the one in the URL. A tick that doesn't, or that fails validation, is dropped (logged, no error sent back).
- Nobody signed in: the backend accepts the socket, then closes it with code **4401** (section 4).
- An unknown `patient_id` in the URL: the backend accepts the socket, then closes it with code **4404**.

### `POST /api/events`: pain event, sent as soon as the alert rule fires
The phone does not wait for the blink check: the caregiver is told first, and the answer follows as a confirmation (below).
```json
{
  "event_id": "6f1c2a9e-1c1b-4c55-9a35-0f0f3b1d2e11",
  "patient_id": "bed-01",
  "ts": "2026-12-15T21:04:15.000Z",
  "score": 7.1,
  "signals": { "face": 0.78, "body": 0.40, "sound": 0.85 },
  "reasons": ["brow_lowering", "eye_tightening", "groaning"],
  "duration_s": 5,
  "confirmed": "pending"
}
```
- `event_id` (optional) is a UUID made by the phone. The alert gets the same id. Sending the same event again returns the existing alert and creates nothing, so the phone can safely retry until it gets an answer.
- `duration_s` is how many seconds the smoothed score was at or above the alert threshold (5.5), in total within the last 20 seconds, and at least the 3 seconds that the score is averaged over.
- `confirmed` is `"pending"` when the patient is still being asked. A final answer is accepted too.
- `practice` (optional, default `false`) is `true` for an alert made with the "Try the alert" button. The alert carries it too, the dashboard marks it "Practice alert", the voice clip starts with "Practice", and it is left out of the training export.

Response `201`: the created **Alert** (see below).

### `POST /api/requests`: the patient asks for something
```json
{ "request_id": "0b8e1a52-6d0f-4a0e-9d0c-3f6a5b7c8d9e", "patient_id": "bed-01", "need": "pain", "place": "belly" }
```
`need` is `water`, `position`, `pain`, `temperature`, `toilet`, `nurse`, or `hand` (the camera saw a raised hand). `place` is only for `pain`: `head`, `chest`, `belly`, `arms`, `legs`, `back` or `unsure`. The answer is an **Alert** with `request: { "need", "place" }`, score 0 and no signals, because nothing was detected. `request` is `null` for a pain alert. Sending the same `request_id` again returns the same alert. Such an alert gets no outcome and is left out of the shift note and the training export.

### `POST /api/alerts/{alert_id}/confirmation`: the patient's answer
```json
{ "confirmed": "yes" }
```
`confirmed` is `"yes"`, `"no"` or `"no_response"`. The backend adds the answer to both explanations and broadcasts `alert_update`. Only a `"pending"` alert changes; repeating the call returns `200` with the alert unchanged.

### `GET /api/tts/prompt?patient_id=bed-01`: the question the phone speaks
Returns `audio/mpeg`: "Are you in pain?" and how to answer, in the patient's language. The backend makes each clip once.
Without an ElevenLabs key it returns `204 No Content`, and the bedside page uses the browser's `speechSynthesis` with this text:

| language | text |
|---|---|
| en | Are you in pain? Blink twice for yes. Close your eyes for two seconds for no. |
| ta | உங்களுக்கு வலிக்கிறதா? ஆம் என்றால் இரண்டு முறை கண் சிமிட்டுங்கள். இல்லை என்றால் இரண்டு விநாடிகள் கண்களை மூடி வைத்திருங்கள். |
| hi | क्या आपको दर्द हो रहा है? हाँ के लिए दो बार पलकें झपकाइए। ना के लिए दो सेकंड तक आँखें बंद रखिए। |

### Backend → bedside, on the same WebSocket: `help_coming`
Sent to every phone of a patient when a caregiver acknowledges that patient's alert, so the patient hears that help is on the way. The phone plays `audio_url` (ElevenLabs), or speaks `text` with `speechSynthesis` when it is `null`, and shows `text` on screen.
```json
{
  "type": "help_coming",
  "patient_id": "bed-01",
  "alert_id": "6f1c2a9e-1c1b-4c55-9a35-0f0f3b1d2e11",
  "acked_by": "Nurse Priya",
  "language": "ta",
  "text": "உதவி வருகிறது. Nurse Priya வந்துகொண்டிருக்கிறார்.",
  "audio_url": "/api/audio/6f1c2a9e-1c1b-4c55-9a35-0f0f3b1d2e11-help.mp3",
  "ts": "2026-12-15T21:05:02.000Z"
}
```
The backend sends it right after the acknowledgement; making the voice clip never delays the ack itself.

## 2. Backend → dashboard

### WebSocket `ws://<backend>/ws/dashboard`
On connect, the backend sends a snapshot:
```json
{
  "type": "snapshot",
  "patients": [Patient],
  "open_alerts": [Alert],
  "bedsides": [
    { "patient_id": "bed-01", "online": true, "last_tick": Tick },
    { "patient_id": "bed-02", "online": false, "last_tick": null }
  ]
}
```
`bedsides` has one entry per patient. `last_tick` is the latest tick the backend has seen for that patient since it started, or `null`. A reloaded dashboard can therefore show every card's status and score at once.
After that it sends:

**tick** (forwarded unchanged from the bedside):
```json
{ "type": "tick", "patient_id": "bed-01", "ts": "...", "score": 6.4, "signals": {...}, "reasons": [...] }
```

**alert** (a new alert was created):
```json
{ "type": "alert", "alert": Alert }
```

**alert_update** (the patient answered, or a caregiver recorded the outcome; replaces the alert with the same id):
```json
{ "type": "alert_update", "alert": Alert }
```

**alert_ack** (someone acknowledged an alert):
```json
{ "type": "alert_ack", "alert_id": "6f1c…", "acked_at": "2026-12-15T21:05:02.000Z", "acked_by": "Nurse Priya" }
```

**alert_explanation** (Gemini's wording replaced an alert's template sentence):
```json
{
  "type": "alert_explanation",
  "alert_id": "6f1c…",
  "explanation": "Possible pain: sustained grimacing and groaning for 12 seconds; the patient confirmed by blinking.",
  "explanation_local": "…",
  "explanation_source": "gemini"
}
```
An alert is sent at once with the template sentence (`explanation_source: "template"`). When Gemini is on, the backend asks it in the background, saves its wording on the alert and sends this message, usually within a few seconds. The dashboard replaces the text in place. It must not treat this as a new alert: no new sound and no new voice clip, because `audio_url` still holds the clip made from the template sentence. If Gemini fails or is slow, no message is sent and the template text stays.

**patient** (a patient was added, or replaced, through `POST /api/patients`):
```json
{ "type": "patient", "patient": Patient }
```

**bedside_status** (a bedside phone connected or disconnected):
```json
{ "type": "bedside_status", "patient_id": "bed-01", "online": true, "ts": "..." }
```

### Alert
```json
{
  "alert_id": "6f1c2a9e-1c1b-4c55-9a35-0f0f3b1d2e11",
  "patient_id": "bed-01",
  "created_at": "2026-12-15T21:04:15.400Z",
  "score": 7.1,
  "signals": { "face": 0.78, "body": 0.40, "sound": 0.85 },
  "reasons": ["brow_lowering", "eye_tightening", "groaning"],
  "duration_s": 12,
  "confirmed": "yes",
  "explanation": "Possible pain: grimacing and groaning for 12 seconds. Patient confirmed by blinking.",
  "explanation_local": "சாத்தியமான வலி: 12 விநாடிகள் முகம் சுளித்தல் மற்றும் முனகல். நோயாளி கண் சிமிட்டி உறுதிப்படுத்தினார்.",
  "explanation_source": "template",
  "language": "ta",
  "audio_url": "/api/audio/6f1c2a9e-1c1b-4c55-9a35-0f0f3b1d2e11.mp3",
  "status": "open",
  "acked_at": null,
  "acked_by": null,
  "outcome": null,
  "outcome_at": null
}
```
- `explanation` is always English. `explanation_local` is in the patient's `language`, or the same English text when `language` is `"en"`.
- `explanation_source` is `"template"` (our fixed sentence, used so the alert is never held up) or `"gemini"` (after an `alert_explanation` upgrade). Optional on input, defaults to `"template"`; the backend always sends it.
- `audio_url` is relative to the backend, or `null` when there is no ElevenLabs key. The dashboard then speaks `explanation` with `speechSynthesis`.
- The voice clip starts with the bed ("Ward 3, Bed 1. Possible pain: …"), so a caregiver knows where to go. It never contains the patient's name, because the text is sent to ElevenLabs. It is in English, or in the patient's language when the backend runs with `ALERT_VOICE=patient`.
- `status` is `"open"` or `"acked"`.

## 3. Dashboard → backend (REST)

| Method & path | Body | Returns |
|---|---|---|
| `GET /api/patients` | none | `[Patient]` |
| `POST /api/patients` | `Patient` | `201 Patient`. An existing `patient_id` is replaced. Either way a `patient` message is broadcast. |
| `GET /api/alerts?patient_id=bed-01&limit=50` | none | `[Alert]`, newest first (`patient_id` optional) |
| `POST /api/alerts/{alert_id}/ack` | `{ "acked_by": "Nurse Priya" }` | `200 Alert` (`status: "acked"`), and an `alert_ack` broadcast. Acking an already-acked alert returns `200` with the first ack unchanged and broadcasts nothing. |
| `POST /api/alerts/{alert_id}/outcome` | `{ "outcome": "real_pain" }` | `200 Alert`, and an `alert_update` broadcast. Can be called again to correct a mistake. |
| `GET /api/audio/{alert_id}-help.mp3` | none | `audio/mpeg`, the `help_coming` voice clip; `404` if there is none |
| `GET /api/audio/{alert_id}.mp3` | none | `audio/mpeg`, the alert's voice clip (the target of `audio_url`); `404` if there is none |
| `GET /api/patients/{patient_id}/handover?hours=12` | none | `200 Handover`: a short shift-handover summary of that patient's alerts (see below); `404` for an unknown patient |
| `GET /api/health` | none | `{ "ok": true, "gemini": bool, "elevenlabs": bool, "firebase": bool }` |

### Handover
```json
{
  "patient_id": "bed-01",
  "generated_at": "2026-12-16T07:00:00.000Z",
  "hours": 12,
  "summary": "The patient had 2 pain alerts overnight, both confirmed by blinking. A nurse answered in about 1 minute each time.",
  "summary_local": "…",
  "language": "ta",
  "source": "gemini",
  "stats": { "alerts": 2, "confirmed": 2, "open": 0, "median_response_s": 62 }
}
```
The text sent to Gemini has no patient name, bed or nurse name. `summary` is English; `summary_local` is in the patient's language (same text for `"en"`). `source` is `"gemini"`, or `"template"` when Gemini is off or fails. `median_response_s` is `null` when no alert was acknowledged.

## 4. Sign-in

Nurses sign in on the dashboard and on the phone. Every `/api/` call except `health`, `login` and `register` needs it and otherwise returns `401`; both WebSockets are accepted and then closed with code **4401**. When the backend runs with `AUTH_REQUIRED=false`, nobody has to sign in.

| Method & path | Body | Returns |
|---|---|---|
| `POST /api/auth/register` | `{ "email", "password", "name", "invite_code" }` | `201 User`, signed in. `403` for a wrong invite code, `409` if the account exists |
| `POST /api/auth/login` | `{ "email", "password" }` | `200 User`, signed in. `401` if they do not match |
| `GET /api/auth/me` | none | `200 User` or `401`. `name` is empty when sign-in is switched off |
| `POST /api/auth/logout` | none | `200 { "ok": true }` |

`User` is `{ "email": "priya@example.com", "name": "Nurse Priya" }`. Passwords have 12 to 128 characters.

- The session is an HttpOnly cookie, so the page and the backend must share one address. The dev servers forward `/api` and `/ws`; when hosted, the backend serves both pages.
- A session ends after 8 hours **without use**. Open WebSockets count as use: a phone that is watching, or a dashboard on the wall, is never signed out.
- A phone that is signed out keeps watching, keeps its alerts, and sends them after the next sign-in.
- While someone is signed in, `ack` uses that nurse's name and ignores `acked_by`.

### For the team

| Method & path | Returns |
|---|---|
| `GET /api/status` | Counts, where data is stored (`sqlite`, `firestore`, `memory`), which keys are set, and the result of the last test of each |
| `POST /api/integrations/check/{provider}` | `{ "provider", "configured", "verified" }`. Tests one key with a made-up sentence. `provider`: `gemini`, `elevenlabs_en`, `elevenlabs_ta`, `elevenlabs_hi`, `adaption` |

## Score bands (for display)

| Band | Score | Meaning |
|---|---|---|
| calm | below 4 | no sign of pain |
| watch | 4 to below 5.5 | some cues; keep an eye on it |
| pain | 6 and above | at or over the alert threshold |

## Errors
Non-2xx responses use FastAPI's standard shape: `{ "detail": "message" }`. `404` means an unknown patient or alert; `422` means the body doesn't match this contract.

## Configuration

| Part | Variable | Example |
|---|---|---|
| bedside, dashboard | `VITE_BACKEND_URL`: where the dev server forwards `/api` and `/ws` | `http://localhost:8000` (the default) |
| backend | `GEMINI_API_KEY`, `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID`, `ALERT_VOICE`, `FIREBASE_CREDENTIALS` (path to service-account JSON), `REGISTRATION_CODE`, `CORS_ORIGINS` | see `backend/.env.example` |

The pages always use their own address. WebSocket URLs are made from it by replacing `http` with `ws` (`https` becomes `wss`).

## Mock data
[`mock/`](mock/) has sample patients, ticks and alerts, so each part can be built and tested before the others exist.

## The patient's own sign-in (optional)

A nurse can give one patient's phone its own email and password. It opens only that patient's phone page.

| Call | Who | What it does |
|---|---|---|
| `GET /api/patients/{patient_id}/account` | Nurse | `{"email": "..."}`, or `null` when there is none |
| `POST /api/patients/{patient_id}/account` | Nurse | Makes it: `{"email", "password"}` (12 characters or more). One per patient |
| `DELETE /api/patients/{patient_id}/account` | Nurse | Removes it and signs the phone out |

`POST /api/auth/login` and `GET /api/auth/me` also return `role` (`"caregiver"` or `"patient"`) and `patient_id`.
A patient's account may read its own patient, the question and the "help is coming" clip, send its own events and answers, and open its own `/ws/bedside/{patient_id}`. Everything else answers 403, or closes the WebSocket with 4401.
