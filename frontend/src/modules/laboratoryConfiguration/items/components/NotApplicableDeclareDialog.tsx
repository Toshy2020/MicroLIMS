import { Alert, Button, Dialog, DialogActions, DialogContent, DialogTitle, Stack, TextField } from "@mui/material";
import { useTranslation } from "../../../../i18n";

interface NotApplicableDeclareDialogProps {
  open: boolean;
  submitting: boolean;
  formError: string | null;
  testCode: string;
  grade: string;
  justification: string;
  criticality: string;
  immediateAction: string;
  longTermAction: string;
  reference: string;
  assignedTests: { testCode: string; displayName: string }[];
  grades: string[];
  onTestCodeChange: (v: string) => void;
  onGradeChange: (v: string) => void;
  onJustificationChange: (v: string) => void;
  onCriticalityChange: (v: string) => void;
  onImmediateActionChange: (v: string) => void;
  onLongTermActionChange: (v: string) => void;
  onReferenceChange: (v: string) => void;
  onClose: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export function NotApplicableDeclareDialog({
  open,
  submitting,
  formError,
  testCode,
  grade,
  justification,
  criticality,
  immediateAction,
  longTermAction,
  reference,
  assignedTests,
  grades,
  onTestCodeChange,
  onGradeChange,
  onJustificationChange,
  onCriticalityChange,
  onImmediateActionChange,
  onLongTermActionChange,
  onReferenceChange,
  onClose,
  onSubmit
}: NotApplicableDeclareDialogProps) {
  const { t } = useTranslation("labConfig");

  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <form onSubmit={onSubmit}>
        <DialogTitle sx={{ fontWeight: 700 }}>{t("items.notApplicable.dialog.title")}</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2} sx={{ mt: 0.5 }}>
            {formError && <Alert severity="error">{formError}</Alert>}

            <TextField
              select
              slotProps={{ select: { native: true } }}
              label={t("items.notApplicable.dialog.testLabel")}
              value={testCode}
              onChange={(e) => onTestCodeChange(e.target.value)}
              required
              fullWidth
              size="small"
            >
              <option value="" disabled>
                {t("items.notApplicable.dialog.selectTest")}
              </option>
              {assignedTests.map((tOpt) => (
                <option key={tOpt.testCode} value={tOpt.testCode}>
                  {tOpt.displayName ? `${tOpt.displayName} (${tOpt.testCode})` : tOpt.testCode}
                </option>
              ))}
            </TextField>

            <TextField
              select
              slotProps={{ select: { native: true } }}
              label={t("items.notApplicable.dialog.gradeLabel")}
              value={grade}
              onChange={(e) => onGradeChange(e.target.value)}
              fullWidth
              size="small"
            >
              <option value="">{t("items.notApplicable.allGrades")}</option>
              {grades.map((g) => (
                <option key={g} value={g}>
                  {g}
                </option>
              ))}
            </TextField>

            <TextField
              label={t("items.notApplicable.dialog.justificationLabel")}
              value={justification}
              onChange={(e) => onJustificationChange(e.target.value)}
              required
              multiline
              rows={2}
              fullWidth
              size="small"
            />

            <TextField
              label={t("items.notApplicable.dialog.criticalityLabel")}
              value={criticality}
              onChange={(e) => onCriticalityChange(e.target.value)}
              required
              fullWidth
              size="small"
              placeholder={t("items.notApplicable.dialog.criticalityPlaceholder")}
            />

            <TextField
              label={t("items.notApplicable.dialog.immediateActionLabel")}
              value={immediateAction}
              onChange={(e) => onImmediateActionChange(e.target.value)}
              required
              multiline
              rows={2}
              fullWidth
              size="small"
            />

            <TextField
              label={t("items.notApplicable.dialog.longTermActionLabel")}
              value={longTermAction}
              onChange={(e) => onLongTermActionChange(e.target.value)}
              required
              multiline
              rows={2}
              fullWidth
              size="small"
            />

            <TextField
              label={t("items.notApplicable.dialog.referenceLabel")}
              value={reference}
              onChange={(e) => onReferenceChange(e.target.value)}
              fullWidth
              size="small"
              placeholder={t("items.notApplicable.dialog.referencePlaceholder")}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={submitting}>
            {t("items.notApplicable.dialog.cancel")}
          </Button>
          <Button type="submit" variant="contained" disabled={submitting}>
            {submitting ? t("items.notApplicable.dialog.submitting") : t("items.notApplicable.dialog.submit")}
          </Button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
