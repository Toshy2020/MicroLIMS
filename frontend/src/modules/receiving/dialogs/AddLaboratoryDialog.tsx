import { useEffect, useState } from "react";
import {
  Button,
  Typography,
  Box,
  Alert,
  TextField,
  Select,
  MenuItem,
  FormControl,
  InputLabel,
  CircularProgress,
  Stack,
  useTheme
} from "@mui/material";
import LibraryAddOutlinedIcon from "@mui/icons-material/LibraryAddOutlined";
import { SampleRecord, ReceiptLabOption } from "../types/receivingTypes";
import { CategoryBadge } from "../../../components/StatusBadge";
import { ReceiveService } from "../services/ReceiveService";
import { FloatingDialog } from "../../../components/FloatingDialog";
import { QaApprovalDialog, isQaApprovalRequired } from "../../erp/QaApprovalDialog";
import { useQaMeaning } from "../../erp/useQaMeaning";
import type { QaApproval } from "../../../services/erpService";
import { SignatureDialog } from "../../../components/SignatureDialog";
import { useSignatureMeaning } from "../../../hooks/useSignatureMeaning";
import { Ltr } from "../../../components/Ltr";
import { useTranslation } from "../../../i18n";
import { getErrorMessage } from "../../../utils/errorMessage";

interface Props {
  open: boolean;
  sample: SampleRecord | null;
  onClose: () => void;
  onSuccess: () => void;
}

