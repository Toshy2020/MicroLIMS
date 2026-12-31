import { useEffect, useState } from "react";
import { Alert, Autocomplete, CircularProgress, TextField, Typography } from "@mui/material";
import { Trans } from "react-i18next";
import { useTranslation } from "../../../i18n";
import { getErrorMessage, serverMessage } from "../../../utils/errorMessage";
import { toActionError, type DocumentActionError } from "../documentActionError";
import { reassignmentService } from "../services/reassignmentService";
import type { ReassignmentCandidate, ReassignmentItem } from "../types/reassignmentTypes";
import { DocumentFormDialog } from "./DocumentFormDialog";

interface ReassignDialogProps {
  item: ReassignmentItem | null;
  onClose: () => void;
  onReload: () => void;
  onReassigned: (item: ReassignmentItem, newUser: ReassignmentCandidate) => void;
}

// Hand a deactivated user's responsibility to someone else. The list is what the server would accept (an active
// member of the document's department, or Quality Assurance for a periodic review, whose role holds the needed
// permission and who passes the segregation of duties rules); the server checks all of it again on save.
export function ReassignDialog({ item, onClose, onReload, onReassigned }: ReassignDialogProps) {
  const { t } = useTranslation("documentControl");
  const [candidates, setCandidates] = useState<ReassignmentCandidate[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReassignmentCandidate | null>(null);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<DocumentActionError | null>(null);

  useEffect(() => {
    if (!item) return;
    let live = true;
    reassignmentService
      .getCandidates(item.itemType, item.itemId)
      .then((list) => { if (live) setCandidates(list); })
      .catch((e) => { if (live) setLoadError(serverMessage(e) ?? getErrorMessage(e, t("reassignDialog.loadError"))); });
    return () => { live = false; };
  }, [item, t]);

  if (!item) return null;

  const save = async () => {
    if (!selected) return;
    setSaving(true);
    setFailure(null);
    try {
      await reassignmentService.reassign({ itemType: item.itemType, itemId: item.itemId, newUserId: selected.userId, reason: reason.trim() });
      onReassigned(item, selected);
    } catch (e) {
      setFailure(toActionError(e, t("reassignDialog.reassignError")));
    } finally {
      setSaving(false);
    }
  };

  const subtitle = `${item.documentCode} · ${item.documentTitle}${item.revisionNumber ? t("reassignDialog.revisionSuffix", { rev: item.revisionNumber }) : ""}`;

  return (
    <DocumentFormDialog
      open
      title={t("reassignDialog.title", { role: item.roleNeeded })}
      subtitle={subtitle}
      dirty={!!selected || reason.trim() !== ""}
      failure={failure}
      onReload={onReload}
      onClose={onClose}
      onSubmit={save}
      submitLabel={saving ? t("reassignDialog.reassigning") : t("reassignDialog.submit")}
      submitting={saving}
      submitDisabled={!selected || !reason.trim()}
    >
      <Typography variant="body2">
        <Trans
          i18nKey={item.itemType === "PeriodicReview" ? "reassignDialog.descriptionPeriodic" : "reassignDialog.description"}
          ns="documentControl"
          values={{ holder: item.holderName ?? t("reassignDialog.nameNotShown"), department: item.departmentName, permission: item.requiredPermission }}
          components={{ strong: <strong />, code: <code /> }}
        />
      </Typography>
      <Typography variant="body2">{t("reassignDialog.consequence")}</Typography>
      {loadError && <Alert severity="error">{loadError}</Alert>}
      {!loadError && candidates === null && <CircularProgress size={24} aria-label={t("reassignDialog.loadingAria")} />}
      {candidates?.length === 0 && (
        <Alert severity="warning">
          {t("reassignDialog.noCandidates", { department: item.departmentName, permission: item.requiredPermission })}
        </Alert>
      )}
      {candidates && candidates.length > 0 && (
        <Autocomplete
          options={candidates}
          value={selected}
          onChange={(_, value) => setSelected(value)}
          getOptionLabel={(c) => c.fullName}
          renderOption={(props, c) => (
            <li {...props} key={c.userId}>
              {c.fullName}
              <Typography component="span" variant="caption" sx={{ ml: 1, color: "text.secondary" }}>
                {[c.jobTitle, c.roleName].filter(Boolean).join(" · ")}
              </Typography>
            </li>
          )}
          renderInput={(params) => <TextField {...params} label={t("reassignDialog.newHolderLabel")} required size="small" />}
        />
      )}
      <TextField
        label={t("reassignDialog.reasonLabel")}
        size="small"
        multiline
        rows={2}
        required
        fullWidth
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder={t("reassignDialog.reasonPlaceholder")}
      />
    </DocumentFormDialog>
  );
}
