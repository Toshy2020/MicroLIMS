import { useMemo, type ReactNode } from "react";
import { createTheme, ThemeProvider, useTheme, type Theme } from "@mui/material/styles";
import { appFontFamily, printTypographyOptions } from "./palette";

const legacyTypography = createTheme({ typography: printTypographyOptions }).typography;

function withPrintTypography(theme: Theme): Theme {
  if (theme.typography.fontFamily !== appFontFamily) return theme;
  return {
    ...theme,
    typography: {
      ...legacyTypography,
      h5: { ...legacyTypography.h5, color: theme.typography.h5.color }
    }
  };
}

// Scope the pre-D5 typography and Inter-first font stack to printable document roots.
export function PrintTypography({ children }: { children: ReactNode }) {
  const theme = useTheme();
  const scopedTheme = useMemo(() => withPrintTypography(theme), [theme]);
  if (scopedTheme === theme) return children;
  return <ThemeProvider theme={scopedTheme}>{children}</ThemeProvider>;
}
