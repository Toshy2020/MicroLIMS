import type { ReactNode } from "react";
import { Box, useTheme } from "@mui/material";
import { Theme } from "@mui/material/styles";
import BlockOutlinedIcon from "@mui/icons-material/BlockOutlined";
import CancelOutlinedIcon from "@mui/icons-material/CancelOutlined";
import CheckCircleOutlinedIcon from "@mui/icons-material/CheckCircleOutlined";
import ErrorOutlineOutlinedIcon from "@mui/icons-material/ErrorOutlineOutlined";
import HelpOutlineOutlinedIcon from "@mui/icons-material/HelpOutlineOutlined";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import ReportOutlinedIcon from "@mui/icons-material/ReportOutlined";
import ScheduleIcon from "@mui/icons-material/Schedule";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import type { TFunction } from "i18next";
import { useTranslation } from "../i18n";
import {
  isKnownStatus,
  statusLabel,
  statusShape,
  statusTone,
  TONE_DEFAULT_SHAPE,
  type StatusShape,
  type StatusTone
} from "../theme/statusTokens";

const ICON_SX = { fontSize: 14, flexShrink: 0 } as const;

// Shared color lookup so non-badge UI (e.g. the Result Level segmented
// buttons in ReportFilterPanel) can match badge colors exactly instead
// of duplicating the token map. Needs a theme param (not a hook) so it
// can be called from plain functions - pass `useTheme()`'s result.
export function statusColor(status: string, theme: Theme): string {
  return theme.custom.status[statusTone(status)].bg;
}

// Single icon component driven by semantic StatusShape (done, failed, alarm,
// warning, attention, info, waiting, ended). Icons are always aria-hidden.
export function ShapeIcon({ shape }: { shape: StatusShape }) {
  switch (shape) {
    case "done":
      return <CheckCircleOutlinedIcon sx={ICON_SX} aria-hidden="true" data-status-shape="done" />;
    case "failed":
      return <CancelOutlinedIcon sx={ICON_SX} aria-hidden="true" data-status-shape="failed" />;
    case "alarm":
      return <ReportOutlinedIcon sx={ICON_SX} aria-hidden="true" data-status-shape="alarm" />;
    case "warning":
      return <WarningAmberIcon sx={ICON_SX} aria-hidden="true" data-status-shape="warning" />;
    case "attention":
      return <ErrorOutlineOutlinedIcon sx={ICON_SX} aria-hidden="true" data-status-shape="attention" />;
    case "info":
      return <InfoOutlinedIcon sx={ICON_SX} aria-hidden="true" data-status-shape="info" />;
    case "ended":
      return <BlockOutlinedIcon sx={ICON_SX} aria-hidden="true" data-status-shape="ended" />;
    case "waiting":
    default:
      return <ScheduleIcon sx={ICON_SX} aria-hidden="true" data-status-shape="waiting" />;
  }
}

export interface PillProps {
  tone: StatusTone;
  /** Semantic icon shape; omit to use the tone's default shape. */
  shape?: StatusShape;
  /** Icon override: omit for the shape icon, pass `null` for no icon, or a custom node. */
  icon?: ReactNode | null;
  /** Visual size: "medium" (default, 12px) or "small" (11px). */
  size?: "small" | "medium";
  /** Allow text wrapping (used for unknown statuses so long server values never overflow). */
  wrap?: boolean;
  /** Neutral outline style (used for unknown statuses and MetaBadge). */
  outlined?: boolean;
  title?: string;
  "data-pilot-status-kind"?: string;
  "data-pilot-status-tone"?: string;
  children: ReactNode;
}

// One pill shape for every status/category/cause/meta badge and adapter in the
// app, so badge kinds can never drift apart in size, weight or padding. 12px
// semibold: status is the most important word in a laboratory row, so it is
// not set smaller than the table text around it. Icons are always aria-hidden
// so the accessible name comes purely from the visible text.
export function Pill({
  tone,
  shape,
  icon,
  size = "medium",
  wrap = false,
  outlined = false,
  title,
  "data-pilot-status-kind": dataPilotStatusKind,
  "data-pilot-status-tone": dataPilotStatusTone,
  children
}: PillProps) {
  const theme = useTheme();
  const tokens = outlined ? null : theme.custom.status[tone];
  const resolvedShape = shape ?? TONE_DEFAULT_SHAPE[tone];
  const resolvedIcon = icon === undefined ? <ShapeIcon shape={resolvedShape} /> : icon;

  return (
    <Box
      component="span"
      title={title}
      data-pilot-status-kind={dataPilotStatusKind}
      data-pilot-status-tone={dataPilotStatusTone}
      data-status-tone={outlined ? "neutral-outline" : tone}
      sx={{
        display: "inline-flex",
        alignItems: "center",
        gap: 0.5,
        px: size === "small" ? 0.75 : 1,
        py: 0.125,
        // 12px still draws a full pill on one line, and stays a neat box when the text wraps.
        borderRadius: wrap ? "12px" : 5,
        fontSize: size === "small" ? 11 : 12,
        fontWeight: 600,
        lineHeight: 1.5,
        verticalAlign: "middle",
        ...(wrap
          ? { whiteSpace: "normal", overflowWrap: "anywhere", maxWidth: "100%" }
          : { whiteSpace: "nowrap" }),
        ...(outlined || !tokens
          ? {
              color: "text.secondary",
              bgcolor: "transparent",
              border: "1px solid",
              borderColor: "divider"
            }
          : {
              color: tokens.text,
              bgcolor: tokens.bg,
              border: `1px solid ${tokens.border}`
            })
      }}
    >
      {resolvedIcon !== null && (
        <Box
          component="span"
          aria-hidden="true"
          sx={{
            display: "inline-flex",
            alignItems: "center",
            flexShrink: 0,
            ...(icon === undefined ? { lineHeight: 0 } : {})
          }}
        >
          {resolvedIcon}
        </Box>
      )}
      {children}
    </Box>
  );
}

