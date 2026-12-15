// The bedside page: wires camera + mic -> models -> score -> ticks, alert, blink check.
//
// URL options:
//   ?patient=bed-01   preselect the patient this phone watches
//   ?camera=back      preselect the back camera
//   ?debug=1          draw face/pose landmarks on the video, show raw cue values and a test button
//   ?training=1       save labelled numbers from volunteers for training/train.py

import { AlertRule } from "./alertRule";
import { BlinkCounter, decideConfirmation } from "./blink";
import { BodyAnalyzer, HandRaise } from "./bodyScore";
import { CONFIG } from "./config";
import { expression, FaceBaseline, faceSignal, rawFaceCues, turnedAway } from "./faceScore";
import { clearPainFace, fuseScore, pickReasons, ScoreSmoother } from "./fusion";
import { describeSenses, faceDetail, LiveLog, SENSES } from "./live";
import { buildPainEvent, buildTick } from "./messages";
import { getSession, loadPatients, signIn, signOut, TickSocket, wsUrlFor } from "./net";
import { Outbox } from "./outbox";
import { Overlay } from "./overlay";
import { HelpBoard } from "./helpBoard";
import { playHelpComing, playPrompt, speak, type VoiceUsed } from "./prompt";
import { SoundAnalyzer } from "./sound";
import { ANSWER_LABEL, BLINK_HINT, HAND_TEXT, LANGUAGE_NAME, PROMPT_TEXT, REPLY_TEXT } from "./text";
import {
  ALL_REASONS,
  FACE_REASONS,
  type Answer,
  type Available,
  type Cues,
  type FaceReason,
  type HelpComing,
  type Language,
  type Patient,
  type ReasonCode,
  type Signals,
} from "./types";
import { attachTrainingCapture } from "./trainingCapture";
import { atMost, mean, TimeWindow } from "./util";
import { blendshapeMap, loadVision, type FaceLandmarkerResult, type PoseLandmarkerResult, type Vision } from "./vision";
import { keepScreenAwake } from "./wakeLock";

const params = new URLSearchParams(location.search);
const DEBUG = params.get("debug") === "1";
const BACKEND = location.origin;
const LAST_PATIENT_KEY = "painsense.patient";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const video = $<HTMLVideoElement>("video");
const ui = {
  login: $<HTMLFormElement>("login"),
  start: $("start"),
  setupNet: $("setup-net"),
  beds: $("beds"),
  startBtn: $<HTMLButtonElement>("start-btn"),
  startNote: $("start-note"),
  consent: $<HTMLInputElement>("consent"),
  hearBtn: $<HTMLButtonElement>("hear-btn"),
  hearNote: $("hear-note"),
  watch: $("watch"),
  patient: $("patient"),
  patientBed: $("patient-bed"),
  backend: $("backend"),
  undelivered: $("undelivered"),
  status: $("status"),
  statusNote: $("status-note"),
  progress: $("progress"),
  scoreBox: $("score-box"),
  score: $("score"),
  scoreMark: $("score-mark"),
  scoreBand: $("score-band"),
  debug: $("debug"),
  ask: $("ask"),
  askText: $("ask-text"),
  askTime: $("ask-time"),
  askNote: $("ask-note"),
  blink1: $("blink1"),
  blink2: $("blink2"),
  dim: $("dim"),
  dimText: $("dim-text"),
};

type Phase = "setup" | "loading" | "calibrating" | "watching" | "asking";

// ----- state -----
let patients: Patient[] = [];
let patientId = params.get("patient") ?? "";
let language: Language = "en";
let chosenId = ""; // the bed picked on the setup screen
let phase: Phase = "setup";
let backendOnline = false;
let tickSocket: TickSocket | null = null;
// The last alert of this session; the status line talks about it for a minute.
let lastAlert: { id: string; at: number; answer: Answer | "pending" } | null = null;
const ALERT_STATUS_MS = 60_000;
let soundUnavailable = false;
// Created first: it resends alerts left over from before a reload, even while the setup screen shows.
const outbox = new Outbox(BACKEND);
let vision: Vision | null = null;
const sound = new SoundAnalyzer();
let soundReady = false;
// What can be seen and heard now, so that "not visible" is never shown as "no pain".
let available: Available = { face: false, body: false, sound: false };
let lastFaceAt = -Infinity;
let lastPoseAt = -Infinity;
const SENSE_FRESH_MS = 2000; // a short gap is not "not visible"
let allSignalsLive = false; // face, body and sound are all being read right now
let audioCtx: AudioContext | null = null;

