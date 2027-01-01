import React, { useState, useEffect, useRef } from "react";
import { TextField, FormControlLabel, Radio, RadioGroup, Box, Typography, Alert, CircularProgress, } from "@mui/material";
import { documentRevisionService } from "../services/documentRevisionService";
import type {
  RevisionImpactAssessmentDto,
  SaveImpactAssessmentRequest
} from "../types/documentControlTypes";
import { formatUtcDateTime } from "../../../utils/formatDate";
import { useTranslation } from "../../../i18n";
import { formError, toActionError, type DocumentActionError } from "../documentActionError";
import { DocumentFormDialog } from "./DocumentFormDialog";

interface RevisionImpactAssessmentDialogProps {
  open: boolean;
  onClose: () => void;
  revisionId: number;
  revisionNumber: string;
  // The row version of the revision, sent back with a save.
  revisionVersion?: number;
  // "CODE · Title" of the document, shown under the heading.
  documentLabel?: string;
  isEditable: boolean;
  onSaved?: () => void;
  onReload?: () => void;
}

// The nine questions, in the order the server names them.
const questions = [
  { key: "procedure", field: "procedureOrMethod" },
  { key: "training", field: "training" },
  { key: "forms", field: "formsOrTemplates" },
  { key: "specifications", field: "specifications" },
  { key: "equipment", field: "equipment" },
  { key: "materials", field: "materialsOrMedia" },
  { key: "validation", field: "validation" },
  { key: "regulatory", field: "regulatoryCommitment" },
  { key: "relatedDocs", field: "relatedDocuments" }
] as const;

const CHOICES = ["yes", "no"] as const;

interface Answer {
  // null: not answered yet. There is no default.
  hasImpact: boolean | null;
  details: string;
}

const unanswered = (): Answer[] => questions.map(() => ({ hasImpact: null, details: "" }));

// One window per revision: another revision's answers are never shown or saved.
export const RevisionImpactAssessmentDialog: React.FC<RevisionImpactAssessmentDialogProps> = (props) => (
  <ImpactAssessmentWindow key={props.revisionId} {...props} />
);

