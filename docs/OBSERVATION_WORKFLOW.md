# Ten-second bedside observation workflow

## Intended use

Experimental caregiver decision support; not a diagnostic pain instrument. No strong detected signs does not mean no pain. If a patient appears uncomfortable, assess them directly rather than waiting for the software.

## Workflow

1. Admit a fictional patient in the caregiver portal and choose English, Tamil or Hindi.
2. Sign in at the assigned bedside and use **Listen to care question** to check audio. The primary source is ElevenLabs; if unavailable, a matching device voice or visible question is used.
3. Confirm consent and choose **Begin observation**. Keep the face and upper body visible and microphone accessible. The live media is processed locally; the app does not record, upload or store a patient video. Only a rolling window of numeric cue observations is collected.
4. At four requested samples per second, the system collects roughly 40 samples over ten seconds. MediaPipe Face and Pose and YAMNet provide facial, movement and audio features. Learned fusion supplies a cue score where all modalities are available, otherwise a labelled partial rule is used.
5. The completed window reports no strong cues observed, incomplete observation, or possible discomfort requiring review. Experimental review rules require adequate sample coverage and repeated evidence (a strong modality, multiple contributing modalities, or repeated high fusion scores with detected reasons). Thresholds are not clinically validated.
6. A review starts an immediate pending-response alert POST and the spoken patient question concurrently. The alert is persisted and broadcast without waiting for blink confirmation. Gemini writes an explanation and translation, ElevenLabs generates speech when available; bounded provider failures fall back to templates/device voice. The alert can take longer than ten seconds including delivery.
7. Two deliberate blinks update the same alert; no response never cancels the alert or establishes no pain. Stable observation IDs deduplicate retries in the single-worker demo. Acknowledgement is preserved on confirmation updates. Review prompts are separated by a one-minute local cooldown to limit repeated requests.
8. The caregiver views outcome, available observations, care review queue, response and history. API diagnostics remain in the terminal.

## Verification
Run `bash scripts/verify-project.sh` from the repository root. Tests cover window decisions, incomplete data, alert creation before response, retry deduplication and acknowledgement preservation. Actual camera/microphone, model loading, browser sound and provider connectivity require the Codespace and a consenting volunteer. Never induce pain to test this prototype. No actual patient recordings are used in testing.

## Adaption training
The expanded 1,000-row synthetic explanation dataset completed. AutoScientist experiment `c6280a06-d406-4b3e-9451-9dfb86824f64` completed one Qwen 3.5 2B LoRA iteration, reporting win rate 0.1762 (target 0.7). This is an explanation comparison metric, not pain detection accuracy. Do not promote the model; retain Gemini with deterministic fallback. The on-device fusion weights are from a separate simulated-feature pilot, not clinical validation. Independently labelled, consented real cue data and appropriate evaluation are needed for further training.
