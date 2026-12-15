// The bedside page: wires camera + mic -> models -> score -> ticks, alert, blink check.
//
// URL options:
//   ?patient=bed-01   which patient this phone watches (default bed-01)
//   ?debug=1          draw face/pose landmarks on the video and show raw cue values
//   ?camera=back      use the back camera instead of the front one

import { AlertRule } from "./alertRule";
import { BlinkCounter } from "./blink";
import { BodyAnalyzer } from "./bodyScore";
import { CONFIG } from "./config";
import { FaceBaseline, faceSignal, rawFaceCues } from "./faceScore";
import { fuseScore, pickReasons, ScoreSmoother } from "./fusion";
import { buildPainEvent, buildTick } from "./messages";
import { createPatient, loadPatients, newPatientId, postPainEvent, resolveBackendUrl, TickSocket, wsUrlFor } from "./net";
import { Overlay } from "./overlay";
import { PROMPT_TEXT, playHelpComing, playPrompt } from "./prompt";
import { SoundAnalyzer } from "./sound";
import { ALL_REASONS, FACE_REASONS, type Cues, type FaceReason, type Language, type Patient, type ReasonCode, type Signals } from "./types";
import { mean, TimeWindow } from "./util";
import { blendshapeMap, loadVision, type FaceLandmarkerResult, type PoseLandmarkerResult, type Vision } from "./vision";
import { keepScreenAwake } from "./wakeLock";

const params = new URLSearchParams(location.search);
// Chosen on the start screen (an existing patient or a new one); ?patient= preselects one.
let PATIENT_ID = params.get("patient") || "bed-01";
const DEBUG = params.get("debug") === "1";
const FRONT_CAMERA = params.get("camera") !== "back";
const BACKEND = resolveBackendUrl(import.meta.env.VITE_BACKEND_URL, location);

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const video = $<HTMLVideoElement>("video");
const ui = {
  patientName: $("patient-name"),
  patientMeta: $("patient-meta"),
  patientLang: $("patient-lang"),
  avatar: $("avatar"),
  band: $("band"),
  scoreCard: $("score-card"),
  soundState: $("sound-state"),
  askEyebrow: $("ask-eyebrow"),
  askSub: $("ask-sub"),
  askYes: $<HTMLButtonElement>("ask-yes"),
  askNo: $<HTMLButtonElement>("ask-no"),
  backend: $("backend"),
  score: $("score"),
  status: $("status"),
  calib: $("calib"),
  reasons: $("reasons"),
  debug: $("debug"),
  ask: $("ask"),
  askText: $("ask-text"),
  blink1: $("blink1"),
  blink2: $("blink2"),
  start: $("start"),
  startBtn: $<HTMLButtonElement>("start-btn"),
  startNote: $("start-note"),
  tabExisting: $<HTMLButtonElement>("tab-existing"),
  tabNew: $<HTMLButtonElement>("tab-new"),
  paneExisting: $("pane-existing"),
  paneNew: $("pane-new"),
  pick: $<HTMLSelectElement>("pick-patient"),
  newName: $<HTMLInputElement>("new-name"),
  newBed: $<HTMLInputElement>("new-bed"),
  newLang: $<HTMLSelectElement>("new-lang"),
  newCond: $<HTMLSelectElement>("new-cond"),
};

type Phase = "starting" | "calibrating" | "watching" | "asking";

// ----- state -----
let language: Language = "en";
let phase: Phase = "starting";
let backendOnline = false;
let statusNote = "";
// When the last alert finished (performance.now() ms); the status line shows it for a minute.
let alertShownAt = -Infinity;
const ALERT_STATUS_MS = 60_000;
let soundUnavailable = false;
let vision: Vision | null = null;
const sound = new SoundAnalyzer();
let soundReady = false;
let audioCtx: AudioContext | null = null;

const baseline = new FaceBaseline();
const faceCueHistory = new TimeWindow<Record<FaceReason, number>>(CONFIG.fusion.signalWindowMs);
const body = new BodyAnalyzer();
const smoother = new ScoreSmoother();
const alertRule = new AlertRule();
const blinks = new BlinkCounter();
let listeningForBlinks = false;

let monitoringStartedAt = 0;
/** Ready to watch: face calibrated, or waited long enough without a face (body + sound only). */
const readyToWatch = (now: number) =>
  baseline.calibrated || now - monitoringStartedAt >= CONFIG.face.watchWithoutFaceAfterMs;
