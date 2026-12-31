import React, { useEffect, useState } from "react";
import { documentControlService } from "../services/documentControlService";
import { Alert, Box, Button, MenuItem, TextField, Typography } from "@mui/material";
import CloudUploadOutlinedIcon from "@mui/icons-material/CloudUploadOutlined";
import type { FileRole } from "../types/documentControlTypes";
import { useTranslation } from "../../../i18n";
import { formError, toActionError, type DocumentActionError } from "../documentActionError";
import { DocumentFormDialog } from "./DocumentFormDialog";

interface FileUploadDialogProps {
  open: boolean;
  onClose: () => void;
  onSuccess: () => void;
  onReload?: () => void;
  revisionId: number;
  revisionNumber: string;
  companyDocumentCode: string;
  hasExistingActiveFile?: boolean;
}

export function FileUploadDialog({
  open,
  onClose,
  onSuccess,
  onReload,
  revisionId,
  revisionNumber,
  companyDocumentCode,
  hasExistingActiveFile = false
}: FileUploadDialogProps) {
  const { t } = useTranslation("documentControl");
  const [fileRole, setFileRole] = useState<FileRole>("ControlledPdf");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [loading, setLoading] = useState(false);
  const [failure, setFailure] = useState<DocumentActionError | null>(null);

  useEffect(() => {
    if (!open) return;
    setSelectedFile(null);
    setFileRole("ControlledPdf");
    setFailure(null);
  }, [open]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      const file = e.target.files[0];
      const ext = file.name.substring(file.name.lastIndexOf(".")).toLowerCase();

      if (fileRole === "ControlledPdf" && ext !== ".pdf") {
        setFailure(formError(t("fileUpload.pdfFormatError")));
        setSelectedFile(null);
        return;
      }
      if (fileRole === "SourceFile" && ext !== ".docx" && ext !== ".doc") {
        setFailure(formError(t("fileUpload.wordFormatError")));
        setSelectedFile(null);
        return;
      }

      setFailure(null);
      setSelectedFile(file);
    }
  };

  const handleUpload = async () => {
    if (!selectedFile) {
      setFailure(formError(t("fileUpload.selectFileError")));
      return;
    }

    setLoading(true);
    setFailure(null);

    try {
      await documentControlService.uploadFile(revisionId, fileRole, selectedFile);
      setSelectedFile(null);
      onSuccess();
      onClose();
    } catch (err: unknown) {
      setFailure(toActionError(err, t("fileUpload.uploadError")));
    } finally {
      setLoading(false);
    }
  };

  const formatBytes = (bytes: number) => {
    if (bytes === 0) return `0 ${t("fileUpload.units.bytes")}`;
    const k = 1024;
    const sizes = [
      t("fileUpload.units.bytes"),
      t("fileUpload.units.kb"),
      t("fileUpload.units.mb"),
      t("fileUpload.units.gb")
    ];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
  };

  return (
    <DocumentFormDialog
      open={open}
      title={hasExistingActiveFile ? t("fileUpload.replaceTitle") : t("fileUpload.uploadTitle")}
      subtitle={t("fileUpload.subtitle", { code: companyDocumentCode, rev: revisionNumber })}
      onClose={onClose}
      onSubmit={handleUpload}
      submitLabel={loading ? t("fileUpload.uploading") : t("fileUpload.submit")}
      submitting={loading}
      submitDisabled={!selectedFile}
      dirty={selectedFile !== null}
      failure={failure}
      onReload={onReload}
    >
      {hasExistingActiveFile && <Alert severity="info">{t("fileUpload.replaceInfo")}</Alert>}

      <TextField
        select
        fullWidth
        label={t("fileUpload.fileRoleLabel")}
        value={fileRole}
        onChange={(e) => {
          setFileRole(e.target.value as FileRole);
          setSelectedFile(null);
          setFailure(null);
        }}
      >
        <MenuItem value="ControlledPdf">{t("fileUpload.controlledPdfOption")}</MenuItem>
        <MenuItem value="SourceFile">{t("fileUpload.sourceDocxOption")}</MenuItem>
      </TextField>

      <Button
        component="label"
        fullWidth
        variant="outlined"
        color={selectedFile ? "primary" : "inherit"}
        sx={{ display: "block", textTransform: "none", borderStyle: "dashed", borderWidth: 2, p: 3, textAlign: "center" }}
      >
        <CloudUploadOutlinedIcon sx={{ fontSize: 40, color: "primary.main", mb: 1 }} aria-hidden="true" />
        <Typography component="span" sx={{ display: "block", fontWeight: 600, overflowWrap: "anywhere" }}>
          {selectedFile ? selectedFile.name : t("fileUpload.clickToBrowse")}
        </Typography>
        <Typography component="span" variant="caption" sx={{ display: "block", color: "text.secondary" }}>
          {selectedFile ? formatBytes(selectedFile.size) : fileRole === "ControlledPdf" ? t("fileUpload.acceptsPdf") : t("fileUpload.acceptsWord")}
        </Typography>
        <Box
          component="input"
          id="file-input-control"
          type="file"
          aria-label={t("fileUpload.chooseFileAria")}
          accept={fileRole === "ControlledPdf" ? ".pdf" : ".docx,.doc"}
          onChange={handleFileChange}
          sx={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" }}
        />
      </Button>
    </DocumentFormDialog>
  );
}
