# =============================================================================
# sarvam.py
# =============================================================================
#
# PURPOSE:
#   Speech features from Sarvam AI (https://docs.sarvam.ai), which is built for
#   Indian languages:
#     - transcribe(): speech-to-text for the victim's voice note (Saaras model)
#     - synthesize(): text-to-speech, so the result page can read the first
#       actions and the complaint draft aloud (Bulbul model)
#     - translate(): the English complaint draft → Hindi / Kannada
#
# TALKS TO:
#   - agent/.env → SARVAM_API_KEY (and optional SARVAM_STT_MODEL,
#                  SARVAM_TTS_MODEL, SARVAM_TTS_SPEAKER)
#   - main.py    → calls transcribe() in /analyze, synthesize() in /tts and
#                  translate() in /translate
#   - ffmpeg     → splits voice notes longer than 30 s (the REST API limit)
#
# NOTES:
#   - Auth is the "api-subscription-key" header (not a Bearer token).
#   - STT REST accepts webm/ogg/mp3/wav/m4a/..., max 30 s per request.
#   - TTS accepts max 2,500 characters per request, so long text is split into
#     chunks. We ask for MP3, because MP3 pieces can simply be joined together.
# =============================================================================

import base64
import os
import re
import shutil
import subprocess
import tempfile
from concurrent.futures import ThreadPoolExecutor

import httpx

API_BASE = "https://api.sarvam.ai"
STT_MAX_SECONDS = 30
STT_CHUNK_SECONDS = 28   # a little under the limit, to be safe
TTS_MAX_CHARS = 2500
TTS_CHUNK_CHARS = 1500   # keeps each request well under the limit
TIMEOUT = httpx.Timeout(60.0, connect=10.0)

# Our app uses "en" / "hi"; Sarvam uses BCP-47 codes.
LANGUAGE_CODES = {"en": "en-IN", "hi": "hi-IN", "kn": "kn-IN"}


class SarvamError(RuntimeError):
    pass


def _api_key() -> str:
    key = os.getenv("SARVAM_API_KEY")
    if not key:
        raise SarvamError("SARVAM_API_KEY is not set in agent/.env")
    return key


def is_configured() -> bool:
    return bool(os.getenv("SARVAM_API_KEY"))


def _raise_for_status(response: httpx.Response, what: str) -> None:
    if response.is_success:
        return
    try:
        message = response.json().get("error", {}).get("message") or response.text
    except ValueError:
        message = response.text
    raise SarvamError(f"Sarvam {what} failed ({response.status_code}): {message[:300]}")


# ---------------------------------------------------------------------------
# Speech-to-text
# ---------------------------------------------------------------------------

def _duration_seconds(path: str) -> float | None:
    """Length of an audio file in seconds, using ffprobe (None if unknown)."""
    if not shutil.which("ffprobe"):
        return None
    try:
        out = subprocess.run(
            ["ffprobe", "-v", "error", "-show_entries", "format=duration",
             "-of", "default=noprint_wrappers=1:nokey=1", path],
            capture_output=True, text=True, check=True, timeout=30,
        ).stdout.strip()
        return float(out)
    except Exception:
        return None


def _split_audio(path: str, workdir: str) -> list[str]:
    """Cut the audio into ~28 s mono 16 kHz WAV pieces (Sarvam's best format)."""
    pattern = os.path.join(workdir, "part-%03d.wav")
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-i", path, "-vn", "-ac", "1", "-ar", "16000",
         "-f", "segment", "-segment_time", str(STT_CHUNK_SECONDS), pattern],
        check=True, timeout=120,
    )
    return sorted(
        os.path.join(workdir, name) for name in os.listdir(workdir) if name.startswith("part-")
    )


def _transcribe_file(client: httpx.Client, path: str, language_code: str) -> dict:
    with open(path, "rb") as f:
        response = client.post(
            f"{API_BASE}/speech-to-text",
            headers={"api-subscription-key": _api_key()},
            files={"file": (os.path.basename(path), f)},
            data={
                "model": os.getenv("SARVAM_STT_MODEL") or "saaras:v4",
                "mode": "transcribe",
                "language_code": language_code,
            },
        )
    _raise_for_status(response, "speech-to-text")
    return response.json()


def transcribe(audio_path: str, language: str = "unknown") -> str:
    """Return the transcript of the voice note. Raises SarvamError on failure.

    language: "en" or "hi" (what the user picked on the form), or anything
    else (e.g. "unknown") to let Sarvam auto-detect the language.
    """
    if not audio_path or not os.path.isfile(audio_path):
        raise SarvamError(f"Audio file not found: {audio_path}")

    language_code = LANGUAGE_CODES.get(language, "unknown")
    duration = _duration_seconds(audio_path)

    with httpx.Client(timeout=TIMEOUT) as client:
        try:
            if duration is not None and duration > STT_MAX_SECONDS and shutil.which("ffmpeg"):
                with tempfile.TemporaryDirectory() as workdir:
                    parts = _split_audio(audio_path, workdir)
                    texts = [_transcribe_file(client, p, language_code).get("transcript", "") for p in parts]
                transcript = " ".join(t.strip() for t in texts if t and t.strip())
            else:
                transcript = (_transcribe_file(client, audio_path, language_code).get("transcript") or "").strip()
        except httpx.HTTPError as e:
            raise SarvamError(f"Could not reach Sarvam speech-to-text: {e}") from e
        except subprocess.SubprocessError as e:
            raise SarvamError(f"Could not split the audio with ffmpeg: {e}") from e

    return transcript


