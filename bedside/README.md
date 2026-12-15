# PainSense bedside page

The web page that runs on the phone by the patient's bed. It watches the patient's **face**, **body** and **sound**, turns them into a **pain score from 0 to 10**, and when the score stays high it **sends an alert** to the backend and **asks the patient to blink twice** to confirm.

Video and audio are analysed inside the browser and never leave the phone. Only numbers and short reason labels are sent, in the formats defined in [`shared/CONTRACT.md`](../shared/CONTRACT.md).

---

## Quick start (laptop)

```powershell
cd bedside
npm install
copy .env.example .env      # optional; the default backend is http://localhost:8000
npm run dev
```

Open **http://localhost:5174/?patient=bed-01&debug=1**, check the patient, tap **Hear the question** to test the voice, tick that the patient or family agreed, tap **Start watching** and allow the camera and microphone.

- Sit still and relaxed for the first **20 seconds**. The page is learning your neutral face ("Learning the relaxed face").
- With `debug=1` you see the face mesh (light blue) and body skeleton (mint) over the video, and raw cue values.
- **Try the alert** (on the start screen and while watching) runs the alert → ask → answer flow with sample values. The nurse page marks it as a practice alert.
- Frown hard, squeeze your eyes, wrinkle your nose: the **Face** bar and the score rise. Sway side to side: **Body** rises. Groan or cry: **Sound** rises.

No backend yet? Run the built-in stand-in in a second terminal:

```powershell
npm run mock-backend
```

It listens on port 8000, accepts ticks and pain events, and prints each one, saying whether it matches the contract.

### URL options

| Option | Meaning | Default |
|---|---|---|
| `?patient=bed-02` | Which patient this phone watches. The patient's language comes from `GET /api/patients`, or from the bundled copy of `shared/mock/patients.json` when the backend is down. | `bed-01` |
| `?debug=1` | Landmark overlay, raw cue numbers | off |
| `?camera=back` | Use the phone's back camera (the video is then not mirrored) | front camera |

## Running on a phone

Phone browsers only allow the camera on **https** pages, so there is an https mode with a self-signed certificate:

```powershell
npm run dev:https
```

1. The phone and the laptop must be on the **same Wi-Fi**.
2. Vite prints a `Network: https://192.168.x.x:5174/` address. Open it on the phone, add `?patient=bed-01`.
3. The phone warns that the certificate is not trusted (it was made on your laptop). Choose **Advanced → Proceed**.
4. Tap **Start monitoring** and allow camera and microphone.

**How the phone reaches the backend:** the page always talks to its own address, and the dev server forwards `/api` and `/ws` to the backend. An https page may not call an http address, and the sign-in cookie needs one address.

**Hosted:** the backend serves this page at `/bedside/` (`docs/HOSTING.md`).

**Sign-in:** a nurse signs in before choosing the bed. Watching never stops because of it: a phone that is signed out keeps watching, keeps its alerts and asks for a sign-in.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Dev server on http://localhost:5174 |
| `npm run dev:https` | Same, over https and on your local network, for phones |
| `npm run build` | Type-checks everything, then builds the static site into `dist/` |
| `npm test` | Runs the unit tests and the contract tests once |
| `npm run mock-backend` | Fake backend on port 8000 that validates every message |

---

## How it works

```
camera ─→ Face Landmarker ─→ 52 blendshapes ─→ change from neutral face ─→ face  0–1 ─┐
camera ─→ Pose Landmarker ─→ 33 body points ─→ restless / guarding / rocking ─→ body 0–1 ─┼─→ score 0–10 (see below)
mic    ─→ 16 kHz mono ─→ YAMNet ─→ groan / cry / scream / gasp ─→ sound 0–1 ────────────┘         │  averaged over 3 s
                                                                                                   ├─ every 1 s: tick → ws /ws/bedside/{id}
                                                                                                   └─ ≥ 5.5 → POST /api/events → ask → count blinks → send the answer
```

