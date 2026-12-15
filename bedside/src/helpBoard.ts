// The help board: the patient asks for something without an alert and without the camera.
// What do you need? -> for pain: where does it hurt? -> send. By touch, or with the eyes: the
// choices light up one after the other, and two slow blinks take the one that is lit.
// The idea, the choices and most of the words come from Maheendran's branch (SilentVoice).

import { BlinkCounter } from "./blink";
import { CONFIG } from "./config";
import { speak } from "./prompt";
import type { Language } from "./types";

export const NEEDS = ["pain", "water", "toilet", "position", "temperature", "nurse"] as const;
export const PLACES = ["head", "chest", "belly", "arms", "legs", "back", "unsure"] as const;
export type Need = (typeof NEEDS)[number];
export type Place = (typeof PLACES)[number];
export interface CareRequest {
  request_id: string;
  patient_id: string;
  need: Need | "hand"; // "hand": the camera saw a raised hand
  place: Place | null;
}
type Choice = Need | Place | "send" | "again";

const LABEL: Record<Language, Record<Choice, string>> = {
  en: { pain: "Pain", water: "Water", toilet: "Toilet", position: "Change position", temperature: "Too hot or cold", nurse: "I need a nurse", head: "Head", chest: "Chest", belly: "Belly", arms: "Arms", legs: "Legs", back: "Back", unsure: "Not sure", send: "Send", again: "Start again" },
  ta: { pain: "வலி", water: "தண்ணீர்", toilet: "கழிப்பறை", position: "உடல் நிலையை மாற்ற", temperature: "அதிக வெப்பம் அல்லது குளிர்", nurse: "செவிலியர் வேண்டும்", head: "தலை", chest: "மார்பு", belly: "வயிறு", arms: "கைகள்", legs: "கால்கள்", back: "முதுகு", unsure: "தெரியவில்லை", send: "அனுப்பு", again: "மீண்டும் தொடங்கு" },
  hi: { pain: "दर्द", water: "पानी", toilet: "शौचालय", position: "करवट बदलनी है", temperature: "बहुत गर्मी या ठंड", nurse: "नर्स चाहिए", head: "सिर", chest: "छाती", belly: "पेट", arms: "बाँहें", legs: "पैर", back: "पीठ", unsure: "पता नहीं", send: "भेजें", again: "फिर से शुरू करें" },
};
export const BOARD_TEXT: Record<Language, Record<"need" | "place" | "confirm" | "blink" | "touch" | "close" | "hint" | "sending" | "sent" | "failed", string>> = {
  en: { need: "What do you need?", place: "Where does it hurt?", confirm: "Send this to the nurse?", blink: "Choose with the eyes", touch: "Choose by touch", close: "Close", hint: "Blink slowly two times when your choice lights up", sending: "Sending. It is tried again until it arrives.", sent: "The nurse has been told.", failed: "It could not be sent. Please call a nurse." },
  ta: { need: "உங்களுக்கு என்ன வேண்டும்?", place: "எங்கே வலிக்கிறது?", confirm: "இதை செவிலியருக்கு அனுப்பவா?", blink: "கண்களால் தேர்வு செய்", touch: "தொட்டு தேர்வு செய்", close: "மூடு", hint: "உங்கள் தேர்வு ஒளிரும்போது மெதுவாக இரண்டு முறை கண் சிமிட்டுங்கள்", sending: "அனுப்பப்படுகிறது…", sent: "செவிலியருக்கு தெரிவிக்கப்பட்டது.", failed: "அனுப்ப முடியவில்லை. செவிலியரை அழையுங்கள்." },
  hi: { need: "आपको क्या चाहिए?", place: "दर्द कहाँ है?", confirm: "क्या इसे नर्स को भेजें?", blink: "आँखों से चुनें", touch: "छूकर चुनें", close: "बंद करें", hint: "जब आपका विकल्प चमके, तब धीरे-धीरे दो बार पलकें झपकाइए", sending: "भेजा जा रहा है…", sent: "नर्स को बता दिया गया है।", failed: "भेजा नहीं जा सका। कृपया नर्स को बुलाएँ।" },
};

const ICON: Partial<Record<Choice, string>> = {
  pain: '<path d="M3 12h4l3-6 4 12 3-6h4"/>',
  water: '<path d="M12 3c3 4 6 7 6 11a6 6 0 1 1-12 0c0-4 3-7 6-11Z"/>',
  toilet: '<path d="M5 3h7v9H5Zm7 9h8c0 5-4 7-8 7v2H7v-2"/>',
  position: '<path d="M3 12h18M7 8l-4 4 4 4m10-8 4 4-4 4"/>',
  temperature: '<path d="M10 14V5a2 2 0 0 1 4 0v9a4 4 0 1 1-4 0Z"/>',
  nurse: '<circle cx="12" cy="7" r="3"/><path d="M5 21v-4a7 7 0 0 1 14 0v4"/>',
};

/** Where the patient is on the board. Kept apart from the page so it can be tested. */
export class HelpChoice {
  need: Need | null = null;
  place: Place | null = null;

  get step(): "need" | "place" | "confirm" {
    return !this.need ? "need" : this.need === "pain" && !this.place ? "place" : "confirm";
  }
  get choices(): readonly Choice[] {
    return this.step === "need" ? NEEDS : this.step === "place" ? PLACES : ["send", "again"];
  }
  /** Returns true when the patient wants it sent. */
  pick(choice: Choice): boolean {
    if (!this.choices.includes(choice)) return false;
    if (choice === "send") return true;
    if (choice === "again") this.need = this.place = null;
    else if (this.step === "need") this.need = choice as Need;
    else this.place = choice as Place;
    return false;
  }
}

