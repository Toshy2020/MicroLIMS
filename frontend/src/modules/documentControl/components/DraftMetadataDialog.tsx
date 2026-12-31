import { useState, useEffect } from "react";
import { useTranslation } from "../../../i18n";
import { Box, Button, Typography, TextField, MenuItem, CircularProgress, Chip, Autocomplete } from "@mui/material";
import { documentControlService } from "../services/documentControlService";
import { formError, toActionError, type DocumentActionError } from "../documentActionError";
import { DocumentFormDialog } from "./DocumentFormDialog";
import { PersonPicker } from "./PersonPicker";
import type {
  DocumentMasterDto,
  DocumentTypeDto,
  DocumentDepartmentDto,
  DocumentSectionDto,
  DocumentConfidentiality,
  UpdateDocumentMasterDraftRequest
} from "../types/documentControlTypes";

interface DraftMetadataDialogProps {
  open: boolean;
  onClose: () => void;
  onSuccess: (updated: DocumentMasterDto) => void;
  onReload?: () => void;
  document: DocumentMasterDto;
}

export function DraftMetadataDialog({
  open,
  onClose,
  onSuccess,
  onReload,
  document
}: DraftMetadataDialogProps) {
  const { t } = useTranslation("documentControl");
  const [types, setTypes] = useState<DocumentTypeDto[]>([]);
  const [departments, setDepartments] = useState<DocumentDepartmentDto[]>([]);
  const [sections, setSections] = useState<DocumentSectionDto[]>([]);

  const [companyDocumentCode, setCompanyDocumentCode] = useState(document.companyDocumentCode);
  const [title, setTitle] = useState(document.title);
  const [documentTypeId, setDocumentTypeId] = useState<number>(document.documentTypeId);
  const [departmentId, setDepartmentId] = useState<number>(document.departmentId);
  const [sectionId, setSectionId] = useState<number>(document.sectionId);
  const [additionalSectionIds, setAdditionalSectionIds] = useState<number[]>(() =>
    (document.sectionIds || []).filter((id) => id !== document.sectionId)
  );
  const [ownerUserId, setOwnerUserId] = useState<number | null>(document.documentOwnerUserId);
  const [confidentiality, setConfidentiality] = useState<DocumentConfidentiality>(document.confidentiality);
  const [category, setCategory] = useState(document.category || "");
  const [keywords, setKeywords] = useState<string[]>(document.keywords || []);
  const [keywordInput, setKeywordInput] = useState("");

  const [loadingConfig, setLoadingConfig] = useState(false);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<DocumentActionError | null>(null);
  // Set by the first edit: leaving then asks.
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!open) return;

    setCompanyDocumentCode(document.companyDocumentCode);
    setTitle(document.title);
    setDocumentTypeId(document.documentTypeId);
    setDepartmentId(document.departmentId);
    setSectionId(document.sectionId);
    setAdditionalSectionIds(
      (document.sectionIds || []).filter((id) => id !== document.sectionId)
    );
    setOwnerUserId(document.documentOwnerUserId);
    setConfidentiality(document.confidentiality);
    setCategory(document.category || "");
    setKeywords(document.keywords || []);
    setKeywordInput("");
    setFailure(null);
    setDirty(false);

    setLoadingConfig(true);
    Promise.all([
      documentControlService.getTypes(),
      documentControlService.getDepartments()
    ])
      .then(([tRes, dRes]) => {
        setTypes(tRes);
        setDepartments(dRes);

        const currentDept = dRes.find((d) => d.id === document.departmentId);
        if (currentDept) {
          setSections(currentDept.sections || []);
        }
      })
      .catch((err: unknown) => {
        setFailure(toActionError(err, t("draftMetadata.loadError")));
      })
      .finally(() => {
        setLoadingConfig(false);
      });
    // The form is filled when the window opens only: reloading the record must keep what was typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const handleDepartmentChange = (deptId: number) => {
    setDepartmentId(deptId);
    const dept = departments.find((d) => d.id === deptId);
    const secList = dept?.sections || [];
    setSections(secList);
    if (secList.length > 0) {
      setSectionId(secList[0].id);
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

  const handleSave = async () => {
    if (!companyDocumentCode.trim() || !title.trim()) {
      setFailure(formError(t("draftMetadata.codeTitleRequired")));
      return;
    }
    if (!documentTypeId || !departmentId || !sectionId || !ownerUserId) {
      setFailure(formError(t("draftMetadata.fieldsRequired")));
      return;
    }

    setSaving(true);
    setFailure(null);

    const request: UpdateDocumentMasterDraftRequest = {
      companyDocumentCode: companyDocumentCode.trim(),
      title: title.trim(),
      documentTypeId,
      departmentId,
      sectionId,
      sectionIds: additionalSectionIds,
      documentOwnerUserId: ownerUserId,
      confidentiality,
      category: category.trim() || undefined,
      keywords
    };

    try {
      const updated = await documentControlService.updateDraftMetadata(document.id, request, document.version);
      onSuccess(updated);
      onClose();
    } catch (err: unknown) {
      setFailure(toActionError(err, t("draftMetadata.updateError")));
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
      title={t("draftMetadata.title")}
      subtitle={`${document.companyDocumentCode} · ${document.microLimsDocumentId}`}
      maxWidth="md"
      onClose={onClose}
      onSubmit={handleSave}
      submitLabel={saving ? t("draftMetadata.saving") : t("draftMetadata.submit")}
      submitting={saving}
      submitDisabled={loadingConfig}
      dirty={dirty || keywordInput.trim().length > 0}
      failure={failure}
      onReload={onReload}
    >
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
              onChange={(e) => edited(setCompanyDocumentCode)(e.target.value)}
              disabled={saving}
              helperText={t("draftMetadata.codeHelper")}
            />

            <TextField
              label={t("registerDialog.titleLabel")}
              required
              value={title}
              onChange={(e) => edited(setTitle)(e.target.value)}
              disabled={saving}
            />

            <TextField
              select
              label={t("registerDialog.typeLabel")}
              required
              value={documentTypeId}
              onChange={(e) => edited(setDocumentTypeId)(Number(e.target.value))}
              disabled={saving}
            >
              {types.map((docType) => (
                <MenuItem key={docType.id} value={docType.id}>
                  {docType.code}: {docType.name}
                </MenuItem>
              ))}
            </TextField>

            <TextField
              select
              label={t("registerDialog.confidentialityLabel")}
              required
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
              select
              label={t("registerDialog.departmentLabel")}
              required
              value={departmentId}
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
              label={t("registerDialog.primarySectionLabel")}
              required
              value={sectionId}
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
              options={sections.filter((s) => (s.isActive !== false || additionalSectionIds.includes(s.id)) && s.id !== sectionId)}
              getOptionLabel={(option) => option.name}
              isOptionEqualToValue={(option, value) => option.id === value.id}
              value={sections.filter((s) => additionalSectionIds.includes(s.id) && s.id !== sectionId)}
              onChange={(_event, newValue) => {
                edited(setAdditionalSectionIds)(newValue.map((s) => s.id));
              }}
              disabled={saving || !departmentId || sections.length === 0}
              renderInput={(params) => (
                <TextField
                  {...params}
                  label={t("registerDialog.additionalSectionsLabel")}
                  placeholder={additionalSectionIds.length === 0 ? t("registerDialog.additionalSectionsPlaceholder") : undefined}
                  helperText={t("registerDialog.additionalSectionsHelper")}
                />
              )}
              sx={{ gridColumn: { xs: "1fr", sm: "1 / -1" } }}
            />

            <TextField
              label={t("registerDialog.categoryLabel")}
              value={category}
              onChange={(e) => edited(setCategory)(e.target.value)}
              disabled={saving}
              placeholder={t("draftMetadata.categoryPlaceholder")}
            />

            <PersonPicker
              label={t("registerDialog.ownerLabel")}
              required
              value={ownerUserId}
              currentName={ownerUserId === document.documentOwnerUserId ? document.documentOwnerName : undefined}
              onChange={edited(setOwnerUserId)}
              disabled={saving}
              helperText={t("draftMetadata.currentOwner", { name: document.documentOwnerName })}
            />

            <Box sx={{ gridColumn: { xs: "1fr", sm: "1 / -1" } }}>
              <Typography variant="caption" sx={{ fontWeight: 700, mb: 1, display: "block" }}>
                {t("registerDialog.keywordsTitle")}
              </Typography>
              <Box sx={{ display: "flex", gap: 1, mb: 1.5 }}>
                <TextField
                  size="small"
                  placeholder={t("registerDialog.keywordPlaceholder")}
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
                <Button size="small" variant="outlined" sx={{ flexShrink: 0, minHeight: { xs: 44, sm: "auto" } }} onClick={() => {
                    setDirty(true);
                    handleAddKeyword();
                  }} disabled={saving || !keywordInput.trim()}>
                  {t("draftMetadata.addTag")}
                </Button>
              </Box>
              <Box sx={{ display: "flex", flexWrap: "wrap", gap: 0.5 }}>
                {keywords.map((kw) => (
                  <Chip key={kw} label={kw} size="small" onDelete={() => edited(handleRemoveKeyword)(kw)} disabled={saving} />
                ))}
              </Box>
            </Box>
          </Box>
      )}
    </DocumentFormDialog>
  );
}
