import { Box, Button, Typography } from "@mui/material";
import { FloatingDialog } from "../../../components/FloatingDialog";
import { useTranslation } from "../../../i18n";
import { fieldLabel } from "./fieldNames";
import { useSharedText } from "./useSharedText";
import type { NewSamples } from "./useNewSamples";

// Asked when a shared value changes and samples already have something typed.
export function SharedChangeDialog({ state }: { state: NewSamples }) {
  const { t } = useTranslation("receiving");
  const { valueText } = useSharedText(state);
  const question = state.question;
  if (!question) return null;
  const field = fieldLabel(question.key, t);
  const count = question.rowIds.length;
  return (
    <FloatingDialog
      open
      title={t("newSamples.change.title", { field, count })}
      onClose={() => state.answerQuestion("cancel")}
      maxWidth="sm"
      actions={
        <>
          <Button onClick={() => state.answerQuestion("cancel")}>{t("newSample.cancel")}</Button>
          <Button variant="outlined" onClick={() => state.answerQuestion("newOnly")}>{t("newSamples.change.newOnly")}</Button>
          <Button variant="contained" onClick={() => state.answerQuestion("change")}>{t("newSamples.change.all", { count })}</Button>
        </>
      }
    >
      <Typography variant="body2">
        {t("newSamples.change.fromTo", { from: valueText(question.key, question.from), to: valueText(question.key, question.to), count })}
      </Typography>
      {question.ownCount > 0 && (
        <Typography variant="body2" sx={{ mt: 1 }}>{t("newSamples.change.ownKept", { count: question.ownCount })}</Typography>
      )}
      <Typography variant="body2" sx={{ mt: 1 }}>
        {t("newSamples.change.newOnlyHint", { from: valueText(question.key, question.from), count })}
      </Typography>
    </FloatingDialog>
  );
}

// After a save the server did not answer, sending again is a deliberate act.
export function ResendDialog({ state }: { state: NewSamples }) {
  const { t } = useTranslation("receiving");
  if (!state.confirmResend) return null;
  return (
    <FloatingDialog
      open
      title={t("newSamples.unconfirmed.title")}
      onClose={state.cancelResend}
      maxWidth="sm"
      actions={
        <>
          <Button onClick={state.cancelResend} autoFocus>{t("newSample.cancel")}</Button>
          <Button variant="contained" disabled={!state.canSave} onClick={state.resend}>{t("newSamples.unconfirmed.confirm")}</Button>
        </>
      }
    >
      <Typography variant="body2">{t("newSamples.unconfirmed.body")}</Typography>
    </FloatingDialog>
  );
}

export function TypeChangeDialog({ state, next, onStay, onDiscard, onSaveFirst }: {
  state: NewSamples;
  next: string;
  onStay: () => void;
  onDiscard: () => void;
  onSaveFirst: () => void;
}) {
  const { t } = useTranslation("receiving");
  return (
    <FloatingDialog
      open
      title={t("newSamples.typeChange.title", { type: next })}
      onClose={onStay}
      maxWidth="sm"
      actions={
        <>
          <Button onClick={onStay}>{t("newSamples.typeChange.stay")}</Button>
          <Button color="error" variant="outlined" onClick={onDiscard}>{t("newSamples.typeChange.discard")}</Button>
          <Button variant="contained" disabled={!state.canSave} onClick={onSaveFirst}>
            {t("newSamples.typeChange.saveFirst", { count: state.rows.length })}
          </Button>
        </>
      }
    >
      <Typography variant="body2">{t("newSamples.typeChange.body", { count: state.typed })}</Typography>
    </FloatingDialog>
  );
}

// Phone: every sample as it will be recorded, before it is sent.
export function CheckAndSaveDialog({ state, onBack, onSave }: { state: NewSamples; onBack: () => void; onSave: () => void }) {
  const { t } = useTranslation("receiving");
  const { sampleSummary } = useSharedText(state);
  const count = state.rows.length;
  return (
    <FloatingDialog
      open
      title={t("newSamples.check.title", { count })}
      onClose={onBack}
      maxWidth="sm"
      busy={state.saving}
      actions={
        <>
          <Button onClick={onBack} disabled={state.saving}>{t("newSamples.check.back")}</Button>
          <Button variant="contained" disabled={!state.canSave} onClick={onSave}>
            {state.saving ? t("newSample.receiving") : t("newSamples.check.save", { count })}
          </Button>
        </>
      }
    >
      <Typography variant="body2" sx={{ mb: 1 }}>{t("newSamples.check.intro")}</Typography>
      {state.rows.map((row, index) => (
        <Box key={row.id} sx={{ border: "1px solid", borderColor: "divider", borderRadius: 1, p: 1, mb: 1 }}>
          <Typography variant="subtitle2" component="h3">{t("newSamples.paste.sample", { number: index + 1 })}</Typography>
          <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>{sampleSummary(row)}</Typography>
        </Box>
      ))}
    </FloatingDialog>
  );
}
