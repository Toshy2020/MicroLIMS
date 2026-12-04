import { useState } from "react";
import { Button, Stack, TextField } from "@mui/material";
import { toast } from "sonner";
import { ConfirmationDialog } from "../../components/ConfirmationDialog";
import { LabPage, RegisterTable } from "../../components/lab";
import { useAuth } from "../../contexts/AuthContext";
import { useTranslation } from "../../i18n";
import { stabilityService } from "../../services/stabilityService";
import type { StorageCondition, StorageConditionInput } from "../../services/stabilityService";
import { serverMessage } from "../../utils/errorMessage";
import { NumberField, ReadState, StabilityForm, Status } from "./StabilityFields";
import { useStabilityRead } from "./useStabilityRead";

const empty: StorageConditionInput = {
  code: "", name: "", temperatureC: 0, temperatureToleranceC: 0,
  relativeHumidityPct: null, relativeHumidityTolerancePct: null
};

function EditCondition({ condition, close, changed }: {
  condition: StorageCondition | null; close: () => void; changed: () => void;
}) {
  const { t } = useTranslation("stability");
  const [value, setValue] = useState<StorageConditionInput>(() => condition ? {
    code: condition.code, name: condition.name, temperatureC: condition.temperatureC, temperatureToleranceC: condition.temperatureToleranceC,
    relativeHumidityPct: condition.relativeHumidityPct, relativeHumidityTolerancePct: condition.relativeHumidityTolerancePct
  } : empty);
  return <StabilityForm title={t(condition ? "editCondition" : "newCondition")} submitLabel={t("common:actions.save")} close={close}
    submit={async () => {
      if (condition) await stabilityService.updateCondition(condition.id, condition.version, value);
      else await stabilityService.createCondition(value);
      changed();
    }}>
    <Stack spacing={2}>
      <TextField required label={t("code")} value={value.code} onChange={e => setValue({ ...value, code: e.target.value })} />
      <TextField required label={t("name")} value={value.name} onChange={e => setValue({ ...value, name: e.target.value })} />
      <NumberField label={t("temperature")} value={value.temperatureC} onChange={v => setValue({ ...value, temperatureC: v ?? 0 })} />
      <NumberField label={t("temperatureTolerance")} value={value.temperatureToleranceC} onChange={v => setValue({ ...value, temperatureToleranceC: v ?? 0 })} />
      <NumberField optional label={t("humidity")} value={value.relativeHumidityPct} onChange={v => setValue({ ...value, relativeHumidityPct: v })} />
      <NumberField optional label={t("humidityTolerance")} value={value.relativeHumidityTolerancePct} onChange={v => setValue({ ...value, relativeHumidityTolerancePct: v })} />
    </Stack>
  </StabilityForm>;
}

export function ConditionsPage() {
  const { t } = useTranslation("stability");
  const { permissions } = useAuth();
  const manage = permissions.includes("Stability.Approve");
  const [edit, setEdit] = useState<StorageCondition | null>();
  const [toggle, setToggle] = useState<StorageCondition>();
  const [busy, setBusy] = useState(false);
  const { result, retry } = useStabilityRead(stabilityService.conditions);
  return <LabPage title={t("storageConditions")}
    actions={manage && <Button onClick={() => setEdit(null)} variant="contained">{t("newCondition")}</Button>}>
    {result?.error ? <ReadState error={result.error} retry={retry} /> :
      <RegisterTable tableKey="stability.conditions" rows={result?.data ?? []} loading={!result} getRowId={row => row.id} empty={{ title: t("noConditions") }}
        columns={[
          { key: "code", label: t("code"), sortable: true },
          { key: "name", label: t("name"), sortable: true },
          { key: "temperatureC", label: t("temperature"), sortable: true, numeric: true },
          { key: "temperatureToleranceC", label: t("temperatureTolerance"), numeric: true },
          { key: "relativeHumidityPct", label: t("humidity"), numeric: true },
          { key: "relativeHumidityTolerancePct", label: t("humidityTolerance"), numeric: true },
          { key: "isActive", label: t("protocolStatus"), render: row => <Status value={row.isActive ? "Active" : "Inactive"} /> }
        ]}
        rowActions={manage ? row => [
          { label: t("editCondition"), onClick: () => setEdit(row) },
          { label: t(row.isActive ? "deactivate" : "activate"), danger: row.isActive, onClick: () => setToggle(row) }
        ] : undefined} />}
    {edit !== undefined && <EditCondition condition={edit} close={() => setEdit(undefined)} changed={() => { setEdit(undefined); retry(); }} />}
    {toggle && <ConfirmationDialog open destructive={toggle.isActive} loading={busy}
      title={t(toggle.isActive ? "deactivate" : "activate")}
      message={t("changeCondition", { name: toggle.name })} onCancel={() => setToggle(undefined)}
      onConfirm={async () => {
        setBusy(true);
        try {
          await stabilityService.setConditionActive(toggle.id, toggle.version, !toggle.isActive);
          setToggle(undefined);
          retry();
        } catch (error) { toast.error(serverMessage(error) ?? t("saveError")); }
        finally { setBusy(false); }
      }} />}
  </LabPage>;
}