// Signed action: adds a second laboratory's tests to a sample already
// received, without re-entering the sample's details (design 3.3). The
// choices offered are every lab the item has tests for, minus whichever
// labs already have a TestOrder on this sample.
export function AddLaboratoryDialog({ open, sample, onClose, onSuccess }: Props) {
  const theme = useTheme();
  const { t } = useTranslation(["receiving", "admin"]);
  const [options, setOptions] = useState<ReceiptLabOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sectionId, setSectionId] = useState<number | "">("");
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState(false);
  const [signing, setSigning] = useState(false);
  const meaning = useSignatureMeaning(signing ? "LaboratoryAdded" : null);
  const [qaSubmit, setQaSubmit] = useState<((approval: QaApproval) => Promise<void>) | null>(null);
  const qaMeaning = useQaMeaning("ErpCorrectionApproved", open && !!qaSubmit);

  useEffect(() => {
    if (!open || !sample) {
      setQaSubmit(null);
      return;
    }
    setQaSubmit(null);
    setReason("");
    setReasonError(false);
    setSectionId("");
    setLoadError(null);

    if (!sample.itemId) {
      setOptions([]);
      return;
    }

    const abort = new AbortController();
    setLoading(true);
    const existingSectionIds = new Set(sample.assignedTests.map((assigned) => assigned.sectionId));
    ReceiveService.receiptLabs(sample.itemId, abort.signal)
      .then(labs => {
        if (!abort.signal.aborted) setOptions(labs.filter(lab => lab.testCount > 0 && !existingSectionIds.has(lab.sectionId)));
      })
      .catch(err => {
        if (!abort.signal.aborted) setLoadError(getErrorMessage(err, t("addLab.loadFailed")));
      })
      .finally(() => {
        if (!abort.signal.aborted) setLoading(false);
      });
    return () => abort.abort();
  }, [open, sample, t]);

  if (!sample) return null;

  const handleConfirm = () => {
    if (!sectionId) return;
    if (!reason.trim()) {
      setReasonError(true);
      return;
    }
    setSigning(true);
  };

  const handleSign = async (password: string) => {
    if (!sectionId) return;
    try {
      await ReceiveService.addLaboratory(sample.sampleId, Number(sectionId), reason.trim(), password);
    } catch (failure) {
      if (!isQaApprovalRequired(failure)) throw failure;
      setSigning(false);
      setQaSubmit(() => async (approval: QaApproval) => {
        await ReceiveService.addLaboratory(sample.sampleId, Number(sectionId), reason.trim(), password, approval);
        setQaSubmit(null);
        setReason("");
        setSectionId("");
        onSuccess();
      });
      return;
    }
    setSigning(false);
    setReason("");
    setSectionId("");
    onSuccess();
  };

  const handleCancel = () => {
    setQaSubmit(null);
    setReason("");
    setReasonError(false);
    setSectionId("");
    setSigning(false);
    onClose();
  };

  return (
    <>
      <FloatingDialog
        open={open}
        onClose={handleCancel}
        maxWidth="sm"
        paperSx={{ borderRadius: 2.5, p: 1 }}
        titleSx={{ display: "flex", alignItems: "center", gap: 1.25, pb: 1 }}
        title={
          <Box component="span" sx={{ display: "flex", alignItems: "center", gap: 1.25 }}>
            <Box
              component="span"
              sx={{
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                width: 36,
                height: 36,
                borderRadius: 2,
                flexShrink: 0,
                bgcolor: theme.custom.status.purple.bg,
                color: theme.custom.status.purple.text
              }}
            >
              <LibraryAddOutlinedIcon sx={{ fontSize: 22 }} />
            </Box>
            <Box component="span" sx={{ display: "block" }}>
              <Typography component="span" sx={{ display: "block", fontSize: 16, fontWeight: 700, color: "text.primary" }}>
                {t("addLab.title")}
              </Typography>
              <Typography component="span" sx={{ display: "block", fontSize: 12, color: "text.secondary" }}>
                {t("addLab.subtitle")}
              </Typography>
            </Box>
          </Box>
        }
        actions={
          <>
            <Button onClick={handleCancel} color="inherit">
              {t("addLab.cancel")}
            </Button>
            <Button
              onClick={handleConfirm}
              disabled={!sectionId || !reason.trim()}
              variant="contained"
              color="primary"
              startIcon={<LibraryAddOutlinedIcon />}
              sx={{ fontWeight: 700, textTransform: "none", px: 2.5 }}
            >
              {t("addLab.confirm")}
            </Button>
          </>
        }
      >
        {loadError && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {loadError}
          </Alert>
        )}

        <Box
          sx={{
            p: 1.75,
            mb: 2.5,
            borderRadius: 2,
            bgcolor: "background.default",
            border: "1px solid",
            borderColor: "divider"
          }}
        >
          <Stack spacing={1}>
            <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <Typography sx={{ fontSize: 12, fontWeight: 600, color: "text.secondary" }}>
                {t("addLab.sampleReference")}
              </Typography>
              <Typography sx={{ fontSize: 12, fontWeight: 700, color: theme.palette.primary.main }}>
                <Ltr>{sample.referenceNumber}</Ltr> (<Ltr>#{sample.sampleId}</Ltr>)
              </Typography>
            </Box>
            <Box sx={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <Typography sx={{ fontSize: 12, fontWeight: 600, color: "text.secondary" }}>
                {t("addLab.itemType")}
              </Typography>
              <Box sx={{ display: "flex", alignItems: "center", gap: 0.75 }}>
                <Typography sx={{ fontSize: 12, fontWeight: 600, color: "text.primary" }}>
                  {sample.displayName}
                </Typography>
                <CategoryBadge category={sample.category} />
              </Box>
            </Box>
          </Stack>
        </Box>

        {loading ? (
          <Box sx={{ display: "flex", justifyContent: "center", py: 3 }}>
            <CircularProgress size={28} />
          </Box>
        ) : options.length === 0 ? (
          <Alert severity="info" sx={{ mb: 2 }}>
            {t("addLab.noneAvailable")}
          </Alert>
        ) : (
          <FormControl fullWidth size="small" sx={{ mb: 2.5 }}>
            <InputLabel id="add-lab-select-label">{t("addLab.laboratory")}</InputLabel>
            <Select
              labelId="add-lab-select-label"
              label={t("addLab.laboratory")}
              value={sectionId}
              onChange={(e) => setSectionId(e.target.value as number)}
            >
              {options.map((o) => (
                <MenuItem key={o.sectionId} value={o.sectionId}>
                  {t("addLab.testCount", { name: o.sectionName, count: o.testCount })}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        )}

        <TextField
          label={t("addLab.reasonLabel")}
          placeholder={t("addLab.reasonPlaceholder")}
          multiline
          rows={2}
          fullWidth
          size="small"
          value={reason}
          onChange={(e) => {
            setReason(e.target.value);
            if (reasonError) setReasonError(false);
          }}
          error={reasonError}
          helperText={reasonError ? t("addLab.reasonRequired") : t("addLab.reasonHelper")}
        />
      </FloatingDialog>

      {open && qaSubmit && <QaApprovalDialog title={t("admin:erp.approvalTitle")} {...qaMeaning}
        facts={[
          { label: t("admin:erp.sampleReference"), value: <Ltr>{sample.referenceNumber}</Ltr> },
          { label: t("admin:erp.changeRequested"), value: t("admin:erp.addLabChange", { name: options.find(o => o.sectionId === sectionId)?.sectionName ?? sectionId }) },
          { label: t("admin:erp.requestedReason"), value: reason.trim() },
        ]}
        onCancel={() => setQaSubmit(null)} onConfirm={qaSubmit} />}
      <SignatureDialog
        open={signing}
        meaningStatement={meaning.text ?? ""}
        context={t("addLab.signatureMeaning")}
        onCancel={() => setSigning(false)}
        onConfirm={handleSign}
      />
    </>
  );
}
