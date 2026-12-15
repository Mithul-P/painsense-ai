# Presenting PainSense AI (Track 03)

The judges score five areas: **problem understanding, innovation, technical feasibility, impact, use of AI & tech**.
For Track 03 they want to see that *"the caregiver knows in real time when the patient is in discomfort, with a clear reason they can trust and act on"*, and that alerts are *reliable enough that caregivers trust them*.
The demo page is built to show exactly that.

## Before the judges arrive (5 minutes)

1. Start the backend (8000), the dashboard (5173) and the phone page (5174). The commands are in the [README](../README.md).
2. Open **http://localhost:5173**, sign in, and go to **Demo** in the header. The header must say the ward is connected.
3. Click **Turn on sound** in the header, so voice alerts play.
4. If you have keys, check that **Gemini** and **ElevenLabs** show **on** at the top of the demo page. Without keys the demo still works, with our own sentences and the browser's voice. See *Turning on Gemini and ElevenLabs* below.
5. For the "real camera" moment: open **http://localhost:5174/?patient=bed-04&debug=1** in a second window, sign in, press **Hear the question** to test the voice, tick the consent box and click **Start watching**. bed-04 is the ICU patient, so it doesn't clash with the demo patients. **Try the alert** runs the whole alert without a real grimace: the nurse page shows it as a practice alert, the phone asks out loud, and two buttons can answer.

If the backend won't start, press **Look around with sample patients** on the sign-in page. The demo page then plays inside the browser, and a bar at the top says so.

## The 3-minute script

| Time | On screen | What to say | Judging area |
|---|---|---|---|
| 0:00 | Ward | "Stroke, dementia, non-verbal autistic children, ICU patients: they feel pain but can't tell us. Today, nurses find out on the next round. PainSense watches for them." | Problem understanding |
| 0:20 | Demo → **1. Pain, noticed and confirmed** → Play | Let the caption speak: first the face, then the groan and the restlessness, joined into one score. Point at the bars and the timeline. | Use of AI & tech |
| 0:45 | The score goes above 5.5, and a **red alert** appears on the right and is read out | "The score is the average of 3 seconds, so one bad moment does not call anyone. When it reaches 5.5, the alert goes out at once. Then the nurse is called **at once**, with the bed and the **reason**, in English and Tamil. We never make a nurse wait for an AI: our own sentence goes first, and Gemini improves the words a few seconds later." | Impact · Use of AI |
| 0:50 | The phone asks in **Tamil**; two blinks; the alert changes to *Patient confirmed by blinking* | "At the same time the phone asks the patient, in her own language: blink twice for yes, close your eyes for two seconds for no. Many patients who can't speak can still blink. The answer lands on the same alert. Even a *no* never cancels it." | Innovation |
| 1:10 | Click **I'm on my way** | "Now the phone tells Lakshmi, in Tamil: *help is coming, Nurse Priya is on the way*. The patient who couldn't speak knows she was heard." | Impact · Innovation |
| 1:25 | Click **Real pain** | "After the visit the nurse says whether it was real pain. That is how we know how far the alerts can be trusted, and it becomes training data." | Impact · Use of AI |
| 1:35 | **Note for the next shift** | "At the end of the shift Gemini writes the handover note from the night's alerts. The patient's name is never sent to it." | Use of AI & tech |
| 1:45 | **2. A grimace is not an alarm** → Play | "Systems that cry wolf get switched off. Ramesh winces once: the score jumps over 6, but there is no alarm." | Technical feasibility · Impact |
| 2:15 | **3. Face turned away** → Play | "Real patients don't face the camera. Arjun turns to the wall, rocking and crying. Movement and sound still call the nurse, and the alert says honestly that he did not answer." | Technical feasibility |
| 2:45 | Wrap up | "Any old phone, no extra hardware, video never leaves the phone, and every alert comes with a reason a nurse can check." | All five |

**Tip:** while the score is rising, don't talk over the caption: let the judges read it. Each caption is labelled with the judging area it answers.

## Numbers you can quote

- **Rule:** the score (averaged over 3 seconds) reaches 5.5, and the alert goes out half a second later. It goes out again every time the score has fallen below 5 and passes 5.5 once more. While the score stays high, it comes again after one minute.
- **Raised hand:** a hand held up beside the head for one second calls the nurse, whatever the score.
- **Help board ("Ask for help"):** the patient asks for water, the toilet or a nurse, or shows on a body map where it hurts, by touch or with slow blinks. Idea: Maheendran.
- **Rule met → alert on the nurse's screen:** well under a second without voice. With ElevenLabs the voice clip gets at most 2.5 seconds; after that the alert goes out and the browser reads it.
- **The question never delays the alert.** The patient has 8 seconds to answer after the question.
- **False alarms from a single grimace:** none in the demo, by the rule above.

About "less than 10 seconds from pain to the caregiver" on the slides: the honest version is **under 3 seconds from the moment the rule is met**. Before that, strong signs need about 3 seconds to lift the averaged score to 5.5. Say so if asked: judges respect a trade-off you can explain.

These numbers come from scripted demos. We have not tested on real patients. Say that too.

## Likely questions

- **"Is this real or a mock-up?"** The scoring, the alert rule, the backend, the voice and the dashboard are the working product. On the demo page only the camera is scripted, so it goes the same way every time. The phone page runs the same rules on a real camera; show it at :5174.
- **"How do you know it's pain and not something else?"** We don't claim to. We see signs that last, we ask the patient, and we show the nurse which signs, so the nurse decides. One signal alone can call the nurse only when it is strong.
- **"What if the patient blinks by accident, or screws up the eyes in pain?"** A normal blink is too short to count. Eyes squeezed shut with the brows pulled down are not taken as a "no". If both answers are seen, "yes" wins.
- **"Privacy?"** Video and sound are processed on the phone. Only numbers, short reason codes and alerts leave it. Gemini and ElevenLabs never get the patient's name. Nurses sign in.
- **"What do Gemini and ElevenLabs actually do?"** Gemini rewrites each alert's reason and writes the shift note, in the patient's language too. It runs in the background, so an outage cannot delay an alert, and a translation in the wrong script is replaced by our own. ElevenLabs gives the system a voice in Tamil, Hindi and English: it asks the patient, reads the alert to the nurse, and tells the patient that help is coming.
- **"And Adaption?"** For training after the demo. What nurses answered (real pain or false alarm) can be exported without names as training data. It never decides a live alert.

## Turning on Gemini and ElevenLabs

Put your own keys in `backend/.env`, which git ignores. Start from `backend/.env.example`:

```
GEMINI_API_KEY=...
ELEVENLABS_API_KEY=...
```

Restart the backend, then press **Test** for each one under **AI services** at the bottom of the ward page.
