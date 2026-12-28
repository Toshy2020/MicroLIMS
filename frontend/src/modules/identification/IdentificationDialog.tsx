import { useCallback, useState } from "react";
import { Alert, Button, MenuItem, Stack, TextField, Typography } from "@mui/material";
import { ConfirmationDialog } from "../../components/ConfirmationDialog";
import { FormDialog } from "../../components/lab";
import { useDiscardGuard } from "../../hooks/useDiscardGuard";
import { useTranslation } from "../../i18n";
import { identificationService, type IdentificationMethod, type SimpleTestInput } from "../../services/identificationService";
import { getErrorMessage } from "../../utils/errorMessage";

import { useRetentionRead } from "../retention/useRetentionRead";

export function IdentificationDialog({ isolateId, isolateNumber, onClose, onRecorded }: {
  isolateId: number;
  isolateNumber: string;
  onClose: () => void;
  onRecorded: () => void;
}) {
  const { t } = useTranslation("identification");
  const [method, setMethod] = useState<IdentificationMethod>("ManualKit");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const dirty = Object.values(fields).some((entry) => !!entry.trim());
  const guard = useDiscardGuard(dirty, onClose);
  // A method change clears the typed fields, so it asks first.
  const [nextMethod, setNextMethod] = useState<IdentificationMethod>();
  function changeMethod(selected: IdentificationMethod) {
    setNextMethod(undefined);
    setMethod(selected);
    setFields({});
    setError(undefined);
  }
  const kit = method === "ManualKit";
  const simple = method === "SimpleTests";
  const loadTests = useCallback((signal: AbortSignal) => simple
    ? identificationService.getAllowedSimpleTests(isolateId, signal) : Promise.resolve([]), [isolateId, simple]);
  const allowed = useRetentionRead(loadTests);
  const allowedTypes = allowed.result?.data ?? [];
  const tests: SimpleTestInput[] = allowedTypes.filter((type) => fields[type]?.trim()).map((type) => ({
    testType: type, result: fields[type].trim(), morphology: type === "Gram" ? fields.morphology?.trim() || null : null
  }));
  const required = kit ? ["reportedName", "kitName", "kitLot", "profileNumber"] : ["reportedName", "cardType", "entryReason"];
  const optional = kit ? ["confidence", "kitComment"] : ["confidence", "bionumber", "confidenceText"];

  function value(key: string) {
    return fields[key]?.trim() ?? "";
  }
  function field(key: string, requiredInput = false) {
    const type = key === "confidence" ? "number" : "text";
    return <TextField key={key} type={type} required={requiredInput} label={t(`attemptFields.${key}`)}
      slotProps={type === "number" ? { htmlInput: { step: "any" } } : undefined}
      value={fields[key] ?? ""} onChange={(event) => setFields({ ...fields, [key]: event.target.value })} />;
  }
  async function save() {
    setBusy(true);
    setError(undefined);
    const reportedName = fields.reportedName ?? "";
    const confidence = value("confidence") ? Number(value("confidence")) : null;
    try {
      if (simple) {
        await identificationService.recordSimpleTests(isolateId, { tests, reportedName: null });
      } else if (kit) {
        await identificationService.recordKit(isolateId, {
          reportedName, kitName: value("kitName"), kitLot: value("kitLot"),
          profileNumber: value("profileNumber"), percentId: confidence, kitComment: value("kitComment") || null
        });
      } else {
        await identificationService.recordTypedVitek(isolateId, {
          reportedName, cardType: value("cardType"), bionumber: value("bionumber") || null,
          probability: confidence, confidenceText: value("confidenceText") || null, reason: value("entryReason")
        });
      }
      onRecorded();
    } catch (failure) {
      setError(getErrorMessage(failure, t("writeError")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
    <FormDialog open title={t("recordAttempt")} onClose={guard.requestClose} onSubmit={save} submitLabel={t("save")}
      submitting={busy} error={error} submitDisabled={simple ? !tests.length : required.some((key) => !value(key))}>
      <Stack spacing={2}>
        <Typography>{t("isolateNamed", { number: isolateNumber })}</Typography>
        <TextField select label={t("method")} value={method} onChange={(event) => {
          const value = event.target.value;
          const selected: IdentificationMethod = value === "SimpleTests" || value === "Vitek2" ? value : "ManualKit";
          if (selected === method) return;
          if (dirty) setNextMethod(selected);
          else changeMethod(selected);
        }}>
          <MenuItem value="ManualKit">{t("methods.ManualKit")}</MenuItem>
          <MenuItem value="Vitek2">{t("methods.Vitek2")}</MenuItem>
          <MenuItem value="SimpleTests">{t("methods.SimpleTests")}</MenuItem>
        </TextField>
        {simple ? (
          allowed.result?.error ? (
            <Alert severity="error" action={<Button onClick={allowed.retry}>{t("retry")}</Button>}>
              {getErrorMessage(allowed.result.error, t("isolateReadError"))}
            </Alert>
          ) : !allowed.result ? (
            <Typography role="status">{t("loadingSimpleTests")}</Typography>
          ) : allowedTypes.length === 0 ? (
            <Alert severity="info">{t("noSimpleTests")}</Alert>
          ) : (
            <>
              {allowedTypes.map((type) => (
                <TextField key={type} label={t(`simpleTests.${type}`)} value={fields[type] ?? ""}
                  onChange={(event) => setFields({ ...fields, [type]: event.target.value })} />
              ))}
              {allowedTypes.includes("Gram") && (
                <TextField label={t("morphology")} value={fields.morphology ?? ""}
                  onChange={(event) => setFields({ ...fields, morphology: event.target.value })} />
              )}
            </>
          )
        ) : (
          <>
            {!kit && <Typography>{t("typedVitekInstructions")}</Typography>}
            {required.map((key) => field(key, true))}
            {optional.map((key) => field(key))}
          </>
        )}
      </Stack>
    </FormDialog>
    {guard.confirmation}
    <ConfirmationDialog open={nextMethod !== undefined} destructive title={t("changeMethodTitle")}
      message={t("changeMethodMessage")} confirmText={t("changeMethodConfirm")}
      onCancel={() => setNextMethod(undefined)} onConfirm={() => { if (nextMethod) changeMethod(nextMethod); }} />
    </>
  );
}