export interface StatusBadgeProps {
  status: string;
  label?: string;
  /** Optional semantic icon shape override. */
  shape?: StatusShape;
  /** Optional icon override; pass `null` to omit the icon (e.g. in printed/PDF views). */
  icon?: ReactNode | null;
}

// .type-badge pill from the design, driven off a status string. `label`
// overrides the display text while `status` still drives the color and shape
// lookup - for cases like TaskUrgency where the raw enum value ("DueSoon")
// isn't fit to show a user, but should keep its own color. Unknown statuses
// render the exact server text in a wrapping neutral outline with a
// question-mark icon.
export function StatusBadge({ status, label, shape, icon }: StatusBadgeProps) {
  const { t } = useTranslation("common");
  if (!isKnownStatus(status)) {
    return (
      <Pill
        tone="pending"
        outlined
        wrap
        icon={
          icon === undefined ? (
            <HelpOutlineOutlinedIcon sx={ICON_SX} aria-hidden="true" data-status-shape="unknown" />
          ) : (
            icon
          )
        }
      >
        {label ?? status}
      </Pill>
    );
  }
  return (
    <Pill tone={statusTone(status)} shape={shape ?? statusShape(status)} icon={icon}>
      {label ?? statusLabel(status, t)}
    </Pill>
  );
}

export interface ToneBadgeProps {
  tone: StatusTone;
  label: string;
  /** Optional semantic icon shape override when tone default contradicts the label. */
  shape?: StatusShape;
  /** Optional icon override; omit for tone default shape, pass `null` for none. */
  icon?: ReactNode | null;
  /** Allow text wrapping instead of nowrap (e.g. long server display sentences). */
  wrap?: boolean;
}

// An explicit tone for statuses that have no entry in the status map
// ("Disabled", "Current", "Legacy-only"): same pill, chosen meaning.
export function ToneBadge({ tone, label, shape, icon, wrap }: ToneBadgeProps) {
  return (
    <Pill tone={tone} shape={shape} icon={icon} wrap={wrap}>
      {label}
    </Pill>
  );
}

// Type and configuration facts - a role's type, "System", "Enforced" -
// describe what a record is, not where it stands, so they get a neutral
// outline rather than a status colour. Sharing the green of "Active" or
// "Approved" made a system role and an approved test look alike.
// `locked` adds a lock for records the user cannot change.
export function MetaBadge({ label, locked }: { label: string; locked?: boolean }) {
  return (
    <Pill
      tone="pending"
      outlined
      icon={locked ? <LockOutlinedIcon sx={{ fontSize: 13, flexShrink: 0 }} aria-hidden="true" /> : null}
    >
      {label}
    </Pill>
  );
}

// .cause-badge pill from the design (purple tone). Describes what a record is, not its state: no status icon.
export function CauseBadge({ label }: { label: string }) {
  return (
    <Pill tone="purple" icon={null}>
      {label}
    </Pill>
  );
}

// .badge-RM / badge-Product / badge-PM from the design. Backend sends
// the full SampleCategory enum name; map it down to the mockup's
// short codes (falls back to the raw category for Water/EM/etc).
const categoryDisplayMap: Record<string, string> = {
  RawMaterial: "RM",
  FinishedProduct: "Product",
  PackagingMaterial: "PM",
  EnvironmentalMonitoring: "EM",
  AfterCleaning: "AC"
};

const categoryToneMap: Record<string, StatusTone> = {
  RawMaterial: "info",
  FinishedProduct: "notDetected",
  PackagingMaterial: "action",
  EnvironmentalMonitoring: "purple",
  Water: "inconclusive",
  AfterCleaning: "detected",
  GPT: "pending",
  ReferenceStrain: "pale"
};

export function categoryLabel(category: string, t?: TFunction): string {
  const fallback = categoryDisplayMap[category] ?? category;
  if (!t) return fallback;
  return t(`sampleCategoryShort.${category}`, { ns: "common", defaultValue: fallback });
}

// Describes sample category, not status: no status icon.
export function CategoryBadge({ category }: { category: string }) {
  const { t } = useTranslation("common");
  return (
    <Pill tone={categoryToneMap[category] ?? "pending"} icon={null}>
      {categoryLabel(category, t)}
    </Pill>
  );
}
