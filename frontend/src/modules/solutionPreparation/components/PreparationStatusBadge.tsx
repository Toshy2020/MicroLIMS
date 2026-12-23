import React from "react";
import HourglassEmptyOutlinedIcon from "@mui/icons-material/HourglassEmptyOutlined";
import CheckCircleOutlinedIcon from "@mui/icons-material/CheckCircleOutlined";
import EventBusyOutlinedIcon from "@mui/icons-material/EventBusyOutlined";
import DeleteOutlineOutlinedIcon from "@mui/icons-material/DeleteOutlineOutlined";
import CancelOutlinedIcon from "@mui/icons-material/CancelOutlined";
import HelpOutlineOutlinedIcon from "@mui/icons-material/HelpOutlineOutlined";
import { Pill } from "../../../components/StatusBadge";
import { useTranslation } from "../../../i18n";
import type { StatusTone } from "../../../theme/statusTokens";
import type { SolutionPreparationStatus } from "../types";

interface Props {
  status: SolutionPreparationStatus | string;
  size?: "small" | "medium";
}

interface StatusMeta {
  label: string;
  tone: StatusTone;
  icon: React.ReactElement;
}

/**
 * Thin adapter over shared Pill preserving solution preparation's local tones
 * (Prepared=notDetected, Discarded=action, Cancelled=pending).
 */
export function PreparationStatusBadge({ status, size = "small" }: Props) {
  const { t } = useTranslation("solutionPreparation");
  const iconSx = { fontSize: size === "small" ? 13 : 14, flexShrink: 0 } as const;

  const meta: Record<SolutionPreparationStatus, StatusMeta> = {
    InProgress: {
      label: t("statuses.InProgress"),
      tone: "info",
      icon: <HourglassEmptyOutlinedIcon sx={iconSx} aria-hidden="true" />
    },
    Prepared: {
      label: t("statuses.Prepared"),
      tone: "notDetected",
      icon: <CheckCircleOutlinedIcon sx={iconSx} aria-hidden="true" />
    },
    Expired: {
      label: t("statuses.Expired"),
      tone: "detected",
      icon: <EventBusyOutlinedIcon sx={iconSx} aria-hidden="true" />
    },
    Discarded: {
      label: t("statuses.Discarded"),
      tone: "action",
      icon: <DeleteOutlineOutlinedIcon sx={iconSx} aria-hidden="true" />
    },
    Cancelled: {
      label: t("statuses.Cancelled"),
      tone: "pending",
      icon: <CancelOutlinedIcon sx={iconSx} aria-hidden="true" />
    }
  };

  if (!Object.prototype.hasOwnProperty.call(meta, status)) {
    return (
      <Pill
        size={size}
        tone="pending"
        outlined
        wrap
        icon={<HelpOutlineOutlinedIcon sx={iconSx} aria-hidden="true" data-status-shape="unknown" />}
      >
        {String(status)}
      </Pill>
    );
  }

  const current = meta[status as SolutionPreparationStatus];

  return (
    <Pill size={size} tone={current.tone} icon={current.icon}>
      {current.label}
    </Pill>
  );
}
