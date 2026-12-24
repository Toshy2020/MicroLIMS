import type { ReactElement, ReactNode } from "react";
import { Box, Typography, useTheme, type ButtonProps } from "@mui/material";
import { useInRouterContext } from "react-router-dom";
import type { ActionAvailability } from "../../hooks/useActionAvailability";
import { monospaceFontFamily } from "../../theme/palette";
import { AvailabilityFailedNotice, GatedAction } from "../GatedAction";
import { Ltr } from "../Ltr";
import { PageHeaderStar } from "../PageHeader";

export type RecordHeaderHeadingLevel = "h1" | "h2" | "span";

export interface RecordHeaderMetaItem {
  key: string;
  label: ReactNode;
  value: ReactNode;
}

export type RecordHeaderAction =
  | {
      key: string;
      element: ReactElement<ButtonProps>;
      gate: { action: string; availability: ActionAvailability };
    }
  | {
      key: string;
      element: ReactNode;
      gate?: undefined;
    };

export interface RecordHeaderProps {
  /** Record identifier: rendered in monospace LTR, never truncated, always selectable. */
  identifier?: ReactNode;
  /** Heading text while the record has no identifier yet: normal font, follows the text's own direction. */
  title?: ReactNode;
  /** Optional record display name, title, or subtitle. */
  name?: ReactNode;
  /** Render `name` inline before `identifier` inside the heading (normal font/bidi) rather than as a subtitle line. */
  nameInHeading?: boolean;
  /** Optional label stating what kind of record this is. */
  kind?: ReactNode;
  /** Semantic heading element: "h1" on pages, "h2" in drawers, "span" beside (never inside) a dialog title, because the header renders block elements. */
  headingLevel: RecordHeaderHeadingLevel;
  /** Suppress the favourite star on h1 pages when inappropriate. */
  hideStar?: boolean;
  /** Existing badge nodes, rendered in the exact order given. */
  badges?: ReactNode[];
  /** Label/value metadata pairs rendered as a semantic `<dl>`. */
  meta?: RecordHeaderMetaItem[];
  /** Record actions in reading order. A gated element must be the button itself: GatedAction sets props on it. */
  actions?: RecordHeaderAction[];
  /** Existing entry point (button or section link) for record history. */
  historyAction?: ReactNode;
  /** Existing entry point (button or link) for record signatures. */
  signaturesAction?: ReactNode;
  /** Notices about the record (cancelled, read-only, changed, returned): directly below title and status, before the details. */
  banner?: ReactNode;
}

/**
 * @component RecordHeader
 * @purpose Shared heading block for a single record on a page, in a drawer, or in a dialog title.
 * Preserves server-decided status badges, metadata values, gated action reasons, and existing
 * history/signature entry points without deriving, translating, or hiding them.
 * @a11y Renders the requested heading level, wraps the identifier in `<bdi dir="ltr">`, renders
 * metadata as `<dl>`/`<dt>`/`<dd>`, keeps focus order equal to reading order, and emits at most
 * one unavailable-reasons notice per header.
 */
