import { Chip } from "@mui/material";
import { useTranslation } from "../../i18n";
import type { SampleStability } from "../../services/stabilityService";
import { monospaceFontFamily } from "../../theme/palette";

export function SampleStabilityChip({ stability }: { stability?: SampleStability | null }) {
  const { t } = useTranslation("stability");
  if (!stability) return null;
  return <Chip size="small" label={t("sampleChip", {
    protocol: stability.protocolNumber, condition: stability.conditionCode,
    months: stability.months, batch: stability.batchNumber
  })} sx={theme => ({
    fontFamily: monospaceFontFamily, fontVariantNumeric: "tabular-nums", height: "auto",
    bgcolor: theme.custom.status.info.bg, color: theme.custom.status.info.text,
    border: 1, borderColor: theme.custom.status.info.border,
    "& .MuiChip-label": { whiteSpace: "normal", overflowWrap: "anywhere" }
  })} />;
}
