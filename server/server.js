/*
 * =============================================================================
 * server.js
 * =============================================================================
 *
 * PURPOSE:
 *   The backend's entry point. It holds the Express setup, the MongoDB
 *   connection, the multer file uploads and the two API routes. It does NO AI
 *   work. It asks the Python agent (agent/main.py) to analyse each report.
 *
 * WHAT TO BUILD:
 *   Setup:
 *     - Load .env with dotenv (import "dotenv/config" as the FIRST import)
 *     - Create the Express app. Add cors() and express.json().
 *     - Configure multer to save files to server/uploads/ with unique
 *       filenames. Accept two fields:
 *         "audio"  : at most 1 file, audio/* only
 *         "images" : at most 3 files, image/* only
 *       Set a size limit too. Gemini's inline data limit is about 20 MB per
 *       request, so keep the total under that.
 *     - Connect to MongoDB with mongoose.connect(process.env.MONGO_URI), then
 *       call app.listen(process.env.PORT || 5000).
 *
 *   Route: GET /api/health (optional, but useful for testing)
 *     Output: { status: "ok" }
 *
 *   Route 1: POST /api/cases
 *     Input:  a multipart form with text, language ("en"/"hi"/"kn"), audio
 *             (optional), and images (up to 3)
 *     Flow:
 *       1. Check the input. If text, audio and images are all empty → 400
 *          with a message.
 *       2. Send the report to the agent:
 *            fetch(`${process.env.AGENT_URL}/analyze`, POST, JSON body)
 *            body: { text, language, audio_path, image_paths }
 *          Send ABSOLUTE file paths (path.resolve(file.path)) so the agent can
 *          read the files from server/uploads/. Fetch is built into Node 20,
 *          so there's nothing to install.
 *          The agent does Gemini, falls back to its regex triage if Gemini
 *          fails, and adds the legal sections and helplines.
 *       3. If the agent isn't reachable at all → 503 with
 *          "The AI service is not running. Start the agent (see README)."
 *       4. Save { text, language, ...agentResult } with the Case model
 *          (caseModel.js), and return the saved case as JSON (status 201).
 *
 *   Route 3: POST /api/tts   (read-aloud on the case page)
 *     Input:  JSON { text, language: "en" | "hi" | "kn" }
 *     Output: MP3 audio. The agent makes it with Sarvam AI text-to-speech.
 *
 *   Route 5: POST /api/cases/:id/draft/:lang   (lang = "hi" or "kn")
 *     Output: { lang, text }. The complaint in Hindi or Kannada, translated
 *             from the English draft by the agent the first time, then saved.
 *
 *   Route 4: GET /api/share-url   (for the "Open on phone" QR code)
 *     Output: { url } (PUBLIC_URL or the tunnel), { lanHosts }, or {}
 *
 *   Route 2: GET /api/cases/:id
 *     Output: one case as JSON, 404 if not found, or 400 if the id isn't a
 *             valid MongoDB id.
 *
 * TALKS TO:
 *   - .env         → PORT, MONGO_URI, AGENT_URL
 *   - caseModel.js → the Case model, to save and find cases
 *   - agent/main.py (Python, http://localhost:8000) → POST /analyze
 *   - uploads/     → where multer saves the files (the agent reads them too)
 *   - client/src/api.js → sends the requests. Its field names must match
 *     ("audio", "images").
 *
 * STEPS:
 *   1. Get a basic Express server running with GET /api/health. Test it in the
 *      browser at http://localhost:5000/api/health.
 *   2. Add the Mongo connection and log "Connected to MongoDB".
 *   3. Add GET /api/cases/:id. Test it with a case you insert by hand
 *      (MongoDB Compass).
 *   4. Add multer, then POST /api/cases. Save the files and log their paths.
 *   5. Call the agent's POST /analyze. At first, the agent can return fake
 *      data (see agent/main.py, step 3).
 *   6. Handle the "agent not running" error, and add a final error-handling
 *      middleware that returns { error: message } as JSON.
 *
 * CONCEPTS TO LEARN:
 *   - Express routes (app.get, app.post), req and res
 *   - multer (diskStorage, fileFilter, upload.fields)
 *   - Calling another service with fetch (server-to-server) and try/catch
 *   - HTTP status codes (200, 201, 400, 404, 500, 503)
 */

