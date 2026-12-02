<div align="center">

# 🛡️ SAMARAN

**Helping Indian cyber-fraud victims get ready to report — fast, clearly, and in their own language.**

![React](https://img.shields.io/badge/React-Vite-61DAFB?logo=react&logoColor=white)
![Node](https://img.shields.io/badge/Node-20-339933?logo=nodedotjs&logoColor=white)
![Express](https://img.shields.io/badge/Express-API-000000?logo=express&logoColor=white)
![Python](https://img.shields.io/badge/Python-3.10+-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-Agent-009688?logo=fastapi&logoColor=white)
![MongoDB](https://img.shields.io/badge/MongoDB-Database-47A248?logo=mongodb&logoColor=white)
![Gemini](https://img.shields.io/badge/Google-Gemini-8E75B2?logo=googlegemini&logoColor=white)
![PWA](https://img.shields.io/badge/PWA-Ready-5A0FC8?logo=pwa&logoColor=white)

</div>

> [!WARNING]
> **Demo only.** This is a course-project MVP. Use **fake data only**: fake names, fake UPI IDs, fake UTRs and fake screenshots. Never enter real personal or banking details.

---

## 📑 Table of contents

- [What it does](#-what-it-does)
- [Architecture](#-architecture)
- [Tech stack](#-tech-stack)
- [Quick start with Docker](#-quick-start-with-docker)
- [Using it on a phone (PWA)](#-using-it-on-a-phone-pwa)
- [Setup without Docker](#%EF%B8%8F-setup-without-docker)
- [API reference](#-api-reference)
- [Who builds what](#-who-builds-what)

---

## ✨ What it does

The victim describes what happened in whatever way is easiest:

| ⌨️ Type it | 🎙️ Record a voice note | 🖼️ Upload payment screenshots |
| :--------: | :--------------------: | :---------------------------: |

**Gemini AI** turns that into:

- 🏷️ a **fraud category**
- 🚨 an **urgency level**
- 🔍 the **key details**: UPI ID, UTR, amount, bank
- 📝 a **complaint draft** in English, which can be translated into **Hindi** or **Kannada**

The result page shows **what to do first** (for example, _"Call 1930 now"_), along with helplines and the legal sections that may apply.

> [!IMPORTANT]
> **The app never files anything. It only prepares the user.**

---

## 🏗️ Architecture

```
 Browser (client/, React)        Server (server/, Node + Express)        Agent (agent/, Python + FastAPI)
 ─────────────────────────       ────────────────────────────────        ────────────────────────────────
 ReportPage ── POST /api/cases ─► saves files to server/uploads/
                                  POST /analyze (JSON + file paths) ───► Gemini call (or regex fallback)
                                                                         + legal sections & helplines
                                  saves the case in MongoDB ◄─────────── returns the analysis JSON
 CasePage ◄── GET /api/cases/:id ─ reads the case from MongoDB
```

| Part | Folder | Responsibility |
| --- | --- | --- |
| 🖥️ **Client** | `client/` | Shows the pages. Only ever talks to the server. |
| ⚙️ **Server** | `server/` | Handles uploads and the database. Does **no** AI work. |
| 🤖 **Agent** | `agent/` | Does **all** the AI work. The only part that holds the Gemini key. |

---

## 🧰 Tech stack

| Layer | Technologies |
| --- | --- |
| **Client** | React + Vite, React Router, plain CSS, `fetch` (JavaScript, ES modules) |
| **Server** | Node 20, Express, Mongoose, multer, dotenv, cors |
| **Agent** | Python 3.10+, FastAPI, uvicorn, python-dotenv |
| **AI** | Google Gemini via the `google-genai` Python package (_not_ the old `google-generativeai`) |
| **Speech & translation** | Sarvam AI (`agent/sarvam.py`): Saaras speech-to-text for voice notes, Bulbul text-to-speech for the "Listen" buttons, Sarvam Translate for Hindi and Kannada drafts |
| **Languages** | English, Hindi, Kannada (input, voice notes, complaint draft and read-aloud) |
| **Database** | MongoDB (local or Atlas) |

> [!NOTE]
> Right now every file contains **comments only**. Each one explains what to build, which files it talks to, the steps to follow and the concepts to learn first.

---

## 🐳 Quick start with Docker

1. Copy `.env.example` (in the project root) to `.env` and set `GEMINI_API_KEY` and `SARVAM_API_KEY`.
2. Run:
   ```bash
   docker compose up --build
   ```
3. Open **http://localhost:5173** 🎉

This starts **MongoDB**, the **agent**, the **server** and the **client** (built and served by nginx, which forwards `/api` to the server). The server and agent share an `uploads` volume, so the agent can read the files the server saves.

> [!TIP]
> No Gemini key? The app still works — it just uses the basic regex fallback.

---

## 📱 Using it on a phone (PWA)

SAMARAN is a **Progressive Web App**. Click **Open on phone** at the top of the page and scan the QR code with your phone's camera. The phone and computer must be on the **same Wi-Fi**.

- **Can't find your computer's address?** A phone can't open `localhost`. Type your computer's address in the dialog (find it with `ipconfig` on Windows or `hostname -I` on Linux), e.g. `192.168.1.5:5173`. You can also set `PUBLIC_URL` in `.env`.
- **Need voice recording or install?** These require **HTTPS**. On a plain `http://192.168...` address the phone can only view and submit reports. Set `COMPOSE_PROFILES=tunnel` in `.env` and run `docker compose up --build` — this starts a free Cloudflare tunnel at `https://<random>.trycloudflare.com`, and the QR code uses it automatically.

> [!CAUTION]
> Anyone with the tunnel link can open the app while it runs. Use fake data only.

**Installing the app**

| Platform | Steps |
| --- | --- |
| Android / Chrome | Browser menu → **Add to Home screen** (or **Install app**) |
| iPhone / Safari | Share → **Add to Home Screen** |

---

## 🛠️ Setup without Docker

<details>
<summary><b>1. Create the Vite app in <code>client/</code></b></summary>

```bash
cd client
npm create vite@latest . -- --template react
```

> Vite overwrites `package.json`, `index.html`, `vite.config.js` and `src/main.jsx`. Copy the comments from our versions back in, or keep a copy before you start.

</details>

<details>
<summary><b>2. Install the packages</b></summary>

Each `package.json` has a `_comment` list, and `agent/requirements.txt` lists the Python packages.

```bash
cd client && npm install react-router-dom
cd ../server && npm init -y && npm install express mongoose multer dotenv cors && npm install -D nodemon
cd ../agent
python -m venv .venv
.venv\Scripts\activate          # Windows   (macOS/Linux: source .venv/bin/activate)
pip install -r requirements.txt
```

</details>

<details>
<summary><b>3. Get your API keys</b></summary>

- 🔑 **Gemini** (free): [Google AI Studio](https://aistudio.google.com/apikey)
- 🔑 **Sarvam AI**: [dashboard.sarvam.ai](https://dashboard.sarvam.ai)

</details>

<details>
<summary><b>4. Create both <code>.env</code> files</b></summary>

Copy each `.env.example` to `.env`:

| File | Variables |
| --- | --- |
| `server/.env` | `PORT`, `MONGO_URI`, `AGENT_URL` |
| `agent/.env` | `GEMINI_API_KEY`, `GEMINI_MODEL`, `AGENT_PORT`, `SARVAM_API_KEY` |

> ⚠️ **Never commit either `.env` file.**

</details>

<details>
<summary><b>5. Run the three parts in three terminals</b></summary>

```bash
# Terminal 1: agent (activate .venv first)
cd agent && uvicorn main:app --reload --port 8000   # http://localhost:8000/docs

# Terminal 2: server
cd server && npm run dev                             # http://localhost:5000

# Terminal 3: client
cd client && npm run dev                             # http://localhost:5173
```

</details>

---

## 🔌 API reference

### Server — called by the client

| Method | Route | Description |
| --- | --- | --- |
| `POST` | `/api/cases` | Multipart form with `text`, `language`, `audio` (optional) and `images` (up to 3). Saves the files, asks the agent to analyse them, saves the case in MongoDB and returns it. |
| `GET` | `/api/cases/:id` | Returns one case. |
| `POST` | `/api/tts` | JSON `{ text, language }`. Returns MP3 audio of the text read aloud. |
| `GET` | `/api/share-url` | The address a phone should open, for the QR code. |
| `POST` | `/api/cases/:id/draft/:lang` | The complaint in Hindi (`hi`) or Kannada (`kn`). Translated from the English draft the first time, then saved with the case. |

### Agent — called only by the server

| Method | Route | Description |
| --- | --- | --- |
| `POST` | `/analyze` | JSON `{ text, language, audio_path, image_paths }`. Returns the analysis. Voice notes are transcribed by Sarvam AI first (if that fails, Gemini gets the audio). Gemini runs next, and `fallback.py` takes over if Gemini fails. Try it at http://localhost:8000/docs. |
| `POST` | `/tts` | JSON `{ text, language }`. Returns MP3 audio from Sarvam AI text-to-speech. |
| `POST` | `/translate` | JSON `{ text, target }` (`hi` or `kn`). Sarvam AI Translate, with Gemini as a backup. |

---

## 👥 Who builds what

| # | Task | Files |
| :-: | --- | --- |
| 1 | 📝 Report page | `client/src/ReportPage.jsx`, `client/src/VoiceRecorder.jsx`, `client/src/ImageUpload.jsx` |
| 2 | 📊 Result page | `client/src/CasePage.jsx`, `client/src/index.css` |
| 3 | 🗄️ Server and database | `server/server.js`, `server/caseModel.js`, `client/src/api.js` |
| 4 | 🤖 Gemini agent | `agent/main.py`, `agent/gemini_agent.py` |
| 5 | 🧩 Fallback and data | `agent/fallback.py`, `agent/data.py` |

Shared files (`App.jsx`, `main.jsx`, `vite.config.js`, `.gitignore`, the `.env.example` files, `requirements.txt`) are small, so whoever gets there first can set them up.

> [!IMPORTANT]
> **Agree on the case shape first.** It's written in the comments of `server/caseModel.js`, `agent/gemini_agent.py` and `client/src/CasePage.jsx`. All three must use the same field names (**camelCase, even in Python**).

---

<div align="center">

Made with ❤️ as a course project · **Demo only — use fake data**

</div>
