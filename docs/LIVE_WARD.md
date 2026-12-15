# Sign-in, saved data and training

## First start

1. Start the backend, the dashboard and the phone page (see the README).
2. The backend makes an **invite code** on its first start and keeps it in `backend/data/invite_code.txt`. Set `REGISTRATION_CODE` in `backend/.env` to choose your own (at least 16 characters). Give it only to your team.
3. Open the dashboard, choose **Create an account**, and use the invite code.
4. Open the phone page, sign in with the same account and choose the patient.

`backend/scripts/configure_live.py` asks for the Gemini, ElevenLabs and Adaption keys without showing them, and writes `backend/.env`. Never put keys in chat, in the web pages or in Git.

## Good to know

- **The phone never stops because of the sign-in.** A session ends after 8 hours without use, and a phone that is watching counts as use. If it is signed out anyway, it keeps watching, keeps its alerts and asks for a sign-in.
- **Accounts, patients and alerts are saved** in `backend/data/` (SQLite, not in Git). With Firebase configured, patients and alerts go there; if that fails the backend refuses to start, so data never lands in the wrong place without anyone noticing.
- **The four sample patients** are there for the demo page. Set `DEMO_SEED_PATIENTS=false` for an empty ward.
- **No made-up patients by accident.** When the backend is down, the dashboard says so. Sample data appears only after someone presses *Look around with sample patients*.
- `AUTH_REQUIRED=false` switches sign-in off, for a quick test on one computer.
- **AI services**, at the bottom of the ward page, tests each key with a made-up sentence.

This is a prototype for one ward: no email check, no password reset, no roles. Use made-up patients and adult volunteers who agreed to take part.

## Training (never decides a live alert)

| What | How |
|---|---|
| Numbers from volunteers | Open the phone page with `?training=1`. Volunteers act, someone else labels. The file holds only a volunteer code (`V-001`) and three numbers per row. Never cause pain. |
| A first model from those numbers | `pip install -r training/requirements.txt`, then `python training/train.py training/data/observations.csv`. It compares the model with our rule, on volunteers it has not seen. |
| What nurses said about real alerts | `python backend/scripts/export_outcomes.py`. See below. |
| Adaption | `python backend/scripts/adaption_train.py` only recommends settings. Add `--launch` to start one paid run, after checking the price. |

Acted pain is not real pain, and a low score does not rule pain out. The alert rule stays as it is until a model has been tested properly.
