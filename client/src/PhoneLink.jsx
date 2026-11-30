/*
 * =============================================================================
 * PhoneLink.jsx
 * =============================================================================
 *
 * PURPOSE:
 *   The "Open on phone" button in the top bar. It opens a dialog with a QR
 *   code of this page's address, so the victim can scan it and carry on from
 *   their phone.
 *
 * HOW THE ADDRESS IS CHOSEN (a phone can't open "localhost"):
 *   1. If this page is already open on a real address (e.g. 192.168.1.5 or an
 *      https tunnel), use it.
 *   2. Otherwise ask the server (GET /api/share-url). It knows PUBLIC_URL from
 *      .env, the optional Cloudflare tunnel address, or this computer's Wi-Fi
 *      address when it runs outside Docker.
 *   3. Otherwise the user types their computer's address. We remember it.
 *
 * TALKS TO:
 *   - api.js → getShareUrl()
 *   - the "qrcode" package → draws the QR code as an image
 *   - App.jsx → renders this in the top bar
 * =============================================================================
 */

import { useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import QRCode from "qrcode";

import { getShareUrl } from "./api.js";

const SAVED_KEY = "phoneBaseUrl";
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]", "::1", "0.0.0.0"];

function isLocal(hostname) {
  return LOCAL_HOSTS.includes(hostname);
}

// Turn "192.168.1.5:5173" or "http://192.168.1.5:5173/" into "http://192.168.1.5:5173"
function cleanBase(value) {
  const v = value.trim().replace(/\/+$/, "");
  if (!v) return "";
  const withScheme = /^https?:\/\//i.test(v) ? v : `http://${v}`;
  try {
    return new URL(withScheme).origin;
  } catch {
    return "";
  }
}

export default function PhoneLink() {
  const dialogRef = useRef(null);
  const location = useLocation();
  const [base, setBase] = useState("");
  const [input, setInput] = useState("");
  const [qr, setQr] = useState("");
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  const path = `${location.pathname}${location.search}`;
  const fullUrl = base ? `${base}${path}` : "";
  const onLocalhost = isLocal(window.location.hostname);

  // Draw the QR code whenever the address changes.
  useEffect(() => {
    if (!fullUrl) {
      setQr("");
      return;
    }
    let cancelled = false;
    QRCode.toDataURL(fullUrl, { width: 240, margin: 1, errorCorrectionLevel: "M" })
      .then((url) => !cancelled && setQr(url))
      .catch(() => !cancelled && setQr(""));
    return () => {
      cancelled = true;
    };
  }, [fullUrl]);

  async function open() {
    dialogRef.current?.showModal();
    setCopied(false);
    if (base) return;

    if (!onLocalhost) {
      setBase(window.location.origin);
      setInput(window.location.origin);
      return;
    }

    setLoading(true);
    let found = "";
    try {
      const info = await getShareUrl();
      if (info?.url) {
        found = cleanBase(info.url);
      } else if (info?.lanHosts?.length) {
        const port = window.location.port ? `:${window.location.port}` : "";
        found = `${window.location.protocol}//${info.lanHosts[0]}${port}`;
      }
    } catch {
      // Fall through to the saved / typed address.
    }
    if (!found) found = localStorage.getItem(SAVED_KEY) || "";
    setLoading(false);
    setBase(found);
    setInput(found);
  }

  function close() {
    dialogRef.current?.close();
  }

  function applyInput(event) {
    event.preventDefault();
    const cleaned = cleanBase(input);
    setBase(cleaned);
    setInput(cleaned);
    if (cleaned) localStorage.setItem(SAVED_KEY, cleaned);
  }

  async function copy() {
    if (!fullUrl) return;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  const baseIsLocal = base && isLocal(new URL(base).hostname);
  const baseIsHttp = base && base.startsWith("http://") && !baseIsLocal;

  return (
    <>
      <button type="button" className="topbar-btn" onClick={open}>
        Open on phone
      </button>

      <dialog
        ref={dialogRef}
        className="phone-dialog"
        aria-labelledby="phone-dialog-title"
        onClick={(e) => e.target === dialogRef.current && close()}
      >
        <div className="phone-dialog-body">
          <h2 id="phone-dialog-title">Open on your phone</h2>
          <p className="muted small">Scan this with your phone's camera. Your phone and this computer must be on the same Wi-Fi.</p>

          <div className="qr-box">
            {loading && <p className="muted">Finding this computer's address…</p>}
            {!loading && qr && !baseIsLocal && <img src={qr} alt={`QR code for ${fullUrl}`} width="240" height="240" />}
            {!loading && (!base || baseIsLocal) && (
              <p className="muted small">
                Your phone can't open "localhost". Type this computer's Wi-Fi address below, for example
                192.168.1.5:5173. Find it with <code>ipconfig</code> (Windows) or <code>hostname -I</code> (Linux).
              </p>
            )}
          </div>

          <form className="phone-form" onSubmit={applyInput}>
            <label htmlFor="phone-base" className="label small">
              Address
            </label>
            <div className="phone-form-row">
              <input
                id="phone-base"
                type="text"
                inputMode="url"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="http://192.168.1.5:5173"
                autoComplete="off"
                spellCheck="false"
              />
              <button type="submit" className="btn btn-secondary btn-small">
                Update
              </button>
            </div>
          </form>

          {fullUrl && !baseIsLocal && (
            <p className="phone-url small">
              <span className="muted">Link:</span> {fullUrl}
            </p>
          )}

          {baseIsHttp && (
            <p className="note small">
              On a plain http:// address the phone can view and submit reports, but voice recording and
              "Add to Home Screen" as an app need https. See "Using it on a phone" in the README.
            </p>
          )}

          <div className="phone-actions">
            <button type="button" className="btn btn-secondary btn-small" onClick={copy} disabled={!fullUrl || baseIsLocal}>
              {copied ? "Copied" : "Copy link"}
            </button>
            <button type="button" className="btn btn-primary btn-small" onClick={close}>
              Close
            </button>
          </div>
        </div>
      </dialog>
    </>
  );
}
