// The bedside page: wires camera + mic -> models -> score -> ticks, alert, blink check.
//
// URL options:
//   ?patient=bed-01   which patient this phone watches (default bed-01)
//   ?debug=1          draw face/pose landmarks on the video and show raw cue values
//   ?camera=back      use the back camera instead of the front one

import { attachTrainingCapture } from "./trainingCapture";
import { AlertRule } from "./alertRule";
import { BlinkCounter, decideConfirmation } from "./blink";
import { BodyAnalyzer } from "./bodyScore";
import { CONFIG } from "./config";
import { FaceBaseline, faceSignal, rawFaceCues } from "./faceScore";
import { predictFusion, validateFusion, pickReasons, ScoreSmoother, type LearnedFusion, type Availability } from "./fusion";
import { buildPainEvent, buildTick } from "./messages";
import { loadPatients, postPainEvent, resolveBackendUrl, TickSocket, wsUrlFor } from "./net";
import { Overlay } from "./overlay";
import { PROMPT_TEXT, playPrompt } from "./prompt";
import { SoundAnalyzer } from "./sound";
import { ALL_REASONS, FACE_REASONS, type Cues, type FaceReason, type Language, type ReasonCode, type Signals } from "./types";
import { mean, TimeWindow } from "./util";
import { blendshapeMap, loadVision, type FaceLandmarkerResult, type PoseLandmarkerResult, type Vision } from "./vision";
import { keepScreenAwake } from "./wakeLock";

