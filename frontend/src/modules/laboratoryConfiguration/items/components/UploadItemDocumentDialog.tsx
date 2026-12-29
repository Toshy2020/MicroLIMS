import { useState, useEffect } from "react";
import {
  Button,
  TextField,
  Select,
  MenuItem,
  Stack,
  Box,
  Typography,
  Alert,
} from "@mui/material";
import CloudUploadIcon from "@mui/icons-material/CloudUpload";
import { Trans } from "react-i18next";
import { useTranslation } from "../../../../i18n";
import { ItemDocumentType, ItemDocumentService } from "../services/ItemDocumentService";
import { FloatingDialog } from "../../../../components/FloatingDialog";
import { DateField } from "../../../../components/DateField";
import { useDiscardGuard } from "../../../../hooks/useDiscardGuard";

interface UploadItemDocumentDialogProps {
  open: boolean;
  itemId: number;
  itemName: string;
  defaultDocType?: ItemDocumentType;
  onClose: () => void;
  onSuccess: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

export function UploadItemDocumentDialog({
  open,
  itemId,
  itemName,
  onClose,
  onSuccess,
  onDirtyChange,
}: UploadItemDocumentDialogProps) {
  const { t } = useTranslation("labConfig");
  const [version, setVersion] = useState("Rev 01");
  const [effectiveDate, setEffectiveDate] = useState<string>("");
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setVersion("Rev 01");
      setEffectiveDate(new Date().toISOString().split("T")[0]);
      setFile(null);
      setError(null);
    }
  }, [open]);

  const isDirty = open && (file !== null || version !== "Rev 01");
  useEffect(() => {
    onDirtyChange?.(isDirty);
  }, [isDirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange?.(false), [onDirtyChange]);

  const guard = useDiscardGuard(isDirty && !uploading, onClose);

  const handleUpload = async () => {
    if (!file) {
      setError(t("items.uploadDoc.errors.fileRequired"));
      return;
    }

    setUploading(true);
    setError(null);

    try {
      await ItemDocumentService.uploadDocument(
        itemId,
        ItemDocumentType.VerificationReport,
        version,
        effectiveDate || null,
        file
      );
      onSuccess();
      onClose();
    } catch (err: unknown) {
      const msg =
        err && typeof err === "object" && "response" in err
          ? (err as { response?: { data?: { message?: string } } }).response?.data?.message
          : err instanceof Error
          ? err.message
          : t("items.uploadDoc.errors.uploadFailed");
      setError(msg || t("items.uploadDoc.errors.uploadFailed"));
    } finally {
      setUploading(false);
    }
  };

  return (
    <>
    <FloatingDialog
      open={open}
      busy={uploading}
      onClose={guard.requestClose}
      maxWidth="xs"
      titleSx={{ fontWeight: 700, fontSize: 15 }}
      title={t("items.uploadDoc.title")}
      actions={
        <>
          <Button onClick={guard.requestClose} disabled={uploading} color="inherit">
            {t("items.uploadDoc.cancel")}
          </Button>
          <Button variant="contained" onClick={handleUpload} disabled={uploading || !file}>
            {uploading ? t("items.uploadDoc.uploading") : t("items.uploadDoc.upload")}
          </Button>
        </>
      }
    >
      <Stack spacing={2} sx={{ mt: 0.5 }}>
        {error && <Alert severity="error">{error}</Alert>}

        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          <Trans
            i18nKey="items.uploadDoc.itemLabel"
            ns="labConfig"
            values={{ name: itemName }}
            components={{ bold: <strong /> }}
          />
        </Typography>

        <Box>
          <Typography variant="caption" sx={{ color: "text.secondary", fontWeight: 600, display: "block", mb: 0.5 }}>
            {t("items.uploadDoc.documentTypeLabel")}
          </Typography>
          <Select
            size="small"
            value={ItemDocumentType.VerificationReport}
            disabled
            fullWidth
            inputProps={{ "aria-label": t("items.uploadDoc.documentTypeLabel") }}
          >
            <MenuItem value={ItemDocumentType.VerificationReport}>{t("items.uploadDoc.verificationReport")}</MenuItem>
          </Select>
        </Box>

        <Stack direction="row" spacing={1.5}>
          <TextField
            size="small"
            label={t("items.uploadDoc.versionLabel")}
            placeholder={t("items.uploadDoc.versionPlaceholder")}
            value={version}
            onChange={(e) => setVersion(e.target.value)}
            sx={{ flex: 1 }}
            required
          />
          <DateField
            label={t("items.uploadDoc.effectiveDateLabel")}
            value={effectiveDate}
            onChange={(v) => setEffectiveDate(v)}
            sx={{ flex: 1 }}
          />
        </Stack>

        <Box
          sx={{
            p: 2,
            border: "1px dashed",
            borderColor: file ? "primary.main" : "divider",
            borderRadius: 1.5,
            textAlign: "center",
            bgcolor: file ? "action.hover" : "transparent",
          }}
        >
          <input
            type="file"
            id="item-doc-upload-input"
            style={{ display: "none" }}
            accept=".pdf,.doc,.docx,.xls,.xlsx,.png,.jpg,.jpeg"
            onChange={(e) => {
              if (e.target.files && e.target.files[0]) {
                setFile(e.target.files[0]);
              }
            }}
          />
          <label htmlFor="item-doc-upload-input" style={{ cursor: "pointer", display: "block" }}>
            <CloudUploadIcon sx={{ fontSize: 32, color: file ? "primary.main" : "text.secondary", mb: 0.5 }} />
            <Typography variant="body2" sx={{ fontWeight: 600, color: "text.primary" }}>
              {file ? file.name : t("items.uploadDoc.chooseFile")}
            </Typography>
            <Typography variant="caption" sx={{ color: "text.secondary" }}>
              {file ? `${(file.size / 1024).toFixed(1)} KB` : t("items.uploadDoc.fileTypesHint")}
            </Typography>
          </label>
        </Box>
      </Stack>
    </FloatingDialog>
    {guard.confirmation}
    </>
  );
}
