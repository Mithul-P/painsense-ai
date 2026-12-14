# How PainSense AI works

## The flow, end to end

```
BEDSIDE PHONE (browser)                    BACKEND (FastAPI)                     DASHBOARD (React)
camera ─→ MediaPipe Face  ─→ face  0–1 ─┐
camera ─→ MediaPipe Pose  ─→ body  0–1 ─┼─→ Fusion ─→ score 0–10
mic    ─→ YAMNet          ─→ sound 0–1 ─┘     │
                                              ├─ every 1 s: tick ───────→ /ws/bedside ─→ forward ─→ /ws/dashboard → live gauge
                                              │
                          score ≥ 6 for 10 s ─┤
                                              ├─ ask "Blink twice for yes" (voice from /api/tts/prompt)
                                              ├─ count blinks (Face Landmarker eye blendshapes)
                                              └─ POST /api/events ─→ Gemini: plain-language reason
                                                                    ElevenLabs: voice clip
                                                                    Firebase: save alert
                                                                    ─→ /ws/dashboard → alert pop-up + voice
                                                                                       Acknowledge → POST /api/alerts/{id}/ack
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
| **Web Audio API, getUserMedia** | Camera and mic access | Built into every phone browser. Camera access requires HTTPS, which Vercel provides. |

**Fusion engine:** a scoring scheme based on **PAINAD** (Pain Assessment in Advanced Dementia), the scale nurses already use. Version 1 is a weighted rule:

```
score = 10 × (0.45 × face + 0.25 × body + 0.30 × sound), smoothed over ~5 s
```

**Face out of view:** when no face is detected (the patient turned away, or a blanket covers it), `face` is reported as 0 and the weights are shared between the remaining signals: `score = 10 × (0.25 body + 0.30 sound) / 0.55`. Without this, body and sound together could never pass 5.5, so a patient facing the wall could never raise an alert. The blink check can't see the eyes then either, so such alerts arrive as `no_response`.

Rules come first because every alert can be explained ("brow lowering + groaning for 40 s"), and nurses trust an explanation more than a bare number. The trained classifier (Part 5) replaces the fixed weights later.

**Alert rule:** the smoothed score must stay ≥ 6 for 10 seconds, followed by a 5-minute cooldown per patient. One grimace or sneeze must not wake a nurse at 3 a.m. This rule directly controls the "false alarms per night" measure.

**Blink-to-confirm:** the phone plays "Are you in pain? Blink twice for yes" in the patient's language. Face Landmarker's `eyeBlink` scores count deliberate blinks, meaning eyes closed for 0.2 s or longer, which is longer than a normal blink. Two blinks within 8 s means **confirmed**. No answer still sends the alert, because some patients cannot respond.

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
| Firebase | Data is kept in memory (lost on restart) |

## Part 3: Dashboard (`dashboard/`)

**What it does:** the caregiver's screen.

| Tool | Job | Why this one |
|---|---|---|
| **React + TypeScript (Vite)** | UI | The dashboard has many parts that update live (patient cards, gauges, alert pop-ups, a history chart). React re-draws only what changed. |
| **Tailwind CSS** | Styling | Fast to build consistent designs; the blue and yellow theme is defined once in the config. |
| **Recharts** | Score-over-time chart | Simple React charting library. |

**Look:** blue and yellow, polished following the [heydamir/unslop](https://github.com/heydamir/unslop) guide.

## Part 4: Hosting

| Part | Host | Why |
|---|---|---|
| bedside, dashboard | **Vercel** | Free HTTPS (the camera needs it) and deploys on every push |
| backend | **Render** | Free Python hosting that supports WebSockets. The Blueprint file is `backend/render.yaml`; set that path when creating the Blueprint on Render. |

## Part 5: Training ("Adaption")

1. **Data:** short labelled clips, *pain* and *no pain*. Start with clips the team records itself; licensed datasets (for example UNBC-McMaster) come later.
2. **Prepare:** run the same bedside extractors over each clip and save the face, body and sound features per second as a CSV.
3. **Train:** a small classifier (logistic regression or a small gradient-boosted tree) on those features, which replaces the fixed fusion weights.
4. **Test:** compare against nurses' PAINAD scores on clips the model has never seen.

The model sees only numbers, never video, so the privacy promise still holds during training.