const params = new URLSearchParams(location.search);
let PATIENT_ID = params.get("patient") || "";
const DEBUG = params.get("debug") === "1";
const FRONT_CAMERA = params.get("camera") !== "back";
const BACKEND = resolveBackendUrl(import.meta.env.VITE_BACKEND_URL, location);

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const video = $<HTMLVideoElement>("video");
const ui = {
  patient: $("patient"),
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
let trainingReady = false;
let fusionModel: LearnedFusion | null = null;
let available: Availability = {face:false,body:false,sound:false};
let scoreAvailable = false;
let lastPoseAt = -Infinity;
let lastFusionMode = "";
let lastFrameAt = -Infinity;
let monitoringSocket: TickSocket | null = null;
let activeStream: MediaStream | null = null;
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
async function init(): Promise<void> {
  const loginForm = $<HTMLFormElement>("bedside-login");
  const picker = $("patient-picker");
  const select = $<HTMLSelectElement>("patient-select");
  const logout = $<HTMLButtonElement>("bedside-logout");
  const consent = $<HTMLInputElement>("monitor-consent");
  const consentWrap = $("monitor-consent-wrap");
  const caregiverMode = $<HTMLInputElement>("caregiver-mode");
  const switchAccount = $<HTMLButtonElement>("switch-account");
  caregiverMode.onchange = () => { $("login-role-label").textContent = caregiverMode.checked ? "Caregiver login email" : "Patient login email"; };
  ui.startBtn.disabled = true;
  const showPatients = async () => {
    const { patients, fromBackend } = await loadPatients(BACKEND);
    if (!fromBackend) {
      ui.startNote.textContent = "Patient records unavailable. Check the backend and reload.";
      return;
    }
    loginForm.hidden = true;
    switchAccount.hidden = false;
    try { const response = await fetch(BACKEND + "/api/fusion/model", {credentials:"same-origin",signal:AbortSignal.timeout(4000)}); fusionModel = response.ok ? validateFusion(await response.json()) : null; } catch { fusionModel = null; }
    picker.hidden = patients.length === 1;
    consentWrap.hidden = false;
    consent.checked = false;
    logout.hidden = false;
    select.replaceChildren(new Option("Select a patient", ""));
    patients.forEach(p => select.add(new Option(p.name + " · " + p.bed, p.patient_id)));
    select.value = patients.length === 1 ? patients[0].patient_id : patients.some(p => p.patient_id === PATIENT_ID) ? PATIENT_ID : "";
    const update = () => {
      const p = patients.find(p => p.patient_id === select.value);
      PATIENT_ID = p?.patient_id ?? "";
      ui.startBtn.disabled = !p || !consent.checked;
      if (p) {
        language = p.language;
        ui.patient.textContent = p.name + " · " + p.bed + " · " + language.toUpperCase();
        ui.startNote.textContent = "";
      } else {
        ui.patient.textContent = "No patient selected";
        ui.startNote.textContent = patients.length ? "Choose a registered patient." : "No patients registered. Add one on the caregiver dashboard and reload.";
      }
    };
    select.onchange = update;
    consent.onchange = update;
    update();
  };
  loginForm.onsubmit = async (e) => {
    e.preventDefault();
    const submit = loginForm.querySelector<HTMLButtonElement>("button")!;
    submit.disabled = true;
    try {
      const res = await fetch(BACKEND + (caregiverMode.checked ? "/api/auth/login" : "/api/auth/patient/login"), {credentials:"same-origin",method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(Object.fromEntries(new FormData(loginForm)))});
      if (!res.ok) {
        const error = await res.json().catch(() => ({}));
        throw new Error(typeof error.detail === "string" ? error.detail : "Sign-in failed");
      }
      loginForm.reset();
      await showPatients();
    } catch (error) {
      ui.startNote.textContent = error instanceof Error ? error.message : "Sign-in failed";
    } finally { submit.disabled = false; }
  };
  logout.onclick = async () => {
    activeStream?.getTracks().forEach(t => t.stop());
    monitoringSocket?.close();
    try {
      const res = await fetch(BACKEND + "/api/auth/logout", {method:"POST", headers:{"Content-Type":"application/json"}, body:"{}"});
      if (res.ok || res.status === 401) location.reload();
      else throw new Error("Sign-out failed");
    } catch {
      alert("Monitoring stopped. Could not sign out; check the connection and try again.");
    }
  };
  loginForm.hidden = false;
  switchAccount.onclick = () => logout.click();
  try {
    const me = await fetch(BACKEND + "/api/auth/me");
    if (me.ok) await showPatients();
    else if (me.status === 401) { loginForm.hidden = false; ui.startNote.textContent = "Sign in with your patient account or choose caregiver-assisted sign-in."; }
    else throw new Error("Backend unavailable");
  } catch {
    ui.startNote.textContent = "Backend unavailable. Check the connection and reload.";
  }

  if (DEBUG) {
    ui.debug.hidden = false;
    // Runs the ask -> blink -> send flow right now, for demos and testing without a real grimace.
    const btn = $<HTMLButtonElement>("test-alert");
    btn.hidden = false;
    btn.onclick = () => {
      if (phase === "starting" || phase === "asking") return;
      const ep = { peakScore: current.score, peakSignals: current.signals, reasons: new Set(current.reasons) };
      void confirmAndAlert(performance.now(), ep);
    };
  }
  ui.startBtn.onclick = () => void start();
}

async function start(): Promise<void> {
  if (!PATIENT_ID || !$<HTMLInputElement>("monitor-consent").checked) return;
  ui.startBtn.disabled = true;
  ui.startNote.textContent = "Asking for camera and microphone…";
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: FRONT_CAMERA ? "user" : "environment", width: { ideal: 640 }, height: { ideal: 480 } },
      // Noise suppression and auto gain would hide exactly the groans we are listening for.
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: false, autoGainControl: false },
    });
  } catch (err) {
    ui.startBtn.disabled = false;
    ui.startNote.textContent = `Camera/microphone blocked: ${(err as Error).message}. On a phone the page must be opened over https.`;
    return;
  }
  activeStream = stream;
  video.srcObject = stream;
  await video.play();
  if (FRONT_CAMERA) video.parentElement!.classList.add("mirror");

  // The audio context must be created inside the tap, or the browser keeps it muted.
  try {
    audioCtx = await sound.start(stream);
  } catch (err) {
    console.warn("Microphone processing unavailable", err);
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
    stream.getTracks().forEach(t => t.stop());
    ui.startNote.textContent = `Could not load the vision models: ${(err as Error).message}`;
    return;
  }
  void soundLoad;

  ui.start.hidden = true;
  phase = "calibrating";
  monitoringStartedAt = performance.now();
  const socket = new TickSocket(wsUrlFor(BACKEND, PATIENT_ID));
  monitoringSocket = socket;
  socket.onStatus = (online) => {
    backendOnline = online;
    ui.backend.textContent = online ? "backend connected" : "backend offline";
    ui.backend.className = `pill ${online ? "online" : "offline"}`;
    renderStatus();
  };
  socket.connect();
  setInterval(() => {
    if ((phase === "watching" || phase === "asking") && scoreAvailable) {
      socket.send(buildTick(PATIENT_ID, new Date(), current.score, current.signals, current.reasons));
    }
  }, CONFIG.network.tickEveryMs);
  setInterval(async () => {
    try {
      const res = await fetch(BACKEND + "/api/auth/me");
      if (res.status === 401) {
        stream.getTracks().forEach(t => t.stop());
        socket.close();
        location.reload();
      }
    } catch { /* keep the local monitoring screen, clearly showing offline status */ }
  }, 15000);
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