let current = { score: 0, signals: { face: 0, body: 0, sound: 0 } as Signals, reasons: [] as ReasonCode[], cues: {} as Cues };
// The strongest moment of the current high-score episode, and every reason seen during it.
let episode: { peakScore: number; peakSignals: Signals; reasons: Set<ReasonCode> } | null = null;

let lastFace: FaceLandmarkerResult | null = null;
let lastPose: PoseLandmarkerResult | null = null;
let frameCount = 0;
let fps = 0;

// ----- startup -----
let patients: Patient[] = [];
let backendReachable = false;
let creatingNew = false;

async function init(): Promise<void> {
  const loaded = await loadPatients(BACKEND);
  patients = loaded.patients;
  backendReachable = loaded.fromBackend;
  ui.pick.innerHTML = patients
    .map((p) => `<option value="${p.patient_id}">${escapeHtml(p.name)} · ${escapeHtml(p.bed)}</option>`)
    .join("");
  if (patients.some((p) => p.patient_id === PATIENT_ID)) ui.pick.value = PATIENT_ID;
  if (!backendReachable) ui.startNote.textContent = "Backend not reachable: using the built-in sample patients. New patients need the backend.";
  const showTab = (isNew: boolean) => {
    creatingNew = isNew;
    ui.tabNew.classList.toggle("on", isNew);
    ui.tabExisting.classList.toggle("on", !isNew);
    ui.paneNew.hidden = !isNew;
    ui.paneExisting.hidden = isNew;
    if (isNew) ui.newName.focus();
  };
  ui.tabExisting.onclick = () => showTab(false);
  ui.tabNew.onclick = () => showTab(true);
  if (patients.length === 0) showTab(true);

  if (DEBUG) ui.debug.hidden = false;
  // Runs the ask -> blink -> send flow right now, for demos and testing without a real grimace.
  const btn = $<HTMLButtonElement>("test-alert");
  btn.hidden = false;
  btn.onclick = () => {
    if (phase === "starting" || phase === "asking") return;
    const ep = { peakScore: current.score, peakSignals: current.signals, reasons: new Set(current.reasons) };
    void confirmAndAlert(performance.now(), ep);
  };
  // Any later tap also unmutes audio, in case the browser suspended it.
  document.addEventListener("pointerdown", () => {
    if (audioCtx && audioCtx.state !== "running") void audioCtx.resume();
  });
  ui.startBtn.onclick = () => void start();
}

async function start(): Promise<void> {
  // Created first, inside the tap, so the browser lets it play the voice and read the microphone.
  const ctx = new AudioContext();
  void ctx.resume();
  ui.startBtn.disabled = true;
  const patient = await choosePatient();
  if (!patient) {
    ui.startBtn.disabled = false;
    void ctx.close();
    return;
  }
  showPatient(patient);
  connect();
  ui.startNote.textContent = "Asking for camera and microphone…";
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: FRONT_CAMERA ? "user" : "environment", width: { ideal: 640 }, height: { ideal: 480 } },
      // Echo cancellation, noise suppression and auto gain are made for calls: they quieten
      // exactly the steady moans and groans we are listening for, so all three are off.
      audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
    });
  } catch (err) {
    ui.startBtn.disabled = false;
    ui.startNote.textContent = `Camera/microphone blocked: ${(err as Error).message}. On a phone the page must be opened over https.`;
    return;
  }
  video.srcObject = stream;
  await video.play();
  if (FRONT_CAMERA) video.parentElement!.classList.add("mirror");

  // The audio context must be created inside the tap, or the browser keeps it muted.
  try {
    audioCtx = await sound.start(stream, ctx);
  } catch (err) {
    console.warn("Microphone processing unavailable", err);
    audioCtx = ctx;
    soundUnavailable = true;
  }
  void keepScreenAwake();

  ui.startNote.textContent = "Loading AI models (first time takes a few seconds)…";
  const soundLoad = sound
    .load()
    .then(() => (soundReady = true))
    .catch((err) => {
      console.error("YAMNet failed to load; sound will read 0", err);
      soundUnavailable = true;
    });
  try {
    vision = await loadVision();
  } catch (err) {
    ui.startBtn.disabled = false;
    ui.startNote.textContent = `Could not load the vision models: ${(err as Error).message}`;
    return;
  }
  void soundLoad;

  ui.start.hidden = true;
  phase = "calibrating";
  monitoringStartedAt = performance.now();
  const overlay = DEBUG ? new Overlay($<HTMLCanvasElement>("overlay")) : null;
  // A timer, not requestAnimationFrame: animation frames stop completely when the page is
  // covered or hidden, timers only slow down, so monitoring keeps going.
  setInterval(() => frameLoop(overlay), CONFIG.vision.frameIntervalMs);
  setInterval(scoreLoop, CONFIG.fusion.updateEveryMs);
  setInterval(() => {
    fps = frameCount;
    frameCount = 0;
  }, 1000);
}

