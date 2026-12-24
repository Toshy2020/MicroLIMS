import { useState, useEffect } from "react";
import { useTranslation } from "../../../../i18n";
import {
  Button,
  TextField,
  Typography,
  Box,
  Alert,
  Paper,
  Stack,
  useTheme
} from "@mui/material";
import AcUnitIcon from "@mui/icons-material/AcUnit";
import { CryovialItem } from "../types/cryovialTypes";
import { FloatingDialog } from "../../../../components/FloatingDialog";

interface ThawVialReasonDialogProps {
  open: boolean;
  cryovial: CryovialItem | null;
  onCancel: () => void;
  onConfirm: (reason: string) => Promise<void>;
}

export function ThawVialReasonDialog({
  open,
  cryovial,
  onCancel,
  onConfirm
}: ThawVialReasonDialogProps) {
  const { t } = useTranslation("labConfig");
  const theme = useTheme();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setReason("");
      setError(null);
      setSubmitting(false);
    }
  }, [open, cryovial]);

  if (!cryovial) return null;

  const organismName = cryovial.organism?.scientificName ?? cryovial.organismNameSnapshot;
  const isReasonValid = reason.trim().length >= 5 && reason.length <= 500;

  const handleConfirm = async () => {
    if (!isReasonValid || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await onConfirm(reason.trim());
    } catch (e: any) {
      setError(e?.response?.data?.message ?? t("cryovials.thaw.error"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <FloatingDialog
      open={open}
      busy={submitting}
      onClose={() => { if (!submitting) onCancel(); }}
      maxWidth="sm"
      paperSx={{ borderRadius: 2, p: 0.5 }}
      titleSx={{ pb: 1, display: "flex", alignItems: "center", gap: 1 }}
      title={
        <Box component="span" sx={{ display: "flex", alignItems: "center", gap: 1 }}>
          <Box
            component="span"
            sx={{
              width: 32,
              height: 32,
              borderRadius: 1,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
              bgcolor: theme.custom.status.info.bg,
              color: theme.custom.status.info.text
            }}
          >
            <AcUnitIcon fontSize="small" />
          </Box>
          <Typography component="span" sx={{ fontSize: 18, fontWeight: 700, color: "text.primary" }}>
            {t("cryovials.thaw.title")}
          </Typography>
        </Box>
      }
      actions={
        <>
          <Button onClick={onCancel} disabled={submitting} sx={{ color: "text.secondary" }}>
            {t("cryovials.thaw.cancel")}
          </Button>
          <Button
            variant="contained"
            onClick={handleConfirm}
            disabled={!isReasonValid || submitting}
            startIcon={<AcUnitIcon />}
            color="primary"
          >
            {submitting ? t("cryovials.thaw.thawing") : t("cryovials.thaw.confirm")}
          </Button>
        </>
      }
    >
        <Stack spacing={2.5}>
          {error && <Alert severity="error">{error}</Alert>}

          {/* Cryovial Identity Box */}
          <Paper
            variant="outlined"
            sx={{
              p: 2,
              bgcolor: "background.default",
              borderColor: "divider",
              borderRadius: 1.5
            }}
          >
            <Box
              sx={{
                display: "grid",
                gridTemplateColumns: { xs: "1fr", sm: "repeat(3, 1fr)" },
                gap: 1.5
              }}
            >
              <Box>
                <Typography sx={{ fontSize: 12, fontWeight: 600, color: "text.secondary", textTransform: "uppercase" }}>
                  {t("cryovials.thaw.code")}
                </Typography>
                <Typography sx={{ fontSize: 14, fontWeight: 700, fontFamily: "monospace", color: theme.palette.primary.main }}>
                  {cryovial.code}
                </Typography>
              </Box>

              <Box>
                <Typography sx={{ fontSize: 12, fontWeight: 600, color: "text.secondary", textTransform: "uppercase" }}>
                  {t("cryovials.thaw.organism")}
                </Typography>
                <Typography sx={{ fontSize: 13, fontWeight: 600, color: "text.primary" }}>
                  {organismName}
                </Typography>
              </Box>

              <Box>
                <Typography sx={{ fontSize: 12, fontWeight: 600, color: "text.secondary", textTransform: "uppercase" }}>
                  {t("cryovials.thaw.available")}
                </Typography>
                <Typography sx={{ fontSize: 13, fontWeight: 700, color: theme.custom.status.notDetected.text }}>
                  {t("cryovials.thaw.availableValue", { remaining: cryovial.vialsRemaining, prepared: cryovial.numberOfVialsPrepared })}
                </Typography>
              </Box>
            </Box>
          </Paper>

          {/* Reason for Thawing (Free Text Only) */}
          <Box>
            <Typography sx={{ fontSize: 13, fontWeight: 600, color: "text.primary", mb: 0.75 }}>
              {t("cryovials.thaw.reasonHeading")} <Box component="span" sx={{ color: theme.custom.status.detected.text }}>*</Box>
            </Typography>
            <TextField
              fullWidth
              multiline
              rows={3}
              placeholder={t("cryovials.thaw.placeholder")}
              value={reason}
              onChange={(e) => setReason(e.target.value.slice(0, 500))}
              disabled={submitting}
              autoFocus
              error={reason.length > 0 && reason.trim().length < 5}
              helperText={
                reason.length > 0 && reason.trim().length < 5
                  ? t("cryovials.thaw.reasonShort")
                  : ""
              }
              slotProps={{ htmlInput: { "aria-label": t("cryovials.thaw.reasonAria") } }}
            />
            <Box sx={{ display: "flex", justifyContent: "space-between", mt: 0.5 }}>
              <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
                {t("cryovials.thaw.justification")}
              </Typography>
              <Typography
                sx={{
                  fontSize: 12,
                  fontWeight: 600,
                  color: reason.length >= 450 ? theme.custom.status.action.text : "text.secondary"
                }}
              >
                {t("cryovials.thaw.counter", { count: reason.length })}
              </Typography>
            </Box>
          </Box>
        </Stack>
    </FloatingDialog>
  );
}
