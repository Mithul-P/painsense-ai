# PainSense AI

An AI pain detector for patients who can't speak up: stroke, dementia, non-verbal autistic children and ICU patients.
A phone by the bed watches face, body and sound. When it detects likely pain, it alerts the caregiver at once, then asks the patient (blink twice for yes, close your eyes for two seconds for no) and adds the answer to the alert.

Team **Hack Nexus**, Rajalakshmi Engineering College. Unscripted HealthTech Buildathon 2026, Track 03.

## The three parts

| Folder | What it is | Stack | Runs on |
|---|---|---|---|
| [`bedside/`](bedside/) | Web page on the bedside phone: camera, mic, AI detection, pain score, blink-to-confirm | Vite + TypeScript, MediaPipe, YAMNet (TensorFlow.js) | The phone's browser |
| [`backend/`](backend/) | Server that receives scores, writes the explanation, makes the voice alert, stores events and pushes alerts live. Nurses sign in | Python, FastAPI, WebSockets, SQLite or Firebase, Gemini, ElevenLabs | One web service, together with both pages |
| [`dashboard/`](dashboard/) | Caregiver screen with live scores and alerts | React, TypeScript, Tailwind CSS | Any browser |

[`shared/CONTRACT.md`](shared/CONTRACT.md) defines every message passed between the three parts. All three follow it exactly.
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) explains how the system works and why each tool was chosen.
[`docs/DEMO.md`](docs/DEMO.md) is the presenter's guide: setup, a 3-minute script for the judges, and answers to likely questions. The demo itself is at `http://localhost:5173/#/demo`.

[`docs/LIVE_WARD.md`](docs/LIVE_WARD.md) covers sign-in, saved data and training. [`docs/HOSTING.md`](docs/HOSTING.md) puts it online. [`docs/PPT_TEXT.md`](docs/PPT_TEXT.md) has the text for the slides.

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

Open the dashboard and choose **Create an account**. The invite code is in `backend/data/invite_code.txt`. For a real phone use `npm run dev:https` in `bedside`: phone browsers allow the camera only on https.

## Privacy

Video and audio never leave the phone. Only numbers (scores), short reason labels and alerts are sent to the server. Gemini and ElevenLabs never get the patient's name.

## Local ports

| Part | URL |
|---|---|
| backend | http://localhost:8000 |
| dashboard | http://localhost:5173 |
| bedside | http://localhost:5174 |
