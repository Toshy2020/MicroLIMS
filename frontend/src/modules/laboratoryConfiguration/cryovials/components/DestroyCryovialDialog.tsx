import { useEffect, useState } from "react";
import { useDiscardGuard } from "../../../../hooks/useDiscardGuard";
import { monospaceFontFamily } from "../../../../theme/palette";
import { serverMessage } from "../../../../utils/errorMessage";
import { isBlocked, isConflictError, type CryovialConflict } from "../useCryovialWindows";
import { CryovialConflictAlert } from "./CryovialConflictAlert";
import { useTranslation } from "../../../../i18n";
import {
  Button,
  Typography,
  Box,
  Alert,
  Paper,
  Stack,
  TextField,
  useTheme
} from "@mui/material";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import { CryovialItem } from "../types/cryovialTypes";
import { FloatingDialog } from "../../../../components/FloatingDialog";

interface DestroyCryovialDialogProps {
  open: boolean;
  cryovial: CryovialItem | null;
  onCancel: () => void;
  onConfirm: (reason: string) => Promise<void>;
  conflict?: CryovialConflict;
  onRetry?: () => void;
  onDirtyChange?: (dirty: boolean) => void;
}

// The server takes a reason of 5 to 500 characters.
const REASON_MIN = 5;
const REASON_MAX = 500;

const noRetry = () => undefined;
const noDirtyChange = () => undefined;

export function DestroyCryovialDialog({
  open,
  cryovial,
  onCancel,
  onConfirm,
  conflict = "none",
  onRetry = noRetry,
  onDirtyChange = noDirtyChange
}: DestroyCryovialDialogProps) {
  const { t } = useTranslation("labConfig");
  const theme = useTheme();
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [reason, setReason] = useState("");
  const dirty = open && reason.trim().length > 0;
  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);
  const guard = useDiscardGuard(dirty, onCancel);

  if (!cryovial) return null;
  const reasonValid = reason.trim().length >= REASON_MIN;
  const reasonShort = reason.length > 0 && !reasonValid;

  const organismName = cryovial.organism?.scientificName ?? cryovial.organismNameSnapshot;

  const handleConfirm = async () => {
    setSubmitting(true);
    setError(null);
    try {
      await onConfirm(reason.trim());
    } catch (e: unknown) {
      setError(isConflictError(e) ? t("cryovials.conflict.nothingSaved") : serverMessage(e) ?? t("cryovials.destroy.error"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
    {guard.confirmation}
    <FloatingDialog
      open={open}
      busy={submitting}
      onClose={() => { if (!submitting) guard.requestClose(); }}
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
              bgcolor: theme.custom.status.detected.bg,
              color: theme.custom.status.detected.text
            }}
          >
            <DeleteOutlineIcon fontSize="small" />
          </Box>
          <Typography component="span" sx={{ fontSize: 18, fontWeight: 700, color: "text.primary" }}>
            {t("cryovials.destroy.title")}
          </Typography>
        </Box>
      }
      actions={
        <>
          <Button onClick={guard.requestClose} disabled={submitting} sx={{ color: "text.secondary" }}>
            {t("cryovials.destroy.cancel")}
          </Button>
          <Button
            variant="contained"
            color="error"
            onClick={handleConfirm}
            disabled={!reasonValid || submitting || isBlocked(conflict)}
            startIcon={<DeleteOutlineIcon />}
          >
            {submitting ? t("cryovials.destroy.destroying") : t("cryovials.destroy.confirm")}
          </Button>
        </>
      }
    >
        <Stack spacing={2}>
          {error && <Alert severity="error">{error}</Alert>}
          <CryovialConflictAlert conflict={conflict} onRetry={onRetry} />

          <Alert severity="warning" icon={<WarningAmberIcon />}>
            {t("cryovials.destroy.warning")}
          </Alert>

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
                  {t("cryovials.destroy.code")}
                </Typography>
                <Typography sx={{ fontSize: 14, fontWeight: 700, fontFamily: monospaceFontFamily, color: theme.palette.primary.main }}>
                  {cryovial.code}
                </Typography>
              </Box>

              <Box>
                <Typography sx={{ fontSize: 12, fontWeight: 600, color: "text.secondary", textTransform: "uppercase" }}>
                  {t("cryovials.destroy.organism")}
                </Typography>
                <Typography sx={{ fontSize: 13, fontWeight: 600, color: "text.primary" }}>
                  {organismName}
                </Typography>
              </Box>

              <Box>
                <Typography sx={{ fontSize: 12, fontWeight: 600, color: "text.secondary", textTransform: "uppercase" }}>
                  {t("cryovials.destroy.vialsRemaining")}
                </Typography>
                <Typography sx={{ fontSize: 13, fontWeight: 700, color: theme.custom.status.detected.text }}>
                  {t("cryovials.destroy.ofPrepared", { remaining: cryovial.vialsRemaining, prepared: cryovial.numberOfVialsPrepared })}
                </Typography>
              </Box>
            </Box>
          </Paper>

          <TextField
            size="small"
            fullWidth
            multiline
            rows={2}
            required
            label={t("cryovials.destroy.reasonLabel")}
            value={reason}
            disabled={submitting}
            onChange={(e) => setReason(e.target.value.slice(0, REASON_MAX))}
            error={reasonShort}
            helperText={t(reasonShort ? "cryovials.destroy.reasonShort" : "cryovials.destroy.reasonHelper")}
          />
        </Stack>
    </FloatingDialog>
    </>
  );
}
