import type { ReactNode } from "react";
import type { RouteObject } from "react-router-dom";
import App from "./App";
import { SystemStatusProvider } from "./contexts/SystemStatusContext";
import { AuthProvider } from "./contexts/AuthContext";
import { LanguageProvider } from "./i18n/LanguageProvider";
import { LiveProvider } from "./contexts/LiveContext";
import { AppErrorBoundary } from "./components/AppErrorBoundary";

// The boundary sits inside the route element, so a crash in the providers or
// in the app reaches the app's own fallback instead of React Router's default
// "Unexpected Application Error" page (which can show a stack trace). The
// outer boundary in main.tsx still covers the theme and bench providers.
// `app` is injectable only so a test can make the tree crash.
export function appRoutes(app: ReactNode = <App />): RouteObject[] {
  return [{
    path: "*",
    element: (
      <AppErrorBoundary>
        <SystemStatusProvider>
          <AuthProvider>
            <LanguageProvider>
              <LiveProvider>{app}</LiveProvider>
            </LanguageProvider>
          </AuthProvider>
        </SystemStatusProvider>
      </AppErrorBoundary>
    )
  }];
}
