// The bedside page: wires camera + mic -> models -> score -> ticks, alert, blink check.
//
// URL options:
//   ?patient=bed-01   which patient this phone watches (default bed-01)
//   ?debug=1          draw face/pose landmarks on the video and show raw cue values
//   ?camera=back      use the back camera instead of the front one

import { attachTrainingCapture } from "./trainingCapture";
import { ObservationWindow, type Assessment } from "./assessment";
import { BlinkCounter, decideConfirmation } from "./blink";
import { BodyAnalyzer } from "./bodyScore";
import { CONFIG } from "./config";
import { FaceBaseline, faceSignal, rawFaceCues } from "./faceScore";
import { predictFusion, validateFusion, pickReasons, type LearnedFusion, type Availability } from "./fusion";
import { buildPainEvent, buildTick } from "./messages";
import { loadPatients, postPainEvent, submitConfirmation, resolveBackendUrl, TickSocket, wsUrlFor } from "./net";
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
const observation = new ObservationWindow();
let lastAssessment: Assessment | null = null;
let assessmentCount = 0;
let lastAlertAt = -Infinity;
let stopped = false;
let inFlight = false;
const blinks = new BlinkCounter();
let listeningForBlinks = false;

let monitoringStartedAt = 0;
let trainingReady = false;
let fusionModel: LearnedFusion | null = null;
let available: Availability = {face:false,body:false,sound:false};
let lastPoseAt = -Infinity;
let lastFrameAt = -Infinity;
let monitoringSocket: TickSocket | null = null;
let activeStream: MediaStream | null = null;
/** Ready to watch: face calibrated, or waited long enough without a face (body + sound only). */
const readyToWatch = (now: number) =>
  now - monitoringStartedAt >= 1000;
let current = { score: 0, signals: { face: 0, body: 0, sound: 0 } as Signals, reasons: [] as ReasonCode[], cues: {} as Cues };
// The strongest moment of the current high-score episode, and every reason seen during it.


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
      ui.startNote.textContent = "Care records are unavailable. Check your connection and reload.";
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
        ui.patient.textContent = p.name + " · " + p.bed + " · " + ({en:"English",ta:"Tamil",hi:"Hindi"}[language]);
        $("voice-preview-wrap").hidden = false;
        $("preferred-language").textContent = "Care language: " + ({en:"English",ta:"Tamil",hi:"Hindi"}[language]);
        $("preview-question").textContent = PROMPT_TEXT[language];
        ui.startNote.textContent = "";
      } else {
        $("voice-preview-wrap").hidden = true;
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
  $<HTMLButtonElement>("voice-preview").onclick = async () => {
    const btn = $<HTMLButtonElement>("voice-preview");
    btn.disabled = true; ui.startBtn.disabled = true; $("preview-status").textContent = "Preparing your care question…";
    let ctx: AudioContext | null = null;
    try { ctx = new AudioContext(); void ctx.resume().catch(()=>{}); const source = await playPrompt(ctx, BACKEND, PATIENT_ID, language); $("preview-status").textContent = source === "elevenlabs" ? "Voice played" : source === "browser" ? "Device voice played" : "Voice unavailable. Read the question above."; }
    catch { $("preview-status").textContent = "Voice unavailable. Read the question above."; }
    finally { if(ctx) void ctx.close(); btn.disabled=false; ui.startBtn.disabled=!PATIENT_ID || !consent.checked; }
  };
  logout.onclick = async () => {
    stopped = true; sound.stop();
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
    else throw new Error("Care service unavailable");
  } catch {
    ui.startNote.textContent = "Care service unavailable. Check your connection and reload.";
  }

  if (DEBUG) {
    ui.debug.hidden = false;
    // Runs the ask -> blink -> send flow right now, for demos and testing without a real grimace.
    const btn = $<HTMLButtonElement>("test-alert");
    btn.hidden = false;
    btn.onclick = () => {
      if (phase === "starting" || phase === "asking") return;
      if (lastAssessment?.status === "review") void confirmAndAlert(lastAssessment);
    };
  }
  ui.startBtn.onclick = () => void start();
}

