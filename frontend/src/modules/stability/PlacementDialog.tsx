import { useState } from "react";
import { Stack } from "@mui/material";
import { useTranslation } from "../../i18n";
import type { PlacementInput, ProtocolDetail, StorageCondition } from "../../services/stabilityService";
import { Choice, NumberField, StabilityForm, studyConditionLabel } from "./StabilityFields";
import { DateField } from "./ProtocolEditorPage";

export function PlacementDialog({ detail, conditions, onPlace, onClose }: {
  detail: ProtocolDetail; conditions: StorageCondition[]; onPlace: (input: PlacementInput) => Promise<void>; onClose: () => void;
}) {
  const { t } = useTranslation("stability");
  const [batch, setBatch] = useState("");
  const [condition, setCondition] = useState("");
  const [chamber, setChamber] = useState("");
  const [units, setUnits] = useState<number | null>(null);
  const [placementDate, setDate] = useState("");
  return <StabilityForm title={t("placementTitle", { number: detail.protocol.number })} submitLabel={t("recordPlacement")} close={onClose}
    dirty={[batch, condition, chamber, placementDate].some(Boolean) || units !== null}
    disabled={!batch || !condition || !chamber || units === null || !placementDate}
    submit={async () => {
      if (units !== null) await onPlace({
        batchId: Number(batch), studyConditionId: Number(condition), equipmentId: Number(chamber), units, placementDate
      });
    }}>
    <Stack spacing={2}>
      <Choice label={t("batch")} value={batch} onChange={setBatch}
        items={detail.batches.map(b => ({ value: String(b.id), label: b.batchNumber }))} />
      <Choice label={t("condition")} value={condition} onChange={setCondition}
        items={detail.conditions.map(c => ({
          value: String(c.id), label: studyConditionLabel(c, conditions.find(row => row.id === c.storageConditionId)?.name)
        }))} />
      <Choice label={t("chamber")} value={chamber} onChange={setChamber}
        items={detail.chambers.map(c => ({ value: String(c.id), label: `${c.code} · ${c.name}` }))} />
      <NumberField label={t("unitsPlaced")} value={units} onChange={setUnits} />
      <DateField required label={t("placementDate")} value={placementDate} onChange={setDate} />
    </Stack>
  </StabilityForm>;
}