import "dotenv/config";

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import cors from "cors";
import express from "express";
import mongoose from "mongoose";
import multer from "multer";

import Case from "./caseModel.js";

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PORT = process.env.PORT || 5000;
const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/appname";
const AGENT_URL = (process.env.AGENT_URL || "http://localhost:8000").replace(/\/+$/, "");
// The agent reads the uploaded files from disk, so both must see the same folder.
// In Docker this is a shared volume (see docker-compose.yml).
const UPLOAD_DIR = path.resolve(process.env.UPLOAD_DIR || path.join(__dirname, "uploads"));
const AGENT_TIMEOUT_MS = 120_000;
// For the "Open on phone" QR code (client/src/PhoneLink.jsx)
const PUBLIC_URL = (process.env.PUBLIC_URL || "").trim();
const TUNNEL_METRICS_URL = (process.env.TUNNEL_METRICS_URL || "").replace(/\/+$/, "");
const IN_DOCKER = fs.existsSync("/.dockerenv");
// Written by hostinfo.js, which sees the computer's real Wi-Fi address
const HOSTINFO_FILE = process.env.HOSTINFO_FILE || "";

function readHostInfo() {
  if (!HOSTINFO_FILE) return [];
  try {
    const { lanHosts, updatedAt } = JSON.parse(fs.readFileSync(HOSTINFO_FILE, "utf8"));
    if (Date.now() - updatedAt > 30_000) return []; // hostinfo stopped: don't trust old data
    return Array.isArray(lanHosts) ? lanHosts : [];
  } catch {
    return [];
  }
}

const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5 MB per file → max 20 MB for 1 audio + 3 images
const MAX_IMAGES = 3;
const LANGUAGES = ["en", "hi", "kn"]; // English, Hindi, Kannada
const pickLanguage = (value) => (LANGUAGES.includes(value) ? value : "en");

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// ---------------------------------------------------------------------------
// Uploads (multer)
// ---------------------------------------------------------------------------
const EXT_BY_MIME = {
  "audio/webm": ".webm",
  "audio/ogg": ".ogg",
  "audio/mp4": ".m4a",
  "audio/mpeg": ".mp3",
  "audio/wav": ".wav",
  "audio/x-wav": ".wav",
  "audio/aac": ".aac",
  "audio/flac": ".flac",
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/heic": ".heic",
  "image/heif": ".heif",
};

function extensionFor(file) {
  const baseMime = (file.mimetype || "").split(";")[0].trim().toLowerCase();
  const fromName = path.extname(file.originalname || "").toLowerCase();
  // The agent guesses the mime type from the extension, so it must be right.
  return EXT_BY_MIME[baseMime] || fromName || "";
}

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const unique = `${Date.now()}-${crypto.randomBytes(6).toString("hex")}`;
    cb(null, `${file.fieldname}-${unique}${extensionFor(file)}`);
  },
});

function fileFilter(_req, file, cb) {
  if (file.fieldname === "audio" && file.mimetype.startsWith("audio/")) return cb(null, true);
  if (file.fieldname === "images" && file.mimetype.startsWith("image/")) return cb(null, true);
  const err = new Error(
    file.fieldname === "audio"
      ? "The voice note must be an audio file."
      : "Screenshots must be image files."
  );
  err.status = 400;
  cb(err);
}

const upload = multer({
  storage,
  fileFilter,
  limits: { fileSize: MAX_FILE_SIZE, files: 1 + MAX_IMAGES },
}).fields([
  { name: "audio", maxCount: 1 },
  { name: "images", maxCount: MAX_IMAGES },
]);

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------
const app = express();
app.use(cors());
app.use(express.json());

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok" });
});

