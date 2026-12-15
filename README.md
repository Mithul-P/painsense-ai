# PainSense AI

An AI pain detector for patients who cannot say they are in pain: after a stroke, with dementia, non-verbal autistic children and ICU patients.
A phone by the bed watches the face, body and sounds. When it sees likely pain it alerts the nurse at once, asks the patient to confirm with their eyes, and tells the patient when help is on the way.

Team **Hack Nexus**, Rajalakshmi Engineering College. Unscripted HealthTech Buildathon 2026, Track 03.

## Try it live

| What | Link |
|---|---|
| Nurse dashboard (open **Look around with sample patients** to see it without an account) | https://painsense.onrender.com/ |
| Bedside phone page (open it on the phone by the bed and sign in with a nurse account) | https://painsense.onrender.com/bedside/ |

It runs on Render's free plan: the first visit after a quiet spell can take up to a minute, and accounts and added patients are cleared when it restarts. Use made-up patients only.

## Main features

**On the bedside phone** ([`bedside/`](bedside/))
- **Pain detection on the phone itself.** MediaPipe reads facial movements linked to pain (lowered brows, tightened eyes, wrinkled nose, raised upper lip, a tense open mouth) and body movement (restlessness, guarding, rocking). YAMNet listens for groans, moans, crying, screams and gasps. Together these give a pain score from 0 to 10.
- **Learns each patient's relaxed face** in the first 20 seconds, so a face that looks stern at rest does not count as pain.
- **Blink to confirm.** The phone asks "Are you in pain?" aloud in the patient's language (English, Tamil or Hindi). Two deliberate blinks mean yes; closing the eyes for two seconds means no. The answer is added to the alert.
- **SilentVoice board.** The patient can ask for something directly, without waiting for an AI alert: water, a change of position, too hot or cold, the restroom, a caregiver, or help with pain, with a body map to show where. They choose by touch, by deliberate blinks (with optional personal blink calibration), or with a caregiver's help. The phone shows when a nurse has seen the request.
- **"Help is coming".** When a nurse acknowledges, the phone tells the patient, on screen and aloud, who is on the way.
- **Honest about what it cannot see or hear.** If the face is out of view or the microphone is silent, it says so instead of showing 0 as "calm".
- **Consent first.** Monitoring starts only after the patient or family agree to the camera and microphone.

**On the nurse dashboard** ([`dashboard/`](dashboard/))
- **Ward view** with every bed's live score, what each sense picks up, and a quiet early warning when a score keeps climbing for two minutes.
- **Alerts in order of need:** bed, patient, the reason in plain words (in English and the patient's language), the patient's blink answer, and one Acknowledge button. Patient requests from SilentVoice show as such, without a score.
- **Outcome after each alert:** "real pain" or "false alarm". These answers are the training data for improving the model later.
- **Patient history and a shift handover note** for each patient.
- **Sign-in for nurses** (anyone can create an account; passwords of at least 6 characters), **patient registration**, and an optional sign-in for each patient's phone that opens only that patient's page.
- **Demo page** (`#/demo`) that plays a full scenario without a phone, for presenting.

**On the server** ([`backend/`](backend/))
- Receives scores, creates alerts at once (never waiting on an outside service), pushes them live to every dashboard, and stores everything in SQLite (Firebase optional).
- Every message between the three parts follows [`shared/CONTRACT.md`](shared/CONTRACT.md).

## How Gemini, ElevenLabs and Adaption are used

None of them ever receives video, audio or the patient's name. The alert never waits for them: if one is slow, off or fails, a fixed sentence or the phone's own voice is used instead.

### Google Gemini: writing the words a nurse reads
Model: `gemini-3.5-flash-lite` (set `GEMINI_API_KEY` in `backend/.env`).
1. **Alert reason.** Each alert is sent at once with a template sentence. In the background, Gemini rewrites it as one short, calm sentence that starts "Possible pain:" and says which signs were seen and for how long, plus the blink answer once known. It must not diagnose, give medical advice or invent signs. The new wording replaces the template a few seconds later (`alert_explanation` message).
2. **Translation.** The same call writes the sentence in the patient's language (Tamil or Hindi) for family and local staff.
3. **Shift handover note.** On a patient's page, Gemini summarises the last hours of alerts (how many, confirmed by blinking, still open, response time, and the nurses' outcomes) for the next shift.

