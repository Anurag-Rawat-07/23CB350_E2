/*
 * =============================================================================
 * CasePage.jsx   (route "/case/:id")
 * =============================================================================
 *
 * PURPOSE:
 *   The result page. It loads one analysed case and tells the victim what to
 *   do, most urgent first.
 *
 * WHAT TO BUILD:
 *   Component CasePage (no props; reads :id from the URL). It shows, top to
 *   bottom:
 *     1. Urgency badge: a coloured label from case.urgency
 *     2. First actions: case.actions as a numbered list. Make the first one
 *        big. If it mentions 1930, add a tel:1930 button.
 *     3. Details: each field of case.details with a friendly label, plus a
 *        warning list built from case.missingFields
 *        (e.g. "We couldn't find: UTR, Bank. Add these if you have them.")
 *     (Sarvam AI addition: "Listen" buttons read the first actions and the
 *      draft aloud, through api.js → textToSpeech.)
 *     4. Complaint draft: "English", "Hindi" and "Kannada" tabs that switch
 *        between draft.en, draft.hi and draft.kn (hi/kn are translated on
 *        first open) (keep line breaks), and a Print button that
 *        calls window.print()
 *     5. Legal sections: case.legalSections (act, section, plain-English note)
 *     6. Helplines: case.helplines (name, tel: link or website link)
 *     7. AI disclaimer: "This was prepared by AI and may contain mistakes.
 *        AppName has NOT filed anything. File at cybercrime.gov.in or call
 *        1930." If case.usedFallback is true, also say the AI was unavailable
 *        and a basic check was used instead.
 *   Also show a "Loading…" state and an error state (e.g. case not found).
 *
 * CASE SHAPE (the same field names are used in server/caseModel.js and
 * agent/gemini_agent.py):
 *   {
 *     text, transcript, language,
 *     category,                // a code from agent/data.py
 *     urgency,                 // "critical" | "high" | "medium" | "low"
 *     details: { suspectName, suspectPhone, suspectUpiId, bank, utr, amount, paymentApp, dateTime },
 *     missingFields: [],       // e.g. ["utr", "bank"]
 *     actions: [],             // first steps in order, e.g. "Call 1930 now"
 *     draft: { en, hi, kn },
 *     legalSections: [],
 *     helplines: [],
 *     usedFallback,            // true if Gemini failed
 *     createdAt
 *   }
 *
 * TALKS TO:
 *   - api.js → getCase(id)
 *   - useParams (react-router-dom) → reads id from the URL
 *   - index.css → badge colours, tabs, print styles
 *
 * STEPS:
 *   1. Read id with useParams().
 *   2. Add state: caseData (null), loading (true), error ("").
 *   3. In a useEffect that depends on [id]: call getCase(id), then save the
 *      result or the error.
 *   4. Render the loading and error states first.
 *   5. Build each section in the order above, one at a time. Use optional
 *      chaining (caseData.details?.utr), because fields can be empty.
 *   6. Add the English/Hindi tab state and the Print button.
 *   7. Optional: split big sections into small components inside this file.
 *
 * CONCEPTS TO LEARN:
 *   - useParams and useEffect (load data when the page opens)
 *   - Conditional rendering (loading / error / data)
 *   - Optional chaining (?.) and rendering lists with map()
 *   - window.print() and @media print
 */

import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";

import { getCase, getDraft, textToSpeech } from "./api.js";
import { APP_NAME } from "./App.jsx";

// Same codes as agent/data.py
const CATEGORY_LABELS = {
  UPI: "UPI / payment fraud",
  CARD: "Debit or credit card fraud",
  PHISH: "Phishing (fake links, fake websites, OTP theft)",
  IMPERS: "Impersonation (fake police, bank, digital arrest, customer care)",
  INVEST: "Investment or trading scam",
  JOB: "Job or task scam",
  LOAN: "Loan app harassment",
  SEXT: "Sextortion",
  SOCIAL: "Social media account hacking or fake profile",
  IDENT: "Identity theft (Aadhaar/PAN misuse)",
  SHOP: "Online shopping fraud",
  OTHER: "Other",
};

const URGENCY_TEXT = {
  critical: "Critical: act right now",
  high: "High: act today",
  medium: "Medium",
  low: "Low",
};

const DETAIL_LABELS = {
  suspectName: "Suspect's name",
  suspectPhone: "Suspect's phone",
  suspectUpiId: "Suspect's UPI ID",
  bank: "Bank",
  utr: "UTR / transaction ID",
  amount: "Amount",
  paymentApp: "Payment app",
  dateTime: "Date and time",
};

const SHORT_LABELS = {
  suspectName: "Suspect's name",
  suspectPhone: "Suspect's phone",
  suspectUpiId: "UPI ID",
  bank: "Bank",
  utr: "UTR",
  amount: "Amount",
  paymentApp: "Payment app",
  dateTime: "Date and time",
};

function labelForMissing(field) {
  const key = Object.keys(SHORT_LABELS).find((k) => k.toLowerCase() === String(field).toLowerCase());
  return key ? SHORT_LABELS[key] : field;
}