/** The patient picked on the start screen, or the new one after saving it. Null = stay on the screen. */
async function choosePatient(): Promise<Patient | null> {
  if (!creatingNew) {
    const p = patients.find((x) => x.patient_id === ui.pick.value);
    if (!p) ui.startNote.textContent = "Choose a patient first.";
    return p ?? null;
  }
  const name = ui.newName.value.trim();
  const bed = ui.newBed.value.trim();
  if (!name || !bed) {
    ui.startNote.textContent = "Enter the patient's name and bed.";
    (name ? ui.newBed : ui.newName).focus();
    return null;
  }
  const draft: Patient = {
    patient_id: newPatientId(name, patients.map((p) => p.patient_id)),
    name,
    bed,
    language: ui.newLang.value as Language,
    condition: ui.newCond.value as Patient["condition"],
  };
  ui.startNote.textContent = "Saving the new patient…";
  const saved = await createPatient(BACKEND, draft);
  if (!saved) {
    ui.startNote.textContent = "Could not save the patient: is the backend running?";
    return null;
  }
  patients.push(saved);
  // Switch to "Existing patient" with it selected, so a retry (e.g. after a camera error)
  // does not create the same patient twice.
  ui.pick.insertAdjacentHTML("beforeend", `<option value="${saved.patient_id}">${escapeHtml(saved.name)} · ${escapeHtml(saved.bed)}</option>`);
  ui.pick.value = saved.patient_id;
  ui.tabExisting.click();
  return saved;
}

function showPatient(patient: Patient): void {
  PATIENT_ID = patient.patient_id;
  language = patient.language;
  ui.patientName.textContent = patient.name;
  ui.patientMeta.textContent = `${CONDITION[patient.condition]} · ${patient.bed}`;
  ui.avatar.textContent = patient.name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  ui.patientLang.textContent = LANGUAGE_NAME[language];
  // Keep the choice in the address, so a reload watches the same patient.
  const url = new URL(location.href);
  url.searchParams.set("patient", PATIENT_ID);
  history.replaceState(null, "", url);
}

/** Opens the live link to the backend for the chosen patient and starts sending ticks. */
function connect(): void {
  const socket = new TickSocket(wsUrlFor(BACKEND, PATIENT_ID));
  socket.onStatus = (online) => {
    backendOnline = online;
    ui.backend.querySelector("span")!.textContent = online ? "Connected" : "Offline";
    ui.backend.className = `pill ${online ? "online" : "offline"}`;
    renderStatus();
  };
  // A caregiver acknowledged: tell the patient, on screen and out loud, that help is coming.
  socket.onHelpComing = (m) => {
    ui.ask.classList.add("done");
    ui.askEyebrow.textContent = "Help is coming";
    ui.askText.textContent = m.text;
    ui.ask.hidden = false;
    void playHelpComing(audioCtx, BACKEND, m).finally(() => setTimeout(() => (ui.ask.hidden = true), 4000));
  };
  socket.connect();
  setInterval(() => {
    socket.send(buildTick(PATIENT_ID, new Date(), current.score, current.signals, current.reasons));
  }, CONFIG.network.tickEveryMs);
}

const escapeHtml = (t: string) => t.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// ----- per video frame: run the models -----
let lastVideoTime = -1;
function frameLoop(overlay: Overlay | null): void {
  if (!vision || video.readyState < 2 || video.currentTime === lastVideoTime) return;
  lastVideoTime = video.currentTime;
  const now = performance.now();
  frameCount++;

  lastFace = vision.face.detectForVideo(video, now);
  const shapes = blendshapeMap(lastFace);
  if (shapes) {
    const calibrated = baseline.feed(rawFaceCues(shapes), now);
    if (calibrated) faceCueHistory.push(now, calibrated);
    if (listeningForBlinks && blinks.feed(shapes["eyeBlinkLeft"] ?? 0, shapes["eyeBlinkRight"] ?? 0, now)) renderBlinks();
  }

  if (frameCount % CONFIG.body.poseEveryNFrames === 0) {
    lastPose = vision.pose.detectForVideo(video, now);
    const lm = lastPose.landmarks?.[0];
    if (lm) body.feed(lm, now);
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

  // Ignore a sound result older than 2 s (e.g. the mic stopped).
  const soundFresh = soundReady && now - sound.latest.at < 2000;
  const soundCues: Cues = soundFresh ? sound.latest.cues : {};
  const soundSig = soundFresh ? sound.latest.signal : 0;

  const signals = { face, body: bodySig, sound: soundSig };
  const cues: Cues = { ...faceCues, ...bodyCues, ...soundCues };
  const score = smoother.push(now, fuseScore(signals, undefined, faceVisible));
  current = { score, signals, reasons: pickReasons(cues), cues };

  if (phase === "calibrating" && readyToWatch(now)) phase = "watching";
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
      const started = now - update.aboveForS * 1000;
      void confirmAndAlert(started, episode);
      episode = null;
    }
  }
  render(now);
}