Gemini gets only the sign labels, score, duration, answer and outcomes.

### ElevenLabs: the voices
Model: `eleven_flash_v2_5` (set `ELEVENLABS_API_KEY`; voice in `ELEVENLABS_VOICE_ID`).
1. **The question to the patient.** "Are you in pain? Blink twice for yes", spoken naturally in English, Tamil or Hindi.
2. **The spoken alert for the nurse station.** The bed first, then the reason ("Ward 3, Bed 1. Possible pain: …"), in English or in the patient's language (`ALERT_VOICE=en` or `patient`).
3. **"Help is coming, <nurse> is on the way"** to the patient when a nurse acknowledges.
4. **SilentVoice options read aloud** (water, position, body areas and so on) in the patient's language, from a fixed list only.

Clips are cached, so each fixed phrase is made once. Without a key, the phone's built-in speech voice is used.

### Adaption Labs: learning from nurses' answers
Set `ADAPTION_API_KEY` (and optionally `ADAPTION_DATASET_ID`, `ADAPTION_EXPERIMENT_ID`).
1. **Training data from the ward.** `backend/scripts/export_outcomes.py` turns the nurses' outcomes ("real pain" or "false alarm") into prompt-and-completion lines, without names, beds, ids or times. Nothing is uploaded automatically.
2. **Training runs.** `backend/scripts/adaption_train.py` inspects or launches an Adaption AutoScientist run (LoRA fine-tuning) on that dataset. `training/train.py` builds the same format.
3. **Progress check.** The dashboard's integrations panel can check the key and show dataset and run status (`/api/integrations/check/adaption`).

Result so far, stated honestly: one trial run on 1,000 made-up alert sentences did worse than the original model, so it is **not used** in the app. The plan is to train on real nurses' answers and switch only if it beats the current rule.

## The three parts

| Folder | What it is | Stack | Runs on |
|---|---|---|---|
| [`bedside/`](bedside/) | The bedside phone page: camera, mic, AI detection, score, blink check, SilentVoice | Vite + TypeScript, MediaPipe, YAMNet (TensorFlow.js) | The phone's browser |
| [`backend/`](backend/) | Alerts, explanations, voices, storage, live updates, sign-in | Python, FastAPI, WebSockets, SQLite or Firebase, Gemini, ElevenLabs, Adaption | One web service, which can also serve both pages |
| [`dashboard/`](dashboard/) | Nurse screen: ward, alerts, history, handover, demo | React, TypeScript, Tailwind CSS | Any browser |

More detail: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) (how it works and why), [`docs/SILENTVOICE.md`](docs/SILENTVOICE.md) (the communication board), [`docs/DEMO.md`](docs/DEMO.md) and [`docs/DEMO_CHECKLIST.md`](docs/DEMO_CHECKLIST.md) (presenting), [`docs/LIVE_WARD.md`](docs/LIVE_WARD.md) (sign-in and saved data), [`docs/HOSTING.md`](docs/HOSTING.md) (putting it online), [`research/`](research/) (sound and face checks on public datasets).

## Run it (Windows PowerShell, three terminals)

```powershell
cd backend
py -3.11 -m venv .venv
.venv\Scripts\python.exe -m pip install -r requirements-dev.txt
.venv\Scripts\python.exe -m uvicorn app.main:app --port 8000
```

```powershell
cd dashboard
npm install
npm run dev
```

```powershell
cd bedside
npm install
npm run dev
```

Copy `backend/.env.example` to `backend/.env` and fill in the keys you have; every key is optional.
Open the dashboard and choose **Create an account** (name, email and a password of at least 6 characters).
For a real phone use `npm run dev:https` in `bedside`: phone browsers allow the camera only on https.

| Part | URL |
|---|---|
| backend | http://localhost:8000 |
| dashboard | http://localhost:5173 |
| bedside | http://localhost:5174 |

## Privacy and limits

- Video and audio are processed on the phone and never leave it. Only scores, short sign labels and alerts reach the server.
- PainSense is a prototype that helps nurses notice pain sooner. It does not diagnose and has not been tested on patients. The thresholds were checked on public research datasets of acted sounds and synthetic faces (see [`research/`](research/)); those datasets are for non-commercial use only.
