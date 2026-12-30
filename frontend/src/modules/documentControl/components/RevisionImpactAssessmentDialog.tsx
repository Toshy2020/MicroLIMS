import React, { useState, useEffect } from "react";
import { TextField, FormControlLabel, Switch, Box, Typography, Alert, CircularProgress, } from "@mui/material";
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
  // "CODE · Title" of the document, shown under the heading.
  documentLabel?: string;
  isEditable: boolean;
  onSaved?: () => void;
  onReload?: () => void;
}

interface CategoryState {
  key: string;
  label: string;
  hasImpact: boolean;
  details: string;
}

export const RevisionImpactAssessmentDialog: React.FC<RevisionImpactAssessmentDialogProps> = ({
  open,
  onClose,
  revisionId,
  revisionNumber,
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

  const [categories, setCategories] = useState<CategoryState[]>([
    { key: "procedure", label: "impactAssessment.categories.procedure", hasImpact: false, details: "" },
    { key: "training", label: "impactAssessment.categories.training", hasImpact: false, details: "" },
    { key: "forms", label: "impactAssessment.categories.forms", hasImpact: false, details: "" },
    { key: "specifications", label: "impactAssessment.categories.specifications", hasImpact: false, details: "" },
    { key: "equipment", label: "impactAssessment.categories.equipment", hasImpact: false, details: "" },
    { key: "materials", label: "impactAssessment.categories.materials", hasImpact: false, details: "" },
    { key: "validation", label: "impactAssessment.categories.validation", hasImpact: false, details: "" },
    { key: "regulatory", label: "impactAssessment.categories.regulatory", hasImpact: false, details: "" },
    { key: "relatedDocs", label: "impactAssessment.categories.relatedDocs", hasImpact: false, details: "" }
  ]);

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
      if (data) {
        setCategories([
          { key: "procedure", label: "impactAssessment.categories.procedure", hasImpact: data.procedureOrMethodImpact, details: data.procedureOrMethodDetails || "" },
          { key: "training", label: "impactAssessment.categories.training", hasImpact: data.trainingImpact, details: data.trainingDetails || "" },
          { key: "forms", label: "impactAssessment.categories.forms", hasImpact: data.formsOrTemplatesImpact, details: data.formsOrTemplatesDetails || "" },
          { key: "specifications", label: "impactAssessment.categories.specifications", hasImpact: data.specificationsImpact, details: data.specificationsDetails || "" },
          { key: "equipment", label: "impactAssessment.categories.equipment", hasImpact: data.equipmentImpact, details: data.equipmentDetails || "" },
          { key: "materials", label: "impactAssessment.categories.materials", hasImpact: data.materialsOrMediaImpact, details: data.materialsOrMediaDetails || "" },
          { key: "validation", label: "impactAssessment.categories.validation", hasImpact: data.validationImpact, details: data.validationDetails || "" },
          { key: "regulatory", label: "impactAssessment.categories.regulatory", hasImpact: data.regulatoryCommitmentImpact, details: data.regulatoryCommitmentDetails || "" },
          { key: "relatedDocs", label: "impactAssessment.categories.relatedDocs", hasImpact: data.relatedDocumentsImpact, details: data.relatedDocumentsDetails || "" }
        ]);
      } else {
        // Reset
        setCategories([
          { key: "procedure", label: "impactAssessment.categories.procedure", hasImpact: false, details: "" },
          { key: "training", label: "impactAssessment.categories.training", hasImpact: false, details: "" },
          { key: "forms", label: "impactAssessment.categories.forms", hasImpact: false, details: "" },
          { key: "specifications", label: "impactAssessment.categories.specifications", hasImpact: false, details: "" },
          { key: "equipment", label: "impactAssessment.categories.equipment", hasImpact: false, details: "" },
          { key: "materials", label: "impactAssessment.categories.materials", hasImpact: false, details: "" },
          { key: "validation", label: "impactAssessment.categories.validation", hasImpact: false, details: "" },
          { key: "regulatory", label: "impactAssessment.categories.regulatory", hasImpact: false, details: "" },
          { key: "relatedDocs", label: "impactAssessment.categories.relatedDocs", hasImpact: false, details: "" }
        ]);
      }
    } catch (_err: unknown) {
      setLoadFailed(true);
      setFailure(formError(t("impactAssessment.loadError")));
    } finally {
      setLoading(false);
    }
  };

  const handleToggle = (index: number, checked: boolean) => {
    setDirty(true);
    const updated = [...categories];
    updated[index].hasImpact = checked;
    if (!checked) {
      updated[index].details = "";
    }
    setCategories(updated);
  };

  const handleDetailsChange = (index: number, text: string) => {
    setDirty(true);
    const updated = [...categories];
    updated[index].details = text;
    setCategories(updated);
  };

  const allDetailsValid = categories.every(
    (c) => !c.hasImpact || c.details.trim().length >= 5
  );

  const handleSave = async () => {
    if (!allDetailsValid) {
      setFailure(formError(t("impactAssessment.detailsRequiredError")));
      return;
    }

    setSaving(true);
    setFailure(null);
    setSuccess(null);

    const req: SaveImpactAssessmentRequest = {
      procedureOrMethodImpact: categories[0].hasImpact,
      procedureOrMethodDetails: categories[0].hasImpact ? categories[0].details.trim() : null,
      trainingImpact: categories[1].hasImpact,
      trainingDetails: categories[1].hasImpact ? categories[1].details.trim() : null,
      formsOrTemplatesImpact: categories[2].hasImpact,
      formsOrTemplatesDetails: categories[2].hasImpact ? categories[2].details.trim() : null,
      specificationsImpact: categories[3].hasImpact,
      specificationsDetails: categories[3].hasImpact ? categories[3].details.trim() : null,
      equipmentImpact: categories[4].hasImpact,
      equipmentDetails: categories[4].hasImpact ? categories[4].details.trim() : null,
      materialsOrMediaImpact: categories[5].hasImpact,
      materialsOrMediaDetails: categories[5].hasImpact ? categories[5].details.trim() : null,
      validationImpact: categories[6].hasImpact,
      validationDetails: categories[6].hasImpact ? categories[6].details.trim() : null,
      regulatoryCommitmentImpact: categories[7].hasImpact,
      regulatoryCommitmentDetails: categories[7].hasImpact ? categories[7].details.trim() : null,
      relatedDocumentsImpact: categories[8].hasImpact,
      relatedDocumentsDetails: categories[8].hasImpact ? categories[8].details.trim() : null
    };

    try {
      const res = await documentRevisionService.saveImpactAssessment(revisionId, req);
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
      submitDisabled={loading || !allDetailsValid}
      dirty={dirty}
      failure={failure}
      onReload={onReload}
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

          <Box sx={{ border: "1px solid", borderColor: "divider", borderRadius: 1 }}>
            {categories.map((cat, idx) => (
              <Box key={cat.key} sx={{ px: 2, py: 1, borderTop: idx ? "1px solid" : 0, borderColor: "divider" }}>
                <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
                  <Typography variant="subtitle2" component="h3" sx={{ fontWeight: 700 }}>
                    {t(cat.label)}
                  </Typography>
                  <FormControlLabel
                    control={
                      <Switch
                        checked={cat.hasImpact}
                        onChange={(e) => handleToggle(idx, e.target.checked)}
                        disabled={!canEdit || saving}
                        slotProps={{ input: { "aria-label": t(cat.label) } }}
                      />
                    }
                    label={cat.hasImpact ? t("impactAssessment.impactIdentified") : t("impactAssessment.noImpact")}
                    sx={{ m: 0, minHeight: { xs: 44, sm: 32 }, minWidth: 170 }}
                  />
                </Box>

                {cat.hasImpact && (
                  <Box sx={{ my: 1 }}>
                    <TextField
                      label={t("impactAssessment.detailsLabel")}
                      multiline
                      rows={3}
                      fullWidth
                      size="small"
                      value={cat.details}
                      onChange={(e) => handleDetailsChange(idx, e.target.value)}
                      disabled={!canEdit || saving}
                      placeholder={t("impactAssessment.detailsPlaceholder", { category: t(cat.label).replace(/^\d+\.\s*/, "") })}
                      error={cat.details.trim().length < 5}
                      helperText={t("impactAssessment.minCharsError")}
                      slotProps={{ htmlInput: { "aria-required": true } }}
                    />
                  </Box>
                )}
              </Box>
            ))}
          </Box>
        </>
      )}
    </DocumentFormDialog>
  );
};
