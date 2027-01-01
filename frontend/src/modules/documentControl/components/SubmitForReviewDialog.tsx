import React, { useState, useEffect } from "react";
import { TextField, MenuItem, Select, FormControl, InputLabel, Alert, Box, Button, CircularProgress, Typography } from "@mui/material";
import CheckCircleOutlinedIcon from "@mui/icons-material/CheckCircleOutlined";
import RadioButtonUncheckedIcon from "@mui/icons-material/RadioButtonUnchecked";
import { apiClient } from "../../../services/apiClient";
import { documentReviewService } from "../services/documentReviewService";
import { documentRevisionService } from "../services/documentRevisionService";
import { DateField } from "../../../components/DateField";
import { useTranslation } from "../../../i18n";
import { formError, toActionError, type DocumentActionError } from "../documentActionError";
import type { RevisionFileDto } from "../types/documentControlTypes";
import { DocumentFormDialog } from "./DocumentFormDialog";

interface SubmitForReviewDialogProps {
  open: boolean;
  onClose: () => void;
  onSubmitted: () => void;
  revisionId: number;
  authorUserId: number;
  revisionNumber: string;
  revisionSequence: number;
  companyDocumentCode: string;
  documentTitle: string;
  // The revision's row version as loaded.
  version?: number;
  files: RevisionFileDto[];
  // Raised by the page after a file, the impact assessment or the change items are saved.
  checkKey?: number;
  onAttachFile: () => void;
  onOpenImpact: () => void;
  onOpenChangeItems: () => void;
  onReload?: () => void;
  currentUserId: number;
}

interface UserOption {
  id: number;
  fullName: string;
  username: string;
  isActive?: boolean;
}