const baseline = new FaceBaseline();
const faceCueHistory = new TimeWindow<Record<FaceReason, number>>(CONFIG.fusion.signalWindowMs);
const body = new BodyAnalyzer();
const hand = new HandRaise();
const smoother = new ScoreSmoother();
const alertRule = new AlertRule();
const blinks = new BlinkCounter();
let listeningForBlinks = false;
// A nurse answered while the patient was still being asked: said right after the question.
/** The answer given with the buttons while somebody tries the alert. */
let tapped: "yes" | "no" | null = null;
let signedIn = false;
let trySocket: TickSocket | null = null;
let helpWaiting: HelpComing | null = null;
let boardCamera: (() => void) | null = null; // switches off the camera that the help board switched on
const board = new HelpBoard({
  patientId: () => patientId,
  language: () => language,
  send: (request) => outbox.request(request),
  delivery: (id) => outbox.delivery(id),
  eyes: async () => {
    if (phase !== "setup") return vision !== null;
    if (!ui.consent.checked) return false;
    boardCamera ??= await eyesForTry().catch((err) => (console.warn("No camera for the help board", err), null));
    return boardCamera !== null;
  },
  closed: () => {
    boardCamera?.();
    boardCamera = null;
  },
});
let hideAskTimer = 0;

let monitoringStartedAt = 0;
/** Ready to watch: face calibrated, or waited long enough without a face (body + sound only). */
const readyToWatch = (now: number) =>
  baseline.calibrated || now - monitoringStartedAt >= CONFIG.face.watchWithoutFaceAfterMs;
let current = { score: 0, signals: { face: 0, body: 0, sound: 0 } as Signals, reasons: [] as ReasonCode[], cues: {} as Cues };
// The strongest moment of the current high-score episode, and every reason seen during it.
let episode: { peakScore: number; peakSignals: Signals; reasons: Set<ReasonCode> } | null = null;

let lastFace: FaceLandmarkerResult | null = null;
let faceLook = ""; // "Smiling", "Eyes closed": an ordinary expression
let headTurned = false;
let lastPose: PoseLandmarkerResult | null = null;
let frameCount = 0;
let fps = 0;

// ----- setup: choose the bed, then start -----
async function init(): Promise<void> {
  const backCamera = params.get("camera") === "back";
  for (const radio of document.querySelectorAll<HTMLInputElement>('input[name="camera"]')) {
    radio.checked = radio.value === (backCamera ? "back" : "front");
  }
  outbox.onChange = () => (phase === "setup" ? renderSetupNet() : renderStatus());
  ui.startBtn.disabled = true;
  ui.startBtn.onclick = () => void start();
  ui.hearBtn.onclick = () => void hearQuestion();
  ui.consent.onchange = renderStart;
  $("stop-btn").onclick = () => location.reload();
  $("dim-btn").onclick = () => (ui.dim.hidden = false);
  ui.dim.onclick = () => (ui.dim.hidden = true);
  ui.login.onsubmit = (e) => {
    e.preventDefault();
    void submitLogin();
  };
  $("sign-in-again").onclick = () => showLogin("Sign in again. The phone keeps watching, and sends the alerts it has kept.");
  $("sign-out").onclick = async () => {
    await signOut(BACKEND).catch(() => {});
    location.reload();
  };
  $("other-sign-in").onclick = () => showLogin("Sign in with the patient's own account. The nurse stays signed in on the dashboard.");
  $("login-back").onclick = () => (ui.login.hidden = true);
  $("try-setup").onclick = () => void tryAlert();
  $("try-watch").onclick = () => void tryAlert();
  $("board-setup").onclick = () => {
    hearFromNurse();
    board.open();
  };
  $("board-watch").onclick = () => board.open();
  $("answer-yes").onclick = () => (tapped = "yes");
  $("answer-no").onclick = () => (tapped = "no");
  await findPatients();
}

/** Loads the sound model, and keeps trying on a bad connection. The watch goes on meanwhile. */
let soundLoading = false;
async function loadSound(): Promise<void> {
  if (soundLoading) return;
  soundLoading = true;
  while (!soundReady) {
    try {
      await sound.load();
      soundReady = true;
      soundUnavailable = false;
    } catch (err) {
      console.error("The sound model failed to load, trying again", err);
      soundUnavailable = true;
      await new Promise((resolve) => setTimeout(resolve, 10_000));
    }
  }
}

/** Who is signed in, then the patient list. While the backend is down it keeps trying. */
async function findPatients(): Promise<void> {
  while (phase === "setup") {
    const session = await getSession(BACKEND);
    backendOnline = session.state !== "offline";
    renderSetupNet();
    if (session.state === "out") return showLogin(); // signing in comes back here
    const loaded = session.state === "in" ? await loadPatients(BACKEND) : null;
    if (loaded) {
      $("account").hidden = !session.name;
      $("account-name").textContent = session.isPatient ? `Signed in as the patient ${session.name}` : `Signed in as the nurse ${session.name}`;
      $("other-sign-in").hidden = session.isPatient;
      signedIn = Boolean(session.name);
      $("who").textContent = session.isPatient ? "This phone watches" : "Who is this phone for?";
      if (session.isPatient && loaded[0]) patientId = loaded[0].patient_id; // never the bed used before
      return showPatients(loaded);
    }
    await new Promise((resolve) => setTimeout(resolve, 5000));
  }
}

