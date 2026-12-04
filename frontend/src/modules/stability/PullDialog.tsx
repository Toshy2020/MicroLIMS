import { useState } from "react";
import { Alert, Stack, Typography } from "@mui/material";
import { useTranslation } from "../../i18n";
import { SignatureDialog } from "../../components/SignatureDialog";
import type { Chamber, Pull, PullInput } from "../../services/stabilityService";
import { Choice, NumberField, numericStyle, StabilityForm } from "./StabilityFields";

export function PullDialog({ pull, chambers, justificationMeaning, canJustify, onPull, onClose }: {
  pull: Pull; chambers: Chamber[]; justificationMeaning: string; canJustify: boolean;
  onPull: (input: PullInput) => Promise<void>; onClose: () => void;
}) {
  const { t } = useTranslation("stability");
  const [equipment, setEquipment] = useState("");
  const [units, setUnits] = useState<number | null>(null);
  const [sign, setSign] = useState(false);
  const [justification, setJustification] = useState("");
  const chamber = chambers.find(c => String(c.id) === equipment);
  const expiryGate = chamber?.calibrationCurrent === false;

  if (sign && chamber && units !== null) return <SignatureDialog open focusCancel
    meaningStatement={justificationMeaning}
    showComment commentRequired comment={justification} commentLabel={t("justification")} onCommentChange={setJustification}
    onCancel={() => setSign(false)} onConfirm={password => onPull({ equipmentId: chamber.id, unitsTaken: units, justification, password })} />;

  return <StabilityForm title={t("recordPull")} close={onClose} submitLabel={t("recordPull")}
    disabled={!pull.canPullNow || !chamber || units === null || (expiryGate && !canJustify)}
    submit={async () => {
      if (!pull.canPullNow || !chamber || units === null) return;
      if (expiryGate) { if (canJustify) setSign(true); }
      else await onPull({ equipmentId: chamber.id, unitsTaken: units });
    }}>
    <Stack spacing={2}>
      <Typography sx={numericStyle}>{t("pullWindow", { from: pull.windowStart, to: pull.windowEnd })}</Typography>
      {pull.pullBlockedReason && <Alert severity="info">
        {t(`gate.${pull.pullBlockedReason.split(".").pop()}`, { defaultValue: pull.pullBlockedReason })}
      </Alert>}
      <Choice label={t("chamber")} value={equipment} onChange={setEquipment}
        items={chambers.map(c => ({ value: String(c.id), label: `${c.code} · ${c.name}` }))} />
      <NumberField label={t("unitsTaken")} value={units} onChange={setUnits} />
      {expiryGate && <Alert severity="warning">{t(canJustify ? "calibrationSign" : "calibrationLocked")}</Alert>}
    </Stack>
  </StabilityForm>;
}
