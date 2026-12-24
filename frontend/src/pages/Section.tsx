import { Box } from "@mui/material";
import { Navigate, useLocation, useParams } from "react-router-dom";
import { PageCard } from "../components/PageCard";
import { PageHeader } from "../components/PageHeader";
import { SectionTitle } from "../components/SectionTitle";
import { useLandingSections, useMenuGroups } from "../hooks/useMenuGroups";
import { useSectionCounters } from "../hooks/useSectionCounters";
import type { MenuItem } from "../routes/menuConfig";
import { DETACHED_LANDING_GROUPS, groupLabel, groupPath, resolveLegacyGroupSlug } from "../routes/navigation";
import { BreadcrumbLabel } from "../components/breadcrumbContext";
import { useTranslation } from "../i18n";
import { useMenuText } from "../routes/menuText";

function hasPath(item: MenuItem): item is MenuItem & { path: string } {
  return typeof item.path === "string" && item.path.length > 0;
}

const cardGridSx = {
  listStyle: "none",
  m: 0,
  p: 0,
  display: "grid",
  gap: 2,
  gridTemplateColumns: "repeat(auto-fill, minmax(min(100%, 250px), 1fr))"
} as const;

// Landing page of a laboratory section (/sections/*) or menu group (/groups/*):
// one card per page the user may open in it, filtered by the same permissions,
// lab membership and areas as the sidebar. Legacy /groups/* slugs redirect to
// the new group holding their main content.
export function SectionPage() {
  const { t } = useTranslation();
  const menu = useMenuText();
  const { pathname } = useLocation();
  const { slug } = useParams<{ slug?: string }>();
  const groups = useMenuGroups();
  const landingSections = useLandingSections();

  const section = landingSections.find((i) => i.children && i.path === pathname);
  const group = section ? undefined : groups.find((g) => groupPath(g.groupName) === pathname);
  const legacyGroupTarget =
    !section && !group && pathname.startsWith("/groups/") && slug
      ? resolveLegacyGroupSlug(slug, groups)
      : null;

  // Hooks run before any early return; a section without a counter source (or a group page) gets no figures.
  const counters = useSectionCounters(section?.counterSource);

  if (legacyGroupTarget && legacyGroupTarget !== pathname) {
    return <Navigate to={legacyGroupTarget} replace />;
  }

  if (!section && !group) {
    return (
      <>
        <BreadcrumbLabel label={t("nav.sectionNotAvailable")} />
        <PageHeader title={t("nav.sectionNotAvailable")} subtitle={t("nav.sectionNotAvailableBody")} />
      </>
    );
  }

  const inSidebar = section
    ? groups.some((g) => g.items.some((i) => i.path === section.path))
    : false;
  const hasDetachedTrail = section?.path ? section.path in DETACHED_LANDING_GROUPS : false;
  const Icon = section?.icon;
  const title = section ? menu.label(section.label) : groupLabel(menu.group(group!.groupName));

  if (section) {
    const pages = (section.children ?? [])
      .filter(hasPath)
      .sort((a, b) => Number(!!b.featured) - Number(!!a.featured));

    return (
      <>
        {/* Sections in the sidebar or detached landing pages with a group trail already end the breadcrumb. */}
        {!inSidebar && !hasDetachedTrail && <BreadcrumbLabel label={title} />}
        <PageHeader
          title={
            <Box component="span" sx={{ display: "inline-flex", alignItems: "center", gap: 1.25 }}>
              {Icon && <Icon />}
              {title}
            </Box>
          }
          subtitle={t("nav.sectionPageCount", { count: pages.length })}
        />
        <Box component="ul" sx={cardGridSx}>
          {pages.map((page) => (
            <Box component="li" key={page.path} sx={{ display: "flex", gridColumn: page.featured ? { sm: "span 2" } : undefined }}>
              <PageCard page={page} counters={page.counterKey ? counters[page.counterKey] : undefined} />
            </Box>
          ))}
        </Box>
      </>
    );
  }

  const directPages = group!.items
    .filter((i): i is MenuItem & { path: string } => hasPath(i) && !i.children)
    .sort((a, b) => Number(!!b.featured) - Number(!!a.featured));
  const parentSections = group!.items.filter((i) => i.children && i.children.length > 0 && !i.path);
  const childPageCount = parentSections.reduce((sum, parent) => sum + (parent.children?.filter(hasPath).length ?? 0), 0);
  const realPageCount = directPages.length + childPageCount;

  const overviewPages = landingSections.filter(
    (s): s is MenuItem & { path: string } => hasPath(s) && DETACHED_LANDING_GROUPS[s.path] === group!.groupName
  );

  return (
    <>
      <BreadcrumbLabel label={title} />
      <PageHeader
        title={title}
        subtitle={t("nav.sectionPageCount", { count: realPageCount })}
      />
      {directPages.length > 0 && (
        <Box component="ul" sx={cardGridSx}>
          {directPages.map((page) => (
            <Box component="li" key={page.path} sx={{ display: "flex", gridColumn: page.featured ? { sm: "span 2" } : undefined }}>
              <PageCard page={page} />
            </Box>
          ))}
        </Box>
      )}
      {parentSections.map((parent) => {
        const children = (parent.children ?? []).filter(hasPath);
        if (children.length === 0) return null;
        return (
          <Box component="section" key={parent.label}>
            <SectionTitle>{menu.label(parent.label)}</SectionTitle>
            <Box component="ul" sx={cardGridSx}>
              {children.map((child) => (
                <Box component="li" key={child.path} sx={{ display: "flex", gridColumn: child.featured ? { sm: "span 2" } : undefined }}>
                  <PageCard page={child} />
                </Box>
              ))}
            </Box>
          </Box>
        );
      })}
      {overviewPages.length > 0 && (
        <Box component="section">
          <SectionTitle>{t("nav.overviewPages")}</SectionTitle>
          <Box component="ul" sx={cardGridSx}>
            {overviewPages.map((page) => (
              <Box component="li" key={page.path} sx={{ display: "flex" }}>
                <PageCard page={page} />
              </Box>
            ))}
          </Box>
        </Box>
      )}
    </>
  );
}
