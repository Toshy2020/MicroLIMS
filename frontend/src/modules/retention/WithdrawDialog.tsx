import { useEffect, useState } from "react";
import { Alert, Stack, TextField } from "@mui/material";
import { FormDialog } from "../../components/lab";
import { useAuth } from "../../contexts/AuthContext";
import { useTranslation } from "../../i18n";
import { PERMISSIONS } from "../../routes/routes";
import { oosInvestigationService } from "../../services/oosInvestigationService";
import type { OosInvestigationListItemDto } from "../../services/oosInvestigationService";
import { retentionService } from "../../services/retentionService";
import type { RetainedSampleSummaryDto } from "../../services/retentionService";
import { useDiscardGuard } from "../../hooks/useDiscardGuard";
import { serverMessage } from "../../utils/errorMessage";
import { RecordFacts } from "../stability/recordContext";
import { retainedFacts } from "./recordFacts";
import { Choice } from "./RetentionFields";

export function WithdrawDialog({
  open,
  sample,
  onClose,
  onSuccess
}: {
  open: boolean;
  sample: RetainedSampleSummaryDto | null;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const { t } = useTranslation("retention");
  const { permissions } = useAuth();
  const canViewOos = permissions.includes(PERMISSIONS.OOS_VIEW);

  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const [oosId, setOosId] = useState("");
  const [investigations, setInvestigations] = useState<OosInvestigationListItemDto[]>([]);
  const [oosLoadFailed, setOosLoadFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const guard = useDiscardGuard(quantity !== "" || reason !== "" || oosId !== "", onClose);

  useEffect(() => {
    if (!open || !sample) return;
    setQuantity("");
    setReason("");
    setOosId("");
    setError(null);
    setOosLoadFailed(false);

    if (!canViewOos) {
      setInvestigations([]);
      return;
    }

    const controller = new AbortController();
    oosInvestigationService
      .getForSample(sample.sampleId, controller.signal)
      .then((list) => {
        if (!controller.signal.aborted) {
          setInvestigations(list.filter((o) => o.kind === "Oos"));
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setInvestigations([]);
          setOosLoadFailed(true);
        }
      });
    return () => controller.abort();
  }, [open, sample, canViewOos]);

  if (!sample) return null;

  const isLocked = sample.status === "DisposalRequested" || sample.status === "Disposed";
  const parsedQty = Number(quantity);
  const canSubmit = !isLocked && quantity.trim() !== "" && Number.isFinite(parsedQty) && parsedQty > 0 && reason.trim().length > 0;

  async function handleSubmit() {
    if (!sample) return;
    setSubmitting(true);
    setError(null);
    try {
      await retentionService.withdraw(sample.id, sample.version, {
        quantity: parsedQty,
        reason: reason.trim(),
        oosInvestigationId: oosId.trim() ? Number(oosId) : null
      });
      onSuccess();
    } catch (e) {
      setError(serverMessage(e) ?? t("saveError"));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
    <FormDialog
      open={open}
      title={t("withdraw.title", { number: sample.number })}
      onClose={guard.requestClose}
      onSubmit={handleSubmit}
      submitLabel={t("withdraw.submit")}
      submitting={submitting}
      submitDisabled={!canSubmit}
      error={error}
    >
      <Stack spacing={2}>
        <RecordFacts facts={retainedFacts(t, sample)} />
        {isLocked && <Alert severity="warning">{t("gates.disposalLocked")}</Alert>}
        <TextField
          required
          type="number"
          label={t("withdraw.quantity", { unit: sample.unit })}
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
          slotProps={{ htmlInput: { step: "any", min: 0 } }}
        />
        <TextField
          required
          multiline
          rows={2}
          label={t("withdraw.purpose")}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
        {canViewOos && !oosLoadFailed ? (
          <Choice
            optional
            label={t("withdraw.oosInvestigation")}
            value={oosId}
            onChange={setOosId}
            items={investigations.map((o) => ({
              value: String(o.id),
              label: `${o.number} (${t(`common:statuses.${o.status}`, { defaultValue: o.status })})`
            }))}
          />
        ) : (
          <TextField
            type="number"
            label={t("withdraw.oosInvestigationIdOptional")}
            value={oosId}
            onChange={(e) => setOosId(e.target.value)}
            helperText={oosLoadFailed ? t("withdraw.oosListUnavailable") : undefined}
            slotProps={{ htmlInput: { min: 1 } }}
          />
        )}
      </Stack>
    </FormDialog>
    {guard.confirmation}
    </>
  );
}
