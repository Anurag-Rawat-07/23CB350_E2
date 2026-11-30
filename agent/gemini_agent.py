# =============================================================================
# gemini_agent.py
# =============================================================================
#
# PURPOSE:
#   Makes the single call to the Gemini API. It sends the text, voice note and
#   screenshots together and gets back structured JSON about the fraud.
#
# WHAT TO BUILD:
#   - A Gemini client from the google-genai package:
#       from google import genai
#       from google.genai import types
#       client = genai.Client(api_key=os.getenv("GEMINI_API_KEY"))
#     ⚠️ Do NOT use the old "google-generativeai" package
#        (import google.generativeai). It's deprecated.
#   - The model name from os.getenv("GEMINI_MODEL", "gemini-2.5-flash")
#
#   - PROMPT: a text constant that tells Gemini to
#       1. transcribe the voice note (if one is included)
#       2. pick ONE category code from data.py
#       3. decide the urgency using the URGENCY RULES below
#       4. extract the details. Leave a field empty if it isn't present, and
#          NEVER guess. List the empty fields in missingFields.
#       5. write actions: the first steps in order (e.g. "Call 1930 now")
#       6. write a complaint draft in English (en) and Hindi (hi)
#     It must also say: never ask the user for an OTP, PIN or password.
#
#   - Pydantic models that describe the answer (Gemini fills them in for you):
#       Details:  suspectName, suspectPhone, suspectUpiId, bank, utr,
#                 amount (float), paymentApp, dateTime (all optional)
#       Draft:    en, hi
#       Analysis: transcript, category, urgency, details (Details),
#                 missingFields (list[str]), actions (list[str]), draft (Draft)
#     Keep the field names in camelCase so they match the CASE SHAPE exactly.
#
#   - Function analyze_incident(text, language, audio_path, image_paths,
#                               transcript) -> dict
#       Input:  the typed text, "en"/"hi", one optional audio file path, and
#               0–3 image file paths
#       Output: a dict with the Analysis fields (use analysis.model_dump())
#       Raises: an error if the API call fails or the answer is missing.
#               main.py then uses fallback.py instead.
#
# FIELDS GEMINI RETURNS (part of the full CASE SHAPE; use these exact names):
#   {
#     text, transcript, language,
#     category,                // a code from data.py
#     urgency,                 // "critical" | "high" | "medium" | "low"
#     details: { suspectName, suspectPhone, suspectUpiId, bank, utr, amount, paymentApp, dateTime },
#     missingFields: [],       // e.g. ["utr", "bank"]
#     actions: [],             // first steps in order, e.g. "Call 1930 now"
#     draft: { en, hi },
#     legalSections: [],       // ← added by main.py from data.py, NOT by Gemini
#     helplines: [],           // ← added by main.py from data.py, NOT by Gemini
#     usedFallback,            // ← set by main.py
#     createdAt                // ← set by MongoDB
#   }
#
# URGENCY RULES (put these in the prompt):
#   - critical: money lost in the last 24 hours, or the fraud is still happening
#   - high:     money lost earlier, or an account or identity is compromised
#   - medium:   threats or harassment, with no money lost
#   - low:      suspicious contact only
#
# TALKS TO:
#   - agent/.env → GEMINI_API_KEY, GEMINI_MODEL
#   - data.py    → the category codes and labels, to put in the prompt
#   - server/uploads/ → reads the audio and image files at the paths it's given
#   - main.py    → calls analyze_incident()
#
# STEPS:
#   1. In a scratch script, send a text-only call ("Say hello") with
#      client.models.generate_content(model=..., contents="Say hello"), and
#      print response.text. This checks that your key works.
#   2. Write the PROMPT and send it with the user's text only.
#   3. Add the Pydantic models and ask for JSON with
#        config=types.GenerateContentConfig(
#            response_mime_type="application/json",
#            response_schema=Analysis,
#        )
#      Then response.parsed gives you a ready Analysis object.
#   4. Add the images: read each file's bytes (open(path, "rb").read()) and
#      add types.Part.from_bytes(data=..., mime_type="image/png") to contents.
#      Use the "mimetypes" module to get the right mime type.
#   5. Add the audio the same way. Chrome records audio/webm, so check the
#      Gemini docs to see if that format is supported, and convert it if not.
#   6. Raise a clear error if anything fails, so the fallback can take over.
#
# CONCEPTS TO LEARN:
#   - google-genai: client.models.generate_content(model, contents, config)
#   - Multimodal contents (a prompt string + types.Part.from_bytes for files)
#   - Structured output with a Pydantic response_schema and response.parsed
#   - Reading binary files in Python (open(path, "rb")) and mime types
# =============================================================================

