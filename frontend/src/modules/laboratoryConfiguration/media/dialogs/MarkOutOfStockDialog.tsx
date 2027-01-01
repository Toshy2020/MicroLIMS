import { useEffect, useState } from "react";
import {
  Button,
  TextField,
  Stack,
  Box,
  Typography,
  Alert
} from "@mui/material";
import InventoryOutlinedIcon from "@mui/icons-material/InventoryOutlined";
import { Trans } from "react-i18next";
import { useTranslation } from "../../../../i18n";
import { useDiscardGuard } from "../../../../hooks/useDiscardGuard";
import { getErrorMessage } from "../../../../utils/errorMessage";
import { FloatingDialog } from "../../../../components/FloatingDialog";
import type { MediaLot } from "../../mediaEvaluation/types/mediaEvaluationTypes";
import { MediaPreparationService } from "../services/MediaPreparationService";

interface MarkOutOfStockDialogProps {
  open: boolean;
  lot: MediaLot | null;
  onClose: () => void;
  onSuccess: () => void;
}

export function MarkOutOfStockDialog({
  open,
  lot,
  onClose,
  onSuccess
}: MarkOutOfStockDialogProps) {
  const { t } = useTranslation("labConfig");
  const [comment, setComment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setComment("");
      setError(null);
    }
  }, [open, lot?.id]);

  const dirty = comment.trim().length > 0;
  const closeClean = () => {
    setComment("");
    setError(null);
    onClose();
  };
  const guard = useDiscardGuard(dirty, closeClean);

  if (!lot) return null;

  const handleConfirm = async () => {
    setSubmitting(true);
    setError(null);
    try {
      await MediaPreparationService.markOutOfStock(lot.id, comment.trim() || null);
      setComment("");
      onSuccess();
      onClose();
    } catch (err: unknown) {
      setError(getErrorMessage(err, t("media.markOutOfStock.error")));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <FloatingDialog
        open={open}
        busy={submitting}
        onClose={() => {
          if (!submitting) guard.requestClose();
        }}
        maxWidth="xs"
        titleSx={{ fontWeight: 700, fontSize: 16, display: "flex", alignItems: "center", gap: 1 }}
        title={
          <Box component="span" sx={{ display: "flex", alignItems: "center", gap: 1 }}>
            <InventoryOutlinedIcon color="action" />
            {t("media.markOutOfStock.title")}
          </Box>
        }
        actions={
          <>
            <Button onClick={() => guard.requestClose()} disabled={submitting} color="inherit">
              {t("media.markOutOfStock.cancel")}
            </Button>
            <Button variant="contained" color="warning" onClick={() => void handleConfirm()} disabled={submitting}>
              {submitting ? t("media.markOutOfStock.processing") : t("media.markOutOfStock.confirm")}
            </Button>
          </>
        }
      >
        <Stack spacing={2} sx={{ mt: 0.5 }}>
          {error && <Alert severity="error">{error}</Alert>}

          <Box sx={{ p: 1.5, bgcolor: "background.default", borderRadius: 1.5, border: "1px solid", borderColor: "divider" }}>
            <Stack spacing={0.75}>
              <Box sx={{ display: "flex", justifyContent: "space-between", gap: 1 }}>
                <Typography variant="caption" sx={{ color: "text.secondary", fontWeight: 600 }}>
                  {t("media.markOutOfStock.mediaLotLabel")}
                </Typography>
                <Typography variant="body2" sx={{ fontWeight: 700 }}>
                  {lot.lotNumber}
                </Typography>
              </Box>

              <Box sx={{ display: "flex", justifyContent: "space-between", gap: 1 }}>
                <Typography variant="caption" sx={{ color: "text.secondary", fontWeight: 600 }}>
                  {t("media.markOutOfStock.mediaTypeLabel")}
                </Typography>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  {lot.material?.materialName ?? "—"}
                </Typography>
              </Box>

              <Box sx={{ display: "flex", justifyContent: "space-between", gap: 1 }}>
                <Typography variant="caption" sx={{ color: "text.secondary", fontWeight: 600 }}>
                  {t("media.markOutOfStock.currentStatusLabel")}
                </Typography>
                <Typography variant="body2" sx={{ fontWeight: 600, color: "success.main" }}>
                  {t("media.markOutOfStock.released")}
                </Typography>
              </Box>

              <Box sx={{ display: "flex", justifyContent: "space-between", gap: 1 }}>
                <Typography variant="caption" sx={{ color: "text.secondary", fontWeight: 600 }}>
                  {t("media.markOutOfStock.newStatusLabel")}
                </Typography>
                <Typography variant="body2" sx={{ fontWeight: 700, color: "text.primary" }}>
                  {t("media.markOutOfStock.outOfStock")}
                </Typography>
              </Box>
            </Stack>
          </Box>

          <Alert severity="warning" sx={{ fontSize: 12 }}>
            <Trans
              i18nKey="media.markOutOfStock.warning"
              ns="labConfig"
              components={{ bold: <strong /> }}
            />
          </Alert>

          <TextField
            size="small"
            label={t("media.markOutOfStock.reasonLabel")}
            multiline
            rows={2}
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder={t("media.markOutOfStock.reasonPlaceholder")}
            fullWidth
          />
        </Stack>
      </FloatingDialog>
      {guard.confirmation}
    </>
  );
}
