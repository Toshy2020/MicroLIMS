import { ThemeOptions } from "@mui/material/styles";
import { statusTonesByMode, countdownTokensByMode } from "./statusTokens";
import { chromeTokensByMode } from "./chromeTokens";
import type { FocusTokens } from "./theme";

// Reference ramps. Use the semantic palette and custom tokens in components.
const ref = {
  purple: {
    100: "#e9d5ff",
    200: "#d69ae4",
    250: "#c79ad6",
    300: "#c084c8",
    350: "#c17dd2",
    400: "#b070c5",
    450: "#a660b8",
    500: "#9b3fa8",
    550: "#8a4a9c",
    600: "#7b2d8e",
    700: "#631f74",
    750: "#5c2069",
    800: "#4a1a55"
  },
  neutral: {
    25: "#F4F6F8",
    50: "#EEF1F4",
    100: "#E7EBF0",
    125: "#E3E7EB",
    300: "#99A3B0",
    400: "#788491",
    450: "#77869A",
    600: "#5A6472",
    750: "#2C333E",
    800: "#212733",
    850: "#1A2027",
    875: "#1A1F27",
    900: "#12161C",
    950: "#0F1217",
    white: "#FFFFFF"
  },
  green: {
    300: "#4ade80",
    400: "#1baf7a",
    450: "#199e70",
    600: "#15803d",
    650: "#008300"
  },
  red: {
    200: "#f0a8a8",
    350: "#e87ba4",
    400: "#eb6834",
    450: "#d55181",
    500: "#d95926",
    600: "#dc2626"
  },
  amber: {
    400: "#eda100",
    600: "#c98500"
  },
  blue: {
    300: "#9085e9",
    400: "#3987e5",
    500: "#2a78d6",
    700: "#4a3aa7"
  }
} as const;

const surfaces = {
  light: { sunken: ref.neutral[50], raised: ref.neutral.white },
  dark: { sunken: ref.neutral[950], raised: ref.neutral[800] }
};

const borders = {
  light: { subtle: ref.neutral[125], strong: ref.neutral[400] },
  dark: { subtle: ref.neutral[750], strong: ref.neutral[450] }
};

const primary = {
  light: { main: ref.purple[600], dark: ref.purple[700], light: ref.purple[500] },
  dark: { main: ref.purple[300], dark: ref.purple[500], light: ref.purple[100] }
};

const focusDimensions = { width: 2, offset: 2 };
const focus = {
  light: { color: primary.light.main, ...focusDimensions },
  dark: { color: primary.dark.main, ...focusDimensions }
};

function focusVisibleStyles(ring: FocusTokens) {
  return {
    "*:focus-visible": {
      outline: `${ring.width}px solid ${ring.color}`,
      outlineOffset: `${ring.offset}px`
    }
  };
}

// Single-hue purple ramp for charts - kept per-mode so the darkest steps
// (which read fine on the light #f4f6f8 background) don't disappear
// against a near-black dark background.
// CATEGORICAL - identity, not magnitude. One hue per entity, assigned in a
// fixed order and never cycled.
//
// This used to be a five-step ramp of the single brand purple, which is a
// *sequential* scale: it encodes magnitude, so using it for categories
// asserted a ranking that does not exist, and adjacent steps of one hue are
// the hardest pairs to tell apart. Measured, that palette failed the
// lightness band, the chroma floor and the normal-vision separation floor in
// both modes (worst adjacent pair dE 8.3, where 15 is the floor), and its
// lightest step sat at 1.36:1 on a white card - effectively invisible.
//
// These two sets are validated against the real card surfaces (#FFFFFF and
// #1A1F27): all checks pass, worst adjacent pair dE 19.6 light / 19.3 dark.
// Seven slots covers the widest consumer (the Reports location donut, capped
// at seven server-side) so nothing has to wrap around.
const chartPaletteByMode = {
  light: [ref.blue[500], ref.red[400], ref.green[400], ref.amber[400], ref.red[350], ref.green[650], ref.blue[700]],
  dark:  [ref.blue[400], ref.red[500], ref.green[450], ref.amber[600], ref.red[450], ref.green[650], ref.blue[300]]
};

