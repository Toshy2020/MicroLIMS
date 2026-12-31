import { useEffect, useRef, useState, type FormEvent } from "react";
import { Alert, Autocomplete, Box, Button, MenuItem, Stack, TextField, Typography } from "@mui/material";
import { DateField } from "../../../components/DateField";
import { FloatingDialog } from "../../../components/FloatingDialog";
import { useTranslation } from "../../../i18n";
import { monospaceFontFamily } from "../../../theme/palette";
import { erpService, type ExpectedSample } from "../../../services/erpService";
import { masterDataOptions } from "../../../services/masterDataOptions";
import { CustomerSelect } from "../../../components/CustomerPicker";
import { getErrorMessage } from "../../../utils/errorMessage";
import { formatLabCalendarDate } from "../../../utils/formatDate";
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
  const [quantity, setQuantity] = useState("");
  const [cause, setCause] = useState("");
  // A missing field is marked once it was left, or asked for with "Next missing field".
  const [marked, setMarked] = useState<string[]>([]);
  const form = useRef<HTMLFormElement>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const sapMfg = expected.mfgDate?.slice(0, 10) ?? "";
  const sapExp = expected.expDate?.slice(0, 10) ?? "";
  // Dates that break the rule must be corrected; others only when the receiver says they are wrong.
  const sapBroken = Boolean(sapMfg && sapExp && sapExp <= sapMfg);
  const [correcting, setCorrecting] = useState(sapBroken);
  const [mfgDate, setMfgDate] = useState(sapMfg);
  const [expDate, setExpDate] = useState(sapExp);
  const [mfgIncomplete, setMfgIncomplete] = useState(false);
  const [expIncomplete, setExpIncomplete] = useState(false);
  const [reason, setReason] = useState("");
  const mfgChanged = mfgDate !== sapMfg;
  const expChanged = expDate !== sapExp;
  const datesChanged = mfgChanged || expChanged;
  // A date SAP sent cannot be emptied here, only replaced.
  const emptied = (mfgChanged && !mfgDate) || (expChanged && !expDate);
  const wrongOrder = Boolean(mfgDate && expDate && expDate <= mfgDate);
  const datesBlocked = emptied || wrongOrder || mfgIncomplete || expIncomplete || (datesChanged && !reason.trim());

  const orderError = wrongOrder ? receiving("newSample.validation.expAfterMfg") : "";

  // What still keeps "Receive" off, in the order of the window.
  const missing: Array<{ key: string; label: string }> = [
    ...((mfgChanged && !mfgDate) || mfgIncomplete ? [{ key: "mfg", label: t("erp.correctedMfg") }] : []),
    ...((expChanged && !expDate) || expIncomplete || wrongOrder ? [{ key: "exp", label: t("erp.correctedExp") }] : []),
    ...(datesChanged && !reason.trim() ? [{ key: "reason", label: t("erp.dateReason") }] : []),
    ...(!quantity.trim() ? [{ key: "quantity", label: t("erp.quantity") }] : []),
    ...(!cause ? [{ key: "cause", label: t("erp.cause") }] : []),
    ...(!sampledBy.trim() ? [{ key: "sampledBy", label: t("erp.sampledBy") }] : []),
  ];
  const mark = (key: string) => setMarked(keys => keys.includes(key) ? keys : [...keys, key]);
  const required = (key: string) => marked.includes(key) && missing.some(field => field.key === key) ? t("erp.requiredField") : "";
  const nextMissing = () => {
    const key = missing[0]?.key;
    if (!key) return;
    mark(key);
    form.current?.querySelector<HTMLElement>(
      `[data-field="${key}"] :is([role="spinbutton"], [role="combobox"], input:not([aria-hidden="true"]), textarea)`
    )?.focus();
  };
  const field = (key: string) => ({ "data-field": key, onBlur: () => mark(key) });
  const [mfgBox, expBox, reasonBox, quantityBox, causeBox, sampledByBox] =
    ["mfg", "exp", "reason", "quantity", "cause", "sampledBy"].map(field);
  const [reasonNeeded, quantityNeeded, causeNeeded, sampledByNeeded] = ["reason", "quantity", "cause", "sampledBy"].map(required);

  const mfgError = mfgChanged && !mfgDate ? t("erp.dateEmptied") : "";
  const emptiedExp = expChanged && !expDate ? t("erp.dateEmptied") : "";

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
    if (busy || !options || missing.length || datesBlocked) return;
    const data = new FormData(event.currentTarget);
    const value = (name: string) => String(data.get(name) ?? "").trim();
    setBusy(true);
    setError("");
    try {
      const sample = await erpService.receiveExpected(expected.id, {
        sampleQuantity: quantity.trim(), causeOfTestingId: Number(cause), sampledBy: sampledBy.trim(),
        controlNumber: expected.controlNumber ?? (value("control") || undefined), productionStage: value("stage") || undefined,
        grade: value("grade") || undefined,
        ...(customerId !== null ? { customerId } : {}),
        ...(mfgChanged ? { mfgDate } : {}),
        ...(expChanged ? { expDate } : {}),
        ...(datesChanged ? { dateCorrectionReason: reason.trim() } : {}),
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
    {options && missing.length > 0 && <Box sx={{ flex: 1, display: "flex", flexWrap: "wrap", alignItems: "center", gap: 1, minWidth: 0 }}>
      <Typography id="receive-missing" variant="caption" role="status" sx={{ color: "text.secondary" }}>
        {t("erp.toComplete", { fields: missing.map(entry => entry.label).join(", ") })}
      </Typography>
      <Button size="small" onClick={nextMissing}>{t("erp.nextMissing")}</Button>
    </Box>}
    <Button disabled={busy} onClick={onClose}>{receiving("newSample.cancel")}</Button>
    <Button form="receive-expected-form" type="submit" variant="contained" loading={busy || loading}
      disabled={!options || missing.length > 0 || datesBlocked}
      aria-describedby={missing.length ? "receive-missing" : undefined}>{t("erp.receive")}</Button>
  </>}>
    <Stack component="form" id="receive-expected-form" ref={form} spacing={2} onSubmit={save}>
      {error && <Alert severity="error">{error}</Alert>}
      <TextField label={t("erp.lot")} value={expected.inspectionLotNumber} slotProps={readOnlyMono} />
      <TextField label={t("erp.item")} value={`${expected.itemCode} · ${expected.itemName}`} slotProps={readOnly} />
      <TextField label={t("erp.batch")} value={expected.batchNumber} slotProps={readOnlyMono} />
      <TextField label={t("erp.control")} name="control" defaultValue={expected.controlNumber ?? ""} slotProps={expected.controlNumber ? readOnlyMono : undefined} />
      {expected.mfgDate && <TextField label={t("erp.manufactured")} value={formatLabCalendarDate(expected.mfgDate)} slotProps={readOnlyTabular} />}
      {expected.expDate && <TextField label={t("erp.expires")} value={formatLabCalendarDate(expected.expDate)} slotProps={readOnlyTabular} />}
      {!correcting && <Button type="button" disabled={busy} onClick={() => setCorrecting(true)} sx={{ alignSelf: "flex-start" }}>
        {t("erp.correctDates")}
      </Button>}
      {correcting && <>
        {sapBroken && <Alert severity="warning">{t("erp.datesBroken")}</Alert>}
        <Box {...mfgBox}><DateField label={t("erp.correctedMfg")} value={mfgDate} disabled={busy} onChange={setMfgDate} onIncompleteChange={setMfgIncomplete}
          error={Boolean(mfgError)} helperText={mfgError || undefined} fullWidth /></Box>
        <Box {...expBox}><DateField label={t("erp.correctedExp")} value={expDate} disabled={busy} onChange={setExpDate} onIncompleteChange={setExpIncomplete}
          error={wrongOrder || Boolean(emptiedExp)}
          helperText={orderError || emptiedExp || undefined} fullWidth /></Box>
        <TextField {...reasonBox} label={t("erp.dateReason")} value={reason} disabled={busy} required={datesChanged} multiline minRows={2}
          onChange={event => setReason(event.target.value)} error={Boolean(reasonNeeded)}
          helperText={reasonNeeded || t("erp.dateReasonHint")} />
      </>}
      {expected.quantity !== null && <TextField label={t("erp.lotQuantity")}
        value={`${expected.quantity}${expected.unit ? ` ${expected.unit}` : ""}`} slotProps={readOnlyTabular} />}
      <CustomerSelect value={customerId} existing={expected.customerId} onChange={setCustomerId}
        clearable={expected.customerId == null} disabled={busy} />
      <TextField {...quantityBox} required label={t("erp.quantity")} value={quantity} onChange={event => setQuantity(event.target.value)}
        error={Boolean(quantityNeeded)} helperText={quantityNeeded || undefined} />
      {options && <>
        <TextField {...causeBox} required select label={t("erp.cause")} value={cause} onChange={event => setCause(String(event.target.value))}
          error={Boolean(causeNeeded)} helperText={causeNeeded || undefined}>
          <MenuItem value="">{t("erp.selectCause")}</MenuItem>
          {options.causes.map(cause => <MenuItem key={cause.id} value={cause.id}>{cause.name}</MenuItem>)}
        </TextField>
        <Autocomplete {...sampledByBox} freeSolo options={options.samplers.map(sampler => sampler.name)} inputValue={sampledBy}
          onInputChange={(_, value) => setSampledBy(value)}
          renderInput={params => <TextField {...params} required label={t("erp.sampledBy")}
            error={Boolean(sampledByNeeded)} helperText={sampledByNeeded || undefined} />} />
        <TextField select name="stage" label={t("erp.stage")} defaultValue="">
          <MenuItem value="">{t("erp.none")}</MenuItem>
          {options.stages.map(stage => <MenuItem key={stage.id} value={stage.name}>{stage.name}</MenuItem>)}
        </TextField>
        <TextField name="grade" label={t("erp.grade")} />
      </>}
    </Stack>
  </FloatingDialog>;
}
