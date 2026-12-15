// The bedside page: wires camera + mic -> models -> score -> ticks, alert, blink check.
//
// URL options:
//   ?patient=bed-01   which patient this phone watches (default bed-01)
//   ?debug=1          draw face/pose landmarks on the video and show raw cue values
//   ?camera=back      use the back camera instead of the front one

import { CommunicationBoard } from "./communication";
import { attachTrainingCapture } from "./trainingCapture";
import { ObservationWindow, type Assessment } from "./assessment";
import { BlinkCounter, decideConfirmation } from "./blink";
import { BodyAnalyzer } from "./bodyScore";
import { CONFIG } from "./config";
import { FaceBaseline, faceSignal, rawFaceCues } from "./faceScore";
import { predictFusion, validateFusion, pickReasons, type LearnedFusion, type Availability } from "./fusion";
import { buildPainEvent, buildTick } from "./messages";
import { loadPatients, postPainEvent, submitConfirmation, resolveBackendUrl, TickSocket, wsUrlFor, fetchCareReceipt } from "./net";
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
// Track delivery and acknowledgement separately; blink responses must never overwrite a receipt.
let receiptId: string | undefined;
let receiptAcknowledged = false;
let receiptInitialized = false;
let receiptSyncBusy = false;
let receiptFailures = 0;
const receiptText = {
  en: {pending:"Waiting for caregiver acknowledgement", waiting:"Your request is saved. A caregiver has not acknowledged it yet.", acked:"Caregiver has acknowledged your request", received:"The care team has seen your request. This does not mean care is complete.", offline:"Care request status could not be refreshed. Contact the care team if needed."},
  ta: {pending:"பராமரிப்பாளர் பதிலுக்காக காத்திருக்கிறது", waiting:"உங்கள் கோரிக்கை பதிவு செய்யப்பட்டுள்ளது. பராமரிப்பாளர் இன்னும் உறுதிப்படுத்தவில்லை.", acked:"பராமரிப்பாளர் உங்கள் கோரிக்கையை உறுதிப்படுத்தியுள்ளார்", received:"உங்கள் கோரிக்கை கவனிக்கப்பட்டுள்ளது. பராமரிப்பு முடிந்துவிட்டதாக இதன் பொருள் அல்ல.", offline:"கோரிக்கையின் நிலையைப் புதுப்பிக்க முடியவில்லை. தேவைப்பட்டால் பராமரிப்பாளரைத் தொடர்புகொள்ளுங்கள்."},
  hi: {pending:"देखभालकर्ता की पुष्टि की प्रतीक्षा", waiting:"आपका अनुरोध दर्ज है। देखभालकर्ता ने अभी इसकी पुष्टि नहीं की है।", acked:"देखभालकर्ता ने आपका अनुरोध स्वीकार किया", received:"देखभाल टीम ने आपका अनुरोध देख लिया है। इसका अर्थ यह नहीं है कि देखभाल पूरी हो गई है।", offline:"अनुरोध की स्थिति अपडेट नहीं हो सकी। ज़रूरत हो तो देखभाल टीम से संपर्क करें।"}
} as const;

function showReceipt(state:"pending"|"acked", title:string, detail:string, timestamp=""):void {
  const panel=$("care-receipt");
  panel.hidden=false; panel.dataset.state=state; panel.lang=language;
  // Avoid repeated live-region announcements when nothing has changed.
  for(const [id,value] of [["receipt-title",title],["receipt-detail",detail],["receipt-time",timestamp]]){
    const el=$(id); if(el.textContent!==value)el.textContent=value;
  }
}