# ---------------------------------------------------------------------------
# Text-to-speech
# ---------------------------------------------------------------------------

def _chunk_text(text: str, limit: int = TTS_CHUNK_CHARS) -> list[str]:
    """Split text into pieces under `limit` characters, at sentence or line ends."""
    pieces = re.split(r"(?<=[.!?।\n])\s+", text.strip())
    chunks: list[str] = []
    current = ""
    for piece in pieces:
        while len(piece) > limit:  # a single very long sentence
            chunks.append(piece[:limit])
            piece = piece[limit:]
        if current and len(current) + 1 + len(piece) > limit:
            chunks.append(current)
            current = piece
        else:
            current = f"{current} {piece}".strip()
    if current:
        chunks.append(current)
    return chunks


def synthesize(text: str, language: str = "en") -> bytes:
    """Return MP3 audio of `text` read aloud. Raises SarvamError on failure."""
    text = (text or "").strip()
    if not text:
        raise SarvamError("No text to read aloud.")

    body_base = {
        "language_code": LANGUAGE_CODES.get(language, "en-IN"),
        "model": os.getenv("SARVAM_TTS_MODEL") or "bulbul:v3",
        "output_audio_codec": "mp3",
        "pace": 0.95,  # a little slower: the listener may be stressed
    }
    speaker = os.getenv("SARVAM_TTS_SPEAKER")
    if speaker:
        body_base["speaker"] = speaker

    audio = bytearray()
    with httpx.Client(timeout=TIMEOUT) as client:
        for chunk in _chunk_text(text):
            try:
                response = client.post(
                    f"{API_BASE}/text-to-speech",
                    headers={"api-subscription-key": _api_key()},
                    json={**body_base, "text": chunk},
                )
            except httpx.HTTPError as e:
                raise SarvamError(f"Could not reach Sarvam text-to-speech: {e}") from e
            _raise_for_status(response, "text-to-speech")
            for item in response.json().get("audios") or []:
                audio.extend(base64.b64decode(item))

    if not audio:
        raise SarvamError("Sarvam returned no audio.")
    return bytes(audio)


# ---------------------------------------------------------------------------
# Translation (English complaint draft → Hindi / Kannada)
# ---------------------------------------------------------------------------
TRANSLATE_MAX_CHARS = 1800  # sarvam-translate:v1 allows 2,000


def _translate_piece(client: httpx.Client, text: str, target_code: str) -> str:
    response = client.post(
        f"{API_BASE}/translate",
        headers={"api-subscription-key": _api_key()},
        json={
            "input": text,
            "source_language_code": "en-IN",
            "target_language_code": target_code,
            "model": os.getenv("SARVAM_TRANSLATE_MODEL") or "sarvam-translate:v1",
            "mode": "formal",
            "numerals_format": "international",  # keep UTR / phone digits as 0-9
        },
    )
    _raise_for_status(response, "translate")
    return (response.json().get("translated_text") or "").strip()


def _restore_layout(original: str, translated: str) -> str:
    """Sarvam keeps line breaks but squeezes blank lines between paragraphs.
    If the number of lines matches, put the translated lines back into the
    original layout (with its blank lines)."""
    orig_lines = original.split("\n")
    filled = [i for i, line in enumerate(orig_lines) if line.strip()]
    out_lines = [line.strip() for line in translated.split("\n") if line.strip()]
    if len(out_lines) != len(filled):
        return translated.strip()
    result = [""] * len(orig_lines)
    for i, line in zip(filled, out_lines):
        result[i] = line
    return "\n".join(result).strip()


def translate(text: str, target: str) -> str:
    """Translate English text into "hi" or "kn". Raises SarvamError on failure.

    The whole letter goes in one request where possible, so pronouns and
    names keep their context across paragraphs. Longer letters are split at
    paragraph breaks.
    """
    if target not in ("hi", "kn"):
        raise SarvamError(f"Unsupported language: {target}")
    target_code = LANGUAGE_CODES[target]

    text = (text or "").strip()
    if not text:
        raise SarvamError("No text to translate.")

    # Group whole paragraphs into requests under the size limit.
    paragraphs = re.split(r"\n\s*\n", text)
    chunks: list[str] = []
    current = ""
    for para in paragraphs:
        pieces = [para] if len(para) <= TRANSLATE_MAX_CHARS else _chunk_text(para, TRANSLATE_MAX_CHARS)
        for piece in pieces:
            if current and len(current) + 2 + len(piece) > TRANSLATE_MAX_CHARS:
                chunks.append(current)
                current = piece
            else:
                current = f"{current}\n\n{piece}" if current else piece
    if current:
        chunks.append(current)

    try:
        with httpx.Client(timeout=TIMEOUT) as client, ThreadPoolExecutor(max_workers=4) as pool:
            results = list(pool.map(lambda chunk: _translate_piece(client, chunk, target_code), chunks))
    except httpx.HTTPError as e:
        raise SarvamError(f"Could not reach Sarvam translate: {e}") from e

    return "\n\n".join(_restore_layout(c, r) for c, r in zip(chunks, results))
