# How PainSense AI works

## The flow, end to end

```
BEDSIDE PHONE (browser)                    BACKEND (FastAPI)                     DASHBOARD (React)
camera ─→ MediaPipe Face  ─→ face  0–1 ─┐
camera ─→ MediaPipe Pose  ─→ body  0–1 ─┼─→ Fusion ─→ score 0–10
mic    ─→ YAMNet          ─→ sound 0–1 ─┘     │
                                              ├─ every 1 s: tick ───────→ /ws/bedside ─→ forward ─→ /ws/dashboard → live gauge
                                              │
  score (3 s average) reaches 5.5    ─────────┤
                                              ├─ POST /api/events ─→ Gemini: plain-language reason
                                              │                     ElevenLabs: voice clip
                                              │                     Firebase: save alert
                                              │                     ─→ /ws/dashboard → alert + voice
                                              │                                        "I'm on my way" → POST /api/alerts/{id}/ack
                                              │                                        "Real pain" / "False alarm" → POST /api/alerts/{id}/outcome
                                              └─ at the same time: ask the patient: two blinks = yes, eyes closed 2 s = no
                                                 ─→ POST /api/alerts/{id}/confirmation → the answer joins the alert
```

The message formats are defined in [`shared/CONTRACT.md`](../shared/CONTRACT.md).

## Part 1: Bedside (`bedside/`)

**What it does:** turns camera and mic input into a pain score, on the phone itself.

| Tool | Job | Why this one |
|---|---|---|
| **Vite + TypeScript** (no UI framework) | Builds and serves the page | The page has almost no UI, just a video preview, a score and a status line. It does heavy per-frame work, so skipping React keeps every frame fast. TypeScript catches mistakes in the message formats before they reach the server. Vite starts in under a second and handles the model files easily. |
| **MediaPipe Face Landmarker** (`@mediapipe/tasks-vision`) | 478 face points plus 52 *blendshapes*: named muscle movements scored 0–1, such as `browDownLeft`, `eyeSquintLeft`, `noseSneerLeft`, `eyeBlinkLeft` | The blendshapes map almost directly onto the facial movements doctors use to recognise pain (brow lowering, eye tightening, nose wrinkling, upper-lip raise). It runs in real time in a phone browser on the GPU, with no server. |
| **MediaPipe Pose Landmarker** | 33 body points | Movement between frames gives *restlessness*. A hand staying on one body area gives *guarding*. Both are part of the PAINAD scale. |
| **YAMNet** (TensorFlow.js) | Labels 1-second audio clips with 521 sound classes | It already knows "Groan", "Whimper", "Crying, sobbing", "Screaming", "Gasp" and "Wheeze", so no audio model has to be trained. It is about 15 MB, downloaded once and cached, and runs in the browser, so audio stays on the phone. |
| **Web Audio API, getUserMedia** | Camera and mic access | Built into every phone browser. Camera access requires HTTPS, which the host provides. |

**Fusion engine:** a scoring scheme based on **PAINAD** (Pain Assessment in Advanced Dementia), the scale nurses already use. Version 1 is a weighted rule:

```
together      = 10 × (0.45 × face + 0.25 × body + 0.30 × sound)
face alone    = 10 × 0.85 × face
without face  = 10 × 0.85 × (0.25 × body + 0.30 × sound) / 0.55
score         = the highest of the three, smoothed over 3 s
```

**Why the highest of three:** patients show pain in different ways. With the first line alone, the strongest possible face reaches only 4.5, so a patient who grimaces but cannot move or make a sound would never raise an alert. Now a strong face is enough, and so are strong movement and sound together, for example after a stroke that leaves the face stiff. Sound alone stays below 6 on purpose: it may come from the next bed. Face alone needs at least two signs, one of them lowered brows or a wrinkled nose, so sleeping or laughing does not call a nurse.

**Face out of view:** when no face is detected (the patient turned away, or a blanket covers it), `face` is reported as 0 and the weights are shared between the remaining signals: `score = 10 × (0.25 body + 0.30 sound) / 0.55`. Without this, body and sound together could never pass 5.5, so a patient facing the wall could never raise an alert. The blink check can't see the eyes then either, so such alerts arrive as `no_response`.

Rules come first because every alert can be explained ("brow lowering + groaning for 40 s"), and nurses trust an explanation more than a bare number. The trained classifier (Part 5) replaces the fixed weights later.