// SEQUENTIAL - for genuinely ordered data (pipeline stages, ranked bands),
// which is the job the old purple ramp was actually shaped for. Kept on the
// brand hue and re-stepped so each mode's shallow end still clears its own
// surface: on a dark card the *dark* end is the one that disappears, so the
// dark ramp starts mid-tone rather than near-black.
// Both validated as ordinal ramps: monotone lightness, >=0.06 L between
// steps, shallow end 2.33:1 (light) / 2.79:1 (dark) against the surface.
const chartSequentialByMode = {
  light: [ref.purple[250], ref.purple[400], ref.purple[500], ref.purple[600], ref.purple[750]],
  dark:  [ref.purple[100], ref.purple[200], ref.purple[350], ref.purple[450], ref.purple[550]]
};
// Shared across both modes - typography/shape/spacing/component shape
// don't change with theme, only color does.
// Controlled-document identifiers (SOP-QC-042, DOC-0000042, SHA-256 digests,
// revision numbers) are compared character by character by the people reading
// them, so they are set in a monospace face where 0/O and 1/l stay distinct and
// digits line up between table rows. Lived as a hardcoded "monospace" string at
// eleven call sites before this token existed, which meant no control over the
// fallback stack and no single place to change the treatment.
export const monospaceFontFamily =
  "'Cascadia Mono', Consolas, 'SF Mono', 'Roboto Mono', ui-monospace, monospace";

// Type scale. One step per job, so pages never pick sizes ad hoc:
//   h5        page title (PageHeader / LabPage)
//   h6        section / card title (SectionTitle, panel headers)
//   subtitle1 subsection title          subtitle2 field-group label
//   body1     form input text (kept at 16px so iOS does not zoom on focus)
//   body2     default reading text, table cells
//   caption   metadata, helper text     overline  sidebar group labels, KPI labels
// Two weights carry hierarchy (600 for headings/labels, 400 for text); 700 is
// reserved for the page title and numeric KPI values.
// Optical scaling: tighter tracking on display/headings (-0.02em to -0.01em),
// positive tracking on small captions/overlines (+0.01em to +0.08em).
export const appFontFamily = "'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";
export const printFontFamily = "'Inter', " + appFontFamily;

export const printTypographyOptions = {
  fontFamily: printFontFamily,
  h4: { fontSize: "1.5rem", fontWeight: 600, lineHeight: 1.25, letterSpacing: "-0.02em" },
  h5: { fontSize: "1.375rem", fontWeight: 700, lineHeight: 1.28, letterSpacing: "-0.015em" },
  h6: { fontSize: "1.0625rem", fontWeight: 600, lineHeight: 1.35, letterSpacing: "-0.01em" },
  subtitle1: { fontSize: "0.9375rem", fontWeight: 600, lineHeight: 1.45, letterSpacing: "-0.005em" },
  subtitle2: { fontSize: "0.8125rem", fontWeight: 600, lineHeight: 1.45 },
  body2: { fontSize: "0.875rem", lineHeight: 1.55 },
  caption: { fontSize: "0.75rem", lineHeight: 1.45, letterSpacing: "0.01em" },
  overline: { fontSize: "0.75rem", fontWeight: 600, letterSpacing: "0.08em", lineHeight: 1.6 },
  button: { textTransform: "none", fontWeight: 600, letterSpacing: "-0.005em" }
};

