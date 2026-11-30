# =============================================================================
# main.py   (the agent's entry point)
# =============================================================================
#
# PURPOSE:
#   A small FastAPI web service that does ALL the AI work. server.js sends it
#   one report, and it sends back the full analysis (Gemini, or the fallback
#   if Gemini fails).
#
# WHAT TO BUILD:
#   - Call load_dotenv() at the top, so agent/.env is read before anything else.
#   - app = FastAPI()
#   - A Pydantic model AnalyzeRequest with these fields:
#       text: str = ""
#       language: str = "en"            ("en" or "hi")
#       audio_path: str | None = None   (absolute path of the saved voice note)
#       image_paths: list[str] = []     (absolute paths of 0–3 screenshots)
#     server.js saves the files in server/uploads/ and sends only their PATHS.
#     The agent reads the files from disk. This works because both run on the
#     same computer, which is fine for a demo.
#
#   Route: GET /health
#     Output: {"status": "ok"}
#
#   Route: POST /translate   (Hindi / Kannada draft, on demand)
#     Input:  JSON {text: English draft, target: "hi" | "kn"}
#     Output: {text, engine}. Sarvam AI translate, Gemini as a backup.
#
#   Route: POST /tts   (read-aloud for the result page)
#     Input:  JSON {text, language: "en" | "hi"}
#     Output: MP3 audio from Sarvam AI text-to-speech (sarvam.py)
#
#   Route: POST /analyze
#     Input:  JSON matching AnalyzeRequest
#     Flow:
#       0. If there is a voice note, transcribe it with Sarvam AI
#          speech-to-text (sarvam.py). If that fails, Gemini gets the audio.
#       1. Try analyze_incident(...) from gemini_agent.py.
#       2. If it raises ANY error: print the error, call triage(text) from
#          fallback.py, and set used_fallback = True.
#       3. Add legal_sections and helplines from data.py that match the
#          result's category.
#       4. Return one JSON object with the CASE SHAPE fields (camelCase names,
#          so server.js can save it as-is):
#            transcript, category, urgency, details, missingFields, actions,
#            draft, legalSections, helplines, usedFallback
#          (text, language and createdAt are added by server.js and MongoDB.)
#
# TALKS TO:
#   - server/server.js → calls POST /analyze at AGENT_URL (http://localhost:8000)
#   - gemini_agent.py  → analyze_incident()
#   - fallback.py      → triage()
#   - sarvam.py        → transcribe() (speech-to-text), synthesize() (text-to-speech)
#   - data.py          → get_legal_sections(), get_helplines()
#   - agent/.env       → loaded here with load_dotenv()
#
# STEPS:
#   1. Build GET /health. Run `uvicorn main:app --reload --port 8000` and open
#      http://localhost:8000/health.
#   2. Open http://localhost:8000/docs. FastAPI makes a free test page where
#      you can try every route.
#   3. Write AnalyzeRequest and a POST /analyze that only returns fake data.
#      The server team can connect to it straight away.
#   4. Connect it to fallback.py (no API key needed).
#   5. Connect it to gemini_agent.py, with fallback.py as the backup on errors.
#   6. Add the data.py lookups.
#
# CONCEPTS TO LEARN:
#   - FastAPI routes (@app.get, @app.post) and the auto docs at /docs
#   - Pydantic models (request bodies with type hints)
#   - try / except in Python
#   - Running a server with uvicorn
# =============================================================================

from dotenv import load_dotenv
load_dotenv()  # read agent/.env before anything else

import os
import re

from fastapi import FastAPI, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel

from gemini_agent import analyze_incident, translate_text
from fallback import triage
import sarvam
from data import ALL_CODES, get_legal_sections, get_helplines

URGENCIES = ["critical", "high", "medium", "low"]
DETAIL_FIELDS = [
    "suspectName", "suspectPhone", "suspectUpiId", "bank",
    "utr", "amount", "paymentApp", "dateTime",
]


# ---------------------------------------------------------------------------
# App
# ---------------------------------------------------------------------------
app = FastAPI()


# ---------------------------------------------------------------------------
# Request model
# ---------------------------------------------------------------------------
class AnalyzeRequest(BaseModel):
    text: str = ""
    language: str = "en"
    audio_path: str | None = None
    image_paths: list[str] = []


class TTSRequest(BaseModel):
    text: str
    language: str = "en"            # "en", "hi" or "kn"


class TranslateRequest(BaseModel):
    text: str                       # the English complaint draft
    target: str                     # "hi" or "kn"


# ---------------------------------------------------------------------------
# Routes
# ---------------------------------------------------------------------------

@app.get("/health")
def health():
    return {"status": "ok"}


def _normalize(result: dict) -> dict:
    """Make sure the result always matches the CASE SHAPE that server.js saves
    (valid category code, lowercase urgency, all detail keys present)."""
    category = str(result.get("category") or "OTHER").strip().upper()
    result["category"] = category if category in ALL_CODES else "OTHER"

    urgency = str(result.get("urgency") or "").strip().lower()
    result["urgency"] = urgency if urgency in URGENCIES else "medium"

    raw = result.get("details") or {}
    details = {}
    for key in DETAIL_FIELDS:
        value = raw.get(key)
        if isinstance(value, str):
            value = value.strip() or None
        details[key] = value
    result["details"] = details
    result["missingFields"] = [k for k in DETAIL_FIELDS if details[k] is None]

    result["transcript"] = result.get("transcript") or ""
    result["actions"] = [a for a in (result.get("actions") or []) if a] or [
        "Call 1930 (National Cyber Crime Helpline) now",
        "Report at https://cybercrime.gov.in",
    ]
    draft = result.get("draft") or {}
    # English is always generated. Hindi/Kannada are filled in later by
    # POST /translate (unless the offline backup already wrote them).
    result["draft"] = {lang: draft.get(lang) or "" for lang in ("en", "hi", "kn")}
    return result


