import { useState } from "react";
import { Alert, Button, Stack } from "@mui/material";
import { useTranslation } from "../../i18n";
import { AppDialog } from "../../components/AppDialog";
import { SignatureDialog } from "../../components/SignatureDialog";
import type { Chamber, Pull, PullInput } from "../../services/stabilityService";
import { Choice, NumberField, StabilityForm, Status } from "./StabilityFields";
import type { Fact } from "./recordContext";
import { RecordFacts } from "./recordContext";

export function PullDialog({ protocolNumber, pull, facts, chambers, justificationMeaning, canJustify, onPull, onClose }: {
  protocolNumber?: string; pull: Pull; facts: Fact[]; chambers: Chamber[]; justificationMeaning: string; canJustify: boolean;
  onPull: (input: PullInput) => Promise<void>; onClose: () => void;
}) {
  const { t } = useTranslation("stability");
  const [equipment, setEquipment] = useState("");
  const [units, setUnits] = useState<number | null>(null);
  const [sign, setSign] = useState(false);
  const [justification, setJustification] = useState("");
  const chamber = chambers.find(c => String(c.id) === equipment);
  const expiryGate = chamber?.calibrationCurrent === false;

  // The server says whether this pull can be recorded now. If not, there is nothing to enter.
  if (!pull.canPullNow) return <AppDialog open title={protocolNumber ? t("windowTitle", { number: protocolNumber }) : t("window")} onClose={onClose}
    actions={<Button onClick={onClose}>{t("common:actions.close")}</Button>}>
    <Stack spacing={2} sx={{ alignItems: "flex-start" }}>
      <RecordFacts facts={facts} />
      <Status value={pull.status} />
      {pull.pullBlockedReason && <Alert severity="info" sx={{ width: "100%" }}>
        {t(`gate.${pull.pullBlockedReason.split(".").pop()}`, { defaultValue: pull.pullBlockedReason })}
      </Alert>}
    </Stack>
  </AppDialog>;

  if (sign && chamber && units !== null) return <SignatureDialog open focusCancel
    stepName={t("recordPull")}
    confirmLabel={t("signature.pullConfirm")}
    details={{
      facts: [
        ...(protocolNumber ? [{ label: t("protocol"), value: protocolNumber }] : []),
        ...facts,
        { label: t("chamber"), value: `${chamber.code} · ${chamber.name}` },
        { label: t("unitsTaken"), value: String(units) }
      ],
      warning: t("calibrationSign")
    }}
    meaningStatement={justificationMeaning}
    showComment commentRequired comment={justification} commentLabel={t("justification")} onCommentChange={setJustification}
    onCancel={() => setSign(false)} onConfirm={password => onPull({ equipmentId: chamber.id, unitsTaken: units, justification, password })} />;

  return <StabilityForm title={protocolNumber ? t("recordPullTitle", { number: protocolNumber }) : t("recordPull")} close={onClose} submitLabel={t("recordPull")}
    dirty={equipment !== "" || units !== null || justification !== ""} disabled={!chamber || units === null || (expiryGate && !canJustify)}
    submit={async () => {
      if (!chamber || units === null) return;
      if (expiryGate) { if (canJustify) setSign(true); }
      else await onPull({ equipmentId: chamber.id, unitsTaken: units });
    }}>
    <Stack spacing={2}>
      <RecordFacts facts={facts} />
      <Choice label={t("chamber")} value={equipment} onChange={setEquipment}
        items={chambers.map(c => ({ value: String(c.id), label: `${c.code} · ${c.name}` }))} />
      <NumberField label={t("unitsTaken")} value={units} onChange={setUnits} />
      {expiryGate && <Alert severity="warning">{t(canJustify ? "calibrationSign" : "calibrationLocked")}</Alert>}
    </Stack>
  </StabilityForm>;
}
