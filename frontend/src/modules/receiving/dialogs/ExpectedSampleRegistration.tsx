import { useEffect, useState, type FormEvent } from "react";
import { Alert, Autocomplete, Button, MenuItem, Stack, TextField } from "@mui/material";
import { FloatingDialog } from "../../../components/FloatingDialog";
import { useTranslation } from "../../../i18n";
import { monospaceFontFamily } from "../../../theme/palette";
import { erpService, type ExpectedSample } from "../../../services/erpService";
import { masterDataOptions } from "../../../services/masterDataOptions";
import { CustomerSelect } from "../../../components/CustomerPicker";
import { getErrorMessage } from "../../../utils/errorMessage";
import type { CreatedSampleRef, NamedOption } from "../types/receivingTypes";

export function ExpectedSampleRegistration({ expected, onClose, onSuccess }: {
  expected: ExpectedSample;
  onClose: () => void;
  onSuccess: (created: CreatedSampleRef[]) => void;
}) {
  const { t } = useTranslation("admin");
  const { t: receiving } = useTranslation("receiving");
  const [options, setOptions] = useState<{ causes: NamedOption[]; samplers: NamedOption[]; stages: NamedOption[] }>();
  const [customerId, setCustomerId] = useState(expected.customerId ?? null);
  const [sampledBy, setSampledBy] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const abort = new AbortController();
    const signal = abort.signal;
    Promise.all([
      masterDataOptions.getCausesOfTesting(signal), masterDataOptions.getSamplers(signal),
      masterDataOptions.getProductionStages(signal),
    ]).then(([causes, samplers, stages]) => {
      if (!signal.aborted) setOptions({ causes, samplers, stages });
    }).catch(failure => {
      if (!signal.aborted) setError(getErrorMessage(failure, t("erp.loadFailed")));
    }).finally(() => {
      if (!signal.aborted) setLoading(false);
    });
    return () => abort.abort();
  }, [t]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !options || !sampledBy.trim()) return;
    const form = new FormData(event.currentTarget);
    const value = (name: string) => String(form.get(name) ?? "").trim();
    setBusy(true);
    setError("");
    try {
      const sample = await erpService.receiveExpected(expected.id, {
        sampleQuantity: value("quantity"), causeOfTestingId: Number(value("cause")), sampledBy: sampledBy.trim(),
        controlNumber: expected.controlNumber ?? (value("control") || undefined), productionStage: value("stage") || undefined,
        grade: value("grade") || undefined,
        ...(customerId !== null ? { customerId } : {}),
      });
      onSuccess([sample]);
      onClose();
    } catch (failure) {
      setError(getErrorMessage(failure, t("erp.actionFailed")));
    } finally {
      setBusy(false);
    }
  }

  const readOnly = { input: { readOnly: true } };
  const readOnlyMono = { input: { readOnly: true, sx: { fontFamily: monospaceFontFamily } } };
  const readOnlyTabular = { input: { readOnly: true, sx: { fontVariantNumeric: "tabular-nums" } } };
  return <FloatingDialog open busy={busy} title={t("erp.registerExpected")} onClose={() => { if (!busy) onClose(); }} actions={<>
    <Button disabled={busy} onClick={onClose}>{receiving("newSample.cancel")}</Button>
    <Button form="receive-expected-form" type="submit" variant="contained" loading={busy || loading}
      disabled={!options || !sampledBy.trim()}>{t("erp.receive")}</Button>
  </>}>
    <Stack component="form" id="receive-expected-form" spacing={2} onSubmit={save}>
      {error && <Alert severity="error">{error}</Alert>}
      <TextField label={t("erp.lot")} value={expected.inspectionLotNumber} slotProps={readOnlyMono} />
      <TextField label={t("erp.item")} value={`${expected.itemCode} · ${expected.itemName}`} slotProps={readOnly} />
      <TextField label={t("erp.batch")} value={expected.batchNumber} slotProps={readOnlyMono} />
      <TextField label={t("erp.control")} name="control" defaultValue={expected.controlNumber ?? ""} slotProps={expected.controlNumber ? readOnlyMono : undefined} />
      {expected.mfgDate && <TextField label={t("erp.manufactured")} value={expected.mfgDate.slice(0, 10)} slotProps={readOnlyTabular} />}
      {expected.expDate && <TextField label={t("erp.expires")} value={expected.expDate.slice(0, 10)} slotProps={readOnlyTabular} />}
      {expected.quantity !== null && <TextField label={t("erp.lotQuantity")}
        value={`${expected.quantity}${expected.unit ? ` ${expected.unit}` : ""}`} slotProps={readOnlyTabular} />}
      <CustomerSelect value={customerId} existing={expected.customerId} onChange={setCustomerId}
        clearable={expected.customerId == null} disabled={busy} />
      <TextField required name="quantity" label={t("erp.quantity")} />
      {options && <>
        <TextField required select name="cause" label={t("erp.cause")} defaultValue="">
          <MenuItem value="">{t("erp.selectCause")}</MenuItem>
          {options.causes.map(cause => <MenuItem key={cause.id} value={cause.id}>{cause.name}</MenuItem>)}
        </TextField>
        <Autocomplete freeSolo options={options.samplers.map(sampler => sampler.name)} inputValue={sampledBy}
          onInputChange={(_, value) => setSampledBy(value)}
          renderInput={params => <TextField {...params} required label={t("erp.sampledBy")} />} />
        <TextField select name="stage" label={t("erp.stage")} defaultValue="">
          <MenuItem value="">{t("erp.none")}</MenuItem>
          {options.stages.map(stage => <MenuItem key={stage.id} value={stage.name}>{stage.name}</MenuItem>)}
        </TextField>
        <TextField name="grade" label={t("erp.grade")} />
      </>}
    </Stack>
  </FloatingDialog>;
}
