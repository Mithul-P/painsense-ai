# SilentVoice and patient-selected discomfort location

## Use
1. Patient signs in. Request assistance without a camera from the ready screen, or Begin observation and then Request assistance.
2. Choose water, position, discomfort, temperature, restroom or caregiver. Select a body area for discomfort (including Unsure).
3. Confirm the request using touch or assisted selection. With a live camera, optionally enable blink selection. Each highlighted option lasts six seconds; deliberately blink twice to select. A separate confirmation choice is required to send. Read options aloud is optional (cached ElevenLabs in the preferred language, matching browser voice as fallback).
4. Caregiver receives a distinct direct communication card in the existing queue. It bypasses AI scoring, Gemini and ElevenLabs delivery dependencies. Acknowledgement is persisted and polled on the communication board every three seconds.
5. Direct requests are not model false alarms. Location is patient-selected, not inferred by AI. Acknowledgement does not mean care has been provided.

## Training
MediaPipe Face Landmarker is pretrained. Personalized blink control fits a one-dimensional closure-duration threshold on the device from four ordinary and four deliberate blink examples, reserving one example of each type for a small holdout check. Training examples must be deliberately labelled by following the instructions with a caregiver or consenting volunteer. Reject overlap and failed holdout checks; use conservative default 250 ms instead. Calibration lives in the session, not a stored clinical record. It is a usability check, not a clinical validation. No real-person training examples are supplied by this repository; run calibration on a consenting volunteer. The body-location selector needs no trained model. Existing face/pose/YAMNet discomfort fusion is unchanged except intentional communication gestures and audio playback are excluded from their affected observations to avoid contaminating the cues. Automatic alerts remain available for other qualifying cues; the automatic blink question is skipped if the communication board is open.

## Tests
Run bash scripts/verify-project.sh. Check camera-free requests, deliberate and normal blinks, loss of face tracking, body location (including Unsure), duplicate submissions, provider fallback, cross-bed isolation, and acknowledgement. Use simulated discomfort only and never induce pain. This prototype does not replace an actual nurse call system or clinical assessment.