interface Options {
  patientId: () => string;
  language: () => Language;
  /** Hands the request over to the queue that keeps it until the nurse station has it. */
  send: (request: CareRequest) => void;
  delivery: (requestId: string) => "waiting" | "delivered" | "rejected";
  /** Switches the camera on if it is off. False when there is no camera to use. */
  eyes: () => Promise<boolean>;
  closed: () => void;
}

const $ = (id: string) => document.getElementById(id)!;

export class HelpBoard {
  private choice = new HelpChoice();
  private lit = -1; // the choice that is lit, or -1 while the eyes are not used
  private litAt = 0;
  private sentId = "";
  private timer = 0;
  // Slow blinks only: everybody blinks quickly all the time, also twice in a row.
  private blinks = new BlinkCounter({ ...CONFIG.blink, minClosedMs: CONFIG.blink.slowMs });

  constructor(private opt: Options) {
    $("board-close").onclick = () => this.close();
    $("board-eyes").onclick = () => void (this.scanning ? this.stopScan() : this.startScan());
    for (const part of $("board-body").querySelectorAll<SVGElement>("[data-place]")) part.onclick = () => this.pick(part.dataset.place as Place);
  }

  get isOpen(): boolean {
    return !$("board").hidden;
  }
  get scanning(): boolean {
    return this.isOpen && this.lit >= 0;
  }

  open(): void {
    this.choice = new HelpChoice();
    this.sentId = "";
    this.lit = -1;
    $("board").hidden = false;
    this.render();
  }

  close(): void {
    if (!this.isOpen) return;
    this.stopScan();
    clearTimeout(this.timer);
    $("board").hidden = true;
    this.opt.closed();
  }

  /** One picture of the eyes. While nothing is chosen with them it only learns how they look open. */
  eyes(left: number, right: number, now: number, brow = 0): void {
    if (!this.scanning) return this.blinks.watch(left, right, now);
    this.blinks.feed(left, right, now, brow);
    if (this.blinks.times.filter((t) => t >= this.litAt).length >= CONFIG.blink.blinksForYes) this.pick(this.choice.choices[this.lit]);
  }

  /** The pain question took over the screen: light the same choice again from the start afterwards. */
  restartLight(): void {
    if (this.scanning) this.light(this.lit);
  }

  private async startScan(): Promise<void> {
    ($("board-eyes") as HTMLButtonElement).disabled = true;
    const ready = await this.opt.eyes();
    ($("board-eyes") as HTMLButtonElement).disabled = false;
    if (ready && this.isOpen && !this.sentId) this.light(0);
    else if (!ready) $("board-hint").textContent = "The camera is off. Close this, tick the agreement on the start page, then try again."; // for the caregiver
  }

  private stopScan(): void {
    this.lit = -1;
    clearTimeout(this.timer);
    if ("speechSynthesis" in window) speechSynthesis.cancel();
    this.render();
  }

  private light(index: number): void {
    clearTimeout(this.timer);
    this.lit = index % this.choice.choices.length;
    this.litAt = performance.now();
    this.blinks.reset();
    this.render();
    void speak(LABEL[this.opt.language()][this.choice.choices[this.lit]], this.opt.language());
    const next = () => {
      if (!this.scanning) return;
      // Somebody who has just blinked once gets the time for the second blink.
      if (this.blinks.eyesClosed || this.blinks.count === 1) this.timer = window.setTimeout(next, 300);
      else this.light(this.lit + 1);
    };
    this.timer = window.setTimeout(next, CONFIG.board.lightMs);
  }

  private pick(choice: Choice): void {
    if (this.sentId) return;
    const withEyes = this.scanning;
    if (this.choice.pick(choice)) {
      this.sentId = crypto.randomUUID();
      this.opt.send({ request_id: this.sentId, patient_id: this.opt.patientId(), need: this.choice.need!, place: this.choice.place });
      this.stopScan();
      this.waitForDelivery();
    } else if (withEyes) this.light(0);
    else this.render();
  }

  private waitForDelivery(): void {
    this.render();
    if (this.isOpen && this.opt.delivery(this.sentId) === "waiting") this.timer = window.setTimeout(() => this.waitForDelivery(), 400);
  }

  private render(): void {
    const language = this.opt.language();
    const text = BOARD_TEXT[language];
    const label = LABEL[language];
    const { step, choices, need, place } = this.choice;
    const delivery = this.sentId ? this.opt.delivery(this.sentId) : null;
    $("board").lang = language;
    $("board-title").textContent = delivery ? { waiting: text.sending, delivered: text.sent, rejected: text.failed }[delivery] : text[step];
    $("board-close").textContent = text.close;
    $("board-eyes").textContent = this.scanning ? text.touch : text.blink;
    $("board-eyes").hidden = delivery !== null;
    $("board-hint").textContent = this.scanning ? text.hint : "";
    $("board-picked").textContent = step === "confirm" ? label[need!] + (place ? `: ${label[place]}` : "") : "";
    const map = $("board-body");
    map.toggleAttribute("hidden", step !== "place" && !place);
    const shown = step === "place" ? choices[this.lit] : place;
    for (const part of map.querySelectorAll<SVGElement>("[data-place]")) part.classList.toggle("on", part.dataset.place === shown);
    const list = $("board-choices");
    list.hidden = delivery !== null;
    list.dataset.step = step;
    list.replaceChildren(
      ...choices.map((c, i) => {
        const button = document.createElement("button");
        button.type = "button";
        button.classList.toggle("lit", i === this.lit);
        if (ICON[c]) button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[c]}</svg>`;
        button.append(Object.assign(document.createElement("span"), { textContent: label[c] }));
        button.onclick = () => this.pick(c);
        return button;
      }),
    );
  }
}
