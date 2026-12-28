import { useState } from "react";
import { Alert, Stack, TextField } from "@mui/material";
import { useTranslation } from "../../i18n";
import { SignatureDialog } from "../../components/SignatureDialog";
import { formatLabCalendarDate } from "../../utils/formatDate";
import type { Chamber, Pull, ReplaceVoidedInput } from "../../services/stabilityService";
import { Choice, NumberField, StabilityForm } from "./StabilityFields";
import type { Fact } from "./recordContext";
import { RecordFacts } from "./recordContext";

// The reason becomes part of a deviation; the server refuses a longer one (Stability.ReasonTooLong), so the field stops at the same limit.
const REASON_LIMIT = 3000;

// A pull whose sample was voided is replaced by a new pull of the same time point. The server decides whether a late
// reason is needed (replaceNeedsLateReason) and whether the chamber calibration needs a justification; one password
// signs every reason that applies, and a refusal keeps everything the user entered.
export function ReplaceVoidedDialog({ protocolNumber, pull, facts, chambers, canManage, lateMeaning, justificationMeaning, onReplace, onClose }: {
  protocolNumber?: string; pull: Pull; facts: Fact[]; chambers: Chamber[]; canManage: boolean; lateMeaning: string; justificationMeaning: string;
  onReplace: (input: ReplaceVoidedInput) => Promise<void>; onClose: () => void;
}) {
  const { t } = useTranslation("stability");
  const [equipment, setEquipment] = useState("");
  const [units, setUnits] = useState<number | null>(null);
  const [lateReason, setLateReason] = useState("");
  const [justification, setJustification] = useState("");
  const [sign, setSign] = useState(false);
  const chamber = chambers.find(c => String(c.id) === equipment);
  const late = pull.replaceNeedsLateReason === true;
  const expiryGate = chamber?.calibrationCurrent === false;
  const needsSignature = late || expiryGate;
  const locked = needsSignature && !canManage;
  const incomplete = !chamber || units === null || (late && !lateReason.trim()) || (expiryGate && !justification.trim());
  const statement = [late ? lateMeaning : null, expiryGate ? justificationMeaning : null].filter(Boolean).join(" ");

  const warningText = [
    late ? t("lateReplacementWarning", { date: formatLabCalendarDate(pull.windowEnd) }) : null,
    expiryGate ? t("calibrationSign") : null
  ].filter(Boolean).join(" ");

  if (sign && chamber && units !== null) return <SignatureDialog open
    stepName={t("replaceVoided")}
    confirmLabel={t("signature.replaceConfirm")}
    details={{
      facts: [
        ...(protocolNumber ? [{ label: t("protocol"), value: protocolNumber }] : []),
        ...facts,
        { label: t("chamber"), value: `${chamber.code} · ${chamber.name}` },
        { label: t("unitsTaken"), value: String(units) },
        ...(late && expiryGate ? [{ label: t("justification"), value: justification.trim() }] : [])
      ],
      ...(late
        ? { reason: { label: t("lateReason"), value: lateReason.trim() } }
        : expiryGate
          ? { reason: { label: t("justification"), value: justification.trim() } }
          : {}),
      ...(warningText ? { warning: warningText } : {})
    }}
    meaningStatement={statement}
    onCancel={() => setSign(false)}
    onConfirm={password => onReplace({
      equipmentId: chamber.id, unitsTaken: units, password,
      ...(late ? { lateReason } : {}), ...(expiryGate ? { justification } : {})
    })} />;

  return <StabilityForm title={protocolNumber ? t("replaceVoidedTitleNamed", { number: protocolNumber }) : t("replaceVoidedTitle")} close={onClose} submitLabel={needsSignature ? t("continue") : t("replaceVoided")}
    dirty={equipment !== "" || units !== null || lateReason !== "" || justification !== ""} disabled={incomplete || locked}
    submit={async () => {
      if (!chamber || units === null || incomplete || locked) return;
      if (needsSignature) setSign(true);
      else await onReplace({ equipmentId: chamber.id, unitsTaken: units });
    }}>
    <Stack spacing={2}>
      <RecordFacts facts={facts} />
      {pull.retestSampleVoided && pull.voidedRetestReference
        ? <Alert severity="info">{t("replacesVoidedRetest", { sample: pull.voidedRetestReference })}</Alert>
        : pull.sampleReference && <Alert severity="info">{t("replacesVoided", { sample: pull.sampleReference })}</Alert>}
      <Choice label={t("chamber")} value={equipment} onChange={setEquipment}
        items={chambers.map(c => ({ value: String(c.id), label: `${c.code} · ${c.name}` }))} />
      <NumberField label={t("unitsTaken")} value={units} onChange={setUnits} />
      {late && <Alert severity="warning">{t(canManage ? "lateReplacementWarning" : "lateReplacementLocked", { date: formatLabCalendarDate(pull.windowEnd) })}</Alert>}
      {late && <TextField required multiline label={t("lateReason")} value={lateReason} onChange={e => setLateReason(e.target.value)}
        helperText={t("reasonLimit", { max: REASON_LIMIT })} slotProps={{ htmlInput: { maxLength: REASON_LIMIT } }} />}
      {expiryGate && <Alert severity="warning">{t(canManage ? "calibrationSign" : "calibrationLocked")}</Alert>}
      {expiryGate && <TextField required multiline label={t("justification")} value={justification} onChange={e => setJustification(e.target.value)} />}
    </Stack>
  </StabilityForm>;
}

// No replacement can be pulled (for example no units are left): the time point is closed as missed. The reason is
// entered first, then signed with the password; a refusal keeps the reason.
export function CloseMissedDialog({ protocolNumber, facts, meaning, onClose, onConfirm }: {
  protocolNumber?: string; facts: Fact[]; meaning: string; onClose: () => void; onConfirm: (reason: string, password: string) => Promise<void>;
}) {
  const { t } = useTranslation("stability");
  const [reason, setReason] = useState("");
  const [sign, setSign] = useState(false);
  if (sign) return <SignatureDialog open focusCancel confirmColor="error"
    stepName={t("closeMissedTitle")}
    confirmLabel={t("signature.closeMissedConfirm")}
    details={{
      facts: [
        ...(protocolNumber ? [{ label: t("protocol"), value: protocolNumber }] : []),
        ...facts
      ],
      reason: { label: t("closeMissedReason"), value: reason.trim() },
      warning: t("closeMissedHelp")
    }}
    meaningStatement={meaning} onCancel={() => setSign(false)}
    onConfirm={password => onConfirm(reason.trim(), password)} />;
  return <StabilityForm title={protocolNumber ? t("closeMissedTitleNamed", { number: protocolNumber }) : t("closeMissedTitle")} close={onClose} submitLabel={t("continue")} dirty={reason !== ""} disabled={!reason.trim()}
    submit={async () => setSign(true)}>
    <Stack spacing={2}>
      <RecordFacts facts={facts} />
      <Alert severity="warning">{t("closeMissedHelp")}</Alert>
      <TextField required multiline label={t("closeMissedReason")} value={reason} onChange={e => setReason(e.target.value)}
        helperText={t("reasonLimit", { max: REASON_LIMIT })} slotProps={{ htmlInput: { maxLength: REASON_LIMIT } }} />
    </Stack>
  </StabilityForm>;
}
