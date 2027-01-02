import "./zod-csp";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { CloudSupabaseAdapter } from "./adapters/cloud";
import { applyThemeMode, readStoredThemeMode } from "./theme";
import "./tokens.css";
import "./styles.css";

applyThemeMode(readStoredThemeMode());

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <App adapter={new CloudSupabaseAdapter()} />
    </StrictMode>
  );
}
