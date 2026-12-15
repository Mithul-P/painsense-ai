// Every tunable number of the bedside page lives here, so they can be reviewed and changed in one place.
// Times are in milliseconds unless the name says otherwise. Signal values are 0-1.

export const CONFIG = {
  fusion: {
    // score = 10 x (face x 0.45 + body x 0.25 + sound x 0.30), from docs/ARCHITECTURE.md
    weights: { face: 0.45, body: 0.25, sound: 0.3 },
    // A very strong face, or strong body and sound together, is enough without the rest: each
    // counts on its own at this share of its full strength, so it needs to reach about 0.7 to
    // pass the alert threshold. Many patients show pain in only one way.
    aloneFactor: 0.85,
    // How often the score is recomputed (the screen updates at this rate).
    updateEveryMs: 250,
    // The raw score is averaged over this window before it is shown, sent or used for alerts.
    smoothingWindowMs: 3000,
    // Each signal is the average of the last second of per-frame values.
    signalWindowMs: 1000,
    // A reason code is reported when its cue is at or above this strength.
    reasonThreshold: 0.4,
  },

  alert: {
    // Pain comes in waves, so the high seconds are added up over this long instead of having to
    // come without a break.
    windowMs: 20_000,
    // Smoothed score at or above this...
    scoreThreshold: 5.5,
    // ...for this long in total fires the alert. Almost at once: the score is already the average
    // of 3 seconds, so one twitch does not reach the limit.
    sustainMs: 500,
    // Severe pain does not have to wait that long: at or above this score...
    severeThreshold: 8,
    // ...this long in total is enough.
    severeSustainMs: 500,
    // After an alert the score must fall below this, then the next rise above the limit is a new alert.
    releaseBelow: 5,
    // If it never falls, the nurse is called again after this long.
    cooldownMs: 60_000,
  },

  vision: {
    // How often a new video frame is checked (~15 per second, so that a phone or laptop
    // with a weak graphics chip has time left for the sound model). Frames are only processed when the
    // camera has produced a new one.
    frameIntervalMs: 66,
    // While the patient answers by blinking, every frame counts (a blink lasts only 0.1 to 0.3 s).
    askingIntervalMs: 25,
  },

  face: {
    // The first ~20 s with a visible face are used to learn the patient's neutral face.
    calibrationMs: 20_000,
    // Minimum number of face frames needed for a usable baseline.
    calibrationMinFrames: 60,
    // The nose closer to one edge of the face than this share of its width: the head is turned away
    // and the face is not scored.
    turnedShare: 0.2,
    // If no face has been calibrated this long after Start, watch anyway using body and sound
    // only. Calibration keeps going and finishes whenever a face comes into view.
    watchWithoutFaceAfterMs: 30_000,
    // A cue reaches 1.0 when it rises this much (after the dead zone) above the patient's neutral
    // value. Each cue has its own number, because a real face moves some of them much less than
    // others: the nose value stays small even in a strong grimace. These are starting values, to be
    // checked against real faces with the "highest rise" line of ?debug=1.
    fullScaleDelta: {
      brow_lowering: 0.35,
      eye_tightening: 0.3,
      nose_wrinkle: 0.15,
      lip_raise: 0.3,
      mouth_open_tense: 0.35,
    },
    // Changes smaller than this are treated as noise.
    deadZone: {
      brow_lowering: 0.05,
      eye_tightening: 0.05,
      nose_wrinkle: 0.03,
      lip_raise: 0.05,
      mouth_open_tense: 0.05,
    },
    // If the face later looks more relaxed than what was learned (the patient was in pain when the
    // phone was placed), the neutral value follows it down over about this long. Never up.
    relaxMs: 20_000,
    // How much each cue counts in the face signal (normalized to sum 1).
    cueWeights: {
      brow_lowering: 0.25,
      eye_tightening: 0.25,
      nose_wrinkle: 0.2,
      lip_raise: 0.15,
      mouth_open_tense: 0.15,
    },
  },

  body: {
    // Movement history used for restlessness and guarding.
    windowMs: 3000,
    // Torso history used to look for rocking.
    rockingWindowMs: 6000,
    // Upper-body movement speed (in shoulder widths per second) that counts as fully restless.
    restlessFullSpeed: 1.0,
    // Speeds below this are camera/landmark jitter.
    restlessNoiseSpeed: 0.08,
    // Movement is measured over this long, so landmarks that shake a little do not add up to
    // "restless" on a patient who lies still.
    speedBaselineMs: 250,
    // A wrist closer than this (in shoulder widths) to a torso point is "on" that area.
    guardDistance: 0.45,
    // ...and must not be moving faster than this (shoulder widths per second).
    guardMaxSpeed: 0.35,
    // Fraction of the window the wrist must stay on the same area to count fully.
    guardFullFraction: 0.8,
    // Rocking frequency band (Hz) and the side-to-side or forward amplitude (shoulder widths)
    // that counts as full rocking.
    rockingMinHz: 0.3,
    rockingMaxHz: 1.5,
    rockingFullAmplitude: 0.15,
    rockingMinAmplitude: 0.03,
    // Only every Nth video frame goes to the pose model, to save the phone's GPU.
    poseEveryNFrames: 2,
  },

  sound: {
    // YAMNet works on 16 kHz mono audio.
    sampleRate: 16_000,
    // Classify this much audio at a time (YAMNet frames are 0.96 s).
    windowSamples: 16_000,
    // Start a new window this often.
    hopMs: 750,
    // A result this old says nothing about now. A slow device may need a few seconds for one window.
    freshMs: 5000,
    // A class score at this level or above counts fully (YAMNet scores for real events are
    // often well below 1, so the raw score is divided by this and capped at 1).
    fullScore: 0.5,
    // Quiet sound is raised to this peak level (full scale is 1), by at most this factor. Sound
    // below silencePeak is left as it is.
    targetPeak: 0.5,
    maxGain: 40,
    silencePeak: 0.0015,
    // A microphone that stays below this for `mutedAfterMs` is muted or not connected. Even an empty
    // room is louder.
    mutedPeak: 0.0002,
    mutedAfterMs: 15_000,
    // Breathing, gasping and wheezing are as common in calm people as in people in pain
    // (research/results/sound.json on main), so they add only a little: somebody asleep with a
    // hand on the chest must not call the nurse.
    breathingMax: 0.3,
  },

  // A hand held up beside or above the head for this long calls the nurse. It must be down for
  // `lowerMs` before the next call.
  hand: { holdMs: 1000, lowerMs: 2000 },
  // The help board: how long each choice stays lit when the patient chooses with the eyes.
  board: { lightMs: 5000 },
  blink: {
    // The person's own open eyes are learned from this many milliseconds. The eyes count as closed
    // when the score has gone this share of the way from "open" to `fullyClosed`, and at least
    // `minRise` up. An open level above `maxOpenLevel` is not believed (eyes closed all the time).
    openWindowMs: 15_000,
    closedShare: 0.4,
    fullyClosed: 0.75,
    minRise: 0.15,
    maxOpenLevel: 0.5,
    // Shorter than this is noise. From `slowMs` on it is a slow blink, clearly made on purpose.
    minClosedMs: 70,
    slowMs: 200,
    // Two quick blinks this close together, or two slow ones this close, are a "yes".
    quickPairMs: 1500,
    slowPairMs: 4000,
    // Closed longer than this is not a blink any more.
    maxClosedMs: 1200,
    // One long close means "no". The question asks for two seconds; people count fast or slowly.
    // Eyes that stay closed longer are dozing off, not an answer.
    noMinClosedMs: 1500,
    noMaxClosedMs: 5000,
    // Eyes squeezed shut with the brows pulled down are pain, not a "no". (The strength of
    // the brow cue, so it depends on face.fullScaleDelta: 0.7 is a rise of about 0.3.)
    noMaxBrow: 0.7,
    // Blinks needed for "yes", and the time allowed to answer.
    blinksForYes: 2,
    listenMs: 8000,
  },

  network: {
    tickEveryMs: 1000,
    reconnectMinMs: 1000,
    reconnectMaxMs: 30_000,
    // The prompt request gives up after this long and the browser voice is used instead.
    promptTimeoutMs: 4000,
    // The whole question, clip or browser voice, normally ends within about 14 s. After this long the
    // phone stops waiting for it: a stuck sound must never stop the watching.
    promptMaxMs: 20_000,
    // The nurse station may need a few seconds to take an alert (it makes the voice clip first).
    eventTimeoutMs: 8000,
    // An alert that could not be delivered is retried until it is this old. After that, "possible
    // pain now" would no longer be true.
    alertMaxAgeMs: 60 * 60_000,
  },
} as const;

export type Config = typeof CONFIG;