// Route 1: create and analyse a case
app.post("/api/cases", upload, async (req, res) => {
  const text = (req.body?.text || "").trim();
  const language = pickLanguage(req.body?.language);
  const audioFile = req.files?.audio?.[0] || null;
  const imageFiles = req.files?.images || [];

  if (!text && !audioFile && imageFiles.length === 0) {
    return res.status(400).json({
      error: "Please describe what happened, record a voice note or add a screenshot.",
    });
  }

  const payload = {
    text,
    language,
    audio_path: audioFile ? path.resolve(audioFile.path) : null,
    image_paths: imageFiles.map((f) => path.resolve(f.path)),
  };

  let agentResponse;
  try {
    agentResponse = await fetch(`${AGENT_URL}/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(AGENT_TIMEOUT_MS),
    });
  } catch (err) {
    console.error("Could not reach the agent:", err.message);
    const timedOut = err.name === "TimeoutError";
    return res.status(timedOut ? 504 : 503).json({
      error: timedOut
        ? "The AI service took too long to answer. Please try again."
        : "The AI service is not running. Start the agent (see README).",
    });
  }

  if (!agentResponse.ok) {
    const detail = await agentResponse.text().catch(() => "");
    console.error(`Agent returned ${agentResponse.status}: ${detail}`);
    return res.status(502).json({ error: "The AI service returned an error. Please try again." });
  }

  const agentResult = await agentResponse.json();

  // text and language come from the user; everything else from the agent.
  const saved = await Case.create({ ...agentResult, text, language });
  console.log(`Saved case ${saved._id} (${saved.category}, ${saved.urgency})`);
  res.status(201).json(saved);
});

// Route 2: read one case
app.get("/api/cases/:id", async (req, res) => {
  const { id } = req.params;
  if (!mongoose.isValidObjectId(id)) {
    return res.status(400).json({ error: "That is not a valid case id." });
  }
  const found = await Case.findById(id);
  if (!found) {
    return res.status(404).json({ error: "Case not found." });
  }
  res.json(found);
});

// Route 5: the complaint draft in Hindi or Kannada
// Translated from the English draft the first time, then saved with the case.
app.post("/api/cases/:id/draft/:lang", async (req, res) => {
  const { id, lang } = req.params;
  if (!["hi", "kn"].includes(lang)) {
    return res.status(400).json({ error: "Language must be hi (Hindi) or kn (Kannada)." });
  }
  if (!mongoose.isValidObjectId(id)) {
    return res.status(400).json({ error: "That is not a valid case id." });
  }
  const found = await Case.findById(id);
  if (!found) return res.status(404).json({ error: "Case not found." });

  if (found.draft?.[lang]) return res.json({ lang, text: found.draft[lang] });
  if (!found.draft?.en) return res.status(400).json({ error: "This case has no English draft to translate." });

  let agentResponse;
  try {
    agentResponse = await fetch(`${AGENT_URL}/translate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: found.draft.en, target: lang }),
      signal: AbortSignal.timeout(AGENT_TIMEOUT_MS),
    });
  } catch (err) {
    console.error("Could not reach the agent for translation:", err.message);
    return res.status(503).json({ error: "The AI service is not running. Start the agent (see README)." });
  }
  if (!agentResponse.ok) {
    const body = await agentResponse.json().catch(() => ({}));
    return res.status(502).json({ error: body.detail || "Could not translate the complaint. Please try again." });
  }

  const { text } = await agentResponse.json();
  // Save only this field, so two tabs translating at once can't overwrite each other.
  await Case.updateOne({ _id: id }, { $set: { [`draft.${lang}`]: text } });
  res.json({ lang, text });
});

