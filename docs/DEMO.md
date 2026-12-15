# Presenting PainSense AI (Track 03)

The judges score five areas: **problem understanding, innovation, technical feasibility, impact, use of AI & tech**.
For Track 03 they want to see that *"the caregiver knows in real time when the patient is in discomfort, with a clear reason they can trust and act on"*, and that alerts are *reliable enough that caregivers trust them*.
The demo page is built to show exactly that.

## Before the judges arrive (5 minutes)

1. Open the project in VS Code and press **Ctrl+Shift+B** ("Run PainSense"). It starts the backend (8000), dashboard (5173) and bedside page (5174).
2. Open **http://localhost:5173/#/demo** in a full-screen browser window, and check that the header says **Live**.
3. Click **Enable sound** in the header, so voice alerts play.
4. If you have keys, check that **Gemini** and **ElevenLabs** show **on** at the top of the demo page. If they say "no key: using fallback", the demo still works, using template sentences and the browser's own voice. See *Turning on Gemini and ElevenLabs* below.
5. Optional, for the "real camera" moment: open **http://localhost:5174/?patient=bed-04&debug=1** in a second window and click **Start monitoring**. bed-04 is the ICU patient, so it doesn't clash with the demo patients.

If the backend won't start, the demo page plays on built-in demo data instead and says so. You can present either way.

## The 3-minute script

| Time | On screen | What to say | Judging area |
|---|---|---|---|
| 0:00 | Ward view | "Stroke, dementia, non-verbal autistic children, ICU patients: they feel pain but can't tell us. Today, nurses only find out on the next round. PainSense watches for them." | Problem understanding |
| 0:20 | Demo → **1. Pain, noticed and confirmed** → Play | Read the caption as it changes: face cues, then the groan and restlessness, three signals fused into one score. Point at the face bars and the timeline. | Use of AI & tech |
| 0:50 | Score holds above 6; phone asks in **Tamil** | "We don't alert on one bad second. The score has to hold for 10 seconds. Then the phone asks the patient, in her own language, to blink twice. Many stroke and ICU patients can't speak, but they can blink." | Innovation |
| 1:05 | Alert appears on the right, yellow, and is read out | "The nurse gets the alert with the **reason**, in English and Tamil, spoken by ElevenLabs, in about a second and a half. We never make the nurse wait for an AI: the alert goes out at once with our own checked sentence, and a few seconds later Gemini rewrites the reason in better words. Watch it change; it says *Reason written by Gemini*." | Impact · Use of AI |
| 1:20 | Click **Acknowledge** | "The moment the nurse acknowledges, the phone tells Lakshmi in Tamil, in ElevenLabs' voice: *help is coming, Nurse Priya is on the way*. The patient who couldn't speak knows she was heard. Then the score falls back to calm. That fall is how we measure whether care worked, our relief rate." | Impact · Innovation |
| 1:35 | **Shift handover** card appears | "At the end of the shift, Gemini reads the night's alerts and writes the handover note, in English and Tamil: what happened, how fast staff came, what's still open." | Use of AI & tech |
| 1:40 | **2. A grimace is not an alarm** → Play | "Systems that cry wolf get switched off. Ramesh winces once: the raw score jumps over 6, but there's no alarm. Reliability matters as much as sensitivity." | Technical feasibility · Impact |
| 2:15 | **3. Face turned away** → Play | "Real patients don't face the camera. Arjun turns to the wall, rocking and crying. Body and sound still raise the alert, and it honestly says there was no blink response." | Technical feasibility |
| 2:45 | Wrap up | "Any old phone, no extra hardware, video never leaves the phone, and every alert comes with a reason a nurse can check. Every nurse acknowledgement becomes training data, so the model keeps adapting." | All five |

**Tip:** while the score is rising, don't talk over the caption: let the judges read it. Each caption is labelled with the judging area it answers.

## Numbers you can quote (measured on the demo)

- **First pain cue → alert sent:** about 20 s. That's 10 s of sustained pain by design, plus the blink check.
- **Alert sent → on the caregiver's screen, with its ElevenLabs voice clip:** about 1.4–2 s (without keys, about 0.1–0.4 s). The voice clip is the slow part; it gets at most 2.8 s, after which the alert goes out without audio and the browser's own voice reads it.
- **Gemini's better wording arrives:** about 1–5 s after the alert, in the background. If Gemini is busy (it sometimes answers "503 high demand"), the backend retries once; if that fails too, the template sentence simply stays.
- **False alarms from a single grimace:** none. The smoothed score must hold at or above 6 for 10 s.

About "< 10 sec pain to caregiver alert" on the slides: the honest version is **under 10 seconds from confirmed pain to the caregiver**. The blink check takes up to 8 s and the server adds less than half a second. The 10 s hold before that is a deliberate choice against false alarms. Say so if asked: judges respect a trade-off you can explain.

## Likely questions

- **"Is this real or a mock-up?"** The scores, alert rule, backend, database, explanation, voice and dashboard are the working product. Only the camera input is scripted, so the demo is repeatable. The bedside page runs the same rules on a real camera; show it at :5174 if asked.
- **"How do you know it's pain and not something else?"** Three independent signals must agree for 10 s, the patient can confirm by blinking, and every alert lists the observed cues, so the nurse can check them.
- **"Privacy?"** Video and audio are processed on the phone. Only numbers and short reason codes leave it.
- **"What do Gemini and ElevenLabs actually do?"** Gemini rewrites every alert's reason and writes the shift-handover note, translated into the patient's language. It runs in the background so an AI outage can never delay or block an alert, and any translation that comes back in the wrong script is replaced by our own reviewed one. ElevenLabs gives the system a voice in Tamil, Hindi and English: it asks the patient the blink question, reads the alert to the nurse, and tells the patient help is coming.
- **"How will it get better?"** Nurse acknowledgements and outcomes become labelled training data for the adaptive model (Adaption, Part 5 of `ARCHITECTURE.md`).

## Turning on Gemini and ElevenLabs

Put your own keys in `backend/.env`, which git ignores. Start from `backend/.env.example`:

```
GEMINI_API_KEY=...
ELEVENLABS_API_KEY=...
```

Then restart the backend task. The demo page's service badges turn to **on**.