function showLogin(why?: string): void {
  if (why) $("login-why").textContent = why;
  $("login-back").hidden = !signedIn || phase !== "setup";
  ui.login.hidden = false;
}

async function submitLogin(): Promise<void> {
  const fields = new FormData(ui.login);
  const button = $<HTMLButtonElement>("login-btn");
  button.disabled = true;
  const problem = await signIn(BACKEND, String(fields.get("email")), String(fields.get("password")));
  button.disabled = false;
  $("login-error").textContent = problem ?? "";
  if (problem) return;
  ui.login.reset();
  ui.login.hidden = true;
  $("signed-out").hidden = true;
  outbox.kick();
  if (phase === "setup") await findPatients();
  else tickSocket?.retry();
}

function showPatients(loaded: Patient[]): void {
  patients = loaded;
  const wanted = patientId || localStorage.getItem(LAST_PATIENT_KEY) || "";
  renderBeds();
  if (patients.some((p) => p.patient_id === wanted)) choose(wanted);
  else ui.startNote.textContent = patients.length ? "Choose the patient first." : "No patients yet. Add one on the nurse dashboard, then reload this page.";
}

function renderSetupNet(): void {
  ui.setupNet.textContent = outbox.state.waitingAlerts
    ? "An earlier alert has not reached the nurse station yet. Please call a nurse."
    : backendOnline
      ? "Connected to the nurse station"
      : "Nurse station not reachable. Trying again.";
}

function renderBeds(): void {
  ui.beds.replaceChildren(
    ...patients.map((p) => {
      const el = <K extends keyof HTMLElementTagNameMap>(tag: K, text = "") => {
        const node = document.createElement(tag);
        node.textContent = text;
        return node;
      };
      const btn = el("button");
      btn.type = "button";
      btn.className = "bed";
      btn.dataset.id = p.patient_id;
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", "false");
      const who = el("span");
      who.append(el("strong", p.name), el("small", p.bed));
      btn.append(el("i"), who, el("small", LANGUAGE_NAME[p.language]));
      btn.onclick = () => choose(p.patient_id);
      return btn;
    }),
  );
}

function choose(id: string): void {
  const patient = patients.find((p) => p.patient_id === id)!;
  patientId = id;
  language = patient.language;
  ui.patient.textContent = patient.name;
  ui.patientBed.textContent = patient.bed;
  for (const b of ui.beds.querySelectorAll<HTMLElement>(".bed")) b.setAttribute("aria-checked", String(b.dataset.id === id));
  // Each patient agrees for themselves.
  if (id !== chosenId) ui.consent.checked = false;
  chosenId = id;
  $("sample-question").textContent = PROMPT_TEXT[language];
  $("sample-question").lang = language;
  ui.hearBtn.disabled = false;
  $<HTMLButtonElement>("try-setup").disabled = false;
  $<HTMLButtonElement>("board-setup").disabled = false;
  ui.hearNote.textContent = "";
  trySocket?.close();
  trySocket = null;
  renderStart();
}

function renderStart(): void {
  ui.startBtn.disabled = !chosenId || !ui.consent.checked;
  ui.startNote.textContent = !chosenId ? "Choose the patient first." : ui.consent.checked ? "" : "Tick the box to start.";
}

/** Plays the patient's question before the watch starts, so a silent phone is noticed now. */
async function hearQuestion(): Promise<void> {
  unlockAudio();
  const id = chosenId;
  ui.hearBtn.disabled = true;
  ui.hearNote.textContent = "Playing the question.";
  const said: Record<VoiceUsed, string> = {
    backend: "This is the voice the patient will hear. No sound? Turn up the volume of this phone.",
    browser: "This is the phone's own voice, because the natural voice is not available now.",
    none: `This phone has no ${LANGUAGE_NAME[language]} voice, so the patient will read the question on the screen.`,
  };
  const used = await playPrompt(audioCtx, BACKEND, id, language);
  ui.hearBtn.disabled = false;
  if (id === chosenId) ui.hearNote.textContent = said[used];
}

const patientName = () => ui.patient.textContent || patientId;

/** Switches the sound on. Browsers allow that only right after a tap, so call it before anything that waits. */
function unlockAudio(): void {
  try {
    audioCtx ??= new AudioContext();
    if (audioCtx.state !== "running") void audioCtx.resume().catch(() => {});
  } catch (err) {
    console.warn("No audio on this browser", err);
  }
}

