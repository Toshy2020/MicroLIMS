import HelpOutlineIcon from "@mui/icons-material/HelpOutlineOutlined";
import { Pill } from "../../../components/StatusBadge";
import { useTranslation } from "../../../i18n";
import { statusLabel, statusShape, statusTone } from "../../../theme/statusTokens";
import { isKnownPilotStatus, type PilotStatusKind } from "./pilotHelpers";

/**
 * Renders a sample or laboratory section status via the shared Pill with
 * text + icon shape + semantic token, preserving data-pilot-status-* attributes.
 * Known statuses use exact backend enum values without collapsing distinct values.
 * "Closed" uses neutral tone and ended shape from statusTokens (never a tick).
 * Unknown statuses show the exact server text in a wrapping neutral outline.
 */
export function PilotStatusBadge({
  status,
  kind = "sample"
}: {
  status: string;
  kind?: PilotStatusKind;
}) {
  const { t } = useTranslation(["common", "receiving"]);

  if (!isKnownPilotStatus(status, kind)) {
    return (
      <Pill
        tone="pending"
        outlined
        wrap
        data-pilot-status-kind="unknown"
        title={t("receiving:pilot.summary.unknownStatusNote")}
        icon={<HelpOutlineIcon sx={{ fontSize: 14, flexShrink: 0 }} aria-hidden="true" data-status-shape="unknown" />}
      >
        {status}
      </Pill>
    );
  }

  const tone = statusTone(status);
  return (
    <Pill
      tone={tone}
      shape={statusShape(status)}
      data-pilot-status-kind="known"
      data-pilot-status-tone={tone}
    >
      {statusLabel(status, t)}
    </Pill>
  );
}
