import { useState } from "react";
import { Alert, Box, Button, Stack, TextField } from "@mui/material";
import { ConfirmationDialog } from "../../components/ConfirmationDialog";
import { LabPage, RegisterTable } from "../../components/lab";
import { useAuth } from "../../contexts/AuthContext";
import { useTranslation } from "../../i18n";
import { stabilityService } from "../../services/stabilityService";
import type { StorageCondition, StorageConditionInput } from "../../services/stabilityService";
import { serverMessage } from "../../utils/errorMessage";
import { NumberField, numericStyle, ReadState, StabilityForm, Status } from "./StabilityFields";
import { useReturnFocus } from "./useReturnFocus";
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
  const [initial] = useState(() => JSON.stringify(value));
  return <StabilityForm title={t(condition ? "editCondition" : "newCondition")} submitLabel={t(condition ? "updateCondition" : "createCondition")} close={close}
    dirty={JSON.stringify(value) !== initial}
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

const focusPage = () => document.getElementById("stability-conditions");

export function ConditionsPage() {
  const { t } = useTranslation("stability");
  const { permissions } = useAuth();
  const manage = permissions.includes("Stability.Approve");
  const [edit, setEdit] = useState<StorageCondition | null>();
  const [toggle, setToggle] = useState<StorageCondition>();
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string>();
  const read = useStabilityRead(stabilityService.conditions);
  const { retry } = read;
  const blocked = read.stale;
  const { onFocusCapture, restore } = useReturnFocus(blocked, focusPage);
  function saved() {
    retry();
    restore();
  }
  function closeToggle() {
    setToggle(undefined);
    setRefusal(undefined);
  }
  return <Box id="stability-conditions" tabIndex={-1} onFocusCapture={onFocusCapture}
    aria-busy={blocked && !read.error ? true : undefined}>
  <LabPage title={t("storageConditions")}
    actions={manage && <Button disabled={blocked} onClick={() => setEdit(null)} variant="contained">{t("newCondition")}</Button>}>
    {blocked && (read.error
      ? <Alert severity="error" action={<Button onClick={retry}>{t("common:actions.retry")}</Button>}>
          {serverMessage(read.error) ?? t("loadError")} {t("reloadFailed")}
        </Alert>
      : <Box role="status">{t("reloading")}</Box>)}
    {read.error && !read.data ? <ReadState error={read.error} retry={retry} /> :
      <RegisterTable label={t("storageConditions")} tableKey="stability.conditions" rows={read.data ?? []} loading={!read.data} getRowId={row => row.id} empty={{ title: t("noConditions") }}
        columns={[
          { key: "code", label: t("code"), sortable: true },
          { key: "name", label: t("name"), sortable: true },
          { key: "temperatureC", label: t("temperature"), sortable: true, numeric: true, render: row => <Box component="span" sx={{ ...numericStyle, whiteSpace: "nowrap" }}>{t("temperatureValue", { value: row.temperatureC })}</Box> },
          { key: "temperatureToleranceC", label: t("temperatureTolerance"), numeric: true, render: row => <Box component="span" sx={{ ...numericStyle, whiteSpace: "nowrap" }}>{t("temperatureValue", { value: row.temperatureToleranceC })}</Box> },
          { key: "relativeHumidityPct", label: t("humidity"), numeric: true, render: row => row.relativeHumidityPct !== null ? <Box component="span" sx={{ ...numericStyle, whiteSpace: "nowrap" }}>{t("humidityValue", { value: row.relativeHumidityPct })}</Box> : "—" },
          { key: "relativeHumidityTolerancePct", label: t("humidityTolerance"), numeric: true, render: row => row.relativeHumidityTolerancePct !== null ? <Box component="span" sx={{ ...numericStyle, whiteSpace: "nowrap" }}>{t("humidityValue", { value: row.relativeHumidityTolerancePct })}</Box> : "—" },
          { key: "isActive", label: t("protocolStatus"), render: row => <Status value={row.isActive ? "Active" : "Inactive"} /> }
        ]}
        rowActions={manage && !blocked ? row => [
          { label: t("editCondition"), onClick: () => setEdit(row) },
          { label: t(row.isActive ? "deactivate" : "activate"), danger: row.isActive, onClick: () => setToggle(row) }
        ] : undefined} />}
    {edit !== undefined && <EditCondition condition={edit} close={() => setEdit(undefined)} changed={() => { setEdit(undefined); saved(); }} />}
    {toggle && <ConfirmationDialog open destructive={toggle.isActive} loading={busy}
      title={t(toggle.isActive ? "deactivate" : "activate")}
      message={<>
        {t("changeCondition", { name: toggle.name })}
        {refusal && <Alert severity="error" sx={{ mt: 2 }}>{refusal}</Alert>}
      </>} onCancel={closeToggle}
      onConfirm={async () => {
        setBusy(true);
        setRefusal(undefined);
        try {
          await stabilityService.setConditionActive(toggle.id, toggle.version, !toggle.isActive);
          closeToggle();
          saved();
        } catch (error) { setRefusal(serverMessage(error) ?? t("saveError")); }
        finally { setBusy(false); }
      }} />}
  </LabPage>
  </Box>;
}
