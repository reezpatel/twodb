import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { TwoDbAuthProvider, RequireTwoDbAuth } from "@twodb/twodb-shared-frontend";
import "@twodb/blocks/styles.css";
import { App } from "./App.js";
import { nativeAuth } from "./lib/runtime";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <TwoDbAuthProvider nativeAuth={nativeAuth}>
      <RequireTwoDbAuth>
        <App />
      </RequireTwoDbAuth>
    </TwoDbAuthProvider>
  </StrictMode>,
);
