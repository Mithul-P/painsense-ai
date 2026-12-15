"""Every fixed phrase the backend says, in English, Tamil and Hindi.

Used by:
- the fallback explanation (when Gemini has no key, is slow or fails)
- the bedside question "Are you in pain?" and how to answer (text from CONTRACT.md)

All five facial reason codes are spoken as one word, "grimacing", because a
caregiver needs "the face shows pain", not a list of muscles.
"""

PROMPT_TEXT: dict[str, str] = {
    "en": "Are you in pain? Blink twice for yes. Close your eyes for two seconds for no.",
    "ta": "உங்களுக்கு வலிக்கிறதா? ஆம் என்றால் இரண்டு முறை கண் சிமிட்டுங்கள். இல்லை என்றால் இரண்டு விநாடிகள் கண்களை மூடி வைத்திருங்கள்.",
    "hi": "क्या आपको दर्द हो रहा है? हाँ के लिए दो बार पलकें झपकाइए। ना के लिए दो सेकंड तक आँखें बंद रखिए।",
}

# One label per spoken cue. "face" covers every facial reason code.
CUE_LABELS: dict[str, dict[str, str]] = {
    "en": {
        "face": "grimacing",
        "restlessness": "restlessness",
        "guarding": "guarding one body area",
        "rocking": "rocking",
        "groaning": "groaning",
        "crying": "crying",
        "screaming": "screaming",
        "heavy_breathing": "heavy breathing",
    },
    "ta": {
        "face": "முகம் சுளித்தல்",
        "restlessness": "அமைதியின்மை",
        "guarding": "உடலின் ஒரு பகுதியைக் கையால் பிடித்தல்",
        "rocking": "முன்னும் பின்னும் ஆடுதல்",
        "groaning": "முனகல்",
        "crying": "அழுகை",
        "screaming": "அலறல்",
        "heavy_breathing": "மூச்சுத் திணறல்",
    },
    "hi": {
        "face": "चेहरा सिकोड़ना",
        "restlessness": "बेचैनी",
        "guarding": "शरीर के एक हिस्से को हाथ से पकड़ना",
        "rocking": "आगे-पीछे हिलना",
        "groaning": "कराहना",
        "crying": "रोना",
        "screaming": "चीखना",
        "heavy_breathing": "तेज़ साँस लेना",
    },
}

# Said when the event carries no reason codes (the score alone was high).
NO_CUES: dict[str, str] = {
    "en": "a high pain score",
    "ta": "அதிக வலி மதிப்பெண்",
    "hi": "उच्च दर्द स्कोर",
}

AND: dict[str, str] = {"en": "and", "ta": "மற்றும்", "hi": "और"}

CONFIRMATION: dict[str, dict[str, str]] = {
    "en": {
        "pending": "",  # still being asked; the answer is added when it arrives
        "yes": "Patient confirmed by blinking.",
        "no": "Patient answered no.",
        "no_response": "No blink response.",
    },
    "ta": {
        "pending": "",
        "yes": "நோயாளி கண் சிமிட்டி உறுதிப்படுத்தினார்.",
        "no": "நோயாளி இல்லை என்று பதிலளித்தார்.",
        "no_response": "கண் சிமிட்டல் பதில் இல்லை.",
    },
    "hi": {
        "pending": "",
        "yes": "मरीज़ ने पलकें झपकाकर पुष्टि की।",
        "no": "मरीज़ ने ना में जवाब दिया।",
        "no_response": "पलक झपकाकर कोई जवाब नहीं मिला।",
    },
}

# {cues}, {duration} and {confirmation} are filled in by explain.template_explanation.
SENTENCE: dict[str, str] = {
    "en": "Possible pain: {cues} for {duration} seconds. {confirmation}",
    "ta": "சாத்தியமான வலி: {duration} விநாடிகள் {cues}. {confirmation}",
    "hi": "संभावित दर्द: {duration} सेकंड से {cues}। {confirmation}",
}


