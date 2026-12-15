import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { CloudSupabaseAdapter } from "./adapters/cloud";
import "./styles.css";

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <App adapter={new CloudSupabaseAdapter()} />
    </StrictMode>
  );
}