async function start(): Promise<void> {
  if (!ui.consent.checked) return;
  unlockAudio();
  const frontCamera = document.querySelector<HTMLInputElement>('input[name="camera"]:checked')?.value !== "back";
  const fail = (text: string) => {
    ui.watch.hidden = true;
    ui.start.hidden = false;
    phase = "setup";
    ui.startBtn.disabled = false;
    ui.startNote.textContent = text;
  };
  ui.startBtn.disabled = true;
  ui.startNote.textContent = "Please allow the camera and the microphone.";
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: frontCamera ? "user" : "environment", width: { ideal: 640 }, height: { ideal: 480 } },
      // These clean up speech for phone calls, and remove exactly the groans we are listening for.
      // (voiceIsolation is too new for the TypeScript types.)
      audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false, voiceIsolation: false } as MediaTrackConstraints,
    });
  } catch (err) {
    fail(`The camera or microphone is blocked (${(err as Error).message}). Allow both and try again. On a phone the address must start with https.`);
    return;
  }
  localStorage.setItem(LAST_PATIENT_KEY, patientId);

  // Show the camera at once, so the phone can be placed while the AI loads.
  phase = "loading";
  ui.start.hidden = true;
  ui.watch.hidden = false;
  renderStatus();
  video.srcObject = stream;
  await video.play();
  video.parentElement!.classList.toggle("mirror", frontCamera);

  try {
    if (!audioCtx) throw new Error("no audio on this browser");
    await sound.start(stream, audioCtx);
  } catch (err) {
    console.warn("Microphone processing unavailable", err);
    soundUnavailable = true;
  }
  void keepScreenAwake();

  void loadSound();
  try {
    vision ??= await loadVision();
  } catch (err) {
    stream.getTracks().forEach((t) => t.stop());
    // Start again from nothing: a second microphone on top of this one would spoil the sound.
    sound.stop();
    audioCtx = null;
    soundUnavailable = false;
    fail(`The AI could not be loaded (${(err as Error).message}). Check the internet connection and try again.`);
    return;
  }

  // Only now does this bed count as watched on the dashboard.
  trySocket?.close();
  trySocket = null;
  connect();
  phase = "calibrating";
  monitoringStartedAt = performance.now();
  const overlay = DEBUG ? new Overlay($<HTMLCanvasElement>("overlay")) : null;
  // A timer, not requestAnimationFrame: animation frames stop completely when the page is
  // covered or hidden, timers only slow down, so monitoring keeps going.
  runFrames(overlay);
  setInterval(scoreLoop, CONFIG.fusion.updateEveryMs);
  setInterval(() => {
    fps = frameCount;
    frameCount = 0;
  }, 1000);

  ui.debug.hidden = !DEBUG;
}

function connect(): void {
  backendOnline = false;
  const socket = new TickSocket(wsUrlFor(BACKEND, patientId));
  tickSocket = socket;
  socket.onStatus = (online) => {
    backendOnline = online;
    if (online) outbox.kick(); // deliver anything that is waiting, right away
    renderStatus();
  };
  // Watching never stops for this: the screen asks for a sign-in and alerts wait on the phone.
  socket.onSignedOut = () => {
    $("signed-out").hidden = false;
    ui.dim.hidden = true;
  };
  socket.onHelpComing = (m) => {
    if (phase === "asking") helpWaiting = m;
    else void showHelpComing(m);
  };
  socket.connect();
  setInterval(() => {
    socket.send(buildTick(patientId, new Date(), current.score, current.signals, current.reasons, available));
  }, CONFIG.network.tickEveryMs);
}

/** A caregiver is on the way: tell the patient, on the screen and out loud. */
async function showHelpComing(m: HelpComing): Promise<void> {
  clearTimeout(hideAskTimer);
  board.close();
  ui.ask.lang = m.language;
  ui.ask.classList.add("done");
  ui.askText.textContent = m.text;
  ui.askNote.textContent = "";
  ui.ask.hidden = false;
  await playHelpComing(audioCtx, BACKEND, m);
  hideAskSoon();
}

function hideAskSoon(): void {
  clearTimeout(hideAskTimer);
  hideAskTimer = window.setTimeout(() => {
    if (phase !== "asking") ui.ask.hidden = true;
  }, 4000);
}

// ----- per video frame: run the models -----
let framesRunning = false;
function runFrames(overlay: Overlay | null): void {
  if (framesRunning) return;
  framesRunning = true;
  const next = () => {
    try {
      frameLoop(overlay);
    } catch (err) {
      console.warn("This picture could not be checked", err);
    }
    if (framesRunning) setTimeout(next, listeningForBlinks || board.scanning ? CONFIG.vision.askingIntervalMs : CONFIG.vision.frameIntervalMs);
  };
  next();
}

