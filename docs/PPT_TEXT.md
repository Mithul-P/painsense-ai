# Text for the slides

Copy each block into the matching slide of the template. Everything here matches the app as it is today.

## Problem

- Stroke, dementia, non-verbal autism and ICU patients feel pain but cannot say so.
- Nurses find out on the next round. Until then the patient waits.

## Solution

**PainSense AI: an old phone at the bed that notices pain and calls the nurse.**

1. The phone watches the face, the body and the sound.
2. When the signs last, it calls the nurse at once, with the bed and the reason.
3. It asks the patient in Tamil, Hindi or English: blink twice for yes, close your eyes for two seconds for no.
4. The nurse presses "I'm on my way", and the patient hears that help is coming.

## What is new

- **The patient can answer without speaking.** Two blinks are enough.
- **The alert says why**, so the nurse can check it.
- **The nurse is called first, the question comes second.** No answer ever delays or cancels an alert.
- **No extra hardware**, and video never leaves the phone.

## How it works

| Step | Tool |
|---|---|
| Face: 5 pain signs, compared with the patient's own relaxed face | MediaPipe Face Landmarker, on the phone |
| Body: restlessness, guarding, rocking | MediaPipe Pose, on the phone |
| Sound: groaning, crying, screaming, heavy breathing | YAMNet, on the phone |
| One score from 0 to 10, and the alert rule | Our own code, on the phone |
| Alert, saved data, sign-in | FastAPI, WebSockets, SQLite (Firebase is ready as an option) |
| Reason in better words, and the note for the next shift | Gemini |
| Voice for the question, the alert and "help is coming" | ElevenLabs |
| Training data from nurses' answers, after the demo | Adaption |

**Alert rule:** score 6 or more for 10 seconds, or 8 or more for 5 seconds, counted over the last 20 seconds.

**Boxes for the architecture picture:** Phone (camera, microphone, AI, score) → Backend (alert, Gemini, ElevenLabs, database) → Nurse dashboard. One arrow back to the phone: "help is coming". Next to it, with a dotted line: Adaption (training only).

## Impact

- The nurse knows within seconds after the signs are confirmed, not on the next round.
- After each visit the nurse marks **Real pain** or **False alarm**. The dashboard shows how many alerts were real and how fast nurses answered.
- One old phone per bed. No wearables and no new machines.

## Safety and privacy

- Only numbers and short reason codes leave the phone. Gemini and ElevenLabs never get a patient's name.
- If the internet or an AI service fails, the alert still goes out with our own sentence, and the phone keeps it until it arrives.
- Nurses sign in.
- It helps the nurse decide. It is not a diagnosis.

## What comes next

- Test with nurses and volunteers, then compare with the PAINAD scale.
- Train on nurses' answers with Adaption, and use the model only if it beats the rule.

## Change these on the old slides

| Old text | Why | Write this |
|---|---|---|
| "< 10 sec from pain to alert" | The rule itself waits 5 or 10 seconds on purpose | "Under 3 seconds after the pain signs are confirmed" |
| "Custom classifier trained on Adaption" | One trial run on 1,000 made-up alert sentences did worse than the original model, so it is not used | "Adaption: one trial run for the alert wording, not used. Next: learn from nurses' answers" |
| "Relief rate" as a result | The app does not measure it | "Share of alerts that were real pain" |
| Firebase as the database | SQLite is in use, Firebase is optional | "SQLite (Firebase ready)" |
| Accuracy in percent, if any | Nothing was measured on patients | Leave it out |