const ImpactAssessmentWindow: React.FC<RevisionImpactAssessmentDialogProps> = ({
  open,
  onClose,
  revisionId,
  revisionNumber,
  revisionVersion,
  documentLabel,
  isEditable,
  onSaved,
  onReload
}) => {
  const { t } = useTranslation("documentControl");
  const [loading, setLoading] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [failure, setFailure] = useState<DocumentActionError | null>(null);
  // The assessment could not be read: nothing may be saved over what was not shown.
  const [loadFailed, setLoadFailed] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);
  const [existingAssessment, setExistingAssessment] = useState<RevisionImpactAssessmentDto | null>(null);

  const [answers, setAnswers] = useState<Answer[]>(unanswered);

  // The version the answers on screen belong to. A newer one is taken with newer answers, never under typed ones,
  // unless the user asked for a reload after a refusal.
  const baseVersion = useRef(revisionVersion);
  const takeVersion = useRef(true);
  useEffect(() => {
    if (!open) {
      takeVersion.current = true;
    } else if (takeVersion.current || !dirty) {
      baseVersion.current = revisionVersion;
      takeVersion.current = false;
    }
  }, [open, revisionVersion, dirty]);
  const reload = () => {
    takeVersion.current = true;
    setFailure(null);
    onReload?.();
  };

  useEffect(() => {
    if (open) {
      setFailure(null);
      setSuccess(null);
      setLoadFailed(false);
      setDirty(false);
      loadAssessment();
    }
    // Loaded when the window opens or the revision changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, revisionId]);

  const loadAssessment = async () => {
    setLoading(true);
    try {
      const data = await documentRevisionService.getImpactAssessment(revisionId);
      setExistingAssessment(data);
      setAnswers(data
        ? questions.map((q) => ({ hasImpact: data[`${q.field}Impact`], details: data[`${q.field}Details`] || "" }))
        : unanswered());
    } catch (_err: unknown) {
      setLoadFailed(true);
      setFailure(formError(t("impactAssessment.loadError")));
    } finally {
      setLoading(false);
    }
  };

  const change = (index: number, patch: Partial<Answer>) => {
    setDirty(true);
    setAnswers((all) => all.map((answer, i) => (i === index ? { ...answer, ...patch } : answer)));
  };

  const answered = answers.filter((a) => a.hasImpact !== null).length;
  const allAnswered = answered === questions.length;
  const allDetailsValid = answers.every((a) => !a.hasImpact || a.details.trim().length >= 5);

  const handleSave = async () => {
    if (!allAnswered) return;
    if (!allDetailsValid) {
      setFailure(formError(t("impactAssessment.detailsRequiredError")));
      return;
    }

    setSaving(true);
    setFailure(null);
    setSuccess(null);

    const req = Object.fromEntries(
      questions.flatMap((q, i) => [
        [`${q.field}Impact`, answers[i].hasImpact],
        [`${q.field}Details`, answers[i].hasImpact ? answers[i].details.trim() : null]
      ])
    ) as unknown as SaveImpactAssessmentRequest;

    try {
      const res = await documentRevisionService.saveImpactAssessment(revisionId, req, baseVersion.current);
      setExistingAssessment(res);
      setSuccess(t("impactAssessment.savedSuccess"));
      setDirty(false);
      if (onSaved) onSaved();
    } catch (err: unknown) {
      setFailure(toActionError(err, t("impactAssessment.saveError")));
    } finally {
      setSaving(false);
    }
  };

  const canEdit = isEditable && !loadFailed;

  return (
    <DocumentFormDialog
      open={open}
      title={t("impactAssessment.title", { rev: revisionNumber })}
      subtitle={documentLabel}
      maxWidth="md"
      onClose={onClose}
      onSubmit={handleSave}
      submitLabel={saving ? t("impactAssessment.saving") : t("impactAssessment.submit")}
      cancelLabel={t("impactAssessment.close")}
      hideSubmit={!canEdit}
      submitting={saving}
      submitDisabled={loading || !allAnswered || !allDetailsValid}
      dirty={dirty}
      failure={failure}
      onReload={onReload && reload}
    >
      {loading ? (
        <Box sx={{ display: "flex", justifyContent: "center", p: 4 }}>
          <CircularProgress />
        </Box>
      ) : (
        <>
          <Alert severity="info">{t("impactAssessment.info")}</Alert>
          {success && <Alert severity="success">{success}</Alert>}
            {existingAssessment && (
              <Typography variant="caption" sx={{ color: "text.secondary", fontWeight: 600 }}>
                {t("impactAssessment.completeBanner", {
                  name: existingAssessment.completedByFullName,
                  username: existingAssessment.completedByUsername,
                  date: formatUtcDateTime(existingAssessment.completedAt)
                })}
              </Typography>
            )}

          {canEdit && (
            <Typography variant="body2" role="status" sx={{ fontWeight: 600 }}>
              {t("impactAssessment.answered", { count: answered, total: questions.length })}
            </Typography>
          )}

          <Box sx={{ border: "1px solid", borderColor: "divider", borderRadius: 1 }}>
            {questions.map((q, idx) => {
              const answer = answers[idx];
              const label = t(`impactAssessment.categories.${q.key}`);
              return (
                <Box key={q.key} sx={{ px: 2, py: 1, borderTop: idx ? "1px solid" : 0, borderColor: "divider" }}>
                  <Box sx={{ display: "flex", flexDirection: { xs: "column", sm: "row" }, justifyContent: "space-between", alignItems: { xs: "flex-start", sm: "center" }, gap: 1, flexWrap: "wrap" }}>
                    <Typography variant="subtitle2" component="h3" sx={{ fontWeight: 700 }}>
                      {label}
                    </Typography>
                    <RadioGroup
                      row
                      aria-label={label}
                      value={answer.hasImpact === null ? "" : answer.hasImpact ? "yes" : "no"}
                      onChange={(_, value) => change(idx, value === "yes" ? { hasImpact: true } : { hasImpact: false, details: "" })}
                    >
                      {CHOICES.map((value) => (
                        <FormControlLabel
                          key={value}
                          value={value}
                          disabled={!canEdit || saving}
                          control={<Radio size="small" />}
                          label={t(`impactAssessment.${value}`)}
                          sx={{ minHeight: { xs: 44, sm: 32 }, minWidth: 80 }}
                        />
                      ))}
                    </RadioGroup>
                  </Box>

                  {answer.hasImpact && (
                    <Box sx={{ my: 1 }}>
                      <TextField
                        label={t("impactAssessment.detailsLabel")}
                        multiline
                        rows={3}
                        fullWidth
                        size="small"
                        value={answer.details}
                        onChange={(e) => change(idx, { details: e.target.value })}
                        disabled={!canEdit || saving}
                        placeholder={t("impactAssessment.detailsPlaceholder", { category: label.replace(/^\d+\.\s*/, "") })}
                        error={answer.details.trim().length < 5}
                        helperText={t("impactAssessment.minCharsError")}
                        slotProps={{ htmlInput: { "aria-required": true, "aria-label": t("common.namedControl", { action: t("impactAssessment.detailsLabel"), subject: label }) } }}
                      />
                    </Box>
                  )}
                </Box>
              );
            })}
          </Box>
        </>
      )}
    </DocumentFormDialog>
  );
};
