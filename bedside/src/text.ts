// Words shown on the bedside screen. The patient reads the question and the reply, so those are
// in the patient's language. Everything else is for the caregiver, in English.

import type { Answer, Language, ReasonCode } from "./types";

export const LANGUAGE_NAME: Record<Language, string> = { en: "English", ta: "Tamil", hi: "Hindi" };

/** What the patient sees once the question is over. The nurse has already been called by then. */
export const REPLY_TEXT: Record<Language, Record<Answer, string>> = {
  en: { yes: "Thank you. Help is coming.", no: "Thank you.", no_response: "A nurse has been called to check on you." },
  ta: { yes: "நன்றி. உதவி வருகிறது.", no: "நன்றி.", no_response: "உங்களைப் பார்க்க செவிலியர் அழைக்கப்பட்டுள்ளார்." },
  hi: { yes: "धन्यवाद। मदद आ रही है।", no: "धन्यवाद।", no_response: "आपको देखने के लिए नर्स को बुलाया गया है।" },
};

export const REASON_LABEL: Record<ReasonCode, string> = {
  brow_lowering: "Brows pulled down",
  eye_tightening: "Eyes squeezed",
  nose_wrinkle: "Nose wrinkled",
  lip_raise: "Upper lip raised",
  mouth_open_tense: "Mouth open, tense",
  restlessness: "Restless movement",
  guarding: "Guarding a body area",
  rocking: "Rocking",
  groaning: "Groaning",
  crying: "Crying",
  screaming: "Screaming",
  heavy_breathing: "Heavy breathing",
};
