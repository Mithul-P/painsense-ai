import type {Language} from "./types";
import {EyeGesture,DeliberatePair,fitBlinkThreshold} from "./communicationBlink";
import {fetchCareReceipt} from "./net";

const needs = ["water","position","discomfort","temperature","restroom","caregiver"] as const;
const places = ["head","chest","abdomen","arms","legs","back","unsure"] as const;
type Need=typeof needs[number]; type Place=typeof places[number]; type Method="blink"|"touch"|"assisted";
type Stage="need"|"location"|"confirm";
const labels:Record<Language,Record<Need|Place,string>>={
 en:{water:"Water",position:"Change position",discomfort:"Pain or discomfort",temperature:"Too hot or cold",restroom:"Restroom assistance",caregiver:"Need caregiver",head:"Head",chest:"Chest",abdomen:"Abdomen",arms:"Arms",legs:"Legs",back:"Back",unsure:"Unsure"},
 ta:{water:"தண்ணீர்",position:"உடல் நிலையை மாற்றவும்",discomfort:"வலி அல்லது அசௌகரியம்",temperature:"அதிக வெப்பம் அல்லது குளிர்",restroom:"கழிப்பறை உதவி",caregiver:"பராமரிப்பாளர் உதவி",head:"தலை",chest:"மார்பு",abdomen:"வயிறு",arms:"கைகள்",legs:"கால்கள்",back:"முதுகு",unsure:"தெரியவில்லை"},
 hi:{water:"पानी",position:"शरीर की स्थिति बदलें",discomfort:"दर्द या असुविधा",temperature:"बहुत गर्मी या ठंड",restroom:"शौचालय के लिए सहायता",caregiver:"देखभालकर्ता की सहायता",head:"सिर",chest:"छाती",abdomen:"पेट",arms:"बाँहें",legs:"पैर",back:"पीठ",unsure:"पता नहीं"}
};
const copy={
 en:{need:"What assistance do you need?",location:"Where do you feel discomfort?",confirm:"Confirm your request",send:"Send request",back:"Start again",close:"Close",scan:"Enable blink selection",stop:"Stop blink selection",hint:"Choose an option, or enable blink selection with the camera. Blink twice deliberately on the highlighted option.",saved:"Request recorded. Waiting for caregiver acknowledgement.",acked:"Caregiver has acknowledged your request.",failed:"Delivery not confirmed. Retry the same request or contact the care team.",calibrate:"Personalize blink control",normal:"Blink normally four times.",deliberate:"Make four slow, deliberate blinks.",trained:"Personalized blink control ready.",rejected:"Calibration not reliable. Using default settings.",assisted:"Caregiver-assisted selection",say:"Read options aloud",skip:"Location is optional; select Unsure if needed.",pending:"Sending request…",status:"Request status unavailable. Contact the care team if needed."},
 ta:{need:"உங்களுக்கு என்ன உதவி தேவை?",location:"எங்கு அசௌகரியம் உள்ளது?",confirm:"கோரிக்கையை உறுதிப்படுத்தவும்",send:"கோரிக்கையை அனுப்பவும்",back:"மீண்டும் தொடங்கவும்",close:"மூடு",scan:"கண் சிமிட்டல் தேர்வு",stop:"கண் சிமிட்டல் தேர்வை நிறுத்தவும்",hint:"ஒரு விருப்பத்தைத் தேர்ந்தெடுக்கவும். அல்லது ஒளிரும் விருப்பத்தில் இரண்டு முறை மெதுவாக கண் சிமிட்டவும்.",saved:"கோரிக்கை பதிவானது. பராமரிப்பாளர் பதிலுக்காக காத்திருக்கிறது.",acked:"பராமரிப்பாளர் கோரிக்கையை உறுதிப்படுத்தியுள்ளார்.",failed:"கோரிக்கை சென்றதா என உறுதி இல்லை. மீண்டும் முயலவும் அல்லது பராமரிப்பாளரை அணுகவும்.",calibrate:"கண் சிமிட்டலைத் தனிப்பயனாக்கவும்",normal:"நான்கு முறை இயல்பாக கண் சிமிட்டவும்.",deliberate:"நான்கு முறை மெதுவாக கண் சிமிட்டவும்.",trained:"தனிப்பயன் தேர்வு தயார்.",rejected:"அளவீடு நம்பகமாக இல்லை. இயல்புநிலை பயன்படுத்தப்படுகிறது.",assisted:"பராமரிப்பாளர் உதவியுடன் தேர்வு",say:"விருப்பங்களை குரலில் படிக்கவும்",skip:"தெரியாவிட்டால் தெரியவில்லை என்பதைத் தேர்ந்தெடுக்கவும்.",pending:"கோரிக்கை அனுப்பப்படுகிறது…",status:"கோரிக்கை நிலை கிடைக்கவில்லை. தேவைப்பட்டால் பராமரிப்பாளரை அணுகவும்."},
 hi:{need:"आपको किस सहायता की ज़रूरत है?",location:"असुविधा कहाँ है?",confirm:"अनुरोध की पुष्टि करें",send:"अनुरोध भेजें",back:"फिर शुरू करें",close:"बंद करें",scan:"पलक से चयन शुरू करें",stop:"पलक से चयन रोकें",hint:"विकल्प चुनें या चिह्नित विकल्प पर दो बार धीरे से पलक झपकाएँ।",saved:"अनुरोध दर्ज है। देखभालकर्ता की पुष्टि की प्रतीक्षा है।",acked:"देखभालकर्ता ने अनुरोध स्वीकार किया है।",failed:"अनुरोध की पुष्टि नहीं हुई। फिर प्रयास करें या देखभाल टीम से संपर्क करें।",calibrate:"पलक नियंत्रण अनुकूलित करें",normal:"चार बार सामान्य रूप से पलक झपकाएँ।",deliberate:"चार बार धीरे से जानबूझकर पलक झपकाएँ।",trained:"व्यक्तिगत चयन तैयार है।",rejected:"कैलिब्रेशन विश्वसनीय नहीं है। सामान्य सेटिंग लागू है।",assisted:"देखभालकर्ता की सहायता से चयन",say:"विकल्प बोलकर सुनाएँ",skip:"पता न हो तो पता नहीं चुनें।",pending:"अनुरोध भेज रहे हैं…",status:"अनुरोध की स्थिति उपलब्ध नहीं है। ज़रूरत हो तो देखभाल टीम से संपर्क करें।"}
};
const icons:Record<Need,string>={water:'<path d="M12 3c3 4 6 7 6 11a6 6 0 1 1-12 0c0-4 3-7 6-11Z"/>',position:'<path d="M3 12h18M7 8l-4 4 4 4m10-8 4 4-4 4"/>',discomfort:'<path d="M3 12h4l3-6 4 12 3-6h4"/>',temperature:'<path d="M10 14V5a2 2 0 0 1 4 0v9a4 4 0 1 1-4 0Z"/>',restroom:'<path d="M5 3h7v9H5Zm7 9h8c0 5-4 7-8 7v2H7v-2"/>',caregiver:'<circle cx="12" cy="7" r="3"/><path d="M5 21v-4a7 7 0 0 1 14 0v4"/> '};
const $=<T extends HTMLElement=HTMLElement>(id:string)=>document.getElementById(id) as T;
export class CommunicationBoard {
 private stage:Stage="need";private need:Need|null=null;private location:Place|null=null;
 private method:Method="touch";private scan=false;private index=0;private timer:ReturnType<typeof setTimeout>|undefined;
 private gesture=new EyeGesture();private pair=new DeliberatePair();private calibration:"normal"|"deliberate"|null=null;
 private normal:number[]=[];private deliberate:number[]=[];private busy=false;private requestId:string|undefined;private savedId:string|undefined;
 private saved=false;private receiptTimer:ReturnType<typeof setTimeout>|undefined;private audio:HTMLAudioElement|null=null;private controller:AbortController|null=null;
 private voiceEpoch=0;private voiceUntil=0;private voiceEnabled=false;private scanEpoch=0;
 private dialog=$<HTMLDialogElement>("communication-board");
 constructor(private base:string,private patient:()=>string,private language:()=>Language,private cameraReady:()=>boolean){
  $("communication-open").onclick=()=>this.open();$("communication-ready").onclick=()=>this.open();
  $("communication-close").onclick=()=>this.close();
  $("communication-scan").onclick=()=>{if(this.scan)this.stopScan();else this.startScan();this.render();};
  $("communication-calibrate").onclick=()=>this.beginCalibration();
  $<HTMLInputElement>("communication-say").onchange=e=>{this.voiceEnabled=(e.currentTarget as HTMLInputElement).checked;if(!this.voiceEnabled)this.stopVoice();};
  this.dialog.addEventListener("cancel",e=>{e.preventDefault();this.close();});
 }
 get active(){return this.dialog.open;}
 get scanning(){return this.active&&(this.scan||this.calibration!==null);}
 get speaking(){return performance.now()<this.voiceUntil||this.audio!==null;}
 private get l(){return this.language();}
 private get t(){return copy[this.l];}
 open(){
  if(!this.patient()||this.dialog.open)return;
  this.dialog.lang=this.l; this.dialog.showModal();this.render();
 }
 close(){this.stopScan();this.calibration=null;this.stopVoice();if(this.dialog.open)this.dialog.close();}
 private setStatus(text:string){$("communication-status").textContent=text;}
 private stopVoice(){const wasSpeaking=this.speaking;this.voiceEpoch++;this.controller?.abort();this.controller=null;if(this.audio){this.audio.pause();this.audio=null;}if("speechSynthesis" in window)speechSynthesis.cancel();this.voiceUntil=wasSpeaking?performance.now()+1200:0;}
 private async voice(key:Need|Place|"send"|"back",epoch:number){
  if(!this.voiceEnabled)return;
  const generation=++this.voiceEpoch;this.voiceUntil=performance.now()+7000;
  const valid=()=>this.active&&epoch===this.scanEpoch&&generation===this.voiceEpoch;
  const text=key==="send"||key==="back"?this.t[key]:labels[this.l][key];
  {
   const c=new AbortController();this.controller=c;
   const timeout=setTimeout(()=>c.abort(),2500);
   try{
    const res=await fetch(this.base+"/api/communication/voice?patient_id="+encodeURIComponent(this.patient())+"&option="+key,{signal:c.signal,credentials:"same-origin"});
    if(res.status===200){
     const blob=await res.blob();
     if(!valid())return;
     const url=URL.createObjectURL(blob); const audio=new Audio(url);this.audio=audio;
     try{await new Promise<void>((resolve,reject)=>{const end=setTimeout(()=>{audio.pause();resolve();},4000);audio.onended=()=>{clearTimeout(end);resolve();};audio.onerror=()=>{clearTimeout(end);reject(new Error("audio"));};audio.play().catch(e=>{clearTimeout(end);reject(e);});});return;}finally{URL.revokeObjectURL(url);if(this.audio===audio)this.audio=null;}
    }
   }catch{}finally{clearTimeout(timeout);if(this.controller===c)this.controller=null;}
  }
  if(valid()&&"speechSynthesis" in window){
   const v=speechSynthesis.getVoices().find(v=>v.lang.toLowerCase().startsWith(this.l));
   if(v){const u=new SpeechSynthesisUtterance(text);u.voice=v;u.lang=v.lang;speechSynthesis.speak(u);}
  }
 }
 private options():readonly (Need|Place|"send"|"back")[]{return this.stage==="need"?needs:this.stage==="location"?places:["send","back"];}
 private render(){
  const t=this.t;const title=this.stage==="need"?t.need:this.stage==="location"?t.location:t.confirm;
  $("communication-title").textContent=title;$("communication-hint").textContent=this.stage==="location"?t.skip:t.hint;
  $("communication-close").textContent=t.close;$("communication-scan").textContent=this.scan?t.stop:t.scan;$("communication-calibrate").textContent=t.calibrate;
  $("communication-assisted-label").textContent=t.assisted;$("communication-say-label").textContent=t.say;
  $<HTMLButtonElement>("communication-scan").disabled=!this.cameraReady()||this.busy||this.calibration!==null||this.saved;
  $<HTMLButtonElement>("communication-calibrate").disabled=!this.cameraReady()||this.busy||this.saved||this.calibration!==null;
  $("communication-map").hidden=this.stage!=="location";
  const options=$("communication-options");options.replaceChildren();
  if(this.saved){$("communication-summary").textContent=this.need?labels[this.l][this.need]+(this.location?" · "+labels[this.l][this.location]:""):"";const again=document.createElement("button");again.type="button";again.textContent=t.back;again.onclick=()=>this.restart();options.append(again);return;}
  $("communication-summary").textContent=this.stage==="confirm"&&this.need?labels[this.l][this.need]+(this.location?" · "+labels[this.l][this.location]:""):"";
  this.options().forEach((key,i)=>{
   const btn=document.createElement("button");btn.type="button";btn.className="communication-option";btn.dataset.index=String(i);
   btn.disabled=this.busy||this.calibration!==null;
   if(this.stage==="need"){btn.innerHTML='<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+icons[key as Need]+'</svg>';}
   const span=document.createElement("span");span.textContent=key==="send"||key==="back"?t[key]:labels[this.l][key];btn.append(span);
   btn.onclick=()=>this.choose(i,$<HTMLInputElement>("communication-assisted").checked?"assisted":"touch");options.append(btn);
  });
  const map=$("communication-map");map.querySelectorAll<HTMLButtonElement>("[data-place]").forEach(btn=>{const key=btn.dataset.place as Place;btn.textContent=labels[this.l][key];btn.disabled=this.busy||this.calibration!==null;btn.onclick=()=>this.choose(places.indexOf(key),$<HTMLInputElement>("communication-assisted").checked?"assisted":"touch");});
  this.highlight();
 }
 private highlight(){for(const btn of $("communication-options").querySelectorAll<HTMLButtonElement>("button")){const on=this.scan&&Number(btn.dataset.index)===this.index;btn.dataset.highlight=String(on);}}
 private startScan(){if(!this.cameraReady()||this.busy||this.saved||this.calibration)return;this.scan=true;this.index=0;this.pair.reset();this.gesture.reset();this.advance(false);}
 private stopScan(){this.scan=false;this.scanEpoch++;clearTimeout(this.timer);this.gesture.reset();this.pair.reset();this.stopVoice();}
 private advance(next:boolean){
  if(!this.scan||!this.active)return;
  if(next)this.index=(this.index+1)%this.options().length;
  const epoch=++this.scanEpoch;this.stopVoice();this.pair.reset();this.gesture.reset();this.highlight();
  void this.voice(this.options()[this.index],epoch);
  this.timer=setTimeout(()=>{if(this.scan&&epoch===this.scanEpoch)this.advance(true);},6000);
 }
 private choose(i:number,method:Method){
  if(this.busy||this.saved||this.calibration)return;
  const wasScanning=this.scan;this.stopScan();
  const key=this.options()[i];if(!key)return;
  if(method==="assisted"||this.method==="assisted")this.method="assisted";else if(method==="blink"||this.method==="blink")this.method="blink";else this.method="touch";
  if(this.stage==="need"){this.need=key as Need;this.location=null;this.stage=this.need==="discomfort"?"location":"confirm";}
  else if(this.stage==="location"){this.location=key as Place;this.stage="confirm";}
  else if(key==="send"){void this.send();return;}
  else {this.restart();return;}
  this.setStatus("");this.render();
  if(wasScanning&&method==="blink")this.startScan();
 }
 private restart(){this.stopScan();this.stage="need";this.need=null;this.location=null;this.method="touch";this.saved=false;this.requestId=undefined;this.setStatus("");this.render();}
 private beginCalibration(){
  if(!this.cameraReady()||this.saved||this.busy)return;
  this.stopScan();this.calibration="normal";this.normal=[];this.deliberate=[];this.gesture.reset();this.setStatus(this.t.normal+" (0/4)");this.render();
 }
 feed(left:number,right:number,now:number){
  if(!this.active||(!this.scan&&!this.calibration))return;
  const duration=this.gesture.feed(left,right,now);if(duration===null)return;
  if(this.calibration){
   const row=this.calibration==="normal"?this.normal:this.deliberate;row.push(duration);
   if(row.length===4){
    if(this.calibration==="normal"){this.calibration="deliberate";this.setStatus(this.t.deliberate+" (0/4)");}
    else{const fitted=fitBlinkThreshold(this.normal,this.deliberate);this.pair.threshold=fitted??250;this.calibration=null;this.setStatus(fitted===null?this.t.rejected:this.t.trained);this.render();}
   }else this.setStatus((this.calibration==="normal"?this.t.normal:this.t.deliberate)+" ("+row.length+"/4)");
   return;
  }
  if(this.scan&&this.pair.feed(duration,now))this.choose(this.index,"blink");
 }
 faceMissing(){this.gesture.reset();this.pair.reset();}
 interrupt(){this.stopScan();this.calibration=null;this.render();}
 private async send(){
  if(!this.need||this.busy)return;
  this.busy=true;this.requestId??=crypto.randomUUID();const id=this.requestId;
  this.setStatus(this.t.pending);this.render();
  try{
   const res=await fetch(this.base+"/api/assistance",{method:"POST",credentials:"same-origin",headers:{"Content-Type":"application/json"},signal:AbortSignal.timeout(10000),body:JSON.stringify({patient_id:this.patient(),request_id:id,need:this.need,location:this.location,selection_method:this.method})});
   if(!res.ok)throw new Error("request");
   const data=await res.json() as {alert_id:string;status:string};
   this.saved=true;this.savedId=data.alert_id;this.setStatus(data.status==="acked"?this.t.acked:this.t.saved);this.pollReceipt();
  }catch{this.setStatus(this.t.failed);}
  finally{this.busy=false;this.render();}
 }
 private pollReceipt(){
  clearTimeout(this.receiptTimer);
  const id=this.savedId;if(!id)return;
  this.receiptTimer=setTimeout(async()=>{
   const row=await fetchCareReceipt(this.base,this.patient(),id);if(id!==this.savedId)return;
   if(this.saved){this.setStatus(row?.status==="acked"?this.t.acked+(row.acked_by?" · "+row.acked_by:""):row===undefined?this.t.status:this.t.saved);}
   if(row?.status!=="acked")this.pollReceipt();
  },3000);
 }
 destroy(){this.close();clearTimeout(this.receiptTimer);this.savedId=undefined;}
}