let lastVideoTime = -1;
function frameLoop(overlay: Overlay | null): void {
  if (!vision || video.readyState < 2 || video.currentTime === lastVideoTime) return;
  lastVideoTime = video.currentTime;
  const now = performance.now();
  frameCount++;

  lastFace = vision.face.detectForVideo(video, now);
  if (lastFace.faceLandmarks.length && !turnedAway(lastFace.faceLandmarks[0])) lastFaceAt = now;
  const shapes = blendshapeMap(lastFace);
  headTurned = shapes !== null && turnedAway(lastFace.faceLandmarks[0] ?? []);
  if (shapes) {
    faceLook = expression(shapes);
    // A face seen from the side gives wrong numbers, and before Start nothing is learned or scored.
    const calibrated = headTurned || ui.watch.hidden ? null : baseline.feed(rawFaceCues(shapes), now);
    if (calibrated) faceCueHistory.push(now, calibrated);
    const eyes = [shapes["eyeBlinkLeft"] ?? 0, shapes["eyeBlinkRight"] ?? 0] as const;
    if (listeningForBlinks) blinks.feed(...eyes, now, calibrated?.brow_lowering);
    else blinks.watch(...eyes, now);
    if (phase !== "asking") board.eyes(...eyes, now, calibrated?.brow_lowering);
  }
  if (listeningForBlinks) {
    renderBlinks();
    return; // the body can wait: every picture is needed for the eyes
  }

  if (frameCount % CONFIG.body.poseEveryNFrames === 0) {
    lastPose = vision.pose.detectForVideo(video, now);
    const lm = lastPose.landmarks?.[0];
    // MediaPipe gives x and y each as 0-1 of the picture. Put both on one scale, or movement up and
    // down would count differently from movement sideways.
    const aspect = video.videoWidth / video.videoHeight || 1;
    // Without both shoulders in the picture nothing about the body can be measured.
    const points = lm?.map((p) => ({ ...p, x: p.x * aspect }));
    if (points && body.feed(points, now)) lastPoseAt = now;
    if (points && (phase === "watching" || phase === "calibrating") && hand.feed(points, now)) handRaised();
  }
  overlay?.render(video, lastFace, lastPose);
}

// ----- 4x per second: fuse signals into a score, check the alert rule -----
function scoreLoop(): void {
  const now = performance.now();

  faceCueHistory.prune(now);
  const faceFrames = faceCueHistory.values();
  const faceCues: Cues = {};
  for (const k of FACE_REASONS) faceCues[k] = mean(faceFrames.map((f) => f[k]));
  // No face frames in the window = no face in view; fusion then leans on body and sound.
  const faceVisible = faceFrames.length > 0;
  const face = faceVisible ? faceSignal(faceCues) : 0;

  const bodyCues = body.cues(now);
  const bodySig = body.signal(now);

  // Ignore a sound result that is too old (e.g. the mic stopped).
  const soundFresh = soundReady && now - sound.latest.at < CONFIG.sound.freshMs && !sound.muted(now);
  const soundCues: Cues = soundFresh ? sound.latest.cues : {};
  const soundSig = soundFresh ? sound.latest.signal : 0;

  available = { face: now - lastFaceAt < SENSE_FRESH_MS, body: now - lastPoseAt < SENSE_FRESH_MS, sound: soundFresh };
  const signals = { face, body: bodySig, sound: soundSig };
  allSignalsLive = baseline.calibrated && faceVisible && soundFresh && Boolean(lastPose?.landmarks?.[0]);
  const cues: Cues = { ...faceCues, ...bodyCues, ...soundCues };
  const score = smoother.push(now, fuseScore(signals, undefined, faceVisible, clearPainFace(faceCues)));
  current = { score, signals, reasons: pickReasons(cues), cues };

  if (phase === "calibrating" && readyToWatch(now)) phase = "watching";
  if (phase === "asking") alertRule.noticeDrop(score);
  if (phase === "watching") {
    const update = alertRule.update(score, now);
    if (update.state === "building" || update.state === "fired") {
      if (!episode) episode = { peakScore: 0, peakSignals: signals, reasons: new Set() };
      if (score >= episode.peakScore) episode = { ...episode, peakScore: score, peakSignals: signals };
      current.reasons.forEach((r) => episode!.reasons.add(r));
    } else {
      episode = null;
    }
    if (update.fired && episode) {
      // The score is an average, so the signs were there for at least as long as it looks back.
      const started = now - Math.max(update.aboveForS * 1000, CONFIG.fusion.smoothingWindowMs);
      void alertAndAsk(started, episode);
      episode = null;
    }
  }
  render(now);
}

// ----- a raised hand: the patient asks for help, whatever the pain score says -----
function handRaised(): void {
  outbox.request({ request_id: crypto.randomUUID(), patient_id: patientId, need: "hand", place: null });
  ui.ask.lang = language;
  ui.ask.classList.add("done");
  ui.askText.textContent = HAND_TEXT[language];
  ui.askNote.textContent = "";
  ui.ask.hidden = false;
  void speak(HAND_TEXT[language], language);
  hideAskSoon();
}

