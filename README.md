# PainSense AI

An AI pain detector for patients who can't speak up: stroke, dementia, non-verbal autistic children and ICU patients.
A phone by the bed watches face, body and sound. When it detects likely pain, it alerts the caregiver at once, then asks the patient to blink twice to confirm and adds the answer to the alert.

Team **Hack Nexus**, Rajalakshmi Engineering College. Unscripted HealthTech Buildathon 2026, Track 03.

## The three parts

| Folder | What it is | Stack | Runs on |
|---|---|---|---|
| [`bedside/`](bedside/) | Web page on the bedside phone: camera, mic, AI detection, pain score, blink-to-confirm | Vite + TypeScript, MediaPipe, YAMNet (TensorFlow.js) | The phone's browser (deployed on Vercel) |
| [`backend/`](backend/) | Server that receives scores, writes the explanation, makes the voice alert, stores events and pushes alerts live | Python, FastAPI, WebSockets, Firebase, Gemini, ElevenLabs | Render |
| [`dashboard/`](dashboard/) | Caregiver screen with live scores and alerts | React, TypeScript, Tailwind CSS | Vercel |

[`shared/CONTRACT.md`](shared/CONTRACT.md) defines every message passed between the three parts. All three follow it exactly.
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) explains how the system works and why each tool was chosen.
[`docs/DEMO.md`](docs/DEMO.md) is the presenter's guide: setup, a 3-minute script for the judges, and answers to likely questions. The demo itself is at `http://localhost:5173/#/demo`.

## Privacy

Video and audio never leave the phone. Only numbers (scores), short reason labels and alerts are sent to the server.

## Local ports

| Part | URL |
|---|---|
| backend | http://localhost:8000 |
| dashboard | http://localhost:5173 |
| bedside | http://localhost:5174 |
