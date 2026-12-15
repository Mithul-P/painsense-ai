# PainSense backend

The hub between the bedside phones and the caregiver dashboards. It:

1. receives a **tick** (pain score) from each bedside phone every second and passes it straight on to every open dashboard, so the live gauges move;
2. receives a **pain event** as soon as the phone's alert rule fires, turns it into an **alert** with a plain-language sentence (Gemini) and a voice clip (ElevenLabs), saves it (Firestore), and pushes it to every dashboard, all within about 3 seconds;
3. adds the **patient's answer** (the blink check) to the alert when it arrives;
4. records who **acknowledged** each alert and when, and whether it was **real pain or a false alarm**.

It never receives video or audio from the phone, only numbers and short reason labels.
Every message format comes from [`shared/CONTRACT.md`](../shared/CONTRACT.md); this backend follows it exactly.

**No keys are needed to run it.** Without keys, each service switches to a fallback (see [Fallbacks](#fallbacks)), so you can build and demo everything today and add keys later.

---

## Quick start (Windows PowerShell, from the repo root)

```powershell
cd backend
py -3.11 -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt
uvicorn app.main:app --reload --port 8000
```

Open <http://localhost:8000/docs>: FastAPI's interactive page lists every endpoint, and you can call each one from the browser.

On macOS/Linux, use `python3.11 -m venv .venv` and `source .venv/bin/activate`.

### Run the tests

```powershell
pytest
```

All tests run with no keys and no network: Gemini and ElevenLabs are replaced by fakes.

### Demo without a phone

Two helper scripts, each in its own terminal while the server runs:

```powershell
python scripts/watch_dashboard.py     # a text-only dashboard: prints every message it receives
python scripts/simulate.py            # plays shared/mock/ticks.json as bedside phones, then posts a pain event
```

The watcher prints the snapshot, each bed going online, every tick, the alert (with its English and Tamil/Hindi sentence) and each bed going offline. The real React dashboard receives the same messages.
Useful options: `simulate.py --patient bed-02 --loops 5 --interval 0.5 --confirmed no_response --no-event`, and `--url https://…` for a deployed backend.

---

## Files

| File | What it does |
|---|---|
| `app/main.py` | Creates the FastAPI app. On startup it picks storage, switches Gemini/ElevenLabs on if their keys exist, and logs what is on and what is in fallback mode. It also sets up CORS (which websites may call the API). |
| `app/config.py` | Reads settings from environment variables or `backend/.env` (pydantic-settings). Every setting has a safe default. |
| `app/models.py` | Pydantic models that mirror the contract: `Patient`, `Signals`, `Tick`, `PainEvent`, `Alert`, `AckRequest`, `ConfirmationRequest`, `OutcomeRequest`, `Health` and the dashboard WebSocket messages (snapshot with its `BedsideEntry` list, alert, alert_update, alert_ack, patient, bedside_status, plus forwarded ticks). Reason codes, languages, conditions and confirmations are fixed lists (`Literal`), and unknown fields are rejected, so anything off-contract gets a `422`. Timestamps are always sent as `2026-12-15T21:04:05.123Z`. |
| `app/routes/api.py` | The REST endpoints: patients, events, alerts, the patient's answer, ack, outcome, bedside voice prompt, alert audio and health. |
| `app/routes/ws.py` | The two WebSockets: `/ws/bedside/{patient_id}` (phones) and `/ws/dashboard` (caregiver screens). |
| `app/connections.py` | `ConnectionManager`: remembers which dashboards and phones are connected, and sends to all dashboards at once. A dashboard that vanished is dropped quietly, so it can't block the others. Messages that arrive while a dashboard is still getting its snapshot are held and sent right after it, so no alert is missed. |
| `app/services/alerts.py` | The alert pipeline: explain → voice → save → broadcast, inside one time budget, with each step timed in the log. Also the patient's answer, acknowledge and outcome. A repeated `event_id` returns the alert that already exists. |
| `app/services/explain.py` | The alert sentence. With a key: one Gemini call returns JSON with the English sentence and its translation. Otherwise, or on any error: a template sentence. |
| `app/services/phrases.py` | **Every fixed phrase in English, Tamil and Hindi** in one place: the template words and the bedside question. Edit translations here. |
| `app/services/voice.py` | ElevenLabs text-to-speech. Saves alert clips and the cached bedside question in `audio_cache/`. |
| `app/storage/base.py` | The storage interface (`Repository`). Routes only use this. |
| `app/storage/memory.py` | In-memory storage, seeded with the four patients from `shared/mock/patients.json`. |
| `app/storage/firestore.py` | Firestore storage (collections `patients` and `alerts`). Seeds the mock patients on first run if the database is empty. |
| `scripts/simulate.py` | Fake bedside phones, for demos (see above). |
| `scripts/watch_dashboard.py` | Fake dashboard that prints messages, for demos and debugging. |
| `tests/` | pytest suite: every endpoint, the WebSockets, the ack flow, fallbacks, the Gemini/ElevenLabs paths with fakes, the time budget, and checks against `shared/contract.schema.json`. |
| `requirements.txt` / `requirements-dev.txt` | Exact library versions for the server / the server plus test tools. |
| `.env.example` | Every setting, with empty keys. Copy to `.env` to fill in. |
| `render.yaml` | Deployment recipe for Render. |
| `pytest.ini` | Test settings: async tests on, a 30-second limit per test so a stuck WebSocket test can't hang forever. |
| `audio_cache/` | Generated MP3s (gitignored, created automatically). |

---

## Why these libraries

| Library | Why |
|---|---|
| **FastAPI** | Checks every incoming message against the Pydantic models automatically, returns clear `422` errors, supports WebSockets, and generates the `/docs` page for free. Python, like the rest of the AI and training work. |
| **Uvicorn** | The server that runs FastAPI. The `[standard]` extra adds the fast event loop and WebSocket support. |
| **Pydantic v2** | Describes each contract message once, as a class, and validates it. |
| **pydantic-settings** | Reads keys from environment variables (Render) or a `.env` file (your laptop) with the same code. |
| **google-genai** | Google's current official Gemini SDK. It has an async client (so a slow Gemini call never blocks other requests), structured JSON output and a request timeout. |
| **httpx** | Async HTTP client, used to call ElevenLabs with a hard timeout. FastAPI's test client also uses it. See the note below on why this replaces the ElevenLabs SDK. |
| **firebase-admin** | Google's official server SDK for Firestore. |
| **websockets** | The WebSocket client used by the simulator and watcher scripts (uvicorn uses it too). |
| **pytest, pytest-asyncio, pytest-timeout** | Test runner, async tests, and a safety time limit. |
| **jsonschema, rfc3339-validator** | Check responses against `shared/contract.schema.json`, including the timestamp format. |

### Models chosen

| Service | Model | Why |
|---|---|---|
| Gemini | `gemini-3.5-flash-lite` | Stable, the fastest Gemini tier, and Google's recommended model for new projects (models page, December 2026). One sentence plus a translation needs speed, not a large model. |
| ElevenLabs | `eleven_flash_v2_5` | ElevenLabs' low-latency multilingual model, with Tamil and Hindi support. Alerts must arrive fast. `eleven_v4_turbo` (newer, 90+ languages) is an option if quality matters more. |

Both can be changed in `.env` (`GEMINI_MODEL`, `ELEVENLABS_MODEL`) without touching code.

### Why ElevenLabs is called over HTTP rather than through its SDK

The official `elevenlabs` Python package contains file paths longer than Windows' 260-character limit, so `pip install elevenlabs` fails on Windows unless long-path support is switched on (an admin registry change). The backend instead calls the same official endpoint the SDK uses, `POST https://api.elevenlabs.io/v1/text-to-speech/{voice_id}`, with httpx. That needs no extra package, and the timeout really cancels a slow request.

---

## How an alert is made (and kept fast)

```
POST /api/events
  ├─ check the body against the contract (422 if wrong) and that the patient exists (404 if not)
  ├─ explanation: our template sentence, English + patient's language (~0 ms, never waits for an AI)
  ├─ voice:       ElevenLabs reads it, at most ALERT_BUDGET_S (2.8 s), capped at ELEVENLABS_TIMEOUT_S (2.5 s), else none
  ├─ save the alert (explanation_source "template")
  ├─ push {"type": "alert"} to every dashboard
  ├─ reply 201 with the alert
  └─ in the background, if Gemini is on (up to 10 s, one retry after 1 s, e.g. for "503 high demand"):
       Gemini rewrites the reason → checked to be in the right script (else our own translation)
       → saved on the alert (explanation_source "gemini", ack kept if it happened meanwhile)
       → push {"type": "alert_explanation"} so dashboards swap the text without a second alarm
```

The voice clip starts with the bed: *"Ward 3, Bed 1. Possible pain: …"*. It is in English; set `ALERT_VOICE=patient` for the patient's language. The patient's name is left out on purpose, because the text is sent to ElevenLabs.

Why the background step: Gemini's reply time varies from about 1 to 5 s, too slow
and unpredictable for an alert. So the nurse always gets the alert in about 1.5 s,
and Gemini's better words follow a few seconds later. If the patient answers in the
meantime, the answer is kept.

Each alert writes log lines with its timings, for example:

```
Alert 8b149202 for bed-01 in 1385 ms (explain 1 ms via template, voice 1384 ms ok, save 0 ms, sent to 1 dashboards)
Alert 8b149202 wording upgraded by Gemini in 2889 ms (sent to 1 dashboards)
```

If Gemini and ElevenLabs both hang, the alert still goes out in under ~3 s, with the template sentence and `audio_url: null`. A test checks this.

## WebSockets

- **`/ws/bedside/{patient_id}`**: the phone sends one tick per second. Each tick is validated and forwarded unchanged to every dashboard. Bad ticks (wrong format, or a different `patient_id` from the URL) are logged and skipped; the connection stays open. Unknown patients are closed with code `4404`. The first phone for a bed broadcasts `bedside_status online: true`; when the last one leaves, `online: false`.
- **`/ws/dashboard`**: on connect, it sends `snapshot`: all patients, open alerts, and `bedsides`, which says for every patient whether a phone is online and gives the latest tick seen (kept in memory by `connections.py`). After that come live `tick`, `alert`, `alert_update`, `alert_ack`, `patient` and `bedside_status` messages.

## Fallbacks

| Missing | What happens | `/api/health` |
|---|---|---|
| `GEMINI_API_KEY` (or Gemini slow/failing) | Template sentence from `phrases.py`, e.g. *"Possible pain: grimacing and groaning for 12 seconds. Patient confirmed by blinking."*, plus the same in Tamil or Hindi. All facial reason codes are said as "grimacing". | `gemini: false` |
| `ELEVENLABS_API_KEY` (or ElevenLabs slow/failing) | `audio_url: null`; the dashboard speaks `explanation` with the browser's voice. `GET /api/tts/prompt` returns `204` and the phone speaks the contract text itself. | `elevenlabs: false` |
| `FIREBASE_CREDENTIALS` (or the file is missing/invalid) | In-memory storage seeded with the mock patients. Alerts are lost when the server restarts. | `firebase: false` |

Startup always logs which mode each service is in.

## Adding keys later

1. Copy `.env.example` to `.env` (in `backend/`).
2. **Gemini:** create a key at <https://aistudio.google.com/apikey> and set `GEMINI_API_KEY`.
3. **ElevenLabs:** create a key in your ElevenLabs profile, set `ELEVENLABS_API_KEY` and, if you like, pick a voice and set `ELEVENLABS_VOICE_ID`. The three bedside questions are generated once at startup and cached in `audio_cache/`.
4. **Firebase:** in the Firebase console, create a project, enable Firestore, then go to Project settings → Service accounts → Generate new private key. Save the JSON **outside the repo** (or as `backend/serviceAccount.json`, which is gitignored) and set `FIREBASE_CREDENTIALS` to its path.
5. Restart the server and check <http://localhost:8000/api/health>: each service you added should say `true`.

Never commit `.env` or the service-account JSON. Both are in `.gitignore`.

## Deploying on Render

1. Push the repo to GitHub.
2. In Render: **New → Blueprint**, pick the repo, and set the Blueprint path to `backend/render.yaml`.
3. Fill in the secret values Render asks for: `GEMINI_API_KEY`, `ELEVENLABS_API_KEY`, and `CORS_ORIGINS` (your Vercel dashboard and bedside URLs, comma-separated).
4. For Firestore: in the service's **Environment → Secret Files**, add `firebase.json` with the service-account JSON, and set `FIREBASE_CREDENTIALS=/etc/secrets/firebase.json`.
5. After the deploy, open `https://<your-service>.onrender.com/api/health`.

Render's free tier sleeps after about 15 idle minutes, and the first request after that takes ~30-60 s. Open `/api/health` a minute before a demo. Its disk is also temporary, so `audio_cache/` is rebuilt after each restart (that's fine; it is only a cache).

## Endpoints

| Method & path | Returns |
|---|---|
| `GET /api/health` | `{ok, gemini, elevenlabs, firebase}` |
| `GET /api/patients` | `[Patient]` |
| `POST /api/patients` | `201 Patient` (an existing `patient_id` is replaced); broadcasts a `patient` message |
| `POST /api/events` | `201 Alert`, and an `alert` broadcast |
| `GET /api/alerts?patient_id=&limit=50` | `[Alert]`, newest first |
| `POST /api/alerts/{alert_id}/ack` | `200 Alert`, and an `alert_ack` broadcast (a second ack keeps the first) |
| `GET /api/tts/prompt?patient_id=` | `audio/mpeg`, or `204` without ElevenLabs |
| `GET /api/audio/{alert_id}.mp3` | `audio/mpeg`, or `404` |
| `WS /ws/bedside/{patient_id}` | in: ticks |
| `WS /ws/dashboard` | out: snapshot (with `bedsides`), tick, alert, alert_ack, patient, bedside_status |

## Operational diagnostics

`GET /api/status` reports registered patient count, connected bedside patient count, dashboard connections, open alerts, storage mode and whether Gemini/ElevenLabs keys are configured. A configured key is not a verified external connection. This demo is not clinically validated. Keep forwarded ports private and use synthetic patient data only.

Concurrent acknowledgements are serialized within a single backend process so a second caregiver cannot overwrite the first acknowledgement. Multi-worker production deployments would need a database transaction. Audio-cache write failures return the text-only/browser-voice fallback instead of blocking an alert.

Run the regression checks with `pytest tests/test_reliability.py -q` from the backend directory.
