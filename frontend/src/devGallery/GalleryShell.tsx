import { useCallback, useEffect, useLayoutEffect, useRef, type ReactNode } from "react";
import { CacheProvider } from "@emotion/react";
import { CssBaseline, GlobalStyles, ThemeProvider, type Theme } from "@mui/material";
import { I18nextProvider } from "react-i18next";
import { Toaster } from "sonner";
import { AuthProvider } from "../contexts/AuthContext";
import { i18n } from "../i18n";
import { ltrCache, rtlCache } from "../i18n/LanguageProvider";
import { getTheme } from "../theme";
import { BenchModeProvider, useBenchMode } from "../theme/BenchModeContext";
import type { GalleryDensityMode, GalleryDirectionMode, GalleryThemeMode } from "./types";

interface GalleryShellProps {
  mode: GalleryThemeMode;
  density: GalleryDensityMode;
  direction: GalleryDirectionMode;
  children: ReactNode;
}

// Keeps BenchModeContext aligned with the gallery's density control without
// overwriting localStorage before the user changes density.
function BenchModeSync({ bench }: { bench: boolean }) {
  const { benchMode, setBenchMode } = useBenchMode();
  const hasSyncedInitialRef = useRef(false);

  useEffect(() => {
    if (!hasSyncedInitialRef.current) {
      hasSyncedInitialRef.current = true;
      if (benchMode !== bench) {
        setBenchMode(bench);
      }
      return;
    }
    if (benchMode !== bench) {
      setBenchMode(bench);
    }
  }, [bench, benchMode, setBenchMode]);

  return null;
}

// Reuses getTheme(mode, bench), BenchModeProvider, ltrCache/rtlCache and the
// same RTL GlobalStyles rule as LanguageProvider, without mounting
// StoredLanguageSource (which would fetch user UI state when a token exists).
export function GalleryShell({ mode, density, direction, children }: GalleryShellProps) {
  const bench = density === "bench";

  useLayoutEffect(() => {
    document.documentElement.lang = "en";
    document.documentElement.dir = direction;
  }, [direction]);

  const withDirection = useCallback(
    (outer: Theme): Theme => ({ ...outer, direction }),
    [direction]
  );

  const theme = getTheme(mode, bench);

  return (
    <BenchModeProvider>
      <BenchModeSync bench={bench} />
      <I18nextProvider i18n={i18n}>
        <CacheProvider value={direction === "rtl" ? rtlCache : ltrCache}>
          <ThemeProvider theme={theme}>
            <ThemeProvider theme={withDirection}>
              <CssBaseline />
              {direction === "rtl" && (
                <GlobalStyles
                  styles={{
                    "html[dir='rtl'] *:not([dir='ltr']):not([dir='ltr'] *)": {
                      letterSpacing: "normal !important",
                      textTransform: "none !important",
                    },
                  }}
                />
              )}
              <Toaster position="top-right" richColors closeButton theme={mode} />
              <AuthProvider>{children}</AuthProvider>
            </ThemeProvider>
          </ThemeProvider>
        </CacheProvider>
      </I18nextProvider>
    </BenchModeProvider>
  );
}
