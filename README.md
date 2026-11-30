# E2

E2 is a web app that helps Indian cyber-fraud victims get ready to report.
The victim describes what happened by typing, recording a voice note and/or uploading payment screenshots. Gemini AI turns this into a fraud category, an urgency level, the key details (UPI ID, UTR, amount, bank) and a complaint draft in English, which can be translated into Hindi or Kannada.

The result page shows what to do first (for example, "Call 1930 now"), along with helplines and the legal sections that may apply. **The app never files anything. It only prepares the user.**

> ⚠️ **Demo only.** This is a course-project MVP. Use **fake data only**: fake names, fake UPI IDs, fake UTRs and fake screenshots. Never enter real personal or banking details.

## How the three parts fit together

```
 Browser (client/, React)        Server (server/, Node + Express)        Agent (agent/, Python + FastAPI)
 ─────────────────────────       ────────────────────────────────        ────────────────────────────────
 ReportPage ── POST /api/cases ─► saves files to server/uploads/
                                  POST /analyze (JSON + file paths) ───► Gemini call (or regex fallback)
                                                                         + legal sections & helplines
                                  saves the case in MongoDB ◄─────────── returns the analysis JSON
 CasePage ◄── GET /api/cases/:id ─ reads the case from MongoDB
```

- **Client** shows the pages. It only ever talks to the server.
- **Server** handles uploads and the database. It does no AI work.
- **Agent** does all the AI work. It is the only part that holds the Gemini key.

## Stack

- **Client:** React + Vite, React Router, plain CSS, `fetch` (JavaScript, ES modules)
- **Server:** Node 20, Express, Mongoose, multer, dotenv, cors
- **Agent:** Python 3.10+, FastAPI, uvicorn, python-dotenv
- **AI:** Google Gemini through the `google-genai` Python package (_not_ the old `google-generativeai`)
- **Speech and translation:** Sarvam AI (`agent/sarvam.py`): Saaras speech-to-text for voice notes, Bulbul text-to-speech for the "Listen" buttons, and Sarvam Translate for the Hindi and Kannada complaint drafts
- **Languages:** English, Hindi and Kannada (input, voice notes, complaint draft and read-aloud)
- **Database:** MongoDB (local or Atlas)

Right now every file contains **comments only**. Each one explains what to build, which files it talks to, the steps to follow and the concepts to learn first.

## Quick start with Docker

1. Copy `.env.example` (in the project root) to `.env` and set `GEMINI_API_KEY` and `SARVAM_API_KEY`.
2. Run:
   ```bash
   docker compose up --build
   ```
3. Open http://localhost:5173

This starts MongoDB, the agent, the server and the client (built and served by nginx, which forwards `/api` to the server). The server and agent share an `uploads` volume, so the agent can read the files the server saves. Without a Gemini key the app still works, but it uses the basic regex fallback.

## Using it on a phone (PWA)

The app is a Progressive Web App. Click **Open on phone** at the top of the page and scan the QR code with the phone's camera. The phone and the computer must be on the same Wi-Fi.

- A phone can't open `localhost`. If the dialog can't find your computer's address, type it there (find it with `ipconfig` on Windows or `hostname -I` on Linux), for example `192.168.1.5:5173`. You can also set `PUBLIC_URL` in `.env`.
- On a plain `http://192.168...` address the phone can view and submit reports. **Voice recording and installing the app need HTTPS.** For those, set `COMPOSE_PROFILES=tunnel` in `.env` and run `docker compose up --build`. This starts a free Cloudflare tunnel with an `https://<random>.trycloudflare.com` address, and the QR code uses it automatically. Anyone with that link can open the app while it runs, so use fake data only.
- To install: on Android/Chrome, open the browser menu → **Add to Home screen** (or **Install app**). On iPhone/Safari, tap Share → **Add to Home Screen**.

## Setup without Docker