@app.post("/analyze")
def analyze(req: AnalyzeRequest):
    used_fallback = False

    # 0. Transcribe the voice note with Sarvam AI (speech-to-text).
    #    If Sarvam is not set up or fails, Gemini gets the raw audio instead.
    transcript = ""
    audio_for_gemini = req.audio_path
    if req.audio_path and sarvam.is_configured():
        try:
            transcript = sarvam.transcribe(req.audio_path, req.language)
            audio_for_gemini = None
            print(f"Sarvam transcript ({len(transcript)} chars)")
        except Exception as e:
            print(f"Sarvam speech-to-text failed, Gemini will get the audio: {e}")

    # 1. Try Gemini
    try:
        result = analyze_incident(
            text=req.text,
            language=req.language,
            audio_path=audio_for_gemini,
            image_paths=req.image_paths,
            transcript=transcript or None,
        )
    except Exception as e:
        # 2. If Gemini fails, use the fallback (on the typed text + transcript)
        print(f"Gemini failed, using fallback: {e}")
        combined = "\n".join(part for part in (req.text, transcript) if part)
        result = triage(combined)
        used_fallback = True

    # Sarvam's transcript is the one we trust for the voice note.
    if transcript:
        result["transcript"] = transcript

    result = _normalize(result)

    # 3. Add legal sections and helplines from data.py
    category = result["category"]
    result["legalSections"] = get_legal_sections(category)
    result["helplines"] = get_helplines(category)
    result["usedFallback"] = used_fallback

    # 4. Return the full CASE SHAPE
    return result


@app.post("/tts")
def tts(req: TTSRequest):
    """Read text aloud with Sarvam AI (text-to-speech). Returns MP3 audio."""
    if not sarvam.is_configured():
        raise HTTPException(status_code=503, detail="Read-aloud is not set up (SARVAM_API_KEY is missing).")
    if not req.text.strip():
        raise HTTPException(status_code=400, detail="No text to read aloud.")
    if len(req.text) > 6000:
        raise HTTPException(status_code=400, detail="The text is too long to read aloud.")
    try:
        audio = sarvam.synthesize(req.text, req.language)
    except Exception as e:
        print(f"Sarvam text-to-speech failed: {e}")
        raise HTTPException(status_code=502, detail="Read-aloud failed. Please try again.")
    return Response(content=audio, media_type="audio/mpeg")


_PROTECTED = re.compile(r"https?://\S+|[\w.\-]+@[\w.\-]+|\b\d{8,}\b")


def _protected_tokens(text: str) -> list[str]:
    """Things a translation must not change: links, UPI IDs / emails, and long
    numbers (UTR, phone, account). Amounts like 25,000 are left out on purpose,
    because translators may write them as 25000."""
    tokens = {m.group(0).rstrip(".,;:)") for m in _PROTECTED.finditer(text or "")}
    return sorted(t for t in tokens if t)


@app.post("/translate")
def translate(req: TranslateRequest):
    """Translate the English complaint draft into Hindi or Kannada.
    Sarvam AI first (built for Indian languages), then Gemini as a backup."""
    if req.target not in ("hi", "kn"):
        raise HTTPException(status_code=400, detail="Language must be hi or kn.")
    if not req.text.strip():
        raise HTTPException(status_code=400, detail="No text to translate.")
    if len(req.text) > 10000:
        raise HTTPException(status_code=400, detail="The text is too long to translate.")

    # UPI IDs, UTRs, phone numbers and links must come out exactly as they went
    # in: a complaint with a broken UPI ID is useless to the police.
    keep = _protected_tokens(req.text)
    candidates = []  # (missing tokens, engine, text)

    if sarvam.is_configured():
        try:
            text = sarvam.translate(req.text, req.target)
            missing = [t for t in keep if t not in text]
            if not missing:
                return {"text": text, "engine": "sarvam"}
            print(f"Sarvam translate changed {missing}, trying Gemini")
            candidates.append((len(missing), "sarvam", text))
        except Exception as e:
            print(f"Sarvam translate failed, trying Gemini: {e}")
    try:
        text = translate_text(req.text, req.target)
        missing = [t for t in keep if t not in text]
        if not missing:
            return {"text": text, "engine": "gemini"}
        print(f"Gemini translate changed {missing}")
        candidates.append((len(missing), "gemini", text))
    except Exception as e:
        print(f"Gemini translate failed: {e}")

    if candidates:
        _, engine, text = min(candidates, key=lambda c: c[0])
        return {"text": text, "engine": engine}
    raise HTTPException(status_code=502, detail="Could not translate the complaint. Please try again.")


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host="0.0.0.0", port=int(os.getenv("AGENT_PORT", "8000")))