function formatAmount(value) {
  if (value === null || value === undefined || value === "") return "";
  const n = Number(value);
  if (Number.isNaN(n)) return String(value);
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(n);
}

function isEmpty(value) {
  return value === null || value === undefined || String(value).trim() === "";
}

/* ---------- read-aloud (Sarvam AI text-to-speech) ---------- */

// Only one thing is read aloud at a time.
let stopCurrent = null;

function ListenButton({ text, language = "en", label = "Listen" }) {
  const [state, setState] = useState("idle"); // idle | loading | playing
  const [error, setError] = useState("");
  const audioRef = useRef(null);
  const urlRef = useRef("");
  const cacheKeyRef = useRef("");

  function stop() {
    audioRef.current?.pause();
    setState("idle");
  }

  useEffect(() => {
    return () => {
      audioRef.current?.pause();
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    };
  }, []);

  async function handleClick() {
    if (state === "playing") {
      stop();
      return;
    }
    if (state === "loading" || !text) return;

    stopCurrent?.();
    stopCurrent = stop;
    setError("");

    try {
      const key = `${language}:${text}`;
      if (cacheKeyRef.current !== key) {
        setState("loading");
        const blob = await textToSpeech(text, language);
        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
        urlRef.current = URL.createObjectURL(blob);
        cacheKeyRef.current = key;
        if (stopCurrent !== stop) {
          setState("idle"); // something else started while we waited
          return;
        }
      }
      const audio = audioRef.current || new Audio();
      audioRef.current = audio;
      audio.src = urlRef.current;
      audio.onended = () => setState("idle");
      await audio.play();
      setState("playing");
    } catch (err) {
      setState("idle");
      setError(err.message || "Could not read this aloud.");
    }
  }

  return (
    <span className="listen">
      <button
        type="button"
        className="btn btn-secondary btn-small"
        onClick={handleClick}
        disabled={!text || state === "loading"}
        aria-label={state === "playing" ? "Stop reading aloud" : label}
      >
        {state === "loading" ? "Loading…" : state === "playing" ? "Stop" : label}
      </button>
      {error && <span className="field-error small">{error}</span>}
    </span>
  );
}

/* ---------- small sections ---------- */

function Actions({ actions }) {
  if (!actions?.length) return null;
  const [first, ...rest] = actions;
  const mentions1930 = (s) => /\b1930\b/.test(s);

  return (
    <section className="card">
      <div className="card-head">
        <h2>Do this first</h2>
        <ListenButton
          text={actions.map((a, i) => `Step ${i + 1}. ${a}`).join("\n")}
          language="en"
          label="Listen"
        />
      </div>
      <ol className="actions">
        <li className="action-first">
          <span>{first}</span>
          {mentions1930(first) && (
            <a href="tel:1930" className="btn btn-danger call-btn">
              Call 1930 now
            </a>
          )}
        </li>
        {rest.map((action, i) => (
          <li key={i}>{action}</li>
        ))}
      </ol>
      {!mentions1930(first) && rest.some(mentions1930) && (
        <a href="tel:1930" className="btn btn-danger call-btn">
          Call 1930
        </a>
      )}
    </section>
  );
}