export const baseThemeOptions: ThemeOptions = {
  typography: {
    ...printTypographyOptions,
    fontFamily: appFontFamily,
    h1: { fontSize: "1.5rem", fontWeight: 600 },
    h2: { fontSize: "1.125rem", fontWeight: 600 },
    h3: { fontSize: "1rem", fontWeight: 600 }
  },
  shape: { borderRadius: 8 },
  components: {
    MuiCssBaseline: {
      styleOverrides: {
        // Users who ask the OS for less motion get none: collapses, drawer
        // slides and skeleton shimmer all finish instantly instead.
        "@media (prefers-reduced-motion: reduce)": {
          "*, *::before, *::after": {
            animationDuration: "0.01ms !important",
            animationIterationCount: "1 !important",
            transitionDuration: "0.01ms !important",
            scrollBehavior: "auto !important"
          }
        }
      }
    },
    MuiButton: {
      // Medium, not large: a data-dense LIMS screen with large buttons spent
      // a row of height on every toolbar. Medium still clears the 24px
      // WCAG 2.2 target size comfortably.
      defaultProps: { size: "medium", disableElevation: true },
      styleOverrides: {
        root: { textTransform: "none", borderRadius: 8, fontWeight: 600 }
      }
    },
    MuiChip: {
      styleOverrides: {
        root: { fontWeight: 600, fontSize: 12 }
      }
    },
    MuiTableCell: {
      styleOverrides: {
        root: { fontVariantNumeric: "tabular-nums" },
        head: { fontWeight: 600, whiteSpace: "nowrap", fontSize: "0.8125rem", lineHeight: 1.4 },
        sizeSmall: { padding: "6px 12px" }
      }
    },
    MuiTabs: {
      styleOverrides: { root: { minHeight: 44 } }
    },
    MuiTab: {
      styleOverrides: {
        root: { textTransform: "none", fontWeight: 600, fontSize: "0.875rem", minHeight: 44 }
      }
    },
    MuiToggleButton: {
      styleOverrides: { root: { textTransform: "none", fontWeight: 600 } }
    },
    MuiFormLabel: {
      styleOverrides: {
        // Required fields are marked with an asterisk in the error color so
        // the marker is visible before a validation failure, not only after.
        asterisk: ({ theme }) => ({ color: theme.palette.error.main })
      }
    },
    MuiDialog: {
      styleOverrides: {
        // On a phone the default 32px margins plus a fixed max width pushed
        // dialog actions off-screen; keep every dialog inside the viewport.
        paper: ({ theme }) => ({
          [theme.breakpoints.down("sm")]: {
            margin: 12,
            width: "calc(100% - 24px)",
            maxWidth: "calc(100% - 24px)",
            maxHeight: "calc(100% - 24px)"
          }
        })
      }
    },
    MuiDialogTitle: {
      defaultProps: { component: "div" },
      styleOverrides: { root: { fontSize: "1.0625rem", fontWeight: 600, lineHeight: 1.4 } }
    },
    MuiDialogActions: {
      styleOverrides: { root: { padding: "12px 24px", gap: 4, flexWrap: "wrap" } }
    },
    MuiAlert: {
      styleOverrides: { root: { borderRadius: 8, alignItems: "flex-start" } }
    },
    MuiTooltip: {
      styleOverrides: { tooltip: { fontSize: 12, lineHeight: 1.4 } }
    },
    MuiMenuItem: {
      styleOverrides: { root: { fontSize: "0.875rem" } }
    },
    MuiLink: {
      styleOverrides: { root: { textUnderlineOffset: "2px" } }
    }
  }
};

