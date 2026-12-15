# PainSense AI: authenticated live demo and model research

## What changed

The application starts with an empty ward and no default account. The normal dashboard does not switch to fake patients if the backend disconnects. Explicit mock mode remains separate. A caregiver registers using a private invitation code, signs in on the dashboard, and registers fictional patients; the bedside app requires a separate sign-in on its own port and uses those registered patients. Data and accounts persist in SQLite (backend/data, ignored by Git). Firebase can be configured for ward data, but an invalid Firebase configuration stops startup rather than silently replacing data.

This is a **private, single shared ward** for authorized teammates; not multi-tenant, not production-grade clinical software. Keep Codespaces ports private and use fictional patients and consenting adult volunteers, not actual patient data. Accounts have hashed passwords, expiring HttpOnly cookies, origin checks, login throttling and protected REST/WebSocket endpoints. Registration requires the shared invitation code. It does not include email verification, password recovery or fine-grained clinical roles. SQLite accounts remain local even when Firebase is configured. A restart preserves local data; deleting the Codespace or ephemeral deployment storage can lose it.

## Start in Codespaces

1. Stop the current servers, switch to feature/maheendran, pull.
2. Run `bash scripts/codespace-setup.sh` only if dependencies are not installed.
3. Run `backend/.venv/bin/python backend/scripts/configure_live.py`. It generates a private invite code if absent and prompts for Gemini, ElevenLabs and Adaption keys using hidden input. Do not put keys in chat, frontend or Git. If the code already exists, keep it private and read it locally.
4. Run `bash scripts/codespace-run.sh`.
5. Open private port 5173, create an account with the invite, sign in, add a fictional patient. Open private port 5174, sign in and choose that patient, then start monitoring. Readings begin once the app enters watching mode. During calibration no fabricated live reading is sent.
6. In the dashboard's System integrations panel, test Gemini, English/Tamil/Hindi ElevenLabs and Adaption separately. A configured key is not proof of connectivity. The Adaption check reads training metadata and never uploads patient data. External API checks may consume credits. Keep the alert text and browser voice fallbacks for failures.

## Research training

- Pilot dataset: `bcd11f3a-45b2-419c-87bf-72213aa8b031`, 100 synthetic English explanation examples. Synthetic dataset generation was submitted; inspect live status in Adaption. It is for alert phrasing, NOT clinical pain diagnosis. No actual clinical samples were uploaded.
- For training a cue classifier: open bedside with `?training=1`, choose a fictional patient, calibrate and collect independent observer-labelled numeric observations from consenting adult volunteers acting neutral or distress cues. Do not cause pain or use names. Use the same pseudonymous code for each volunteer across sessions. Export CSV privately. Collect multiple volunteers and both classes; 30 observations across 5 volunteers is only a minimum for code testing, not scientific adequacy.
- Run `backend/.venv/bin/python -m pip install -r training/requirements.txt` and `backend/.venv/bin/python training/train.py training/data/observations.csv`. This trains a small logistic regression on face/body/sound values, compares it with the existing heuristic, and writes held-out participant metrics, model coefficients and separate training JSONL. Never infer clinical accuracy from acted cues.
- For AutoScientist: import the training-only JSONL via Adaption (raw instruction dataset, prompt/completion mapping) after confirming consent and permitted data use. Do not upload held-out test rows. For the explanation pilot run `backend/.venv/bin/python backend/scripts/adaption_train.py` (recommendation only). When dataset status is ready and after reviewing pricing, use `--launch` to submit one small LoRA iteration. The script records the experiment id. Do not launch duplicate runs. Models remain offline research until independent evaluation and safety review.
- The currently deployed fusion rule stays unchanged; the offline model is deliberately not promoted to clinical decisions. Pain and distress are not equivalent, no response or low score does not establish absence of pain, and a high score does not establish pain.

## Tests

```bash
(cd backend && .venv/bin/python -m pytest -q)
npm run build --prefix dashboard
npm run build --prefix bedside
npm test --prefix dashboard
npm test --prefix bedside
```

The PPT's under-10-second target is not demonstrated: the rule waits 10 seconds plus a voice prompt and blink window. Track time to awareness separately from acknowledgement and caregiver arrival; do not claim relief rate without verified follow-up observations.