// ----- alert: ask, count blinks, send the pain event -----
async function confirmAndAlert(episodeStart: number, ep: NonNullable<typeof episode>): Promise<void> {
  phase = "asking";
  ui.ask.classList.remove("done");
  ui.askEyebrow.textContent = "Checking with the patient";
  ui.askText.textContent = PROMPT_TEXT[language];
  ui.askSub.textContent = "Blink twice slowly, or tap below";
  ui.ask.hidden = false;
  blinks.reset();
  renderBlinks();

  // A tap on Yes / No answers at once (for patients who can move a hand, or a caregiver helping).
  let tapped: "yes" | "no" | null = null;
  ui.askYes.onclick = () => (tapped = "yes");
  ui.askNo.onclick = () => (tapped = "no");
  const answered = () => tapped !== null || blinks.count >= CONFIG.blink.blinksForYes;

  // Count blinks from the moment the question appears, so an answer during the voice counts too.
  listeningForBlinks = true;
  const askStart = performance.now();
  await Promise.race([playPrompt(audioCtx, BACKEND, PATIENT_ID, language), waitFor(answered, 15_000)]);
  const listenEnd = performance.now() + CONFIG.blink.listenMs;
  await waitFor(() => answered() || performance.now() >= listenEnd, CONFIG.blink.listenMs + 500);
  listeningForBlinks = false;
  ui.askYes.onclick = ui.askNo.onclick = null;
  ui.ask.classList.add("done");

  if (tapped === "no") {
    ui.askEyebrow.textContent = "Okay";
    ui.askText.textContent = "Thank you. We will keep watching.";
    setTimeout(() => (ui.ask.hidden = true), 2500);
    phase = readyToWatch(performance.now()) ? "watching" : "calibrating";
    return;
  }
  // Same rule as decideConfirmation, over the whole time the question was on screen.
  const blinked = blinks.times.filter((t) => t >= askStart).length >= CONFIG.blink.blinksForYes ? "yes" : "no_response";
  const confirmed = tapped === "yes" ? "yes" : blinked;
  ui.askEyebrow.textContent = confirmed === "yes" ? "Confirmed" : "No answer";

  const now = performance.now();
  const reasons = [...ep.reasons];
  const event = buildPainEvent(PATIENT_ID, new Date(), ep.peakScore, ep.peakSignals, sortReasons(reasons), (now - episodeStart) / 1000, confirmed);
  ui.askText.textContent = confirmed === "yes" ? "Thank you. Help is coming." : "Calling the caregiver to check on you.";
  setTimeout(() => (ui.ask.hidden = true), 3000);

  // Back to watching (or to calibrating, if a test alert interrupted calibration).
  phase = readyToWatch(performance.now()) ? "watching" : "calibrating";
  alertShownAt = performance.now();
  statusNote = "sending…";
  renderStatus();
  const ok = await postPainEvent(BACKEND, event, (n) => {
    statusNote = `not delivered yet, retrying (${n})`;
    renderStatus();
  });
  statusNote = ok ? `delivered (${confirmed === "yes" ? "confirmed by blinking" : "no response from patient"})` : "could not be delivered";
  console.info("Pain event", ok ? "sent" : "NOT sent", event);
  renderStatus();
}

/** Resolves when `done()` is true (checked every 100 ms) or after `maxMs`. */
function waitFor(done: () => boolean, maxMs: number): Promise<void> {
  const until = performance.now() + maxMs;
  return new Promise((resolve) => {
    const t = setInterval(() => {
      if (done() || performance.now() >= until) {
        clearInterval(t);
        resolve();
      }
    }, 100);
  });
}

const CONDITION: Record<string, string> = { stroke: "Stroke", dementia: "Dementia", autism: "Autism, non-verbal", icu: "ICU", other: "Other" };
const LANGUAGE_NAME: Record<Language, string> = { en: "English", ta: "Tamil", hi: "Hindi" };