import os
import mimetypes
import shutil
import subprocess
import tempfile
from typing import Optional

from pydantic import BaseModel
from google import genai
from google.genai import types

from data import CATEGORIES


# ---------------------------------------------------------------------------
# Gemini client and model (created lazily so import doesn't fail without a key)
# ---------------------------------------------------------------------------
_client = None
MODEL = os.getenv("GEMINI_MODEL", "gemini-2.5-flash")


def _get_client():             #helper function
    global _client
    if _client is None:
        api_key = os.getenv("GEMINI_API_KEY")
        if not api_key:
            raise ValueError("GEMINI_API_KEY is not set in agent/.env")
        # Structured JSON output (response_schema) is only on the v1beta API.
        # With the plain v1 API Gemini answers "JSON mode is not enabled".
        _client = genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(api_version="v1beta"),
        )
    return _client


# ---------------------------------------------------------------------------
# Pydantic models for structured output
# ---------------------------------------------------------------------------

class Details(BaseModel):
    suspectName: Optional[str] = None
    suspectPhone: Optional[str] = None
    suspectUpiId: Optional[str] = None
    bank: Optional[str] = None
    utr: Optional[str] = None
    amount: Optional[float] = None
    paymentApp: Optional[str] = None
    dateTime: Optional[str] = None


class Draft(BaseModel):
    # Only English is generated up front. Hindi and Kannada are translated on
    # demand (main.py → POST /translate) when the user opens that tab.
    en: str


class Analysis(BaseModel):
    transcript: str
    category: str
    urgency: str
    details: Details
    missingFields: list[str]
    actions: list[str]
    draft: Draft


# ---------------------------------------------------------------------------
# Prompt
# ---------------------------------------------------------------------------
CATEGORY_LIST = "\n".join(
    f"  {c['code']:8s} — {c['label']}" for c in CATEGORIES
)

PROMPT = f"""\
You are a cyber-fraud triage assistant for Indian citizens.

Analyse the user's fraud report (text, optional voice note, optional screenshots).

TASKS:
1. **Transcribe** the voice note if one is included as audio. If a
   "[Voice note transcript]" is already given, copy it into transcript as is.
   If there is no voice note, set transcript to an empty string.
2. **Category** — pick exactly ONE code from this list:
{CATEGORY_LIST}
3. **Urgency** — choose one (write it in lowercase exactly as shown):
   - critical: money lost in the last 24 hours OR the fraud is still happening
   - high:     money lost earlier, OR an account/identity is compromised
   - medium:   threats or harassment with no money lost
   - low:      suspicious contact only
4. **Details** — extract every fact you can find. Leave a field as null/empty
   if it is NOT present, and NEVER guess. List all empty fields in missingFields,
   using these exact field names:
   suspectName, suspectPhone, suspectUpiId, bank, utr, amount, paymentApp, dateTime.
   amount is a plain number in rupees (e.g. 125000), without commas or currency signs.
5. **Actions** — write the first steps the victim should take, in order.
   Example: "Call 1930 (National Cyber Crime Helpline) now".
6. **Draft** — write a formal complaint letter in English (en) only,
   addressed to the Cyber Crime Cell, using only the facts above. Use placeholders
   like [Your name] for anything unknown. Use line breaks between paragraphs.

The [Language: ..] tag says which language the user typed or spoke in
("en" = English, "hi" = Hindi, "kn" = Kannada). Write actions and the draft in
English, whatever the input language. The transcript stays
in the language that was spoken.

SAFETY RULE: Never ask the user for an OTP, PIN, or password.

Respond ONLY with valid JSON matching the schema provided.
"""


# ---------------------------------------------------------------------------
# Audio helpers
# ---------------------------------------------------------------------------
# Python's mimetypes says ".webm" is "video/webm", so set audio types by hand.
AUDIO_MIME_BY_EXT = {
    ".webm": "audio/webm",
    ".ogg": "audio/ogg",
    ".oga": "audio/ogg",
    ".m4a": "audio/mp4",
    ".mp4": "audio/mp4",
    ".mp3": "audio/mp3",
    ".wav": "audio/wav",
    ".aac": "audio/aac",
    ".flac": "audio/flac",
    ".aiff": "audio/aiff",
}