function Details({ details, missingFields }) {
  const rows = Object.keys(DETAIL_LABELS)
    .filter((key) => !isEmpty(details?.[key]))
    .map((key) => ({
      key,
      label: DETAIL_LABELS[key],
      value: key === "amount" ? formatAmount(details[key]) : details[key],
    }));

  const missing = (missingFields || []).map(labelForMissing);

  return (
    <section className="card">
      <h2>Details we found</h2>
      {rows.length > 0 ? (
        <dl className="details">
          {rows.map((row) => (
            <div key={row.key} className="details-row">
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="muted">We couldn't find any payment details.</p>
      )}
      {missing.length > 0 && (
        <p className="warning">
          We couldn't find: {missing.join(", ")}. Add these if you have them. They help the police
          and your bank trace the money.
        </p>
      )}
    </section>
  );
}

const DRAFT_LANGUAGES = [
  { code: "en", tab: "English", listen: "Listen" },
  { code: "hi", tab: "हिन्दी", listen: "सुनें" },
  { code: "kn", tab: "ಕನ್ನಡ", listen: "ಕೇಳಿ" },
];

function DraftSection({ caseId, draft }) {
  // English is ready with the report. Hindi and Kannada are translated the
  // first time their tab is opened, then saved with the case.
  const [tab, setTab] = useState("en");
  const [drafts, setDrafts] = useState(() => ({ ...draft }));
  const [loadingLang, setLoadingLang] = useState("");
  const [error, setError] = useState("");
  const text = drafts[tab];
  const current = DRAFT_LANGUAGES.find((l) => l.code === tab);

  async function loadDraft(code) {
    setError("");
    setLoadingLang(code);
    try {
      const result = await getDraft(caseId, code);
      setDrafts((d) => ({ ...d, [code]: result.text }));
    } catch (err) {
      setError(err.message || "Could not translate the complaint.");
    } finally {
      setLoadingLang((l) => (l === code ? "" : l));
    }
  }

  function selectTab(code) {
    setTab(code);
    setError("");
    if (!drafts[code] && code !== "en" && loadingLang !== code) loadDraft(code);
  }

  return (
    <section className="card draft-card">
      <div className="draft-head">
        <h2>Complaint draft</h2>
        <div className="tabs" role="tablist" aria-label="Complaint language">
          {DRAFT_LANGUAGES.map((l) => (
            <button
              key={l.code}
              type="button"
              role="tab"
              lang={l.code}
              aria-selected={tab === l.code}
              className={`tab ${tab === l.code ? "active" : ""}`}
              onClick={() => selectTab(l.code)}
            >
              {l.tab}
            </button>
          ))}
        </div>
      </div>
      <div className="draft" lang={tab} aria-busy={loadingLang === tab}>
        {text ? (
          text
        ) : loadingLang === tab ? (
          <span className="muted">Translating the complaint into {current.tab}…</span>
        ) : error ? (
          <span className="draft-error">
            {error}{" "}
            <button type="button" className="btn btn-link" onClick={() => loadDraft(tab)}>
              Try again
            </button>
          </span>
        ) : (
          <span className="muted">No draft available.</span>
        )}
      </div>
      <div className="draft-buttons">
        <button type="button" className="btn btn-secondary" onClick={() => window.print()} disabled={!text}>
          Print
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => text && navigator.clipboard?.writeText(text)}
          disabled={!text}
        >
          Copy
        </button>
        <ListenButton key={tab} text={text} language={tab} label={current.listen} />
      </div>
    </section>
  );
}

function LegalSections({ sections }) {
  if (!sections?.length) return null;
  return (
    <section className="card">
      <h2>Laws that may apply</h2>
      <ul className="legal">
        {sections.map((s, i) => (
          <li key={`${s.act}-${s.section}-${i}`}>
            <strong>
              {s.act}, Section {s.section}
            </strong>
            <span>{s.note}</span>
          </li>
        ))}
      </ul>
      <p className="muted small">For information only. This is not legal advice.</p>
    </section>
  );
}

function Helplines({ helplines }) {
  if (!helplines?.length) return null;
  return (
    <section className="card">
      <h2>Helplines</h2>
      <ul className="helplines">
        {helplines.map((h, i) => (
          <li key={`${h.name}-${i}`}>
            <span className="helpline-name">{h.name}</span>
            <span className="helpline-links">
              {h.phone && (
                <a href={`tel:${h.phone}`} className="btn btn-small btn-danger">
                  Call {h.phone}
                </a>
              )}
              {h.url && (
                <a href={h.url} target="_blank" rel="noopener noreferrer" className="btn btn-small btn-secondary">
                  {h.url.replace(/^https?:\/\//, "")}
                </a>
              )}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ---------- page ---------- */

export default function CasePage() {
  const { id } = useParams();
  const [caseData, setCaseData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let ignore = false;
    setLoading(true);
    setError("");
    getCase(id)
      .then((data) => {
        if (!ignore) setCaseData(data);
      })
      .catch((err) => {
        if (!ignore) setError(err.message || "Could not load this case.");
      })
      .finally(() => {
        if (!ignore) setLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [id]);

  if (loading) {
    return <p className="status">Loading…</p>;
  }

  if (error) {
    return (
      <section className="card">
        <h1>Couldn't open this case</h1>
        <p className="form-error">{error}</p>
        <Link to="/" className="btn btn-primary">
          Start a new report
        </Link>
      </section>
    );
  }

  const urgency = caseData.urgency || "medium";

  return (
    <div className="case">
      <section className="case-head">
        <span className={`badge badge-${urgency}`}>{URGENCY_TEXT[urgency] || urgency}</span>
        <h1>{CATEGORY_LABELS[caseData.category] || caseData.category || "Your report"}</h1>
        {caseData.createdAt && (
          <p className="muted small">Prepared {new Date(caseData.createdAt).toLocaleString("en-IN")}</p>
        )}
      </section>

      <Actions actions={caseData.actions} />
      <Details details={caseData.details} missingFields={caseData.missingFields} />

      {caseData.transcript && (
        <section className="card">
          <h2>What you said (voice note)</h2>
          <p className="bubble">{caseData.transcript}</p>
        </section>
      )}

      <DraftSection caseId={caseData._id} draft={caseData.draft} />
      <LegalSections sections={caseData.legalSections} />
      <Helplines helplines={caseData.helplines} />

      <section className="disclaimer">
        <p>
          This was prepared by AI and may contain mistakes. {APP_NAME} has NOT filed anything. File at{" "}
          <a href="https://cybercrime.gov.in" target="_blank" rel="noopener noreferrer">
            cybercrime.gov.in
          </a>{" "}
          or call <a href="tel:1930">1930</a>.
        </p>
        {caseData.usedFallback && (
          <p>
            The AI was unavailable, so a basic check was used instead. Please check every detail
            carefully.
          </p>
        )}
      </section>

      <p className="new-report">
        <Link to="/">Start a new report</Link>
      </p>
    </div>
  );
}