1. **Every video frame** (about 30 per second) goes to the face model; every second frame also goes to the pose model.
2. **Four times a second** the page averages the last second of cues into the three signals, computes the raw score, and averages the last 3 seconds of raw scores into the **smoothed score** you see.
3. **Once a second** it sends that score as a `tick` over the WebSocket, so the caregiver dashboard's gauge moves.
4. When the smoothed score reaches **5.5**, it sends a `pain_event` with `confirmed: "pending"`, so the nurse is called straight away. At the same time it shows and speaks *"Are you in pain? Blink twice for yes"* in the patient's language and watches for **two deliberate blinks within 8 seconds**. The answer (`"yes"` or `"no_response"`) follows through `POST /api/alerts/{id}/confirmation`. Then there are **no new alerts for 5 minutes**.

If the backend is down the page says **"Nurse station offline"**, keeps scoring and reconnects by itself (waits 1 s, 2 s, 4 s … up to 30 s). An alert that cannot be delivered is kept in the phone's storage and retried until it gets through, also after a reload. Meanwhile the phone shows *"The alert has not reached the nurse station. Please call a nurse."* An alert older than an hour is dropped, because "possible pain now" would no longer be true.

### The score

The raw score is the **highest of three readings**, because patients show pain in different ways:

| Reading | Formula | For example |
|---|---|---|
| All signs together | `10 × (0.45 face + 0.25 body + 0.30 sound)` | Grimacing and groaning |
| Face alone | `10 × 0.85 × face` | A patient who cannot move or make a sound |
| Body and sound without the face | `10 × 0.85 × (0.25 body + 0.30 sound) / 0.55` | A face left stiff by a stroke |

Sound alone or movement alone never passes 6: it may be the next bed, or someone turning over. Face alone counts only when the face clearly shows pain: at least two signs, one of them lowered brows or a wrinkled nose. Closed eyes alone are sleep, and narrow eyes with a raised lip are a laugh.

### Face: what counts as a pain face

MediaPipe's Face Landmarker gives 52 *blendshapes*: named facial movements, each scored 0–1. Five of them match the movements clinical pain scales look for:

| Reason code | Blendshapes used | Clinical meaning |
|---|---|---|
| `brow_lowering` | `browDownLeft/Right` | Brows pulled down and together |
| `eye_tightening` | `eyeSquintLeft/Right`, or 60 % of `eyeBlinkLeft/Right` | Eyes narrowed or squeezed shut |
| `nose_wrinkle` | `noseSneerLeft/Right` | Nose wrinkled |
| `lip_raise` | `mouthUpperUpLeft/Right` | Upper lip raised |
| `mouth_open_tense` | `jawOpen` combined with `mouthStretch` / `mouthLowerDown` / `mouthUpperUp` | Mouth open *and* tense (not just talking or yawning) |

**Per-patient baseline:** some faces look frowning even at rest. For the first 20 seconds (and at least 60 frames) with a face in view, the page records the patient's average neutral value for each cue. After that a cue only counts by **how far it rises above that neutral value**: a rise of 0.05 is ignored as noise, and a rise of 0.55 counts as 1.0 (full strength).

The **face signal** is a mix of the strongest cue (60 %) and the weighted average of all five (40 %). That way one very clear cue counts, but several cues together count more.

### Body: restlessness, guarding, rocking

From MediaPipe Pose's 33 points (distances are measured in *shoulder widths*, so it works at any distance from the camera):

| Reason code | How it is measured |
|---|---|
| `restlessness` | Average speed of head, shoulders, arms and hips over the last 3 s. Below 0.08 shoulder-widths/s is camera jitter; 1.0 shoulder-widths/s is fully restless. |
| `guarding` | A wrist held still (under 0.35 shoulder-widths/s) within 0.45 shoulder widths of the head, chest, belly or a hip, for most of the last 3 s. |
| `rocking` | The shoulders' mid-point over the last 6 s, with slow drift removed, checked for a repeating back-and-forth movement at 0.3–1.5 Hz (one sway every 0.7–3 s). Strength = how regular it is × how big it is (0.15 shoulder widths = full). |

The **body signal** is combined from the three the same way as the face signal.

### Sound: YAMNet

