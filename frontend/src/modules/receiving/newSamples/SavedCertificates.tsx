import { Alert, Box, Button, Paper, Typography } from "@mui/material";
import { Ltr } from "../../../components/Ltr";
import { useTranslation } from "../../../i18n";
import { monospaceFontFamily } from "../../../theme/palette";
import { useSharedText } from "./useSharedText";
import type { NewSamples } from "./useNewSamples";

// The samples are recorded but a supplier certificate is not attached. The saved samples are read only
// here; each certificate is kept with the id of its own sample.
export function SavedCertificates({ state }: { state: NewSamples }) {
  const { t } = useTranslation("receiving");
  const { sampleSummary } = useSharedText(state);
  const saved = state.saved;
  if (!saved) return null;
  const numbers = saved.samples.map((s) => s.referenceNumber).join(", ");
  const failed = Object.keys(saved.files).length;

  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5 }}>
      <Alert severity="warning">{t("newSamples.banner.received", { count: saved.samples.length, numbers })}. {t("newSamples.saved.banner", { count: failed })}</Alert>
      {saved.samples.map((sample) => {
        const row = state.rows.find((r) => r.id === sample.rowId);
        const file = saved.files[sample.rowId];
        return (
          <Paper key={sample.sampleId} variant="outlined" sx={{ p: 1.5 }} component="section" role="group"
            aria-label={t("newSamples.saved.group", { number: sample.referenceNumber })}>
            <Typography component="h2" variant="subtitle1" sx={{ fontWeight: 700, fontFamily: monospaceFontFamily }}>
              <Ltr>{sample.referenceNumber}</Ltr>
            </Typography>
            <Typography variant="caption" sx={{ color: "success.main", fontWeight: 600 }}>{t("newSamples.saved.saved")}</Typography>
            {row && <Typography variant="body2" sx={{ overflowWrap: "anywhere" }}>{sampleSummary(row)}</Typography>}
            {sample.warnings.map((warning) => (
              <Alert key={warning} severity="warning" sx={{ mt: 1 }}>{warning}</Alert>
            ))}
            {file && (
              <Box sx={{ mt: 1, display: "flex", gap: 1, alignItems: "center", flexWrap: "wrap" }}>
                <Typography variant="body2" sx={{ color: "error.main", fontWeight: 600 }}>
                  {t("newSamples.saved.notAttached", { file: file.name })}
                </Typography>
                <Button component="label" variant="outlined" size="small" tabIndex={state.saving ? -1 : 0} disabled={state.saving}
                  aria-label={t("newSamples.saved.chooseFileFor", { number: sample.referenceNumber })}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      e.currentTarget.querySelector("input")?.click();
                    }
                  }}>
                  {t("newSamples.saved.chooseFile")}
                  <input type="file" hidden accept=".pdf,.jpg,.jpeg,.png,.webp,.tiff" disabled={state.saving}
                    onChange={(e) => {
                      const next = e.target.files?.[0];
                      if (next) state.chooseFile(sample.rowId, next);
                      e.target.value = "";
                    }} />
                </Button>
              </Box>
            )}
          </Paper>
        );
      })}
      <Box sx={{ display: "flex", justifyContent: "space-between", gap: 1, flexWrap: "wrap", alignItems: "center" }}>
        <Typography variant="body2">{t("newSamples.saved.received", { count: saved.samples.length })}</Typography>
        <Box sx={{ display: "flex", gap: 1 }}>
          <Button variant="contained" disabled={state.saving} onClick={() => void state.retryCertificates()}>
            {t("grid.retry")}
          </Button>
          <Button variant="outlined" disabled={state.saving} onClick={state.finish}>{t("newSample.done")}</Button>
        </Box>
      </Box>
    </Box>
  );
}