1. **Create the Vite app in `client/`:**
   ```bash
   cd client
   npm create vite@latest . -- --template react
   ```
   Vite overwrites `package.json`, `index.html`, `vite.config.js` and `src/main.jsx`. Copy the comments from our versions back in, or keep a copy before you start.
2. **Install the packages.** Each `package.json` has a `_comment` list, and `agent/requirements.txt` lists the Python packages.
   ```bash
   cd client && npm install react-router-dom
   cd ../server && npm init -y && npm install express mongoose multer dotenv cors && npm install -D nodemon
   cd ../agent
   python -m venv .venv
   .venv\Scripts\activate          # Windows   (macOS/Linux: source .venv/bin/activate)
   pip install -r requirements.txt
   ```
3. **Get a free Gemini API key** from Google AI Studio: https://aistudio.google.com/apikey
4. **Copy both `.env.example` files to `.env`:**
   - `server/.env`: `PORT`, `MONGO_URI`, `AGENT_URL`
   - `agent/.env`: `GEMINI_API_KEY`, `GEMINI_MODEL`, `AGENT_PORT`, `SARVAM_API_KEY`
     (get a Sarvam key at https://dashboard.sarvam.ai)

   Never commit either `.env` file.

5. **Run the three parts in three terminals:**
   ```bash
   # Terminal 1: agent (activate .venv first)
   cd agent && uvicorn main:app --reload --port 8000   # http://localhost:8000/docs
   # Terminal 2: server
   cd server && npm run dev                             # http://localhost:5000
   # Terminal 3: client
   cd client && npm run dev                             # http://localhost:5173
   ```

## Who builds what

| #   | Task                | Files                                                                                     |
| --- | ------------------- | ----------------------------------------------------------------------------------------- |
| 1   | Report page         | `client/src/ReportPage.jsx`, `client/src/VoiceRecorder.jsx`, `client/src/ImageUpload.jsx` |
| 2   | Result page         | `client/src/CasePage.jsx`, `client/src/index.css`                                         |
| 3   | Server and database | `server/server.js`, `server/caseModel.js`, `client/src/api.js`                            |
| 4   | Gemini agent        | `agent/main.py`, `agent/gemini_agent.py`                                                  |
| 5   | Fallback and data   | `agent/fallback.py`, `agent/data.py`                                                      |

Shared files (`App.jsx`, `main.jsx`, `vite.config.js`, `.gitignore`, the `.env.example` files, `requirements.txt`) are small, so whoever gets there first can set them up.
**Agree on the case shape first.** It's written in the comments of `server/caseModel.js`, `agent/gemini_agent.py` and `client/src/CasePage.jsx`, and all three must use the same field names (camelCase, even in Python).

## The API routes

**Server** (called by the client):

- `POST /api/cases`: multipart form with `text`, `language`, `audio` (optional) and `images` (up to 3). The server saves the files, asks the agent to analyse them, saves the case in MongoDB and returns it.
- `GET /api/cases/:id`: returns one case.
- `POST /api/tts`: JSON `{ text, language }`. Returns MP3 audio of the text read aloud.
- `GET /api/share-url`: the address a phone should open, for the QR code.
- `POST /api/cases/:id/draft/:lang`: the complaint in Hindi (`hi`) or Kannada (`kn`). Translated from the English draft the first time, then saved with the case.

**Agent** (called only by the server):

- `POST /analyze`: JSON `{ text, language, audio_path, image_paths }`. Returns the analysis. The voice note is transcribed by Sarvam AI first (if that fails, Gemini gets the audio). Gemini is used next, and `fallback.py` takes over if Gemini fails. Test it at http://localhost:8000/docs.
- `POST /tts`: JSON `{ text, language }`. Returns MP3 audio from Sarvam AI text-to-speech.
- `POST /translate`: JSON `{ text, target }` (`hi` or `kn`). Sarvam AI translate, with Gemini as a backup.
