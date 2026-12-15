# PainSense AI — buildathon acceptance checklist

Derived from PainSense AI Team Guide, sections 1.4, 4, 5, 6, 7, 8.6, 11 and 12. Track 03: Health for Those Who Can't Speak Up.

## Essential demo only
- Admit a fictional patient; use separate caregiver and patient sign-in.
- Run all three pretrained extractors (MediaPipe Face, Pose and YAMNet) in the browser. No stored video or audio. The fusion classifier is an experimental synthetic-feature pilot; do not call it clinically trained.
- A ten-second observation produces low cues, watch, review, or incomplete. Watch is a quiet visual warning at score >=4 or a rising trend across 2–3 minutes of adequate observation; not pain prediction. Incomplete is not normal.
- Review uses repeated/corroborated evidence in the window and retains an exception for repeated strong facial or vocal cues, including when another sensor is missing. Isolated restlessness alone does not create a review alert. Unlike the guide's initial strict 2-of-3/8–10s proposal, this preserves review when cues fluctuate or speech/movement is impaired. These experimental thresholds must be tested, not presented as validated.
- Send the caregiver review request with reason codes and observation duration. Gemini explains/translates; ElevenLabs speaks in the selected language. The blink check is optional communication support and must never suppress an alert. Keep 60s cooldown and retry deduplication.
- Acknowledge the request, open the care record, record caregiver feedback (concern supported / false alarm / unsure). Feedback is stored with reviewer and timestamp, not treated as ground-truth pain or automatically used to retrain.
- Retain SQLite unless Firebase already configured. No extra admin panel, API tests in care UI, or deployment migration.

## Verify before showing judges
From repo root:
```sh
bash scripts/verify-project.sh
backend/.venv/bin/python backend/scripts/check_integrations.py
PAINSENSE_BYPASS_STALE_LOCK=1 bash scripts/codespace-run.sh
```

Use consenting adult teammates acting discomfort, never provoke pain. Test 10 acted episodes, each 20–40 seconds, and 10 minutes of normal conversation, yawning, coughing, laughter and movement. Check low light, missing camera/mic, selected English/Tamil/Hindi voice, no blink response, and provider fallback. If testing on separate devices, keep private forwarded ports and authorized sessions.

| Measurement | Actual result |
|---|---|
| Acted episodes with delivered review / 10 | Pending |
| False alarms in 10 normal minutes | Pending |
| Episode onset to visible caregiver alert (seconds, median and range) | Pending |
| Care request acknowledgement time | Pending |
| Voice playback and blink response | Pending |
| Caregiver feedback saved and visible after refresh | Pending |

Time the full path, not just the 10-second observation. The guide's under-10s value is a target, not measured performance. A teammate's manual observation comparison is not a clinical PAINAD validation. Three modalities do not cover breathing or consolability; never call the cue score an official PAINAD, CPOT, BPS or FLACC score.

## Freeze / defer
Do not spend remaining demo time on procedure prediction, automated medication or repositioning recommendations, automated relief claims, child self-injury classification, 24-hour charts, or further deep-model training. These require separate data, safety evaluation and testing. The Adaption explanation pilot completed on synthetic data but did not meet its evaluation target; keep Gemini/template fallback and present the measured result honestly. Real labelled data collection and retraining remain future work.

Update the official PPT in its existing order: problem evidence, three-signal solution and optional blink, measured impact, actual Adaption training and evaluation, architecture with private media and alert storage, tech stack, optional Gemini/ElevenLabs roles, team. Use actual screenshots and remove unused optional slides. Record a short consenting-volunteer backup demo. Do not claim clinical accuracy, guaranteed pain detection or zero cost.