export function RecordHeader({
  identifier,
  title,
  name,
  nameInHeading = false,
  kind,
  headingLevel,
  hideStar = false,
  badges,
  meta,
  actions,
  historyAction,
  signaturesAction,
  banner
}: RecordHeaderProps) {
  const theme = useTheme();
  const inRouter = useInRouterContext();

  const hasIdentifier = identifier != null && identifier !== false && identifier !== "";
  const hasBadges = Boolean(badges && badges.length > 0);
  const hasActions = Boolean(actions && actions.length > 0);
  const hasEntryPoints = Boolean(historyAction || signaturesAction);
  const hasMeta = Boolean(meta && meta.length > 0);

  // Notice appears at most once per header even when multiple gated actions share or hold failed availability.
  const firstFailedAvailability = actions?.find((item) => item.gate?.availability.failed)?.gate?.availability ?? null;

  const headingVariant = headingLevel === "h1" ? "h5" : headingLevel === "h2" ? "h6" : "subtitle1";

  return (
    <Box
      sx={{
        display: "flex",
        flexDirection: "column",
        gap: 1.5,
        minWidth: 0,
        maxWidth: "100%"
      }}
    >
      <Box
        sx={{
          display: "flex",
          flexDirection: { xs: "column", sm: "row" },
          flexWrap: { xs: "nowrap", sm: "wrap" },
          justifyContent: "space-between",
          alignItems: { xs: "stretch", sm: "flex-start" },
          columnGap: 2,
          rowGap: 1.5,
          minWidth: 0
        }}
      >
        <Box sx={{ minWidth: 0, flex: { xs: "0 1 auto", sm: "1 1 320px" } }}>
          {kind != null && kind !== false && (
            <Typography
              variant="overline"
              component="div"
              sx={{ color: "text.secondary", lineHeight: 1.3, mb: 0.25, overflowWrap: "anywhere" }}
            >
              {kind}
            </Typography>
          )}
          <Box sx={{ display: "flex", alignItems: "flex-start", gap: 0.5, minWidth: 0, flexWrap: "wrap" }}>
            <Typography
              component={headingLevel}
              variant={headingVariant}
              sx={{
                fontFamily: nameInHeading || !hasIdentifier ? theme.typography.fontFamily : monospaceFontFamily,
                fontWeight: 700,
                color: headingLevel === "h1" ? theme.palette.primary.main : "text.primary",
                letterSpacing: headingLevel === "h1" ? "-0.015em" : undefined,
                overflowWrap: "anywhere",
                wordBreak: "break-word",
                userSelect: "text",
                m: 0,
                minWidth: 0
              }}
            >
              {nameInHeading && name != null && name !== false && name !== "" && (
                <>
                  <Box component="span">{name}</Box>{" "}
                </>
              )}
              {hasIdentifier ? (
                <Box
                  component="span"
                  sx={{
                    fontFamily: monospaceFontFamily,
                    ...(nameInHeading ? { fontSize: "0.75em", color: "text.secondary" } : {})
                  }}
                >
                  <Ltr>{identifier}</Ltr>
                </Box>
              ) : (
                <bdi>{title}</bdi>
              )}
            </Typography>
            {inRouter && headingLevel === "h1" && !hideStar && <PageHeaderStar />}
          </Box>
          {!nameInHeading && name != null && name !== false && name !== "" && (
            <Typography
              component="div"
              variant="body2"
              sx={{
                color: "text.secondary",
                mt: 0.5,
                maxWidth: "72ch",
                lineHeight: 1.55,
                overflowWrap: "anywhere"
              }}
            >
              {name}
            </Typography>
          )}
          {hasBadges && (
            <Box
              sx={{
                display: "flex",
                alignItems: "center",
                flexWrap: "wrap",
                gap: 1,
                mt: 1,
                minWidth: 0
              }}
            >
              {badges}
            </Box>
          )}
        </Box>

        {(hasActions || hasEntryPoints || firstFailedAvailability) && (
          <Box
            sx={{
              display: "flex",
              flexDirection: "column",
              alignItems: { xs: "flex-start", sm: "flex-end" },
              gap: 1,
              maxWidth: "100%",
              minWidth: 0
            }}
          >
            {(hasActions || hasEntryPoints) && (
              <Box
                sx={{
                  display: "flex",
                  alignItems: "flex-start",
                  justifyContent: { xs: "flex-start", sm: "flex-end" },
                  flexWrap: "wrap",
                  gap: 1,
                  maxWidth: "100%"
                }}
              >
                {actions?.map((item) =>
                  item.gate ? (
                    <GatedAction
                      key={item.key}
                      action={item.gate.action}
                      availability={item.gate.availability}
                      notice={false}
                    >
                      {item.element}
                    </GatedAction>
                  ) : (
                    <Box key={item.key} sx={{ display: "inline-flex", maxWidth: "100%" }}>
                      {item.element}
                    </Box>
                  )
                )}
                {historyAction && (
                  <Box sx={{ display: "inline-flex", maxWidth: "100%" }}>{historyAction}</Box>
                )}
                {signaturesAction && (
                  <Box sx={{ display: "inline-flex", maxWidth: "100%" }}>{signaturesAction}</Box>
                )}
              </Box>
            )}
            {firstFailedAvailability && (
              <AvailabilityFailedNotice availability={firstFailedAvailability} />
            )}
          </Box>
        )}
      </Box>

      {banner != null && banner !== false && (
        <Box sx={{ minWidth: 0, maxWidth: "100%" }}>{banner}</Box>
      )}

      {hasMeta && (
        <Box
          component="dl"
          sx={{
            display: "flex",
            flexWrap: "wrap",
            columnGap: 3,
            rowGap: 1.5,
            m: 0,
            p: 0,
            minWidth: 0
          }}
        >
          {meta!.map((item) => (
            <Box key={item.key} sx={{ minWidth: 0, maxWidth: "100%" }}>
              <Typography
                component="dt"
                variant="caption"
                sx={{ display: "block", color: "text.secondary", overflowWrap: "anywhere" }}
              >
                {item.label}
              </Typography>
              <Typography
                component="dd"
                variant="body2"
                sx={{
                  m: 0,
                  fontVariantNumeric: "tabular-nums",
                  overflowWrap: "anywhere",
                  minWidth: 0
                }}
              >
                {item.value}
              </Typography>
            </Box>
          ))}
        </Box>
      )}
    </Box>
  );
}