def _webm_to_ogg(path: str) -> bytes | None:
    """Chrome records Opus audio in a WebM box, which Gemini does not list as
    supported. Re-box it as OGG (no re-encoding) with ffmpeg, if installed."""
    if not shutil.which("ffmpeg"):
        return None
    with tempfile.NamedTemporaryFile(suffix=".ogg", delete=False) as tmp:
        out_path = tmp.name
    try:
        subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-i", path, "-vn", "-c:a", "copy", out_path],
            check=True,
            timeout=60,
        )
        with open(out_path, "rb") as f:
            return f.read()
    except Exception as e:
        print(f"ffmpeg webm→ogg conversion failed, sending webm as is: {e}")
        return None
    finally:
        if os.path.exists(out_path):
            os.remove(out_path)


def _read_audio(path: str) -> tuple[bytes, str]:
    """Return (bytes, mime_type) for the voice note, converting webm if possible."""
    ext = os.path.splitext(path)[1].lower()
    if ext == ".webm":
        converted = _webm_to_ogg(path)
        if converted:
            return converted, "audio/ogg"
    mime_type = AUDIO_MIME_BY_EXT.get(ext) or mimetypes.guess_type(path)[0] or "audio/webm"
    with open(path, "rb") as f:
        return f.read(), mime_type


# ---------------------------------------------------------------------------
# Main function
# ---------------------------------------------------------------------------

def analyze_incident(
    text: str,
    language: str = "en",
    audio_path: str | None = None,
    image_paths: list[str] | None = None,
    transcript: str | None = None,
) -> dict:
    """
    Send the report to Gemini and return the structured Analysis as a dict.
    Raises on any API or parsing error so the caller can fall back.

    transcript: the voice note already transcribed by Sarvam AI (sarvam.py).
    When it is given, main.py does not send the audio itself.
    """
    image_paths = image_paths or []

    # Build the multimodal contents list
    contents: list = []

    # Add user text
    user_text = f"[Language: {language}]\n\n{text}" if text else f"[Language: {language}]"
    if transcript:
        user_text += f"\n\n[Voice note transcript]\n{transcript}"
    contents.append(user_text)

    # Add audio file if provided
    if audio_path and os.path.isfile(audio_path):
        audio_bytes, mime_type = _read_audio(audio_path)
        contents.append(types.Part.from_bytes(data=audio_bytes, mime_type=mime_type))

    # Add image files
    for img_path in image_paths:
        if img_path and os.path.isfile(img_path):
            with open(img_path, "rb") as f:
                img_bytes = f.read()
            mime_type = mimetypes.guess_type(img_path)[0] or "image/png"
            contents.append(types.Part.from_bytes(data=img_bytes, mime_type=mime_type))

    # Add the system prompt
    contents.append(PROMPT)

    # Call Gemini with structured output
    response = _get_client().models.generate_content(
        model=MODEL,
        contents=contents,
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            response_schema=Analysis,
        ),
    )

    # Parse the structured response
    analysis = response.parsed
    if analysis is None:
        raise ValueError("Gemini returned an empty or unparseable response.")

    return analysis.model_dump()


# ---------------------------------------------------------------------------
# Translation (backup when Sarvam translate is not available)
# ---------------------------------------------------------------------------
LANGUAGE_NAMES = {"hi": "Hindi", "kn": "Kannada"}


def translate_text(text: str, target: str) -> str:
    """Translate an English complaint letter into Hindi or Kannada with Gemini.
    Raises on any error."""
    name = LANGUAGE_NAMES.get(target)
    if not name:
        raise ValueError(f"Unsupported language: {target}")
    prompt = (
        f"Translate this formal complaint letter from English into {name}. "
        "Keep the exact same line breaks and paragraphs. Keep UPI IDs, UTR numbers, "
        "phone numbers, amounts, URLs and [placeholders] exactly as they are. "
        "Reply with the translated letter only.\n\n" + text
    )
    response = _get_client().models.generate_content(model=MODEL, contents=prompt)
    translated = (response.text or "").strip()
    if not translated:
        raise ValueError("Gemini returned an empty translation.")
    return translated
