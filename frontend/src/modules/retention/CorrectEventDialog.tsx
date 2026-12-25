import { useEffect, useState } from "react";
import { Alert, Stack, TextField, Typography } from "@mui/material";
import { FormDialog } from "../../components/lab";
import { useTranslation } from "../../i18n";
import { retentionService } from "../../services/retentionService";
import type { RetainedSampleEventDto, RetainedSampleSummaryDto } from "../../services/retentionService";
import { useDiscardGuard } from "../../hooks/useDiscardGuard";
import { serverMessage } from "../../utils/errorMessage";
import { RecordFacts } from "../stability/recordContext";
import { retainedFacts } from "./recordFacts";
import { formatUtcTimestamp, numericStyle } from "./RetentionFields";

export function CorrectEventDialog({
  open,
  sample,
  event,
  onClose,
  onSuccess
}: {
  open: boolean;
  sample: RetainedSampleSummaryDto | null;
  event: RetainedSampleEventDto | null;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const { t } = useTranslation("retention");
  const [newQuantity, setNewQuantity] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open || !sample) return;
    setNewQuantity(String(sample.remainingQuantity));
    setReason("");
    setError(null);
  }, [open, sample, event]);

  const guard = useDiscardGuard(
    Boolean(sample) && (reason !== "" || newQuantity !== String(sample?.remainingQuantity)),
    onClose
  );

  if (!sample || !event) return null;

  const isLocked = sample.status === "DisposalRequested" || sample.status === "Disposed";
  const parsedQty = Number(newQuantity);
  const canSubmit = !isLocked && newQuantity.trim() !== "" && Number.isFinite(parsedQty) && parsedQty >= 0 && reason.trim().length > 0;

  async function handleSubmit() {
    if (!sample || !event) return;
    setSubmitting(true);
    setError(null);
    try {
      await retentionService.correct(sample.id, sample.version, {
        newRemainingQuantity: parsedQty,
        reason: reason.trim(),
        correctsEventId: event.id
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
      title={t("correct.title", { number: sample.number })}
      onClose={guard.requestClose}
      onSubmit={handleSubmit}
      submitLabel={t("correct.submit")}
      submitting={submitting}
      submitDisabled={!canSubmit}
      error={error}
    >
      <Stack spacing={2}>
        <Typography variant="body2" sx={numericStyle}>
          {t("correct.targetEvent", {
            id: event.id,
            kind: t(`events.kinds.${event.kind}`, { defaultValue: event.kind }),
            time: formatUtcTimestamp(event.occurredAtUtc)
          })}
        </Typography>
        <RecordFacts facts={retainedFacts(t, sample)} />
        {isLocked && <Alert severity="warning">{t("gates.disposalLocked")}</Alert>}
        <TextField
          required
          type="number"
          label={t("correct.newRemainingQuantity", { unit: sample.unit })}
          value={newQuantity}
          onChange={(e) => setNewQuantity(e.target.value)}
          slotProps={{ htmlInput: { step: "any", min: 0 } }}
        />
        <TextField
          required
          multiline
          rows={2}
          label={t("fields.reason")}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </Stack>
    </FormDialog>
    {guard.confirmation}
    </>
  );
}