export const lightThemeOptions: ThemeOptions = {
  palette: {
    mode: "light",
    primary: primary.light,
    secondary: { main: ref.green[600] },
    error: { main: ref.red[600] },
    background: { default: ref.neutral[25], paper: ref.neutral.white },
    text: { primary: ref.neutral[850], secondary: ref.neutral[600] },
    divider: borders.light.subtle
  },
  typography: {
    h5: { color: ref.purple[800], fontWeight: 700 }
  },
  components: {
    // Without this, native form controls (the date-picker calendar icon
    // and "dd/mm/yyyy" placeholder text on <input type="date">, native
    // scrollbars, etc.) keep rendering with the browser's light-mode UA
    // styles even once the rest of the page has gone dark - MUI doesn't
    // set this on its own.
    MuiCssBaseline: {
      styleOverrides: {
        html: { colorScheme: "light" },
        ...focusVisibleStyles(focus.light)
      }
    },
    MuiButton: {
      styleOverrides: {
        // MUI v9 removed the containedPrimary style slot; the same element is
        // targeted through its variant + color classes instead.
        root: { "&.MuiButton-contained.MuiButton-colorPrimary:hover": { backgroundColor: ref.purple[700] } }
      }
    },
    MuiPaper: {
      styleOverrides: {
        // colorScheme here (not just on MuiCssBaseline's <html>) matters for
        // anything MUI portals to document.body - Dialog/Menu/Popover/Select
        // all render their Paper there, outside the DOM subtree any wrapping
        // element in this theme's own render tree could reach via CSS
        // inheritance, even though React context (and so the palette/colors)
        // still flows correctly through the portal. Without this, a Paper
        // rendered under a nested light ThemeProvider (e.g. PinnedLightTheme)
        // while the app-wide CssBaseline has set <html> to color-scheme:dark
        // keeps native form-control chrome (password input backgrounds,
        // autofill tint, etc.) rendering with dark UA defaults regardless of
        // the correct light palette colors MUI itself is applying.
        root: {
          borderRadius: 8,
          // Colored shadow technique: cool slate-tinted multi-layer elevation
          boxShadow: "0 1px 3px rgba(31, 35, 53, 0.05), 0 1px 2px rgba(31, 35, 53, 0.03)",
          colorScheme: "light",
          // Floating surfaces (menus, popovers, dialogs) need real elevation
          // to separate from the page they cover; cards stay nearly flat.
          "&.MuiPopover-paper, &.MuiDialog-paper": {
            boxShadow: "0 12px 28px -4px rgba(31, 35, 53, 0.14), 0 4px 10px -2px rgba(31, 35, 53, 0.07)"
          }
        }
      }
    }
  },
  custom: {
    bench: false,
    status: statusTonesByMode.light,
    countdown: countdownTokensByMode.light,
    chartPalette: chartPaletteByMode.light,
    chartSequential: chartSequentialByMode.light,
    surface: surfaces.light,
    border: borders.light,
    focus: focus.light,
    chrome: { ...chromeTokensByMode.light, tableHeaderBg: ref.neutral[25] }
  }
};

export const darkThemeOptions: ThemeOptions = {
  palette: {
    mode: "dark",
    // Purple brand hue preserved (not swapped for a different accent) -
    // lightened for legibility against a near-black background rather
    // than reusing the light-mode shade as-is.
    primary: primary.dark,
    secondary: { main: ref.green[300] },
    error: { main: ref.red[200] },
    background: { default: ref.neutral[900], paper: ref.neutral[875] },
    text: { primary: ref.neutral[100], secondary: ref.neutral[300] },
    divider: borders.dark.subtle
  },
  typography: {
    h5: { color: ref.purple[100], fontWeight: 700 }
  },
  components: {
    MuiCssBaseline: {
      styleOverrides: {
        html: { colorScheme: "dark" },
        ...focusVisibleStyles(focus.dark)
      }
    },
    MuiButton: {
      styleOverrides: {
        // See the light theme: v9 removed containedPrimary, so target the
        // variant + color classes.
        root: { "&.MuiButton-contained.MuiButton-colorPrimary:hover": { backgroundColor: ref.purple[500] } }
      }
    },
    MuiPaper: {
      styleOverrides: {
        // Mirrors the light theme's MuiPaper colorScheme (see that theme's
        // comment) - a no-op today since dark is already the ambient
        // <html> color-scheme, but keeps this theme self-consistent if a
        // future PinnedDarkTheme-style nesting is ever added.
        root: {
          borderRadius: 8,
          boxShadow: "0 1px 3px rgba(0,0,0,0.5), 0 1px 2px rgba(0,0,0,0.4)",
          colorScheme: "dark",
          "&.MuiPopover-paper, &.MuiDialog-paper": {
            boxShadow: "0 8px 24px rgba(0,0,0,0.6), 0 2px 6px rgba(0,0,0,0.45)"
          }
        }
      }
    }
  },
  custom: {
    bench: false,
    status: statusTonesByMode.dark,
    countdown: countdownTokensByMode.dark,
    chartPalette: chartPaletteByMode.dark,
    chartSequential: chartSequentialByMode.dark,
    surface: surfaces.dark,
    border: borders.dark,
    focus: focus.dark,
    chrome: { ...chromeTokensByMode.dark, tableHeaderBg: surfaces.dark.sunken }
  }
};
