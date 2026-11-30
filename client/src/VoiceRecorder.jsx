/*
 * =============================================================================
 * VoiceRecorder.jsx
 * =============================================================================
 *
 * PURPOSE:
 *   Lets the user record a voice note in the browser and hands the recording
 *   to ReportPage.
 *
 * WHAT TO BUILD:
 *   Component VoiceRecorder
 *     Props (input): onAudio(blobOrNull). Call it with the finished
 *                    recording, or with null when the user deletes it.
 *     Shows:
 *       - a "Record" button. It asks for microphone permission, then starts.
 *       - a "Stop" button, shown while recording (a running timer is a nice
 *         extra)
 *       - after stopping: an <audio controls> player to listen back, plus a
 *         "Delete" button
 *       - a friendly message if mic permission is denied
 *
 * TALKS TO:
 *   - ReportPage.jsx, the parent that receives the audio through onAudio
 *   - The server receives the audio as the "audio" form field (see api.js).
 *     Chrome records "audio/webm". Check that Gemini accepts that format
 *     (agent/gemini_agent.py).
 *
 * STEPS:
 *   1. Render the buttons with no logic yet.
 *   2. On Record: navigator.mediaDevices.getUserMedia({ audio: true }),
 *      then create a new MediaRecorder(stream).
 *   3. Collect chunks in recorder.ondataavailable. Keep them in a useRef,
 *      not in state.
 *   4. In recorder.onstop: build one Blob from the chunks, make a preview URL
 *      with URL.createObjectURL, call onAudio(blob), and turn the mic off
 *      (stop every track).
 *   5. On Stop: recorder.stop().
 *   6. On Delete: clear everything and call onAudio(null).
 *
 * CONCEPTS TO LEARN:
 *   - getUserMedia (microphone permission)
 *   - MediaRecorder and Blob
 *   - useRef vs useState
 *   - URL.createObjectURL
 */

import { useEffect, useRef, useState } from "react";

// Pick a format the browser can record. Chrome/Firefox: webm/ogg, Safari: mp4.
const PREFERRED_TYPES = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/mp4"];

const EXT_BY_TYPE = { "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a" };

function pickMimeType() {
  if (typeof MediaRecorder === "undefined" || !MediaRecorder.isTypeSupported) return "";
  return PREFERRED_TYPES.find((t) => MediaRecorder.isTypeSupported(t)) || "";
}

function formatTime(seconds) {
  const m = Math.floor(seconds / 60);
  const s = String(seconds % 60).padStart(2, "0");
  return `${m}:${s}`;
}

export default function VoiceRecorder({ onAudio }) {
  const [recording, setRecording] = useState(false);
  const [audioUrl, setAudioUrl] = useState("");
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState("");

  const recorderRef = useRef(null);
  const chunksRef = useRef([]);
  const streamRef = useRef(null);
  const timerRef = useRef(null);

  function stopTracks() {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  }

  // Clean up when the component goes away.
  useEffect(() => {
    return () => {
      clearInterval(timerRef.current);
      if (recorderRef.current?.state === "recording") {
        recorderRef.current.onstop = null;
        recorderRef.current.stop();
      }
      stopTracks();
    };
  }, []);

  useEffect(() => {
    return () => {
      if (audioUrl) URL.revokeObjectURL(audioUrl);
    };
  }, [audioUrl]);

  async function startRecording() {
    setError("");
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Voice recording is not supported in this browser. Please type instead.");
      return;
    }

    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      setError(
        err.name === "NotAllowedError"
          ? "Microphone access was blocked. Allow it in your browser settings, or type instead."
          : "Could not use the microphone. Please type instead."
      );
      return;
    }

    streamRef.current = stream;
    chunksRef.current = [];

    const mimeType = pickMimeType();
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    recorderRef.current = recorder;

    recorder.ondataavailable = (event) => {
      if (event.data && event.data.size > 0) chunksRef.current.push(event.data);
    };

    recorder.onstop = () => {
      clearInterval(timerRef.current);
      const type = (recorder.mimeType || mimeType || "audio/webm").split(";")[0];
      const blob = new Blob(chunksRef.current, { type });
      chunksRef.current = [];
      stopTracks();
      setRecording(false);

      if (blob.size === 0) {
        setError("The recording was empty. Please try again.");
        onAudio(null);
        return;
      }

      // Give it a file name with the right extension, so the server keeps it.
      const ext = EXT_BY_TYPE[type] || "webm";
      const file = new File([blob], `voice-note.${ext}`, { type });
      setAudioUrl(URL.createObjectURL(file));
      onAudio(file);
    };

    recorder.start();
    setSeconds(0);
    setRecording(true);
    timerRef.current = setInterval(() => setSeconds((s) => s + 1), 1000);
  }

  function stopRecording() {
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  }

  function deleteRecording() {
    setAudioUrl("");
    setSeconds(0);
    setError("");
    onAudio(null);
  }

  return (
    <div className="recorder">
      {!recording && !audioUrl && (
        <button type="button" className="btn btn-secondary" onClick={startRecording}>
          Record a voice note
        </button>
      )}

      {recording && (
        <div className="recorder-live">
          <span className="recorder-dot" aria-hidden="true" />
          <span className="recorder-time">Recording… {formatTime(seconds)}</span>
          <button type="button" className="btn btn-danger" onClick={stopRecording}>
            Stop
          </button>
        </div>
      )}

      {!recording && audioUrl && (
        <div className="recorder-done">
          <audio controls src={audioUrl} />
          <button type="button" className="btn btn-link" onClick={deleteRecording}>
            Delete
          </button>
        </div>
      )}

      {error && <p className="field-error">{error}</p>}
    </div>
  );
}