[YAMNet](https://www.kaggle.com/models/google/yamnet/tfJs/tfjs) is Google's sound classifier, trained on AudioSet. It labels about 1 second of 16 kHz audio with scores for 521 sound classes.

- **Model URL:** `https://tfhub.dev/google/tfjs-model/yamnet/tfjs/1`, loaded with `tf.loadGraphModel(url, { fromTFHub: true })`. TF Hub now redirects to Kaggle Models (`https://www.kaggle.com/models/google/yamnet/tfJs/tfjs/1`), which serves the files with browser access (CORS) allowed. The model is about 15 MB and is downloaded once, then cached by the browser.
- **Class map:** [`yamnet_class_map.csv`](https://raw.githubusercontent.com/tensorflow/models/master/research/audioset/yamnet/yamnet_class_map.csv) in the TensorFlow models repository. The class numbers we use are in [`src/soundScore.ts`](src/soundScore.ts):

| Reason code | YAMNet classes (index) |
|---|---|
| `groaning` | Groan (33), Whimper (21), Wail, moan (22) |
| `crying` | Crying, sobbing (19), Baby cry, infant cry (20) |
| `screaming` | Screaming (11), Shout (6), Yell (9) |
| `heavy_breathing` | Gasp (39), Wheeze (37), Breathing (36) |

The microphone runs at the phone's own rate (usually 48 kHz). An AudioWorklet collects the samples, and [`resample()`](src/soundScore.ts) shrinks them to 16 kHz mono by averaging each group of input samples, which also filters out frequencies too high for 16 kHz. Every 0.5 s the newest 1 s of audio is classified. Each reason takes its highest class score. YAMNet rarely gives real-world sounds scores near 1, so a class score of 0.5 already counts as full strength. The **sound signal** is the highest of the four reasons.

Noise suppression and automatic gain are turned **off** on the microphone, because they are designed to remove exactly the groans and gasps we listen for.

### Blink to confirm

A normal blink closes the eyes for about 0.1 s. A **deliberate blink** here means both `eyeBlinkLeft` and `eyeBlinkRight` are at or above 0.5 for **at least 0.2 s** and **at most 2 s** (longer means dozing off, not answering). Eyes count as open again only when both drop below 0.35. This gap stops a flickering value from counting one blink twice.

The question is spoken with the backend's natural voice (`GET /api/tts/prompt`, ElevenLabs). If that returns `204`, fails, or takes over 4 s, the browser's own voice (`speechSynthesis`) reads the contract's text in `en-IN`, `ta-IN` or `hi-IN`. Not every phone has a Tamil voice installed; then the page skips speech and gives 3 s to read. The question is always shown in large text on screen as well.

---

## Thresholds (all in [`src/config.ts`](src/config.ts))

| Setting | Value | What it means |
|---|---|---|
| `fusion.weights` | face 0.45, body 0.25, sound 0.30 | How much each source counts in the score (from `docs/ARCHITECTURE.md`) |
| `fusion.aloneFactor` | 0.85 | How much a face alone, or body and sound without the face, counts: about 0.7 passes the alert level |
| `fusion.smoothingWindowMs` | 3000 | The shown score is the average of the last 3 s, so one grimace or cough doesn't spike it |
| `fusion.signalWindowMs` | 1000 | Each signal is the average of the last 1 s of frames |
| `fusion.reasonThreshold` | 0.4 | A cue at this strength or above is listed as a reason |
| `alert.scoreThreshold` | 5.5 | The score that fires the alert |
| `alert.windowMs` | 20 000 | The high seconds are added up over this long, because pain comes in waves |
| `alert.sustainMs` | 500 | The score must be ≥ 5.5 for this long in total (within 20 s) before alerting |
| `alert.severeThreshold` / `severeSustainMs` | 8 / 500 | Severe pain may have its own, shorter time |
| `alert.cooldownMs` | 60 000 | While the score stays high, the nurse is called again after one minute |
| `alert.releaseBelow` | 5 | Below this the alert is over, and the next rise above 5.5 is a new one |
| `hand.holdMs` | 1000 | A hand held up this long calls the nurse |
| `face.calibrationMs` / `calibrationMinFrames` | 20 000 / 60 | How long the neutral face is learned |
| `face.deadZone` | 0.05, nose 0.03 | Rise above neutral that is ignored |
| `face.fullScaleDelta` | brow 0.35, eyes 0.3, nose 0.15, lip 0.3, mouth 0.35 | Rise (after `deadZone`) that counts as full. Each sign has its own number because a real face moves some much less than others. Starting values: check them on real faces with the "highest rise" line of `?debug=1` |
| `body.windowMs` / `rockingWindowMs` | 3000 / 6000 | History used for restlessness and guarding / for rocking |
| `body.restlessNoiseSpeed` / `restlessFullSpeed` | 0.08 / 1.0 | Speed (shoulder widths per second) treated as jitter / as fully restless |
| `body.guardDistance` / `guardMaxSpeed` / `guardFullFraction` | 0.45 / 0.35 / 0.8 | How close and how still a hand must be, and for what share of the window |
| `body.rockingMinHz`–`rockingMaxHz`, `rockingMinAmplitude`/`FullAmplitude` | 0.3–1.5 Hz, 0.03/0.15 | Speed and size of movement that counts as rocking |
| `body.poseEveryNFrames` | 2 | Pose runs on every second frame to save the phone's GPU |
| `sound.fullScore` | 0.5 | YAMNet class score that counts as full strength |
| `sound.hopMs` | 500 | How often a new 1 s window is classified |
| `blink.closedThreshold` / `openThreshold` | 0.5 / 0.35 | Eye-closed and eye-open levels |
| `blink.minClosedMs` / `maxClosedMs` | 200 / 2000 | How long a deliberate blink lasts |
| `blink.blinksForYes` / `listenMs` | 2 / 8000 | Two blinks within 8 s mean "yes" |
| `network.tickEveryMs` | 1000 | One tick per second |
| `network.reconnectMinMs` / `reconnectMaxMs` | 1000 / 30 000 | WebSocket reconnect waits (doubling, with a little randomness) |
| `network.promptTimeoutMs` | 4000 | Time to wait for the backend's voice before using the browser's |
| `network.alertMaxAgeMs` | 3 600 000 | An undelivered alert is retried until it is one hour old |

**No face in view:** when no face is detected (the patient turned away, or the face is covered), the face weight is shared out between body and sound: `score = 10 × (0.25 body + 0.30 sound) / 0.55`. Without this, body and sound could never pass 5.5, and a patient facing the wall could never raise an alert. The blink check can't see the eyes then either, so such alerts arrive as `no_response`. The page then says "The face is not in view, so it uses movement and sound."

---

## Files

| File | What it does |
|---|---|
| `index.html` | The page: the setup screen, the watching screen, the full-screen question and the dark night screen |
| `src/main.ts` | Wires everything together: setup, camera and mic, the per-frame loop, the 4×/s scoring loop, ticks, the alert → ask → blink flow, and what the screen says |
| `src/config.ts` | **Every threshold and timing**, in one place |
| `src/types.ts` | TypeScript versions of the contract's messages and the reason-code lists |
| `src/fusion.ts` | The score formula, reason picking, the 3 s smoother, and the cue-combining rule. Pure functions |
| `src/alertRule.ts` | "≥ 5.5 for half a second; new alert after the score was below 5, or after one minute" |
| `src/helpBoard.ts` | The help board and the body map |
| `src/blink.ts` | Deliberate-blink counter and the yes / no-response decision |
| `src/faceScore.ts` | Blendshapes → five face cues; the neutral-face baseline |
| `src/bodyScore.ts` | Pose points → restlessness, guarding, rocking |
| `src/soundScore.ts` | YAMNet class map → four sound cues; the 16 kHz resampler |
| `src/vision.ts` | Loads MediaPipe Face and Pose Landmarkers (GPU, with CPU fallback) |
| `src/sound.ts` | Microphone capture (AudioWorklet), resampling, running YAMNet every 0.5 s |
| `src/overlay.ts` | Draws landmarks for `?debug=1` |
| `src/prompt.ts` | Plays the backend's voice prompt, or speaks the contract text with the browser's voice |
| `src/net.ts` | Backend address, patient list, WebSocket with reconnect |
| `src/outbox.ts` | Alerts and answers waiting to be delivered: stored, sent in order, retried until accepted |
| `src/text.ts` | The words on the screen: replies to the patient in three languages, and plain names for each sign |
| `src/messages.ts` | Builds `tick` and `pain_event` objects exactly as the contract says (rounded, clamped) |
| `src/wakeLock.ts` | Keeps the phone screen on (Screen Wake Lock API) |
| `src/style.css` | Deep teal and mint look; green, amber and red for calm, watch and pain, as on the dashboard |
| `src/data/patients.json` | Copy of `shared/mock/patients.json`, used when the backend is unreachable |
| `scripts/mock-backend.mjs` | Fake backend for working without the real one |
| `tests/*.test.ts` | Unit tests (see below) |
| `vite.config.ts` | Port 5174, the https mode, and the `/api` + `/ws` proxy |
| `.env.example` | `VITE_BACKEND_URL`: where the dev server finds the backend |

## Why these tools

| Tool | Why |
|---|---|
| **Vite + TypeScript, no UI framework** | The page has very little UI but heavy per-frame work. Plain DOM updates avoid a framework's re-render cost on every frame. TypeScript catches contract mistakes (wrong field name, wrong type) before anything is sent. Vite starts instantly and builds a static site that Vercel can host. |
| **@mediapipe/tasks-vision** | Face Landmarker gives 478 face points *and* 52 named blendshapes, which map almost directly onto the facial movements in clinical pain scales. Pose Landmarker gives 33 body points. Both run in real time in a phone browser on the GPU, with no server. The WebAssembly runtime is loaded from jsDelivr at the same version as the npm package (1.4.0), and the models from Google's model storage. |
| **TensorFlow.js + YAMNet** | YAMNet already recognises groaning, whimpering, crying, screaming and gasping, so no audio model had to be trained. TF.js runs it in the browser on WebGL, so audio never leaves the phone. |
| **AudioWorklet** | Gets raw microphone samples on a separate audio thread, without the glitches of the old ScriptProcessor. |
| **Screen Wake Lock API** | Stops the phone screen from sleeping (which would pause the camera) without any app install. |
| **Vitest** | Runs the tests with the same TypeScript and module setup as Vite, with no extra configuration. |
| **Ajv (+ ajv-formats)** | Validates our messages against `shared/contract.schema.json` (JSON Schema 2020-12), including the date-time format of `ts`. |
| **@vitejs/plugin-basic-ssl** | One-line https for the dev server, needed for the camera on phones. |
| **ws** (dev only) | WebSocket server for the mock backend. |

## Tests

`npm test` runs 79 tests:

- **fusion**: the formula, that a strong face alone or strong body and sound pass the alert level while sound alone does not, clamping, reason order, the smoother, and that a single 1 s spike cannot reach 6.
- **alert rule**: fires at exactly 10 s, not at 9.75 s, and after 5 s at 8 or more; a short dip does not restart the count, pain that comes and goes still alerts, and short moments far apart do not; the 5 min cooldown; can fire again after.
- **outbox**: alert before answer, retries for as long as the backend is down, survives a reload, stops when the backend rejects the message, drops alerts older than an hour, works without storage.
- **blink counter**: fed synthetic 30 fps `eyeBlink` sequences. Normal blinks are ignored, deliberate ones counted, long closures and one-eye winks ignored, flicker not double-counted; two blinks in 8 s give `yes`, otherwise `no_response`.
- **face, body, sound scoring**: baseline calibration; a naturally frowning face does not score; an ordinary pain face passes the alert level while laughing, talking, frowning and sleeping do not; synthetic poses for stillness, flailing, swaying and hand-on-belly; YAMNet class mapping; resampling accuracy.
- **contract**: `tick` and `pain_event` objects (and the bundled patient list) are validated against `shared/contract.schema.json`, read from disk at test time. A change to the shared contract shows up here immediately.

## Known limits

- Tested with a laptop browser and a synthetic camera stream. Real phones (GPU speed, front vs back camera, Tamil/Hindi voices) still need checking on the device.
- If no face is calibrated 30 s after Start (`watchWithoutFaceAfterMs`), the page starts watching on body and sound alone. Calibration still finishes later, whenever a face comes into view.
- The browser keeps running only while the page is open. On most phones, switching apps or locking the screen pauses the camera.
- MediaPipe's WebAssembly and models, and YAMNet, are downloaded from Google/jsDelivr on first use, so the first start needs internet.
