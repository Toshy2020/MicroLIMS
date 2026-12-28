import { Typography, Box, useTheme } from "@mui/material";
import type { ReactNode } from "react";
import { useInRouterContext, useLocation } from "react-router-dom";
import { FavouriteStar } from "../modules/navigation/FavouriteStar";
import { canonicalFavouritePath, LAB_FAVOURITE_PATHS, type Favourite } from "../modules/navigation/favourites";
import { useProvidedLabAccess, useProvidedLandingSections, useProvidedMenuGroups } from "../modules/navigation/MenuGroupsContext";
import { findNavTrail } from "../routes/navigation";

/**
 * @component PageHeader
 * @status Stable
 * @purpose The one page title in the app: h1 + optional subtitle, with the page's primary action(s) on the right.
 * Actions wrap below the title on narrow screens instead of squeezing it, so they stay reachable on a phone.
 * LabPage composes this, so every module's header has the same anatomy.
 * @tokens Uses `theme.palette.primary.main` (`-0.015em` optical tracking) and `text.secondary` (`maxWidth: 72ch`).
 * @a11y Renders the single page-level `<h1>` landmark heading.
 */
// The star appears only when the current location is itself a menu page (or a
// detached landing section page) in the user's own menu. On lab-scoped pages
// carrying an accepted ?lab= parameter, the star stores that lab address.
export function usePageFavourite(): { favourite: Favourite; name: string } | null {
  const location = useLocation();
  const groups = useProvidedMenuGroups();
  const landingSections = useProvidedLandingSections();
  const labAccess = useProvidedLabAccess();
  if (!groups) return null;
  const trail = findNavTrail(groups, location.pathname, location.search);
  if (trail && trail.exact && trail.item.path) {
    const targetPath = LAB_FAVOURITE_PATHS.has(trail.item.path)
      ? canonicalFavouritePath(location.pathname, location.search, labAccess)
      : trail.item.path;
    if (targetPath === null) return null;
    const lab = targetPath.includes("?lab=")
      ? new URLSearchParams(targetPath.slice(targetPath.indexOf("?") + 1)).get("lab")
      : null;
    const name = lab ? `${trail.item.label} (${lab})` : trail.item.label;
    return { favourite: { t: "p", path: targetPath }, name };
  }
  const detached = landingSections.find((s) => s.path === location.pathname);
  if (detached && detached.path) {
    return { favourite: { t: "p", path: detached.path }, name: detached.label };
  }
  return null;
}

export function PageHeaderStar() {
  const page = usePageFavourite();
  return page && <FavouriteStar favourite={page.favourite} name={page.name} />;
}

export function PageHeader({
  title,
  subtitle,
  children,
  hideStar = false,
  titleAside,
  oneRow = false
}: {
  title: ReactNode;
  subtitle?: ReactNode;
  // Primary/secondary page actions.
  children?: ReactNode;
  // Suppress the favourite star on generic fallback pages such as Access not available.
  hideStar?: boolean;
  // A control that belongs to the whole page (the laboratory chooser), beside the title.
  titleAside?: ReactNode;
  // Keeps the actions beside the title (they are few and short) where they would wrap below it.
  oneRow?: boolean;
}) {
  const theme = useTheme();
  const inRouter = useInRouterContext();
  return (
    <Box
      sx={{
        mb: 2,
        display: "flex",
        justifyContent: "space-between",
        alignItems: "flex-start",
        flexWrap: oneRow ? "nowrap" : "wrap",
        columnGap: oneRow ? 1 : 2,
        rowGap: 1.5
      }}
    >
      <Box sx={{ minWidth: 0, flex: oneRow ? "1 1 0" : "1 1 320px" }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, flexWrap: "wrap" }}>
          <Typography
            component="h1"
            variant="h5"
            sx={{ color: theme.palette.primary.main, letterSpacing: "-0.015em", overflowWrap: "anywhere" }}
          >
            {title}
          </Typography>
          {inRouter && !hideStar && <PageHeaderStar />}
          {titleAside && <Box sx={{ marginInlineStart: 1.5 }}>{titleAside}</Box>}
        </Box>
        {subtitle && (
          <Typography
            variant="body2"
            sx={{ color: "text.secondary", mt: 0.5, maxWidth: "72ch", lineHeight: 1.55 }}
          >
            {subtitle}
          </Typography>
        )}
      </Box>
      {children && (
        <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: oneRow ? "nowrap" : "wrap", flexShrink: oneRow ? 0 : undefined }}>{children}</Box>
      )}
    </Box>
  );
}
