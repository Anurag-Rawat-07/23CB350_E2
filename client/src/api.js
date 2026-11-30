/*
 * =============================================================================
 * api.js
 * =============================================================================
 *
 * PURPOSE:
 *   Holds the ONLY two fetch calls in the client. Pages call these functions
 *   and never call fetch() directly.
 *
 * WHAT TO BUILD (two exported async functions):
 *
 *   submitReport(formData)
 *     Input:  a FormData object built by ReportPage, with these fields:
 *             text, language ("en", "hi" or "kn"), audio (optional, one file),
 *             images (0 to 3 files)
 *     Does:   POST /api/cases with the FormData as the body.
 *             Do NOT set a Content-Type header. The browser adds the
 *             multipart boundary itself.
 *     Output: the saved case object (see "Case shape" in CasePage.jsx),
 *             including its _id
 *
 *   getCase(id)
 *     Input:  the case id (a string from the URL)
 *     Does:   GET /api/cases/<id>
 *     Output: the case object
 *
 *   textToSpeech(text, language)   (added for Sarvam AI read-aloud)
 *     Does:   POST /api/tts with JSON { text, language: "en" | "hi" | "kn" }
 *     Output: a Blob of MP3 audio, for the "Listen" buttons on CasePage
 *
 *   For all: if response.ok is false, throw an Error that has the server's
 *   message, so the page can show it.
 *
 * TALKS TO:
 *   - server/server.js, through the Vite proxy ("/api" → localhost:5000)
 *   - ReportPage.jsx (uses submitReport) and CasePage.jsx (uses getCase)
 *   - The field names MUST match the multer setup in server.js:
 *     "audio" and "images".
 *
 * STEPS:
 *   1. Write getCase first, because it's simpler. Test it once the server
 *      has a case.
 *   2. Write submitReport.
 *   3. Optional: a small shared helper that checks response.ok and returns
 *      response.json(), so both functions can reuse it.
 *
 * CONCEPTS TO LEARN:
 *   - fetch() with async/await
 *   - response.ok, response.json()
 *   - FormData
 *   - throw new Error(...) and try/catch in the caller
 *
 * SECURITY: The Gemini API key is never used here or anywhere in client/.
 */

async function handleResponse(response) {
  let body = null;
  try {
    body = await response.json();
  } catch {
    // Not JSON (e.g. a proxy error page). Handled below.
  }
  if (!response.ok) {
    const message =
      body?.error ||
      (response.status === 502 || response.status === 504
        ? "The server is not reachable. Is it running?"
        : `Request failed (${response.status}).`);
    throw new Error(message);
  }
  return body;
}

async function request(url, options) {
  let response;
  try {
    response = await fetch(url, options);
  } catch {
    throw new Error("Could not reach the server. Check your connection and try again.");
  }
  return handleResponse(response);
}

export async function submitReport(formData) {
  // No Content-Type header: the browser adds the multipart boundary itself.
  return request("/api/cases", { method: "POST", body: formData });
}

export async function getCase(id) {
  return request(`/api/cases/${encodeURIComponent(id)}`);
}

// Read text aloud: the server returns MP3 audio (Sarvam AI text-to-speech).
// Returns a Blob that can be played with an <audio> element.
export async function textToSpeech(text, language) {
  let response;
  try {
    response = await fetch("/api/tts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, language }),
    });
  } catch {
    throw new Error("Could not reach the server. Check your connection and try again.");
  }
  if (!response.ok) await handleResponse(response); // throws with the server's message
  return response.blob();
}

// The address a phone should open (for the QR code in PhoneLink.jsx).
// Returns { url } or { lanHosts: [...] } or {}.
export async function getShareUrl() {
  return request("/api/share-url");
}

// The complaint in Hindi ("hi") or Kannada ("kn"). The server translates the
// English draft the first time and saves it. Returns { lang, text }.
export async function getDraft(id, lang) {
  return request(`/api/cases/${encodeURIComponent(id)}/draft/${encodeURIComponent(lang)}`, { method: "POST" });
}
