import { Box, ButtonBase, Typography, alpha } from "@mui/material";
import { Link } from "react-router-dom";
import type { MenuItem } from "../routes/menuConfig";
import type { SectionCounter } from "../services/sectionCountersService";
import { useMenuText } from "../routes/menuText";

// A link to a page, drawn as a card with its icon and one-line description.
// Section and group landing pages and the admin dashboard use it; a
// featured card (a lab's sample workspace) is wider, with a brand accent
// edge and a filled icon tile. It keeps the same white surface as the
// others: a solid purple card made its plain neighbours look disabled.
// `counters`: live figures for the page ("3 overdue"), drawn under the
// description; a figure that needs attention takes its tone's colour.
export function PageCard({ page, counters }: { page: MenuItem & { path: string }; counters?: SectionCounter[] }) {
  const menu = useMenuText();
  const Icon = page.icon;
  const featured = !!page.featured;

  return (
    <ButtonBase
      component={Link}
      to={page.path}
      focusRipple
      sx={(t) => ({
        flex: 1,
        display: "flex",
        alignItems: featured ? "center" : "flex-start",
        justifyContent: "flex-start",
        textAlign: "start",
        gap: 2,
        p: featured ? 2.75 : 2.25,
        borderRadius: 3,
        border: "1px solid",
        borderColor: featured ? alpha(t.palette.primary.main, 0.45) : "divider",
        borderInlineStart: featured ? `4px solid ${t.palette.primary.main}` : undefined,
        bgcolor: "background.paper",
        color: "text.primary",
        transition: t.transitions.create(["border-color", "background-color", "box-shadow"], { duration: 180 }),
        "& .page-card-tile": {
          transition: t.transitions.create(["background-color", "color"], { duration: 180 })
        },
        "&:hover, &.Mui-focusVisible": {
          borderColor: alpha(t.palette.primary.main, 0.55),
          boxShadow: `0 4px 14px ${alpha(t.palette.primary.main, 0.12)}`,
          "& .page-card-tile": { bgcolor: "primary.main", color: "primary.contrastText" }
        },
        "&.Mui-focusVisible": { outline: `2px solid ${t.palette.primary.main}`, outlineOffset: 2 },
        "@media (prefers-reduced-motion: reduce)": { transition: "none", "& .page-card-tile": { transition: "none" } }
      })}
    >
      {Icon && (
        <Box
          className="page-card-tile"
          aria-hidden
          sx={(t) => ({
            flexShrink: 0,
            width: featured ? 52 : 44,
            height: featured ? 52 : 44,
            borderRadius: 2,
            display: "grid",
            placeItems: "center",
            bgcolor: featured ? "primary.main" : alpha(t.palette.primary.main, 0.09),
            color: featured ? "primary.contrastText" : "primary.main"
          })}
        >
          <Icon fontSize={featured ? "large" : "medium"} />
        </Box>
      )}
      <Box sx={{ minWidth: 0 }}>
        <Typography component="h2" sx={{ fontSize: featured ? 18 : 15.5, fontWeight: 600, lineHeight: 1.3 }}>
          {menu.label(page.label)}
        </Typography>
        {page.description && (
          <Typography
            variant="body2"
            sx={{ mt: 0.5, lineHeight: 1.5, color: "text.secondary" }}
          >
            {page.description}
          </Typography>
        )}
        {counters && counters.length > 0 && (
          <Box sx={{ display: "flex", flexWrap: "wrap", columnGap: 1.5, rowGap: 0.25, mt: 1 }}>
            {counters.map((c) => (
              <Typography key={c.label} component="span" sx={{ fontSize: 13, color: "text.secondary", whiteSpace: "nowrap" }}>
                <Box
                  component="span"
                  sx={(t) => ({
                    fontWeight: 700,
                    fontVariantNumeric: "tabular-nums",
                    color: c.value > 0 && c.tone !== "pending" ? t.custom.status[c.tone].text : "text.primary"
                  })}
                >
                  {c.value}
                </Box>{" "}
                {c.label}
              </Typography>
            ))}
          </Box>
        )}
      </Box>
    </ButtonBase>
  );
}
