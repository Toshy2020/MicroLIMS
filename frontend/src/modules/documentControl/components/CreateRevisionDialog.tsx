import React, { useState, useEffect, useRef } from "react";
import {
  TextField,
  FormControl,
  FormLabel,
  RadioGroup,
  FormControlLabel,
  Radio,
  Alert,
  Box,
  Typography,
  CircularProgress,
  Checkbox
} from "@mui/material";
import { documentRevisionService } from "../services/documentRevisionService";
import type { RevisionType, DocumentRevisionDto } from "../types/documentControlTypes";
import { useTranslation } from "../../../i18n";
import { toActionError, type DocumentActionError } from "../documentActionError";
import { DocumentFormDialog } from "./DocumentFormDialog";
import { FactList } from "./FactList";

interface CreateRevisionDialogProps {
  open: boolean;
  onClose: () => void;
  onCreated: (newRev: DocumentRevisionDto) => void;
  masterId: number;
  companyDocumentCode: string;
  currentEffectiveRevisionNumber: string;
  isController: boolean;
  onReload?: () => void;
  // The completed periodic review that asked for this revision.
  originatingPeriodicReviewTaskId?: number;
}

export const CreateRevisionDialog: React.FC<CreateRevisionDialogProps> = ({
  open,
  onClose,
  onCreated,
  masterId,
  companyDocumentCode,
  currentEffectiveRevisionNumber,
  isController,
  onReload,
  originatingPeriodicReviewTaskId
}) => {
  const { t } = useTranslation("documentControl");
  const [revisionType, setRevisionType] = useState<RevisionType>("Major");
  const [proposedNumber, setProposedNumber] = useState<string>("");
  const [reasonForRevision, setReasonForRevision] = useState<string>("");
  const [changeSummary, setChangeSummary] = useState<string>("");
  const [changeReference, setChangeReference] = useState<string>("");

  const [allowOverride, setAllowOverride] = useState<boolean>(false);
  const [customRevisionNumber, setCustomRevisionNumber] = useState<string>("");

  const [loadingProposed, setLoadingProposed] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [failure, setFailure] = useState<DocumentActionError | null>(null);

  useEffect(() => {
    if (open) {
      setFailure(null);
      setReasonForRevision("");
      setChangeSummary("");
      setChangeReference("");
      setAllowOverride(false);
      setCustomRevisionNumber("");
      setRevisionType("Major");
      loadProposedNumber("Major");
    }
    // Filled when the window opens only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const proposalRef = useRef(0);
  const loadProposedNumber = async (type: RevisionType) => {
    // The number must be the one for the type chosen last, whichever answer comes last.
    const load = ++proposalRef.current;
    setLoadingProposed(true);
    setFailure(null);
    try {
      const res = await documentRevisionService.proposeNextRevision(masterId, type);
      if (load === proposalRef.current) setProposedNumber(res.proposedRevisionNumber);
    } catch (err: unknown) {
      if (load === proposalRef.current) setFailure(toActionError(err, t("createRevision.proposeError")));
    } finally {
      if (load === proposalRef.current) setLoadingProposed(false);
    }
  };

  const handleTypeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value as RevisionType;
    setRevisionType(val);
    loadProposedNumber(val);
  };

  const isReasonValid = reasonForRevision.trim().length >= 10;
  const isSummaryValid = !changeSummary.trim() || changeSummary.trim().length >= 10;
  const isCustomNumberValid = !allowOverride || (customRevisionNumber.trim().length > 0 && /^[a-zA-Z0-9.-_]{1,20}$/.test(customRevisionNumber.trim()));

  const canSubmit = isReasonValid && isSummaryValid && isCustomNumberValid && !submitting && !loadingProposed;

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setFailure(null);

    try {
      const result = await documentRevisionService.createRevisionFromEffective(masterId, {
        revisionType,
        reasonForRevision: reasonForRevision.trim(),
        changeSummary: changeSummary.trim() || undefined,
        changeReference: changeReference.trim() || undefined,
        customRevisionNumber: allowOverride && customRevisionNumber.trim() ? customRevisionNumber.trim() : undefined,
        ...(originatingPeriodicReviewTaskId ? { originatingPeriodicReviewTaskId } : {})
      });
      onCreated(result);
      onClose();
    } catch (err: unknown) {
      setFailure(toActionError(err, t("createRevision.createError")));
    } finally {
      setSubmitting(false);
    }
  };

  const dirty = Boolean(reasonForRevision || changeSummary || changeReference || customRevisionNumber || allowOverride || revisionType !== "Major");

  return (
    <DocumentFormDialog
      open={open}
      title={t("createRevision.title", { code: companyDocumentCode })}
      onClose={onClose}
      onSubmit={handleSubmit}
      submitLabel={submitting ? t("createRevision.creating") : t("createRevision.submit")}
      submitting={submitting}
      submitDisabled={!canSubmit}
      dirty={dirty}
      failure={failure}
      onReload={onReload}
    >
      <Alert severity="info">{t("createRevision.info", { rev: currentEffectiveRevisionNumber })}</Alert>

      <FormControl component="fieldset">
        <FormLabel component="legend" sx={{ fontWeight: 600, mb: 1 }}>
          {t("createRevision.classificationLabel")}
        </FormLabel>
        <RadioGroup value={revisionType} onChange={handleTypeChange} sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 1 }}>
          {(["Major", "Minor"] as const).map((type) => (
            <FormControlLabel
              key={type}
              value={type}
              control={<Radio />}
              label={t(type === "Major" ? "createRevision.majorLabel" : "createRevision.minorLabel")}
              sx={{ m: 0, px: 1, minHeight: 44, border: "1px solid", borderRadius: 1, borderColor: revisionType === type ? "primary.main" : "divider" }}
            />
          ))}
        </RadioGroup>
      </FormControl>

      <Box sx={{ p: 1.5, border: "1px solid", borderColor: "divider", borderRadius: 1, bgcolor: "background.default" }}>
        <FactList
          facts={[
            {
              label: t("createRevision.proposedNumberLabel"),
              value: loadingProposed
                ? <CircularProgress size={16} aria-label={t("createRevision.proposing")} />
                : <Typography component="span" variant="body2" sx={{ fontWeight: 700 }}>{t("common.rev", { number: proposedNumber || "—" })}</Typography>
            },
            { label: t("createRevision.currentFact"), value: t("common.rev", { number: currentEffectiveRevisionNumber }) }
          ]}
        />
      </Box>

          {/* Document Controller Override Option */}
          {isController && (
            <Box sx={{ p: 1.5, border: "1px dashed", borderColor: "divider", borderRadius: 1 }}>
              <FormControlLabel
                control={
                  <Checkbox
                    checked={allowOverride}
                    onChange={(e) => setAllowOverride(e.target.checked)}
                    size="small"
                  />
                }
                label={<Typography variant="body2" sx={{ fontWeight: 500 }}>{t("createRevision.overrideLabel")}</Typography>}
              />
              {allowOverride && (
                <TextField
                  label={t("createRevision.customNumberLabel")}
                  size="small"
                  fullWidth
                  value={customRevisionNumber}
                  onChange={(e) => setCustomRevisionNumber(e.target.value)}
                  placeholder={t("createRevision.customNumberPlaceholder")}
                  helperText={t("createRevision.customNumberHelper")}
                  sx={{ mt: 1 }}
                />
              )}
            </Box>
          )}

          {/* Mandatory Reason for Revision */}
          <TextField
            label={t("createRevision.reasonLabel")}
            multiline
            minRows={3}
            required
            value={reasonForRevision}
            onChange={(e) => setReasonForRevision(e.target.value)}
            placeholder={t("createRevision.reasonPlaceholder")}
            helperText={t("createRevision.reasonHelper", { count: reasonForRevision.trim().length })}
            error={reasonForRevision.length > 0 && !isReasonValid}
            fullWidth
          />

          {/* Change Summary */}
          <TextField
            label={t("createRevision.summaryLabel")}
            multiline
            minRows={3}
            value={changeSummary}
            onChange={(e) => setChangeSummary(e.target.value)}
            placeholder={t("createRevision.summaryPlaceholder")}
            helperText={changeSummary.length > 0 && !isSummaryValid ? t("createRevision.summaryTooShort") : t("createRevision.summaryOptional")}
            error={changeSummary.length > 0 && !isSummaryValid}
            fullWidth
          />

          {/* Change Reference */}
          <TextField
            label={t("createRevision.referenceLabel")}
            size="small"
            value={changeReference}
            onChange={(e) => setChangeReference(e.target.value)}
            placeholder={t("createRevision.referencePlaceholder")}
            helperText={t("createRevision.referenceHelper")}
            fullWidth
          />
    </DocumentFormDialog>
  );
};
