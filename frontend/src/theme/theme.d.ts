import "@mui/material/styles";
import { StatusTone, StatusToneTokens, CountdownTokens } from "./statusTokens";
import { ChromeTokens } from "./chromeTokens";

export interface FocusTokens {
  color: string;
  width: number;
  offset: number;
}

export interface CustomThemeTokens {
  status: Record<StatusTone, StatusToneTokens>;
  countdown: CountdownTokens;
  // Identity (categorical) vs order (sequential) - two different jobs, so
  // two different scales. Never use chartPalette for ordered data or
  // chartSequential for unrelated categories.
  chartPalette: string[];
  chartSequential: string[];
  chrome: ChromeTokens;
  surface: { sunken: string; raised: string };
  border: { subtle: string; strong: string };
  focus: FocusTokens;
  // True under the bench (shared tablet) theme. The only flag components may read.
  bench: boolean;
}

declare module "@mui/material/styles" {
  interface Theme {
    custom: CustomThemeTokens;
  }
  interface ThemeOptions {
    custom?: CustomThemeTokens;
  }
}
