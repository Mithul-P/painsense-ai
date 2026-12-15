// Words shown on the bedside screen. The patient reads the question and the reply, so those are
// in the patient's language. Everything else is for the caregiver, in English.

import type { Answer, Language, ReasonCode } from "./types";

export const LANGUAGE_NAME: Record<Language, string> = { en: "English", ta: "Tamil", hi: "Hindi" };

/** The question to the patient: exact texts from shared/CONTRACT.md. */
export const PROMPT_TEXT: Record<Language, string> = {
  en: "Are you in pain? Blink twice for yes. Close your eyes for two seconds for no.",
  ta: "உங்களுக்கு வலிக்கிறதா? ஆம் என்றால் இரண்டு முறை கண் சிமிட்டுங்கள். இல்லை என்றால் இரண்டு விநாடிகள் கண்களை மூடி வைத்திருங்கள்.",
  hi: "क्या आपको दर्द हो रहा है? हाँ के लिए दो बार पलकें झपकाइए। ना के लिए दो सेकंड तक आँखें बंद रखिए।",
};

/** What the patient sees once the question is over. The nurse has already been called by then. */
export const REPLY_TEXT: Record<Language, Record<Answer, string>> = {
  en: { yes: "Thank you. Help is coming.", no: "Thank you. A nurse has been called to check on you.", no_response: "A nurse has been called to check on you." },
  ta: { yes: "நன்றி. உதவி வருகிறது.", no: "நன்றி. உங்களைப் பார்க்க செவிலியர் அழைக்கப்பட்டுள்ளார்.", no_response: "உங்களைப் பார்க்க செவிலியர் அழைக்கப்பட்டுள்ளார்." },
  hi: { yes: "धन्यवाद। मदद आ रही है।", no: "धन्यवाद। आपको देखने के लिए नर्स को बुलाया गया है।", no_response: "आपको देखने के लिए नर्स को बुलाया गया है।" },
};

/** The two buttons that answer for the patient while somebody tries the alert. */
export const ANSWER_LABEL: Record<Language, { yes: string; no: string }> = {
  en: { yes: "Yes", no: "No" },
  ta: { yes: "ஆம்", no: "இல்லை" },
  hi: { yes: "हाँ", no: "ना" },
};

/** Shown under the question. Slow blinks are easier to tell from ordinary ones. */
export const BLINK_HINT: Record<Language, string> = {
  en: "Blink slowly, two times",
  ta: "மெதுவாக இரண்டு முறை கண் சிமிட்டுங்கள்",
  hi: "धीरे-धीरे दो बार पलकें झपकाइए",
};

/** Shown and said when the camera saw a raised hand. */
export const HAND_TEXT: Record<Language, string> = {
  en: "I saw your hand. A nurse is being called.",
  ta: "உங்கள் கையைப் பார்த்தேன். செவிலியர் அழைக்கப்படுகிறார்.",
  hi: "आपका हाथ दिख गया। नर्स को बुलाया जा रहा है।",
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
