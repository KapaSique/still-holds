import "@astryxdesign/core/reset.css";
import "@astryxdesign/core/astryx.css";
import "@fontsource-variable/public-sans/index.css";
import "@fontsource/zilla-slab/latin-500.css";
import "@fontsource/zilla-slab/latin-600.css";
import "@fontsource/ibm-plex-mono/latin-400.css";
import { Theme } from "@astryxdesign/core/theme";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { stillHolds } from "./theme.ts";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Theme theme={stillHolds}>
      <App />
    </Theme>
  </StrictMode>,
);
