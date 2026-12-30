import { useState, useEffect } from "react";
import { useTranslation } from "../../../i18n";
import { hasServerCode } from "../../../utils/errorMessage";
import { Box, Button, Typography, TextField, MenuItem, CircularProgress, Chip, Autocomplete } from "@mui/material";
import { documentControlService } from "../services/documentControlService";
import { useAuth } from "../../../contexts/AuthContext";
import { StatusBadge } from "../../../components/StatusBadge";
import { formError, toActionError, type DocumentActionError } from "../documentActionError";
import { DocumentFormDialog } from "./DocumentFormDialog";
import { PersonPicker } from "./PersonPicker";
import { FactList } from "./FactList";
import type {
  DocumentTypeDto,
  DocumentDepartmentDto,
  DocumentSectionDto,
  DocumentConfidentiality,
  RegisterDocumentMasterRequest,
  DocumentMasterDto
} from "../types/documentControlTypes";

interface RegisterDocumentDialogProps {
  open: boolean;
  onClose: () => void;
  onSuccess: (newDocument: DocumentMasterDto) => void;
}

export function RegisterDocumentDialog({
  open,
  onClose,
  onSuccess
}: RegisterDocumentDialogProps) {
  const { t } = useTranslation("documentControl");
  const { userId, fullName } = useAuth();

  const [types, setTypes] = useState<DocumentTypeDto[]>([]);
  const [departments, setDepartments] = useState<DocumentDepartmentDto[]>([]);
  const [sections, setSections] = useState<DocumentSectionDto[]>([]);

  const [companyDocumentCode, setCompanyDocumentCode] = useState("");
  const [title, setTitle] = useState("");
  const [documentTypeId, setDocumentTypeId] = useState<number>(0);
  const [departmentId, setDepartmentId] = useState<number>(0);
  const [sectionId, setSectionId] = useState<number>(0);
  const [additionalSectionIds, setAdditionalSectionIds] = useState<number[]>([]);
  const [ownerUserId, setOwnerUserId] = useState<number | null>(userId ?? null);
  const [confidentiality, setConfidentiality] = useState<DocumentConfidentiality>("Internal");
  const [category, setCategory] = useState("");
  const [initialRevisionNumber, setInitialRevisionNumber] = useState("01");
  const [reviewCycleMonths, setReviewCycleMonths] = useState<number>(24);
  const [keywords, setKeywords] = useState<string[]>([]);
  const [keywordInput, setKeywordInput] = useState("");

  const [loadingConfig, setLoadingConfig] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<DocumentActionError | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  // Set by the first edit: leaving then asks.
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!open) return;

    setCompanyDocumentCode("");
    setTitle("");
    setDocumentTypeId(0);
    setDepartmentId(0);
    setSectionId(0);
    setAdditionalSectionIds([]);
    setOwnerUserId(userId ?? null);
    setConfidentiality("Internal");
    setCategory("");
    setInitialRevisionNumber("01");
    setReviewCycleMonths(24);
    setKeywords([]);
    setKeywordInput("");
    setFailure(null);
    setCodeError(null);
    setDirty(false);

    setLoadingConfig(true);
    Promise.all([
      documentControlService.getTypes(),
      documentControlService.getDepartments()
    ])
      .then(([tRes, dRes]) => {
        setTypes(tRes);
        setDepartments(dRes);
        if (tRes.length > 0) {
          setDocumentTypeId(tRes[0].id);
          setReviewCycleMonths(tRes[0].defaultReviewCycleMonths);
        }
        if (dRes.length > 0) {
          setDepartmentId(dRes[0].id);
          const sList = dRes[0].sections || [];
          setSections(sList);
          if (sList.length > 0) setSectionId(sList[0].id);
        }
      })
      .catch((err: unknown) => {
        setFailure(toActionError(err, t("registerDialog.loadError")));
      })
      .finally(() => {
        setLoadingConfig(false);
      });
  }, [open, userId, t]);

  const handleTypeChange = (tId: number) => {
    setDocumentTypeId(tId);
    const selectedType = types.find((t) => t.id === tId);
    if (selectedType) {
      setReviewCycleMonths(selectedType.defaultReviewCycleMonths);
    }
  };

  const handleDepartmentChange = (dId: number) => {
    setDepartmentId(dId);
    const dept = departments.find((d) => d.id === dId);
    const sList = dept?.sections || [];
    setSections(sList);
    if (sList.length > 0) {
      setSectionId(sList[0].id);
    } else {
      setSectionId(0);
    }
    setAdditionalSectionIds([]);
  };

  const handlePrimarySectionChange = (newPrimaryId: number) => {
    setSectionId(newPrimaryId);
    setAdditionalSectionIds((prev) => prev.filter((id) => id !== newPrimaryId));
  };

  const handleAddKeyword = () => {
    if (keywordInput.trim() && !keywords.includes(keywordInput.trim())) {
      setKeywords([...keywords, keywordInput.trim()]);
      setKeywordInput("");
    }
  };

  const handleRemoveKeyword = (kw: string) => {
    setKeywords(keywords.filter((k) => k !== kw));
  };

  const handleRegister = async () => {
    if (!companyDocumentCode.trim() || !title.trim()) {
      setFailure(formError(t("registerDialog.codeTitleRequired")));
      return;
    }
    if (!documentTypeId || !departmentId || !sectionId || !ownerUserId) {
      setFailure(formError(t("registerDialog.fieldsRequired")));
      return;
    }

    setSaving(true);
    setFailure(null);
    setCodeError(null);

    const request: RegisterDocumentMasterRequest = {
      companyDocumentCode: companyDocumentCode.trim(),
      title: title.trim(),
      documentTypeId,
      departmentId,
      sectionId,
      sectionIds: additionalSectionIds,
      documentOwnerUserId: ownerUserId,
      confidentiality,
      category: category.trim() || undefined,
      keywords,
      initialRevisionNumber: initialRevisionNumber.trim() || "01",
      reviewCycleMonths
    };

    try {
      const created = await documentControlService.registerDocument(request);
      onSuccess(created);
      onClose();
    } catch (err: unknown) {
      const refusal = toActionError(err, t("registerDialog.registerError"));
      if (hasServerCode(err, "Document.CompanyCodeAlreadyExists") || hasServerCode(err, "Document.CompanyCodeInUse")) {
        setCodeError(refusal.message);
      } else {
        setFailure(refusal);
      }
    } finally {
      setSaving(false);
    }
  };

  const edited = <T,>(set: (value: T) => void) => (value: T) => {
    setDirty(true);
    set(value);
  };

  return (
    <DocumentFormDialog
      open={open}
      title={t("registerDialog.title")}
      subtitle={t("registerDialog.subtitle")}
      maxWidth="md"
      onClose={onClose}
      onSubmit={handleRegister}
      submitLabel={saving ? t("registerDialog.registering") : t("registerDialog.submit")}
      submitting={saving}
      submitDisabled={loadingConfig}
      dirty={dirty || keywordInput.trim().length > 0}
      failure={failure}
    >
      <Box sx={{ p: 1.5, border: "1px solid", borderColor: "divider", borderRadius: 1, bgcolor: "background.default" }}>
        <FactList
          facts={[
            { label: t("registerDialog.facts.microLimsId"), value: t("registerDialog.facts.assigned") },
            { label: t("registerDialog.facts.initialStatus"), value: <StatusBadge status="Draft" /> }
          ]}
        />
      </Box>

      {loadingConfig ? (
        <Box sx={{ display: "flex", justifyContent: "center", py: 4 }}>
          <CircularProgress size={32} />
        </Box>
      ) : (
        <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", sm: "1fr 1fr" }, gap: 2 }}>
          <TextField
            label={t("registerDialog.companyCodeLabel")}
            required
            value={companyDocumentCode}
            onChange={(e) => {
              setCodeError(null);
              edited(setCompanyDocumentCode)(e.target.value);
            }}
            disabled={saving}
            error={codeError !== null}
            helperText={codeError ?? t("registerDialog.companyCodeHelper")}
          />

          <TextField
            select
            required
            label={t("registerDialog.typeLabel")}
            value={documentTypeId || ""}
            onChange={(e) => edited(handleTypeChange)(Number(e.target.value))}
            disabled={saving}
          >
            {types.map((docType) => (
              <MenuItem key={docType.id} value={docType.id}>
                {docType.code}: {docType.name}
              </MenuItem>
            ))}
          </TextField>

          <TextField
            label={t("registerDialog.titleLabel")}
            required
            value={title}
            onChange={(e) => edited(setTitle)(e.target.value)}
            disabled={saving}
            sx={{ gridColumn: { sm: "1 / -1" } }}
          />

          <TextField
            select
            label={t("registerDialog.departmentLabel")}
            required
            value={departmentId || ""}
            onChange={(e) => edited(handleDepartmentChange)(Number(e.target.value))}
            disabled={saving}
          >
            {departments.map((d) => (
              <MenuItem key={d.id} value={d.id}>
                {d.code}: {d.name}
              </MenuItem>
            ))}
          </TextField>

          <TextField
            select
            required
            label={t("registerDialog.primarySectionLabel")}
            value={sectionId || ""}
            onChange={(e) => edited(handlePrimarySectionChange)(Number(e.target.value))}
            disabled={saving || sections.length === 0}
          >
            {sections.map((s) => (
              <MenuItem key={s.id} value={s.id}>
                {s.name}
              </MenuItem>
            ))}
          </TextField>

          <Autocomplete
            multiple
            options={sections.filter((s) => s.isActive !== false && s.id !== sectionId)}
            getOptionLabel={(option) => option.name}
            isOptionEqualToValue={(option, value) => option.id === value.id}
            value={sections.filter((s) => additionalSectionIds.includes(s.id) && s.id !== sectionId)}
            onChange={(_event, newValue) => edited(setAdditionalSectionIds)(newValue.map((s) => s.id))}
            disabled={saving || !departmentId || sections.length === 0}
            renderInput={(params) => (
              <TextField
                {...params}
                label={t("registerDialog.additionalSectionsLabel")}
                helperText={t("registerDialog.additionalSectionsHelper")}
              />
            )}
            sx={{ gridColumn: { sm: "1 / -1" } }}
          />

          <PersonPicker
            label={t("registerDialog.ownerLabel")}
            required
            value={ownerUserId}
            currentName={ownerUserId === userId ? fullName ?? undefined : undefined}
            onChange={edited(setOwnerUserId)}
            disabled={saving}
            helperText={t("registerDialog.ownerHelper")}
          />

          <TextField
            select
            required
            label={t("registerDialog.confidentialityLabel")}
            value={confidentiality}
            onChange={(e) => edited(setConfidentiality)(e.target.value as DocumentConfidentiality)}
            disabled={saving}
          >
            <MenuItem value="Public">{t("registerDialog.confidentialities.Public")}</MenuItem>
            <MenuItem value="Internal">{t("registerDialog.confidentialities.Internal")}</MenuItem>
            <MenuItem value="Restricted">{t("registerDialog.confidentialities.Restricted")}</MenuItem>
            <MenuItem value="Confidential">{t("registerDialog.confidentialities.Confidential")}</MenuItem>
          </TextField>

          <TextField
            label={t("registerDialog.initialRevLabel")}
            value={initialRevisionNumber}
            onChange={(e) => edited(setInitialRevisionNumber)(e.target.value)}
            disabled={saving}
            helperText={t("registerDialog.initialRevHelper")}
          />

          <TextField
            label={t("registerDialog.reviewCycleLabel")}
            type="number"
            value={reviewCycleMonths}
            onChange={(e) => edited(setReviewCycleMonths)(Number(e.target.value))}
            disabled={saving}
            helperText={t("registerDialog.reviewCycleHelper")}
          />

          <TextField
            label={t("registerDialog.categoryLabel")}
            value={category}
            onChange={(e) => edited(setCategory)(e.target.value)}
            disabled={saving}
            sx={{ gridColumn: { sm: "1 / -1" } }}
          />

          <Box sx={{ gridColumn: { sm: "1 / -1" } }}>
            <Typography variant="body2" sx={{ fontWeight: 700, mb: 1 }}>
              {t("registerDialog.keywordsTitle")}
            </Typography>
            <Box sx={{ display: "flex", gap: 1, mb: 1.5 }}>
              <TextField
                size="small"
                fullWidth
                value={keywordInput}
                onChange={(e) => setKeywordInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    setDirty(true);
                    handleAddKeyword();
                  }
                }}
                disabled={saving}
                slotProps={{ htmlInput: { "aria-label": t("registerDialog.keywordAria") } }}
              />
              <Button
                type="button"
                variant="outlined"
                onClick={() => {
                  setDirty(true);
                  handleAddKeyword();
                }}
                disabled={saving || !keywordInput.trim()}
                sx={{ flexShrink: 0, minHeight: { xs: 44, sm: "auto" } }}
              >
                {t("registerDialog.addKeyword")}
              </Button>
            </Box>
            <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5 }}>
              {keywords.map((kw) => (
                <Chip key={kw} label={kw} size="small" onDelete={() => handleRemoveKeyword(kw)} disabled={saving} />
              ))}
            </Box>
          </Box>
        </Box>
      )}
    </DocumentFormDialog>
  );
}