// ----- alert: call the nurse first, then ask the patient and send the answer after it -----
async function alertAndAsk(episodeStart: number, ep: NonNullable<typeof episode>, practice = false): Promise<void> {
  const before = phase;
  phase = "asking";
  helpWaiting = null;
  const id = crypto.randomUUID();
  const duration = (performance.now() - episodeStart) / 1000;
  const alert = { id, at: performance.now(), answer: "pending" as Answer | "pending" };
  lastAlert = alert;
  const event = buildPainEvent(id, patientId, new Date(), ep.peakScore, ep.peakSignals, sortReasons([...ep.reasons]), duration, "pending");
  outbox.alert(practice ? { ...event, practice } : event);

  let answer: Answer = "no_response";
  try {
    answer = await askPatient(practice);
  } catch (err) {
    console.error("Asking the patient failed", err); // the nurse was already called
  } finally {
    // Whatever happened above, go back to watching (or to calibrating, if a test alert interrupted
    // it). A phone that stays in "asking" would never call a nurse again.
    listeningForBlinks = false;
    sound.paused = false;
    alertRule.forget();
    phase = before === "setup" ? "setup" : readyToWatch(performance.now()) ? "watching" : "calibrating";
    $("answers").hidden = true;
    board.restartLight();
  }
  alert.answer = answer;
  outbox.answer(id, answer);
  ui.askText.textContent = REPLY_TEXT[language][answer];
  ui.ask.classList.add("done");

  if (helpWaiting) void showHelpComing(helpWaiting);
  else hideAskSoon();
  renderStatus();
}

/** Asks "Are you in pain?" on the screen and out loud, and waits for the blinks. */
async function askPatient(practice: boolean): Promise<Answer> {
  tapped = null;
  $("practice").hidden = !practice;
  $("answers").hidden = !practice;
  $("answer-yes").textContent = ANSWER_LABEL[language].yes;
  $("answer-no").textContent = ANSWER_LABEL[language].no;
  ui.ask.lang = language;
  ui.ask.classList.remove("done");
  ui.askTime.classList.remove("on");
  ui.askText.textContent = PROMPT_TEXT[language];
  ui.ask.hidden = false;
  blinks.reset();
  renderBlinks();
  renderStatus();

  // Blinks count from the moment the question is on the screen: nobody waits for the voice to finish.
  const askedAt = performance.now();
  listeningForBlinks = true;
  sound.paused = true;
  const saidYes = () => tapped !== null || decideConfirmation(blinks, askedAt, Infinity) === "yes";
  const spoken = atMost(playPrompt(audioCtx, BACKEND, patientId, language), CONFIG.network.promptMaxMs);
  await Promise.race([spoken, until(saidYes)]);
  if (saidYes()) return tapped ?? "yes";

  // Then wait up to 8 s more for the answer, and stop as soon as it is clear.
  ui.askTime.classList.add("on");
  const listenStart = performance.now();
  const answerNow = () => tapped ?? (saidYes() ? "yes" : decideConfirmation(blinks, listenStart, Infinity));
  const listenMs = practice ? PRACTICE_LISTEN_MS : CONFIG.blink.listenMs;
  await new Promise<void>((resolve) => {
    const check = setInterval(() => {
      const used = (performance.now() - listenStart) / listenMs;
      (ui.askTime.firstElementChild as HTMLElement).style.width = `${Math.max(0, 100 - used * 100)}%`;
      if (answerNow() !== "no_response" || (used >= 1 && !blinks.eyesClosed) || used >= 1.5) {
        clearInterval(check);
        resolve();
      }
    }, 100);
  });
  return answerNow();
}

/** Resolves once `done` is true. */
const until = (done: () => boolean): Promise<void> =>
  new Promise((resolve) => {
    const check = setInterval(() => {
      if (!done() && phase === "asking") return;
      clearInterval(check);
      resolve();
    }, 100);
  });

/** Before Start the camera is off. Trying the alert switches it on for the blinks only, then off again. */
async function eyesForTry(): Promise<() => void> {
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } } });
  const off = () => {
    framesRunning = false;
    stream.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
    lastFace = null;
  };
  try {
    video.srcObject = stream;
    await video.play();
    vision ??= await loadVision();
    runFrames(null);
  } catch (err) {
    off();
    throw err;
  }
  return off;
}

const PRACTICE_LISTEN_MS = 20_000; // time to find the buttons

/** Before Start: lets the nurse's "I am coming" reach this screen. No readings are sent. */
function hearFromNurse(): void {
  unlockAudio();
  if (phase !== "setup" || trySocket) return;
  trySocket = new TickSocket(wsUrlFor(BACKEND, patientId));
  trySocket.onHelpComing = (m) => {
    if (phase === "asking") helpWaiting = m;
    else void showHelpComing(m);
  };
  trySocket.connect();
}