/** Puts reason codes in the contract's fixed order. */
const sortReasons = (rs: ReasonCode[]): ReasonCode[] => ALL_REASONS.filter((r) => rs.includes(r));

// ----- rendering -----
function render(now: number): void {
  const s = current.score;
  ui.score.textContent = s.toFixed(1);
  const band = phase === "starting" ? "low" : s >= CONFIG.alert.scoreThreshold ? "high" : s >= 3 ? "mid" : "low";
  ui.scoreCard.className = `score-card ${band}`;
  ui.band.textContent =
    phase === "calibrating" ? "Learning relaxed face" : band === "high" ? "Possible pain" : band === "mid" ? "Some discomfort" : "Comfortable";
  for (const k of ["face", "body", "sound"] as const) {
    $(`bar-${k}`).style.width = `${Math.round(current.signals[k] * 100)}%`;
    $(`val-${k}`).textContent = current.signals[k].toFixed(2);
  }
  ui.reasons.innerHTML = current.reasons.length
    ? current.reasons.map((r) => `<span>${r.replace(/_/g, " ")}</span>`).join("")
    : "<em>None</em>";
  const soundFresh = soundReady && now - sound.latest.at < 2000;
  const [soundText, soundClass] = soundUnavailable
    ? ["Microphone: sound model unavailable", "bad"]
    : audioCtx && audioCtx.state !== "running"
      ? ["Microphone muted by the browser: tap the screen", "bad"]
      : soundFresh
        ? sound.latest.level < 0.02
          ? ["Microphone: listening · no sound reaching it (check the mic)", "bad"]
          : [`Microphone: listening · level ${Math.round(sound.latest.level * 100)}%`, "ok"]
        : ["Microphone: loading sound model (about 15 s)…", ""];
  ui.soundState.textContent = soundText;
  ui.soundState.className = `sound-state ${soundClass}`;
  const progress = baseline.progress(now);
  (ui.calib.firstElementChild as HTMLElement).style.width = `${Math.round(progress * 100)}%`;
  ui.calib.classList.toggle("done", baseline.calibrated);
  renderStatus();

  if (DEBUG) {
    const c = current.cues;
    const fmt = (keys: string[]) => keys.map((k) => `${k.padEnd(17)} ${((c as Record<string, number>)[k] ?? 0).toFixed(2)}`).join("\n");
    const neutral = baseline.neutral;
    ui.debug.textContent =
      `fps ${fps} · delegate ${vision?.delegate ?? "-"} · sound ${soundReady ? "on" : "loading"} · backend ${BACKEND}\n` +
      `alert: ${alertRule.inCooldown(now) ? "cooldown" : alertRule.episodeStart !== null ? `above ${((now - alertRule.episodeStart) / 1000).toFixed(1)} s` : "idle"}\n` +
      `-- face --\n${fmt([...FACE_REASONS])}\n` +
      `-- body --\n${fmt(["restlessness", "guarding", "rocking"])}\n` +
      `-- sound --\n${fmt(["groaning", "crying", "screaming", "heavy_breathing"])}\n` +
      (neutral ? `neutral face: ${FACE_REASONS.map((k) => neutral[k].toFixed(2)).join(" / ")}` : "neutral face: calibrating");
  }
}

function renderStatus(): void {
  const now = performance.now();
  let text: string;
  switch (phase) {
    case "starting":
      text = "Tap Start to begin";
      break;
    case "calibrating":
      text = lastFace?.faceLandmarks?.length ? `Calibrating… ${Math.round(baseline.progress(now) * 100)}%` : "Calibrating… (face not in view)";
      break;
    case "watching":
      text = alertRule.episodeStart !== null ? "Watching · high score, checking…" : "Watching";
      // Tell the caregiver why the face bar stays at 0: no face is in view or none calibrated yet.
      if (!lastFace?.faceLandmarks?.length || !baseline.calibrated) text += " · no face in view, using body and sound";
      break;
    case "asking":
      text = "Asking the patient…";
      break;
  }
  if (phase !== "asking" && now - alertShownAt < ALERT_STATUS_MS) text = `Alert · ${statusNote}`;
  const extras = [!backendOnline && "backend offline", soundUnavailable && "sound model unavailable"]
    .filter(Boolean)
    .join(" · ");
  ui.status.textContent = extras ? `${text} · ${extras}` : text;
}

function renderBlinks(): void {
  ui.blink1.classList.toggle("on", blinks.count >= 1);
  ui.blink2.classList.toggle("on", blinks.count >= 2);
}

void init();