// Route 3: read text aloud (Sarvam AI text-to-speech, through the agent)
app.post("/api/tts", async (req, res) => {
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : "";
  const language = pickLanguage(req.body?.language);

  if (!text) return res.status(400).json({ error: "No text to read aloud." });
  if (text.length > 6000) return res.status(400).json({ error: "The text is too long to read aloud." });

  let agentResponse;
  try {
    agentResponse = await fetch(`${AGENT_URL}/tts`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, language }),
      signal: AbortSignal.timeout(AGENT_TIMEOUT_MS),
    });
  } catch (err) {
    console.error("Could not reach the agent for TTS:", err.message);
    return res.status(503).json({ error: "The AI service is not running. Start the agent (see README)." });
  }

  if (!agentResponse.ok) {
    // FastAPI errors look like { detail: "..." }
    const body = await agentResponse.json().catch(() => ({}));
    const status = agentResponse.status === 503 || agentResponse.status === 400 ? agentResponse.status : 502;
    return res.status(status).json({ error: body.detail || "Read-aloud failed. Please try again." });
  }

  const audio = Buffer.from(await agentResponse.arrayBuffer());
  res.set("Content-Type", agentResponse.headers.get("content-type") || "audio/mpeg");
  res.set("Cache-Control", "no-store");
  res.send(audio);
});

// Route 4: the address a phone should open (for the QR code)
//   1. PUBLIC_URL from .env, if set
//   2. the Cloudflare quick-tunnel address, if the optional "tunnel" service runs
//   3. this computer's Wi-Fi/LAN address: from hostinfo.js in Docker, or
//      read directly when the server runs outside Docker
let tunnelRetryAt = 0;
app.get("/api/share-url", async (_req, res) => {
  if (PUBLIC_URL) return res.json({ url: PUBLIC_URL, source: "config" });

  if (TUNNEL_METRICS_URL && Date.now() > tunnelRetryAt) {
    try {
      const r = await fetch(`${TUNNEL_METRICS_URL}/quicktunnel`, { signal: AbortSignal.timeout(1500) });
      if (r.ok) {
        const { hostname } = await r.json();
        if (hostname) return res.json({ url: `https://${hostname}`, source: "tunnel" });
      }
    } catch {
      // The tunnel is optional. Don't wait for it again for 30 seconds.
      tunnelRetryAt = Date.now() + 30_000;
    }
  }

  const fromHostInfo = readHostInfo();
  if (fromHostInfo.length) return res.json({ lanHosts: fromHostInfo, source: "lan" });

  if (!IN_DOCKER) {
    const skip = /^(docker|br-|veth|virbr|vmnet|vboxnet|lo)/i;
    const lanHosts = Object.entries(os.networkInterfaces())
      .filter(([name]) => !skip.test(name))
      .flatMap(([, addrs]) => addrs || [])
      .filter((a) => a.family === "IPv4" && !a.internal)
      .map((a) => a.address);
    if (lanHosts.length) return res.json({ lanHosts, source: "lan" });
  }

  res.json({});
});

// Unknown API routes
app.use("/api", (_req, res) => {
  res.status(404).json({ error: "Not found." });
});

// Final error handler: always answer with JSON
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  let status = err.status || 500;
  let message = err.message || "Something went wrong.";

  if (err instanceof multer.MulterError) {
    status = 400;
    if (err.code === "LIMIT_FILE_SIZE") message = "Each file must be 5 MB or smaller.";
    else if (err.code === "LIMIT_UNEXPECTED_FILE" || err.code === "LIMIT_FILE_COUNT")
      message = "You can upload 1 voice note and at most 3 screenshots.";
  } else if (err.name === "ValidationError") {
    status = 502;
    message = "The AI service returned data in an unexpected format.";
  }

  if (status >= 500) console.error(err);
  res.status(status).json({ error: message });
});

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------
async function start() {
  try {
    await mongoose.connect(MONGO_URI);
    console.log("Connected to MongoDB");
  } catch (err) {
    console.error("Could not connect to MongoDB:", err.message);
    process.exit(1);
  }

  app.listen(PORT, () => {
    console.log(`Server listening on http://localhost:${PORT}`);
    console.log(`Agent URL: ${AGENT_URL}`);
    console.log(`Uploads folder: ${UPLOAD_DIR}`);
  });
}

start();