/** The whole alert with sample values, so nobody has to act: the nurse is called, the question is
 *  asked out loud, and the answer and "the nurse is coming" follow. The nurse sees "Practice alert". */
async function tryAlert(): Promise<void> {
  if (phase === "asking" || !patientId) return;
  hearFromNurse();
  let camera: Promise<() => void> | null = null;
  if (phase === "setup" && ui.consent.checked) {
    camera = eyesForTry();
    camera.catch((err) => console.warn("No camera for the blinks", err));
  }
  await alertAndAsk(performance.now() - 10_000, { peakScore: 7.8, peakSignals: { face: 0.82, body: 0.55, sound: 0.74 }, reasons: new Set<ReasonCode>(["brow_lowering", "eye_tightening", "groaning"]) }, true);
  if (camera) (await camera.catch(() => null))?.();
}

/** Puts reason codes in the contract's fixed order. */
const sortReasons = (rs: ReasonCode[]): ReasonCode[] => ALL_REASONS.filter((r) => rs.includes(r));

// ----- rendering -----
const SENSE_LABEL = { face: "Face", body: "Body", sound: "Sound" } as const;
const liveLog = new LiveLog();
const BANDS = { calm: "Calm", watch: "Watch", pain: "Pain" } as const;
// Same bands as the nurse dashboard (shared/CONTRACT.md).
const bandFor = (score: number): keyof typeof BANDS =>
  score >= CONFIG.alert.scoreThreshold ? "pain" : score >= 4 ? "watch" : "calm";

/** True when the phone gets nothing from the camera and nothing from the microphone. */
const nothingSensed = () => !available.face && !available.body && !available.sound;

const faceInView = () => Boolean(lastFace?.faceLandmarks?.length);

function render(now: number): void {
  const s = current.score;
  const band = bandFor(s);
  // With nothing to see or hear, "0.0 Calm" would be a false promise.
  const blind = nothingSensed() && phase !== "loading";
  ui.score.textContent = blind ? "–" : s.toFixed(1);
  ui.scoreBox.dataset.band = band;
  ui.scoreBand.textContent = blind ? "Not known" : BANDS[band];
  ui.scoreMark.style.left = `${s * 10}%`;
  for (const k of ["face", "body", "sound"] as const) {
    const pct = `${Math.round(current.signals[k] * 100)}%`;
    $(`bar-${k}`).style.width = pct;
    $(`val-${k}`).textContent = available[k] ? pct : "–";
  }
  renderLive();
  $("check-face").classList.toggle("on", faceInView());
  $("check-body").classList.toggle("on", Boolean(lastPose?.landmarks?.length));
  $("check-sound").classList.toggle("on", available.sound);
  renderStatus();

  if (DEBUG) {
    const c = current.cues;
    const fmt = (keys: string[]) => keys.map((k) => `${k.padEnd(17)} ${((c as Record<string, number>)[k] ?? 0).toFixed(2)}`).join("\n");
    const neutral = baseline.neutral;
    ui.debug.textContent =
      `fps ${fps} · delegate ${vision?.delegate ?? "-"} · sound ${soundReady ? "on" : "loading"} · mic level ${sound.level.toFixed(3)} · backend ${BACKEND}\n` +
      `alert: ${alertRule.inCooldown(now) ? "cooldown" : alertRule.episodeStart !== null ? `${Math.round(alertRule.progress(now) * 100)}% of the time needed` : "idle"}\n` +
      `-- face --\n${fmt([...FACE_REASONS])}\n` +
      `-- body --\n${fmt(["restlessness", "guarding", "rocking"])}\n` +
      `-- sound --\n${fmt(["groaning", "crying", "screaming", "heavy_breathing"])}\n` +
      (neutral
        ? `neutral face: ${FACE_REASONS.map((k) => neutral[k].toFixed(2)).join(" / ")}\n` +
          `highest rise: ${FACE_REASONS.map((k) => baseline.highestRise[k].toFixed(2)).join(" / ")}`
        : "neutral face: calibrating");
  }
}