async function start(): Promise<void> {
  if (!PATIENT_ID || !$<HTMLInputElement>("monitor-consent").checked) return;
  ui.startBtn.disabled = true;
  ui.startNote.textContent = "Waiting for camera and microphone permission…";
  // Unlock playback on the actual button tap, before the permissions dialog.
  try { audioCtx = new AudioContext(); void audioCtx.resume().catch(()=>{}); } catch { audioCtx = null; }
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: FRONT_CAMERA ? "user" : "environment", width: { ideal: 640 }, height: { ideal: 480 } },
      // Noise suppression and auto gain would hide exactly the groans we are listening for.
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: false, autoGainControl: false },
    });
  } catch (err) {
    if(audioCtx) void audioCtx.close().catch(()=>{}); audioCtx=null;
    ui.startBtn.disabled = false;
    ui.startNote.textContent = "Camera or microphone access was not granted. Allow access in your browser and try again.";
    return;
  }
  activeStream = stream;
  video.srcObject = stream;
  await video.play();
  if (FRONT_CAMERA) video.parentElement!.classList.add("mirror");

  // The audio context must be created inside the tap, or the browser keeps it muted.
  try {
    audioCtx = await sound.start(stream, audioCtx ?? undefined);
  } catch (err) {
    soundUnavailable = true; console.warn("Microphone processing unavailable", err);
  }
  void keepScreenAwake();

  ui.startNote.textContent = "Preparing facial, movement and sound observation…";
  const soundLoad = sound
    .load()
    .then(() => (soundReady = true))
    .catch((err) => {
      console.error("YAMNet unavailable", err);
      soundUnavailable = true;
    });
  try {
    vision = await loadVision();
  } catch (err) {
    ui.startBtn.disabled = false;
    stream.getTracks().forEach(t => t.stop()); sound.stop();
    ui.startNote.textContent = "Camera observation is unavailable. Please check your connection and try again.";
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
    ui.backend.textContent = online ? "Care team connected" : "Care team not connected";
    ui.backend.className = `pill ${online ? "online" : "offline"}`;
    renderStatus();
  };
  socket.connect();
  setInterval(() => {
    if (!stopped && (phase === "watching" || phase === "asking") && lastAssessment) {
      socket.send(buildTick(PATIENT_ID, new Date(), lastAssessment.score, lastAssessment.signals, lastAssessment.reasons, {status:lastAssessment.status, coverage:lastAssessment.coverage, available:lastAssessment.available}));
    }
  }, CONFIG.network.tickEveryMs);
  setInterval(async () => {
    try {
      const res = await fetch(BACKEND + "/api/auth/me");
      if (res.status === 401) {
        stopped = true; sound.stop(); stream.getTracks().forEach(t => t.stop());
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
  if (stopped || !vision || video.readyState < 2 || video.currentTime === lastVideoTime) return;
  lastVideoTime = video.currentTime;
  const now = performance.now();
  frameCount++;
  lastFrameAt = now;

  lastFace = vision.face.detectForVideo(video, now);
  const shapes = blendshapeMap(lastFace);
  if (shapes) {
    const raw = rawFaceCues(shapes);
    const calibrated = baseline.feed(raw, now);
    // Never calibrate away a persistent expression during the initial observation.
    const combined = Object.fromEntries(FACE_REASONS.map(k => [k,Math.max(raw[k]*.75, calibrated?.[k]??0)])) as Record<FaceReason,number>;
    faceCueHistory.push(now, combined);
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
  if (stopped) return;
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
  trainingReady = baseline.calibrated && faceVisible && soundFresh && bodyVisible && now - lastFrameAt < 500;
  const cues: Cues = { ...(faceVisible ? faceCues : {}), ...(bodyVisible ? bodyCues : {}), ...soundCues };
  const result = predictFusion(signals, available, fusionModel);
  const score = result.score ?? 0;
  $("fusion-mode").textContent = result.mode === "learned" ? "Combined facial, movement and vocal observations" : result.mode === "unavailable" ? "Observation unavailable — check camera and microphone" : "Limited observation — some signs may be unavailable";
  current = { score, signals, reasons: pickReasons(cues), cues };

  if (phase === "calibrating" && readyToWatch(now)) phase = "watching";
  if (phase === "watching") {
    const assessment = observation.add({score,signals,available:{...available},cues,at:now});
    if (assessment) {
      lastAssessment = assessment;
      assessmentCount++;
      const review = assessment.status === "review";
      $("assessment-result").dataset.state = assessment.status;
      $("assessment-title").textContent = review ? "Possible discomfort · caregiver review" : assessment.status === "watch" ? "Elevated cues · watch closely" : assessment.status === "uncertain" ? "Observation incomplete" : "No strong discomfort cues observed";
      $("assessment-detail").textContent = review ? "Repeated or combined signs observed. Caregiver assessment recommended." : assessment.status === "watch" ? "Elevated or rising cues observed. Continue close observation and assess directly if concerned." : assessment.status === "uncertain" ? "Reposition the camera or check microphone access. Pain cannot be ruled out." : "Continue observation. A low cue score does not rule out pain.";
      $("assessment-count").textContent = assessmentCount + " observation(s) completed";
      if (review && !inFlight && now-lastAlertAt>=60_000) {
        lastAlertAt=now;
        void confirmAndAlert(assessment);
      } else if (review && now-lastAlertAt<60_000) {
        $("assessment-detail").textContent += " A recent care request is being tracked.";
      }
    }
  }
  render(now);
}

// Notify the care team immediately after the window, while asking the patient.
async function confirmAndAlert(assessment: Assessment): Promise<void> {
  if (inFlight || stopped) return;
  inFlight = true;
  phase = "asking";
  observation.reset();
  const id = crypto.randomUUID();
  const event = buildPainEvent(PATIENT_ID,new Date(),assessment.score,assessment.signals,sortReasons(assessment.reasons),assessment.duration,"pending");
  ui.askText.textContent = PROMPT_TEXT[language];
  ui.ask.hidden = false;
  blinks.reset();
  renderBlinks();
  $("voice-status").textContent = "Preparing your care question…";
  $("alert-delivery").textContent = "Sending care request…";
  alertShownAt = performance.now();
  statusNote = "sending care request";
  const delivery = postPainEvent(BACKEND,event,()=>{$("alert-delivery").textContent="Care request not yet delivered; retrying…";},id)
    .then(ok=>{ $("alert-delivery").textContent=ok?"Care request received by the ward service.":"Care request not delivered. Contact the care team directly."; return ok; });
  let confirmed: "yes"|"no_response" = "no_response";
  try {
    const voice = await playPrompt(audioCtx,BACKEND,PATIENT_ID,language);
    $("voice-status").textContent = voice==="elevenlabs" ? "Personalized voice · blink twice for yes" : voice==="browser" ? "Device voice · blink twice for yes" : "Read the question above · voice unavailable";
    listeningForBlinks = true;
    const listenStart=performance.now();
    await new Promise<void>(resolve=>{
      const timer=setInterval(()=>{
        if(stopped || blinks.count>=CONFIG.blink.blinksForYes || performance.now()-listenStart>=CONFIG.blink.listenMs){clearInterval(timer);resolve();}
      },100);
    });
    confirmed=stopped?"no_response":decideConfirmation(blinks.times,listenStart);
    listeningForBlinks=false;
    ui.askText.textContent=confirmed==="yes"?"Thank you. Your response has been recorded.":"No blink response recorded. A caregiver check is still recommended.";
    setTimeout(()=>{ui.ask.hidden=true;},3000);
    const ok=await delivery;
    if(ok && !stopped) {
      const responseOK=await submitConfirmation(BACKEND,id,confirmed);
      $("alert-delivery").textContent=responseOK?"Care request and response received.": "Care request received; response update not delivered.";
      statusNote=responseOK?"care request and response received":"care request received";
    } else {
      statusNote="care request not delivered";
      lastAlertAt=-Infinity;
    }
  } catch {
    const ok=await delivery;
    statusNote=ok?"care request received; response unavailable":"care request not delivered";
    if(ok && !stopped) await submitConfirmation(BACKEND,id,"no_response");
  } finally {
    listeningForBlinks=false;
    inFlight=false;
    observation.reset();
    if(!stopped) phase="watching";
    alertShownAt=performance.now();
    renderStatus();
  }
}

/** Puts reason codes in the contract's fixed order. */
const sortReasons = (rs: ReasonCode[]): ReasonCode[] => ALL_REASONS.filter((r) => rs.includes(r));

// ----- rendering -----
function render(now: number): void {
  const s = lastAssessment?.score ?? 0;
  ui.score.textContent = lastAssessment && lastAssessment.status !== "uncertain" ? s.toFixed(1) : "—";
  ui.score.className = `score ${s >= CONFIG.alert.scoreThreshold ? "high" : s >= 3 ? "mid" : "low"}`;
  for (const k of ["face", "body", "sound"] as const) {
    $(`bar-${k}`).style.width = `${Math.round(current.signals[k] * 100)}%`;
    $(`val-${k}`).textContent = available[k] ? Math.round(current.signals[k]*100)+"%" : "Unavailable";
  }
  ui.reasons.innerHTML = (lastAssessment?.reasons ?? []).map((r) => `<span>${r.replace(/_/g, " ")}</span>`).join("");
  const progress = phase === "watching" ? observation.progress(now) : 0;
  $("observation-time").textContent = Math.floor(progress*10) + " / 10 sec";
  (ui.calib.firstElementChild as HTMLElement).style.width = `${Math.round(progress * 100)}%`;
  ui.calib.classList.toggle("done", progress>=1);
  renderStatus();

  if (DEBUG) {
    const c = current.cues;
    const fmt = (keys: string[]) => keys.map((k) => `${k.padEnd(17)} ${((c as Record<string, number>)[k] ?? 0).toFixed(2)}`).join("\n");
    const neutral = baseline.neutral;
    ui.debug.textContent =
      `fps ${fps} · delegate ${vision?.delegate ?? "-"} · sound ${soundReady ? "on" : "loading"} · backend ${BACKEND}\n` +
      `alert: ${inFlight ? "sending" : "observing"}\n` +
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
      text = "Ready for observation";
      break;
    case "calibrating":
      text = "Preparing your observation…";
      break;
    case "watching":
      text = "Observation in progress";
      // Tell the caregiver why the face bar stays at 0: no face is in view or none calibrated yet.
      if (!available.face || !available.body || !available.sound) text += " · some signs unavailable; check positioning and microphone";
      break;
    case "asking":
      text = "Care question in progress";
      break;
  }
  if (phase !== "asking" && now - alertShownAt < ALERT_STATUS_MS) text = `Alert · ${statusNote}`;
  const extras = [!backendOnline && "care team connection unavailable", soundUnavailable && "sound observation unavailable"]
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