// ----- per video frame: run the models -----
let lastVideoTime = -1;
function frameLoop(overlay: Overlay | null): void {
  if (!vision || video.readyState < 2 || video.currentTime === lastVideoTime) return;
  lastVideoTime = video.currentTime;
  const now = performance.now();
  frameCount++;
  lastFrameAt = now;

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
    if (lm) { body.feed(lm, now); lastPoseAt = now; }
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
  const faceVisible = faceFrames.length > 0 && Boolean(lastFace?.faceLandmarks?.length) && now - lastFrameAt < 1000;
  const face = faceVisible ? faceSignal(faceCues) : 0;

  const bodyCues = body.cues(now);
  const bodySig = body.signal(now);

  // Ignore a sound result older than 2 s (e.g. the mic stopped).
  const soundFresh = soundReady && now - sound.latest.at < 2000;
  const soundCues: Cues = soundFresh ? sound.latest.cues : {};
  const soundSig = soundFresh ? sound.latest.signal : 0;

  const bodyVisible = Boolean(lastPose?.landmarks?.[0]) && now - lastPoseAt < 1500;
  available = {face:faceVisible,body:bodyVisible,sound:soundFresh};
  const signals = { face, body: bodyVisible ? bodySig : 0, sound: soundSig };
  trainingReady = baseline.calibrated && faceVisible && soundFresh && Boolean(lastPose?.landmarks?.[0]) && now - lastFrameAt < 500;
  const cues: Cues = { ...(faceVisible ? faceCues : {}), ...(bodyVisible ? bodyCues : {}), ...soundCues };
  const result = predictFusion(signals, available, fusionModel);
  scoreAvailable = result.score !== null;
  if (lastFusionMode !== result.mode || !scoreAvailable) smoother.reset();
  lastFusionMode = result.mode;
  const score = result.score === null ? 0 : smoother.push(now, result.score);
  $("fusion-mode").textContent = result.mode === "learned" ? (fusionModel?.purpose === "synthetic_bootstrap" ? "Learned fusion · synthetic training pilot" : "Learned fusion · volunteer research") : result.mode === "partial" ? "Limited signals · rule fallback" : result.mode === "rule" ? "Rule fallback · model unavailable" : "Signals unavailable · check camera and microphone";
  current = { score, signals, reasons: pickReasons(cues), cues };

  if (phase === "calibrating" && readyToWatch(now)) phase = "watching";
  if (phase === "watching") {
    const update = alertRule.update(scoreAvailable ? score : 0, now);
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
  ui.askText.textContent = PROMPT_TEXT[language];
  ui.ask.hidden = false;
  blinks.reset();
  renderBlinks();

  await playPrompt(audioCtx, BACKEND, PATIENT_ID, language);

  // Listen for blinks for up to 8 s, stopping early once there are two.
  listeningForBlinks = true;
  const listenStart = performance.now();
  await new Promise<void>((resolve) => {
    const check = setInterval(() => {
      if (blinks.count >= CONFIG.blink.blinksForYes || performance.now() - listenStart >= CONFIG.blink.listenMs) {
        clearInterval(check);
        resolve();
      }
    }, 100);
  });
  listeningForBlinks = false;
  const confirmed = decideConfirmation(blinks.times, listenStart);

  const now = performance.now();
  const reasons = [...ep.reasons];
  const event = buildPainEvent(PATIENT_ID, new Date(), ep.peakScore, ep.peakSignals, sortReasons(reasons), (now - episodeStart) / 1000, confirmed);
  ui.askText.textContent = confirmed === "yes" ? "Thank you. Sending a caregiver alert." : "Sending a caregiver alert.";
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
  console.info("Pain event", ok ? "sent" : "NOT sent");
  renderStatus();
}

/** Puts reason codes in the contract's fixed order. */
const sortReasons = (rs: ReasonCode[]): ReasonCode[] => ALL_REASONS.filter((r) => rs.includes(r));

// ----- rendering -----
function render(now: number): void {
  const s = current.score;
  ui.score.textContent = scoreAvailable ? s.toFixed(1) : "—";
  ui.score.className = `score ${s >= CONFIG.alert.scoreThreshold ? "high" : s >= 3 ? "mid" : "low"}`;
  for (const k of ["face", "body", "sound"] as const) {
    $(`bar-${k}`).style.width = `${Math.round(current.signals[k] * 100)}%`;
    $(`val-${k}`).textContent = available[k] ? current.signals[k].toFixed(2) : "Unavailable";
  }
  ui.reasons.innerHTML = current.reasons.map((r) => `<span>${r.replace(/_/g, " ")}</span>`).join("");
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
      if (!available.face || !available.body || !available.sound) text += " · limited sensors; check positioning and microphone";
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

if (params.get("training") === "1") {
  attachTrainingCapture(() => trainingReady && phase === "watching" ? current.signals : null);
}
void init();
