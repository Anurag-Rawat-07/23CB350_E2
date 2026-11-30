/*
 * =============================================================================
 * ReportPage.jsx   (route "/")
 * =============================================================================
 *
 * PURPOSE:
 *   The intake form. The victim describes what happened as typed text, a voice
 *   note and/or screenshots, then submits it for analysis.
 *
 * WHAT TO BUILD:
 *   Component ReportPage (no props). It shows:
 *     - A short heading and one line of help text
 *     - A <textarea> for "What happened?"
 *     - <VoiceRecorder onAudio={...} />. It gives back an audio Blob, or null.
 *     - <ImageUpload onImages={...} />. It gives back an array of 0–3 image Files.
 *     - A language pick: English ("en"), Hindi ("hi") or Kannada ("kn"). This is the language
 *       the user typed or spoke in. The UI itself stays English.
 *     - A Submit button
 *     - While waiting: the button is disabled and shows "Analysing…"
 *     - On error: a red message
 *   On success, it navigates to /case/<id of the new case>.
 *
 * TALKS TO:
 *   - api.js            → submitReport(formData)
 *   - VoiceRecorder.jsx → receives the audio through a callback prop
 *   - ImageUpload.jsx   → receives the images through a callback prop
 *   - App.jsx           → this page is the "/" route
 *   - useNavigate (react-router-dom) → goes to /case/:id
 *
 * STEPS:
 *   1. Render a static version first: the textarea, select and button only.
 *   2. Add state with useState: text, language ("en"), audio (null),
 *      images ([]), loading (false), error ("").
 *   3. Make the textarea and select "controlled" (value + onChange).
 *   4. Add <VoiceRecorder> and <ImageUpload>, and store what they send back
 *      in state.
 *   5. Write handleSubmit(event):
 *        a. event.preventDefault()
 *        b. If text, audio and images are all empty, show an error and stop.
 *        c. Build a FormData: append "text", "language", "audio" (if any),
 *           and "images" (append once per file).
 *        d. Set loading to true, then call submitReport(formData).
 *        e. On success: navigate(`/case/${newCase._id}`)
 *        f. On error: set the error message. Always set loading back to false.
 *   6. Style it in index.css.
 *
 * CONCEPTS TO LEARN:
 *   - useState and controlled inputs
 *   - Form onSubmit and event.preventDefault()
 *   - Callback props (a child passes data up to its parent)
 *   - FormData and useNavigate
 */

import { useState } from "react";
import { useNavigate } from "react-router-dom";

import { submitReport } from "./api.js";
import ImageUpload from "./ImageUpload.jsx";
import VoiceRecorder from "./VoiceRecorder.jsx";

export default function ReportPage() {
  const navigate = useNavigate();

  const [text, setText] = useState("");
  const [language, setLanguage] = useState("en");
  const [audio, setAudio] = useState(null);
  const [images, setImages] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(event) {
    event.preventDefault();
    setError("");

    if (!text.trim() && !audio && images.length === 0) {
      setError("Please describe what happened, record a voice note or add a screenshot.");
      return;
    }

    const formData = new FormData();
    formData.append("text", text.trim());
    formData.append("language", language);
    if (audio) formData.append("audio", audio, audio.name || "voice-note.webm");
    images.forEach((file) => formData.append("images", file));

    setLoading(true);
    try {
      const newCase = await submitReport(formData);
      navigate(`/case/${newCase._id}`);
    } catch (err) {
      setError(err.message || "Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="report">
      <h1>Tell us what happened</h1>
      <p className="lead">
        Type, speak or add screenshots. We'll tell you what to do first and prepare a complaint draft.
        Nothing is filed for you.
      </p>

      <div className="notice">
        Demo only: use fake names, UPI IDs and screenshots. Never share an OTP, PIN or password with
        anyone, including this app.
      </div>

      <form className="card report-form" onSubmit={handleSubmit}>
        <label htmlFor="what-happened" className="label">
          What happened?
        </label>
        <textarea
          id="what-happened"
          rows={7}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="e.g. Today at 3 pm I paid ₹25,000 on PhonePe to fraud123@okaxis for a job offer. UTR 412345678901…"
          disabled={loading}
        />

        <div className="field">
          <span className="label">Voice note (optional)</span>
          <VoiceRecorder onAudio={setAudio} />
        </div>

        <div className="field">
          <span className="label">Screenshots (optional)</span>
          <ImageUpload onImages={setImages} />
        </div>

        <div className="field">
          <label htmlFor="language" className="label">
            Language you typed or spoke in
          </label>
          <select id="language" value={language} onChange={(e) => setLanguage(e.target.value)} disabled={loading}>
            <option value="en">English</option>
            <option value="hi">Hindi (हिन्दी)</option>
            <option value="kn">Kannada (ಕನ್ನಡ)</option>
          </select>
        </div>

        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}

        <button type="submit" className="btn btn-primary btn-block" disabled={loading}>
          {loading ? "Analysing…" : "Get my next steps"}
        </button>
        {loading && <p className="hint">This can take up to a minute.</p>}
        <p className="trust">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="5" y="11" width="14" height="10" rx="2" />
            <path d="M8 11V8a4 4 0 0 1 8 0v3" />
          </svg>
          We will never ask for your OTP, PIN or password. Nothing is filed for you: you decide what to
          send to the police.
        </p>
      </form>
    </section>
  );
}