/** What each sense notices right now, and the last changes with their time. */
function renderLive(): void {
  const lines = describeSenses({
    cues: current.cues,
    available,
    faceLearned: baseline.calibrated,
    soundReady: soundReady && sound.latest.at > 0,
    heard: sound.latest.heard,
    expression: faceLook,
    turned: headTurned && faceInView(),
  });
  for (const sense of SENSES) setText($(`now-${sense}`), lines[sense]);
  if (available.face && baseline.calibrated && !headTurned) setText($("now-face"), faceDetail(current.cues) || lines.face);
  if (!liveLog.update(lines, Date.now())) return;
  $("live-log").replaceChildren(
    ...liveLog.entries.map((e) => {
      const row = document.createElement("li");
      const time = document.createElement("time");
      time.textContent = new Date(e.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      const what = document.createElement("b");
      what.textContent = SENSE_LABEL[e.sense];
      row.append(time, what, e.text);
      return row;
    }),
  );
}

/** One plain sentence about what is happening, one line of detail, and a progress bar if it helps. */
function describe(now: number): { title: string; note: string; progress?: number } {
  const who = patientName();
  if (phase === "loading") return { title: "Getting ready", note: "Loading the AI. The first time takes a few seconds." };
  if (phase === "asking") return { title: "Calling the nurse", note: `Asking ${who} now.` };
  if (phase === "calibrating") {
    const progress = baseline.progress(now);
    return faceInView()
      ? { title: "Learning the relaxed face", note: "Keep the face calm and in view.", progress }
      : { title: "Looking for the face", note: "Turn the phone until the face is in the picture.", progress };
  }
  if (alertRule.episodeStart !== null) {
    const paused = current.score < CONFIG.alert.scoreThreshold;
    return {
      title: "Signs of pain",
      note: paused ? "Less right now. Checking if they come back." : "Checking that they last before calling a nurse.",
      progress: alertRule.progress(now),
    };
  }
  if (lastAlert && now - lastAlert.at < ALERT_STATUS_MS) {
    const told = outbox.delivery(lastAlert.id) === "delivered";
    return {
      title: told ? "The nurse has been called" : "Please call a nurse",
      note:
        lastAlert.answer === "yes"
          ? `${who} answered yes by blinking.`
          : lastAlert.answer === "no"
            ? `${who} answered no. A nurse should still look.`
            : `${who} did not answer the question.`,
    };
  }
  if (nothingSensed()) {
    return { title: `Cannot see or hear ${who}`, note: "Check the camera, the light and the microphone." };
  }
  const seesFace = faceInView() && baseline.calibrated;
  const uses = !available.body ? "sound" : available.sound ? "movement and sound" : "movement";
  return {
    title: `Watching ${who}`,
    note: !seesFace
      ? `The face is not in view, so it uses ${uses}.`
      : bandFor(current.score) === "calm"
        ? "No signs of pain."
        : "Some signs of discomfort.",
  };
}

const setText = (el: HTMLElement, text: string) => {
  if (el.textContent !== text) el.textContent = text; // screen readers announce every change
};

function renderStatus(): void {
  const now = performance.now();
  const { title, note, progress } = describe(now);
  setText(ui.status, title);
  const soundNote = soundUnavailable
    ? " Sound could not be loaded. Trying again."
    : sound.muted(now)
      ? " The microphone is silent. Check that it is not muted."
      : "";
  setText(ui.statusNote, note + soundNote);
  ui.progress.hidden = progress === undefined;
  if (progress !== undefined) (ui.progress.firstElementChild as HTMLElement).style.width = `${Math.round(progress * 100)}%`;

  setText(ui.backend, phase === "loading" ? "" : backendOnline ? "Nurse station connected" : "Nurse station offline");
  ui.backend.dataset.online = String(backendOnline);

  // An alert nobody has received is the worst case, so the phone itself says so, loudly.
  const { waitingAlerts, failures } = outbox.state;
  const rejected = lastAlert !== null && now - lastAlert.at < ALERT_STATUS_MS && outbox.delivery(lastAlert.id) === "rejected";
  const stuck = waitingAlerts > 0 && failures > 0;
  const problem = rejected
    ? "The nurse station did not accept the alert. Please call a nurse."
    : "The alert has not reached the nurse station. Please call a nurse. Still trying.";
  ui.undelivered.hidden = !stuck && !rejected;
  setText(ui.undelivered, problem);
  if (stuck || rejected) ui.dim.hidden = true;
  if (phase === "asking") setText(ui.askNote, stuck || rejected ? problem : waitingAlerts ? "Calling the nurse" : "The nurse has been called");
  setText(ui.dimText, title);
}

function renderBlinks(): void {
  ui.blink1.classList.toggle("on", blinks.count >= 1);
  ui.blink2.classList.toggle("on", blinks.count >= 2);
  // Shows at once that the camera sees the eyes, so nobody blinks for nothing.
  const cam = $<HTMLVideoElement>("ask-cam");
  if (cam.srcObject !== video.srcObject) cam.srcObject = video.srcObject;
  const seen = video.srcObject !== null && vision !== null;
  cam.hidden = video.srcObject === null;
  setText($("eye-state"), !seen ? (video.srcObject ? "Starting the camera" : "Camera is off") : !faceInView() ? "Face not in view" : blinks.eyesClosed ? "Eyes closed" : BLINK_HINT[language]);
}

if (params.get("training") === "1") attachTrainingCapture(() => (allSignalsLive && phase === "watching" ? current.signals : null));
void init();