async function syncCareReceipt():Promise<void> {
  if(stopped || !PATIENT_ID || receiptSyncBusy)return;
  receiptSyncBusy=true;
  const tracked=receiptId;
  try {
    const result=await fetchCareReceipt(BACKEND,PATIENT_ID,tracked);
    if(stopped || tracked!==receiptId)return;
    const copy=receiptText[language];
    if(result===undefined){
      receiptFailures++;
      if(receiptFailures>=2 && tracked && !receiptAcknowledged)showReceipt("pending",copy.pending,copy.offline);
      return;
    }
    receiptFailures=0;
    if(result===null){
      if(!tracked)receiptInitialized=true;
      return;
    }
    receiptInitialized=true;
    receiptId=result.alert_id;
    receiptAcknowledged=result.status==="acked";
    const stamp=receiptAcknowledged?result.acked_at:result.created_at;
    const when=stamp?new Date(stamp).toLocaleString(language==="ta"?"ta-IN":language==="hi"?"hi-IN":"en-IN",{dateStyle:"short",timeStyle:"short"}):"";
    showReceipt(receiptAcknowledged?"acked":"pending",receiptAcknowledged?copy.acked:copy.pending,receiptAcknowledged?copy.received:copy.waiting,[receiptAcknowledged?result.acked_by:null,when].filter(Boolean).join(" · "));
  } finally {receiptSyncBusy=false;}
}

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
const communication = new CommunicationBoard(BACKEND,()=>PATIENT_ID,()=>language,()=>!stopped && !!vision && phase!=="starting" && phase!=="asking");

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
  ui.startBtn.hidden = true;
  let fusionLoad: Promise<void> = Promise.resolve();
  const showPatients = async () => {
    const { patients, fromBackend } = await loadPatients(BACKEND);
    if (!fromBackend) {
      ui.startNote.textContent = "Care records are unavailable. Check your connection and reload.";
      return;
    }
    loginForm.hidden = true;
    switchAccount.hidden = false;
    fusionLoad = (async () => { try { const response = await fetch(BACKEND + "/api/fusion/model", {credentials:"same-origin",signal:AbortSignal.timeout(4000)}); fusionModel = response.ok ? validateFusion(await response.json()) : null; } catch { fusionModel = null; } })();
    ui.start.dataset.stage = "ready";
    $("setup-title").textContent = "Ready for observation";
    $("setup-description").textContent = "Confirm consent, then begin your 10-second observation.";
    ui.startBtn.hidden = false;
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
        $("communication-ready").hidden = false;
        $("ready-patient").hidden = false;
        $("ready-patient").textContent = p.name + " · Bed " + p.bed + " · " + ({en:"English",ta:"Tamil",hi:"Hindi"}[language]);
        ui.startNote.textContent = "";
      } else {
        $("communication-ready").hidden = true;
        $("ready-patient").hidden = true;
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
    stopped = true; communication.destroy(); sound.stop();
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
  ui.startBtn.onclick = () => { void start(fusionLoad); };
}

async function start(fusionLoad: Promise<void>): Promise<void> {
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
  await fusionLoad;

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
    if (online) void syncCareReceipt();
  };
  socket.connect();
  // Recover persisted receipts after refresh/reconnect; poll only until seen.
  void syncCareReceipt();
  setInterval(() => { if (!receiptInitialized || (receiptId && !receiptAcknowledged)) void syncCareReceipt(); }, 3000);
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
    const calibrated = communication.scanning ? null : baseline.feed(raw, now);
    // Never calibrate away a persistent expression during the initial observation.
    const combined = Object.fromEntries(FACE_REASONS.map(k => [k,Math.max(raw[k]*.75, calibrated?.[k]??0)])) as Record<FaceReason,number>;
    if(communication.scanning)faceCueHistory.clear();else faceCueHistory.push(now, combined);
    communication.feed(shapes["eyeBlinkLeft"] ?? 0, shapes["eyeBlinkRight"] ?? 0, now);
    if (listeningForBlinks && blinks.feed(shapes["eyeBlinkLeft"] ?? 0, shapes["eyeBlinkRight"] ?? 0, now)) renderBlinks();
  } else communication.faceMissing();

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
  const faceVisible = !communication.scanning && faceFrames.length > 0 && Boolean(lastFace?.faceLandmarks?.length) && now - lastFrameAt < 1000;
  const face = faceVisible ? faceSignal(faceCues) : 0;

  const bodyCues = body.cues(now);
  const bodySig = body.signal(now);

  // Ignore a sound result older than 2 s (e.g. the mic stopped).
  const soundFresh = !communication.speaking && soundReady && now - sound.latest.at < 2000;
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
  const boardActive=communication.active;
  receiptId=id; receiptAcknowledged=false; receiptFailures=0;
  $("care-receipt").hidden=true;
  const event = buildPainEvent(PATIENT_ID,new Date(),assessment.score,assessment.signals,sortReasons(assessment.reasons),assessment.duration,"pending");
  ui.askText.textContent = PROMPT_TEXT[language];
  ui.ask.hidden = boardActive;
  blinks.reset();
  renderBlinks();
  $("voice-status").textContent = "Preparing your care question…";
  $("alert-delivery").textContent = "Sending care request…";
  alertShownAt = performance.now();
  statusNote = "sending care request";
  const delivery = postPainEvent(BACKEND,event,()=>{$("alert-delivery").textContent="Care request not yet delivered; retrying…";},id)
    .then(ok=>{ $("alert-delivery").textContent=ok?"Care request recorded.":"Delivery not confirmed. Contact the care team directly if needed."; void syncCareReceipt(); return ok; });
  let confirmed: "yes"|"no_response" = "no_response";
  try {
    if(boardActive){
      const ok=await delivery;
      if(ok && !stopped)await submitConfirmation(BACKEND,id,"no_response");
      statusNote=ok?"care request recorded; communication board in use":"care request delivery not confirmed";
      if(!ok)lastAlertAt=-Infinity;
      return;
    }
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
      $("alert-delivery").textContent=responseOK?"Care request and patient response recorded.": "Care request recorded; response update not confirmed.";
      void syncCareReceipt();
      statusNote=responseOK?"care request and response received":"care request received";
    } else {
      statusNote="care request delivery not confirmed";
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
  $<HTMLButtonElement>("communication-open").disabled=inFlight;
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
