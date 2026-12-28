import { Box, Typography, Link as MuiLink, useTheme } from "@mui/material";
import { Link as RouterLink } from "react-router-dom";

interface SectionTitleProps {
  children: string;
  tabs?: { label: string; onClick?: () => void; to?: string }[];
  // 3 for a heading under another section.
  level?: 2 | 3;
  // No outer top margin, for a title at the top of its own card.
  flush?: boolean;
}

/**
 * @component SectionTitle
 * @status Stable
 * @purpose `.section-title` from the design - purple heading with `3px` left accent bar and optional inline
 * blue text-links (e.g. "Refresh" or route links like "View all").
 * @tokens Uses `theme.palette.primary.main` (`-0.01em` optical tracking).
 * @a11y Renders a sequential `<h2>` section heading (`<h3>` with `level={3}`); inline actions render as keyboard-operable `<button type="button">` or `<Link>`.
 */
export function SectionTitle({ children, tabs, level = 2, flush = false }: SectionTitleProps) {
  const theme = useTheme();
  return (
    <Box sx={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 1.25, mt: flush ? 0 : 3, mb: 1.25 }}>
      <Typography
        component={level === 3 ? "h3" : "h2"}
        variant="h6"
        sx={{
          ...(level === 3 ? { fontSize: 14 } : undefined),
          minWidth: 0,
          overflowWrap: "anywhere",
          color: theme.palette.primary.main,
          letterSpacing: "-0.01em",
          borderLeft: `3px solid ${theme.palette.primary.main}`,
          pl: 1.25,
          lineHeight: 1.25
        }}
      >
        {children}
      </Typography>
      {tabs?.map((t) =>
        t.to ? (
          <MuiLink
            key={t.label}
            component={RouterLink}
            to={t.to}
            sx={{ fontSize: 13, ml: 0.75 }}
            underline="hover"
          >
            {t.label}
          </MuiLink>
        ) : (
          <MuiLink
            key={t.label}
            component="button"
            type="button"
            onClick={t.onClick}
            sx={{ fontSize: 13, ml: 0.75 }}
            underline="hover"
          >
            {t.label}
          </MuiLink>
        )
      )}
    </Box>
  );
}
