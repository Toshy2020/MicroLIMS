import React from "react";
import ReactDOM from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router-dom";
import { ThemeModeProvider } from "./theme/ThemeModeContext";
import { BenchModeProvider } from "./theme/BenchModeContext";
import { appRoutes } from "./appRoutes";
import { AppErrorBoundary } from "./components/AppErrorBoundary";
import { installGlobalErrorHandlers } from "./services/errorReporter";
import { registerServiceWorker } from "./pwa/registerServiceWorker";

// Catches what React never sees: async callbacks, event handlers and
// rejected promises. Installed before render so a crash during the very
// first mount is still reported.
installGlobalErrorHandlers();
registerServiceWorker();

// Data routing lets the builder block navigation while it has unsaved edits.
const router = createBrowserRouter(appRoutes());

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {/* Outside the providers on purpose: a crash in ThemeModeProvider or
        AuthProvider is exactly the kind that used to white-screen the app,
        and a boundary nested inside them could not catch it. */}
    <AppErrorBoundary>
      <BenchModeProvider>
      <ThemeModeProvider>
        <RouterProvider router={router} />
      </ThemeModeProvider>
      </BenchModeProvider>
    </AppErrorBoundary>
  </React.StrictMode>
);
