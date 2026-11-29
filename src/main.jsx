import React from "react";
import ReactDOM from "react-dom/client";
import AuthGate from "./AuthGate.jsx";
import SaveProspects from "./SaveProspects.jsx";
import "./styles/global.css";
import { startQuietUpdates } from "./lib/appUpdate.js";

// After a new version is published, a tab opened before it still asks for the old version's
// code files (Export's spreadsheet maker, OCR, ZIP lookups), which no longer exist. The website
// now updates itself quietly when idle, and reloads without a popup if that still happens.
startQuietUpdates();

// The "Save to TMS" bookmark opens /?save-prospects=1 in a small window: only that panel.
const savingProspects = new URLSearchParams(window.location.search).has("save-prospects");

ReactDOM.createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    {savingProspects ? <SaveProspects /> : <AuthGate />}
  </React.StrictMode>
);
