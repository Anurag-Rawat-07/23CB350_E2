/*
 * =============================================================================
 * App.jsx
 * =============================================================================
 *
 * PURPOSE:
 *   The app's shell: the app name, a top bar with the 1930 helpline, and the
 *   routes that decide which page to show.
 *
 * WHAT TO BUILD:
 *   (Changed later: the product is now called SARMAN, shown top left. The
 *    middle of the top bar has "Open on phone" (PhoneLink.jsx, a QR code).)
 *   - A constant: APP_NAME = "AppName". This is the only place the name lives.
 *     Renaming the app later means changing this one line, plus <title> in
 *     index.html.
 *   - Component App (no props). It returns:
 *       * A top bar with APP_NAME and the text "Lost money? Call 1930".
 *         "1930" is a tel: link (<a href="tel:1930">), so phones can tap to call.
 *       * <Routes> with two routes:
 *           "/"         → <ReportPage />
 *           "/case/:id" → <CasePage />   (":id" is the case's MongoDB _id)
 *       * Optional: a catch-all "*" route that shows "Page not found".
 *
 * TALKS TO:
 *   - ReportPage.jsx and CasePage.jsx (the two pages)
 *   - main.jsx (renders App)
 *   - index.css (top bar styles)
 *
 * STEPS:
 *   1. Delete Vite's demo content (the counter and logos).
 *   2. Add the APP_NAME constant at the top.
 *   3. Build the top bar with the app name and the "Call 1930" tel: link.
 *   4. Import Routes and Route from react-router-dom, and add the two routes.
 *   5. Optional: set document.title = APP_NAME inside a useEffect.
 *
 * CONCEPTS TO LEARN:
 *   - JSX (className instead of class, {curly braces} for JS values)
 *   - React Router: <Routes>, <Route>, and URL params (:id)
 *   - tel: links for click-to-call
 */

import { useEffect } from "react";
import { Link, Route, Routes } from "react-router-dom";

import CasePage from "./CasePage.jsx";
import PhoneLink from "./PhoneLink.jsx";
import ReportPage from "./ReportPage.jsx";

export const APP_NAME = "SARMAN";

// True when opened as an installed app (from the home screen)
function isStandalone() {
  return window.matchMedia?.("(display-mode: standalone)").matches || window.navigator.standalone === true;
}

function NotFound() {
  return (
    <section className="card">
      <h1>Page not found</h1>
      <p>
        <Link to="/">Go back to the report page</Link>
      </p>
    </section>
  );
}

export default function App() {
  useEffect(() => {
    document.title = APP_NAME;
  }, []);

  return (
    <>
      <header className="topbar">
        <Link to="/" className="brand topbar-side" aria-label={`${APP_NAME} home`}>
          <svg className="brand-mark" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 2.5 4.5 5.5v6c0 4.6 3.1 8.6 7.5 10 4.4-1.4 7.5-5.4 7.5-10v-6L12 2.5Z" />
            <path className="brand-tick" d="m8.6 12.2 2.4 2.4 4.6-4.8" />
          </svg>
          <span className="brand-name">{APP_NAME}</span>
        </Link>
        <div className="topbar-center">
          {!isStandalone() && (
            <span className="desktop-only">
              <PhoneLink />
            </span>
          )}
        </div>
        <span className="topbar-help topbar-side">
          Lost money? Call{" "}
          <a href="tel:1930" className="topbar-call">
            1930
          </a>
        </span>
      </header>

      <main className="container">
        <Routes>
          <Route path="/" element={<ReportPage />} />
          <Route path="/case/:id" element={<CasePage />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </main>
    </>
  );
}