# The help board: what a patient can ask for, and where it hurts. The idea and most of the words
# come from Maheendran's branch. The phone shows the same choices (bedside/src/helpBoard.ts).
NEED: dict[str, dict[str, str]] = {
    "en": {"water": "water", "position": "help to change position", "pain": "help with pain", "temperature": "help because it is too hot or too cold", "toilet": "help to use the toilet", "nurse": "a nurse"},
    "ta": {"water": "தண்ணீர்", "position": "உடல் நிலையை மாற்ற உதவி", "pain": "வலிக்கு உதவி", "temperature": "அதிக வெப்பம் அல்லது குளிர்", "toilet": "கழிப்பறை உதவி", "nurse": "செவிலியர்"},
    "hi": {"water": "पानी", "position": "शरीर की स्थिति बदलने में मदद", "pain": "दर्द में मदद", "temperature": "बहुत गर्मी या ठंड", "toilet": "शौचालय के लिए मदद", "nurse": "नर्स"},
}
PLACE: dict[str, dict[str, str]] = {
    "en": {"head": "head", "chest": "chest", "belly": "belly", "arms": "arms", "legs": "legs", "back": "back", "unsure": "not sure"},
    "ta": {"head": "தலை", "chest": "மார்பு", "belly": "வயிறு", "arms": "கைகள்", "legs": "கால்கள்", "back": "முதுகு", "unsure": "தெரியவில்லை"},
    "hi": {"head": "सिर", "chest": "छाती", "belly": "पेट", "arms": "बाँहें", "legs": "पैर", "back": "पीठ", "unsure": "पता नहीं"},
}
ASKS: dict[str, str] = {"en": "The patient asks for {need}.", "ta": "நோயாளி கேட்கிறார்: {need}.", "hi": "मरीज़ ने माँगा है: {need}।"}
HURTS: dict[str, str] = {"en": " Where it hurts: {place}.", "ta": " வலிக்கும் இடம்: {place}.", "hi": " दर्द की जगह: {place}।"}


HAND: dict[str, str] = {"en": "The patient raised a hand for help.", "ta": "நோயாளி உதவிக்காக கையை உயர்த்தினார்.", "hi": "मरीज़ ने मदद के लिए हाथ उठाया।"}


def care_request(need: str, place: str | None, language: str) -> str:
    if need == "hand":
        return HAND[language]
    text = ASKS[language].format(need=NEED[language][need])
    return text + (HURTS[language].format(place=PLACE[language][place]) if place else "")


# What the nurse found, as told to Gemini for the handover note.
OUTCOME: dict[str, str] = {"real_pain": "real pain", "false_alarm": "a false alarm"}

# Spoken to the patient by the bedside phone when a caregiver acknowledges the
# alert (help_coming). {name} is the caregiver's name as they typed it.
HELP_COMING: dict[str, str] = {
    "en": "Help is coming. {name} is on the way.",
    "ta": "உதவி வருகிறது. {name} வந்துகொண்டிருக்கிறார்.",
    "hi": "मदद आ रही है। {name} आ रहे हैं।",
}

# Fallback shift-handover summary (when Gemini is off or fails).
HANDOVER: dict[str, str] = {
    "en": "{name}: {alerts} pain alerts in the last {hours} hours, {confirmed} confirmed by blinking, {open} still open. Median response time: {response}.",
    "ta": "{name}: கடந்த {hours} மணி நேரத்தில் {alerts} வலி எச்சரிக்கைகள், {confirmed} கண் சிமிட்டி உறுதிப்படுத்தப்பட்டன, {open} இன்னும் கவனிக்கப்படவில்லை. சராசரி பதில் நேரம்: {response}.",
    "hi": "{name}: पिछले {hours} घंटों में {alerts} दर्द अलर्ट, {confirmed} की पलक झपकाकर पुष्टि, {open} अभी खुले हैं। औसत प्रतिक्रिया समय: {response}।",
}

SECONDS: dict[str, str] = {"en": "{n} seconds", "ta": "{n} விநாடிகள்", "hi": "{n} सेकंड"}
NO_RESPONSE_YET: dict[str, str] = {"en": "none yet", "ta": "இன்னும் இல்லை", "hi": "अभी नहीं"}