export const SubmitForReviewDialog: React.FC<SubmitForReviewDialogProps> = ({
  open,
  onClose,
  onSubmitted,
  revisionId,
  authorUserId,
  currentUserId,
  revisionNumber,
  revisionSequence,
  companyDocumentCode,
  documentTitle,
  version,
  files,
  checkKey = 0,
  onAttachFile,
  onOpenImpact,
  onOpenChangeItems,
  onReload
}) => {
  const { t } = useTranslation("documentControl");
  const [reviewerUserId, setReviewerUserId] = useState<number | "">("");
  const [submissionNotes, setSubmissionNotes] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [users, setUsers] = useState<UserOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [failure, setFailure] = useState<DocumentActionError | null>(null);
  // null: not read yet, or could not be read - the server then decides.
  const [impactDone, setImpactDone] = useState<boolean | null>(null);
  const [findingsDone, setFindingsDone] = useState<boolean | null>(null);
  const [checkFailed, setCheckFailed] = useState(false);

  useEffect(() => {
    if (open) {
      setFailure(null);
      setReviewerUserId("");
      setSubmissionNotes("");
      setDueDate("");
      fetchEligibleReviewers();
    }
    // Filled when the window opens only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setCheckFailed(false);
    Promise.all([
      documentRevisionService.getImpactAssessment(revisionId),
      documentRevisionService.getChangeItems(revisionId)
    ])
      .then(([impact, items]) => {
        if (cancelled) return;
        // The server asks for the assessment from the second revision on, and whenever one was started.
        setImpactDone(impact ? impact.isComplete : revisionSequence <= 1);
        setFindingsDone(!items.some((i) => (i.originatingReviewFindingId || i.originatingPeriodicReviewFindingId) && i.status !== "Addressed"));
      })
      .catch(() => {
        if (cancelled) return;
        setImpactDone(null);
        setFindingsDone(null);
        setCheckFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [open, revisionId, revisionSequence, checkKey]);

  const fetchEligibleReviewers = async () => {
    setLoading(true);
    try {
      // /users is SystemAdministrator-only; the directory is open to any authenticated user.
      const res = await apiClient.get("/users/directory", { params: { permission: "Documents.Review" } });
      const allUsers: UserOption[] = res.data?.data || res.data || [];
      // Segregation of Duties filter: author cannot be reviewer!
      const eligible = allUsers.filter(
        (u) => u.isActive && u.id !== authorUserId && u.id !== currentUserId
      );
      setUsers(eligible);
    } catch (_err: unknown) {
      setFailure(formError(t("submitForReview.loadError")));
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async () => {
    if (!reviewerUserId) {
      setFailure(formError(t("submitForReview.selectError")));
      return;
    }

    if (reviewerUserId === authorUserId) {
      setFailure(formError(t("submitForReview.sodError")));
      return;
    }

    setSubmitting(true);
    setFailure(null);

    try {
      await documentReviewService.submitForReview(revisionId, {
        reviewerUserId: Number(reviewerUserId),
        submissionNotes: submissionNotes.trim() || undefined,
        dueDate: dueDate ? new Date(dueDate).toISOString() : undefined
      }, version);
      onSubmitted();
      onClose();
    } catch (err: unknown) {
      setFailure(toActionError(err, t("submitForReview.submitError")));
    } finally {
      setSubmitting(false);
    }
  };

  // The server refuses a submission without the controlled PDF; the Word source is optional.
  const hasFile = files.some((file) => file.isActive && file.fileRole === "ControlledPdf");
  const checks = [
    { key: "file", label: t("submitForReview.checks.file"), done: hasFile, action: t("submitForReview.checks.attach"), open: onAttachFile },
    { key: "impact", label: t("submitForReview.checks.impact"), done: impactDone, action: t("submitForReview.checks.openImpact"), open: onOpenImpact },
    { key: "findings", label: t("submitForReview.checks.findings"), done: findingsDone, action: t("submitForReview.checks.openChangeItems"), open: onOpenChangeItems }
  ];
  const missing = checks.filter((c) => c.done === false);

  return (
    <DocumentFormDialog
      open={open}
      title={t("submitForReview.title")}
      subtitle={`${companyDocumentCode} · ${t("common.rev", { number: revisionNumber })} · ${documentTitle}`}
      onClose={onClose}
      onSubmit={handleSubmit}
      submitLabel={submitting ? t("submitForReview.submitting") : t("submitForReview.submit")}
      submitting={submitting}
      submitDisabled={loading || !reviewerUserId || missing.length > 0}
      dirty={Boolean(reviewerUserId || dueDate || submissionNotes)}
      failure={failure}
      onReload={onReload}
    >
      <Box component="section" aria-label={t("submitForReview.checks.heading")}>
        <Typography variant="body2" sx={{ fontWeight: 700, mb: 1 }}>{t("submitForReview.checks.heading")}</Typography>
        <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: 0.5 }}>
          {checks.map((check) => (
            <Box component="li" key={check.key} sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap", minHeight: 36 }}>
              {check.done ? <CheckCircleOutlinedIcon fontSize="small" color="success" aria-hidden="true" /> : <RadioButtonUncheckedIcon fontSize="small" color="action" aria-hidden="true" />}
              <Typography variant="body2" sx={{ flex: 1 }}>{check.label}</Typography>
              <Typography variant="caption" sx={{ fontWeight: 700 }}>
                {check.done === null ? t("submitForReview.checks.unknown") : check.done ? t("submitForReview.checks.done") : t("submitForReview.checks.notDone")}
              </Typography>
              <Button type="button" size="small" onClick={check.open} sx={{ minHeight: { xs: 44, sm: 30 } }}>{check.action}</Button>
            </Box>
          ))}
        </Box>
      </Box>

      {checkFailed && <Alert severity="warning">{t("submitForReview.checks.failed")}</Alert>}
      {missing.length > 0 && <Alert severity="warning">{t("submitForReview.checks.missing", { items: missing.map((c) => c.label).join(", ") })}</Alert>}
      <Alert severity="info">{t("submitForReview.sodInfo")}</Alert>

          {loading ? (
            <Box sx={{ display: "flex", justifyContent: "center", py: 3 }}>
              <CircularProgress size={32} />
            </Box>
          ) : (
            <FormControl fullWidth required>
              <InputLabel id="reviewer-select-label">{t("submitForReview.reviewerLabel")}</InputLabel>
              <Select
                labelId="reviewer-select-label"
                value={reviewerUserId}
                label={t("submitForReview.reviewerLabel")}
                onChange={(e) => setReviewerUserId(e.target.value as number)}
              >
                {users.map((u) => (
                  <MenuItem key={u.id} value={u.id}>
                    {u.fullName} ({u.username})
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
          )}

          <DateField
            label={t("submitForReview.dueDateLabel")}
            value={dueDate}
            onChange={(v) => setDueDate(v)}
            fullWidth
            size="medium"
          />

          <TextField
            label={t("submitForReview.notesLabel")}
            multiline
            rows={3}
            value={submissionNotes}
            onChange={(e) => setSubmissionNotes(e.target.value)}
            placeholder={t("submitForReview.notesPlaceholder")}
            fullWidth
          />
    </DocumentFormDialog>
  );
};