**Alert rule:** the alert goes out as soon as the smoothed score (the average of 3 seconds) has been ≥ 5.5 for half a second, and again every time it has fallen below 5 and rises above 5.5. While it stays high, the nurse is called again after one minute. A hand held up for one second calls the nurse too. A ward that wants fewer alerts can ask for more seconds in `bedside/src/config.ts`; they are added up over the last 20 seconds, because pain comes in waves.

**Alert first, ask second:** the alert goes out the moment the rule fires, marked `pending`. The phone then asks "Are you in pain? Blink twice for yes. Close your eyes for two seconds for no." in the patient's language. Face Landmarker's `eyeBlink` scores count deliberate blinks, meaning eyes closed for 0.2 s or longer, which is longer than a normal blink. Two blinks within 8 s means **confirmed**, and the answer is added to the alert on the dashboard. Asking first would delay every alert by about 10 seconds, also for patients who cannot answer.

**Never lose an alert:** the phone stores each alert, gives it an id and retries until the backend accepts it, also after a reload. The id makes retries safe: the same alert is never created twice. While an alert is stuck, the phone itself says "Please call a nurse".

**Feedback:** after a visit the caregiver presses **Real pain** or **False alarm**. The ward screen shows how many alerts were real, and the answers are labelled data for a later model.

## Part 2: Backend (`backend/`)

**What it does:** the hub. It receives scores, adds the explanation and voice, saves everything and pushes alerts to caregivers.

| Tool | Job | Why this one |
|---|---|---|
| **Python 3.11 + FastAPI** | HTTP API | Python is the language of the AI tools, and the model training (Part 5) is Python too. FastAPI validates every incoming message against the contract automatically (through Pydantic) and generates API docs at `/docs` for free. |
| **WebSockets** (built into FastAPI) | Live push to dashboards | Over plain HTTP, the dashboard would have to keep asking "anything new?". A WebSocket stays open, so the server pushes each alert the moment it happens. That is what makes "< 10 sec, pain to caregiver" possible. |
| **Gemini API** | Turns signals into one plain sentence in English, Tamil or Hindi | A caregiver understands "Possible pain: grimacing and groaning for 40 seconds, confirmed by blinking" faster than raw numbers. Gemini also translates in the same call. |
| **ElevenLabs** | Turns that sentence, and the bedside question, into natural speech | Caregivers hear the alert without looking at a screen. It speaks Tamil and Hindi naturally, which a browser's built-in voice does poorly. |
| **Firebase Firestore** | Database for patients, alerts and acknowledgements | No server to manage, and the free tier is enough. Each alert stores *created* and *acknowledged* times, which gives the "response time" and "relief rate" measures directly. |

**Works without keys:** if a key is missing, the backend uses a fallback so development never blocks:

| Missing key | Fallback |
|---|---|
| Gemini | Template sentence built from the reasons |
| ElevenLabs | `audio_url: null`; the dashboard uses the browser's built-in voice |
| Firebase | Data is kept on the same computer (SQLite) |

## Part 3: Dashboard (`dashboard/`)

**What it does:** the caregiver's screen.

| Tool | Job | Why this one |
|---|---|---|
| **React + TypeScript (Vite)** | UI | The dashboard has many parts that update live (patient cards, gauges, alert pop-ups, a history chart). React re-draws only what changed. |
| **Tailwind CSS** | Styling | Fast to build consistent designs; the teal theme is defined once in the config. |
| **Recharts** | Score-over-time chart | Simple React charting library. |

**Look:** deep teal and mint brand, with green, amber and red for calm, watch and pain on both screens. Polished following the [heydamir/unslop](https://github.com/heydamir/unslop) guide.

## Part 4: Hosting

One web service on **Render** serves the dashboard, the phone page and the API on one https address: the camera needs https, and the sign-in cookie needs one address. See [HOSTING.md](HOSTING.md).

## Part 5: Training ("Adaption")

1. **Data:** numbers from adult volunteers who act (phone page with `?training=1`), and what nurses answered about real alerts (`backend/scripts/export_outcomes.py`). Licensed clips, for example UNBC-McMaster, come later.
2. **Prepare:** run the same bedside extractors over each clip and save the face, body and sound features per second as a CSV.
3. **Train:** a small classifier (logistic regression or a small gradient-boosted tree) on those features, which replaces the fixed fusion weights.
4. **Test:** compare against nurses' PAINAD scores on clips the model has never seen.

The model sees only numbers, never video, so the privacy promise still holds during training.
