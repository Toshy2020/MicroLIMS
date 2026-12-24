import { type ReactNode } from "react";
import { ThemeProvider } from "@mui/material/styles";
import { lightTheme } from "./index";

// Keep physical CoA and report output paper-light in either app mode.
export function PinnedLightTheme({ children }: { children: ReactNode }) {
  return <ThemeProvider theme={lightTheme}>{children}</ThemeProvider>;
}
