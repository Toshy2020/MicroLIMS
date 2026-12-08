import { useEffect, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Divider,
  Stack,
  Typography
} from "@mui/material";
import ZoomInIcon from "@mui/icons-material/ZoomIn";
import ZoomOutIcon from "@mui/icons-material/ZoomOut";
import RestartAltIcon from "@mui/icons-material/RestartAlt";
import DownloadIcon from "@mui/icons-material/Download";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import { FloatingDialog } from "../FloatingDialog";
import { Ltr } from "../Ltr";
import { useTranslation } from "../../i18n";
import { evidencePhotoService, type EvidencePhotoItem } from "../../services/evidencePhotoService";
import { formatDateTimeWithTimeZone } from "../../utils/formatDate";
import { getErrorMessage } from "../../utils/errorMessage";

const ZOOM_STEPS = [1, 1.5, 2, 2.5] as const;

export interface PhotoViewerProps {
  open: boolean;
  photo: EvidencePhotoItem | null;
  onClose: () => void;
  canVoid?: boolean;
  onVoidClick?: (photo: EvidencePhotoItem) => void;
  timeZone?: string;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function PhotoViewer({
  open,
  photo,
  onClose,
  canVoid = false,
  onVoidClick,
  timeZone
}: PhotoViewerProps) {
  const { t } = useTranslation();
  const [displayUrl, setDisplayUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [zoomIndex, setZoomIndex] = useState(0);

  const zoom = ZOOM_STEPS[zoomIndex] ?? 1;

  useEffect(() => {
    if (!open || !photo) {
      setDisplayUrl(null);
      setLoadError(null);
      setDownloadError(null);
      setZoomIndex(0);
      return;
    }

    const controller = new AbortController();
    let createdUrl: string | null = null;
    setLoading(true);
    setLoadError(null);

    evidencePhotoService
      .fetchDisplayBlob(photo.id, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return;
        createdUrl = URL.createObjectURL(blob);
        setDisplayUrl(createdUrl);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setLoadError(getErrorMessage(err, t("photos.loadImageFailed")));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });

    return () => {
      controller.abort();
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [open, photo, t]);

  const handleDownloadOriginal = async () => {
    if (!photo) return;
    setDownloadError(null);
    setDownloading(true);
    try {
      await evidencePhotoService.downloadOriginal(photo.id);
    } catch (err) {
      setDownloadError(getErrorMessage(err, t("photos.downloadFailed")));
    } finally {
      setDownloading(false);
    }
  };

  if (!photo) return null;

  const altText = photo.caption || t("photos.viewerAlt", { step: photo.stepName ?? "" });

  return (
    <FloatingDialog
      open={open}
      onClose={onClose}
      title={photo.caption || t("photos.viewerTitle")}
      maxWidth="lg"
      actions={
        <>
          {canVoid && !photo.voidedAtUtc && onVoidClick && (
            <Button
              color="error"
              startIcon={<DeleteOutlineIcon />}
              onClick={() => onVoidClick(photo)}
            >
              {t("photos.voidPhoto")}
            </Button>
          )}
          <Button
            variant="outlined"
            startIcon={downloading ? <CircularProgress size={16} /> : <DownloadIcon />}
            onClick={() => void handleDownloadOriginal()}
            disabled={downloading}
          >
            {t("photos.downloadOriginal")}
          </Button>
          <Button variant="contained" onClick={onClose}>
            {t("actions.close")}
          </Button>
        </>
      }
    >
      <Stack spacing={2}>
        <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 1 }}>
          <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap" }}>
            <Button
              size="small"
              variant="outlined"
              startIcon={<ZoomOutIcon />}
              onClick={() => setZoomIndex((i) => Math.max(0, i - 1))}
              disabled={zoomIndex === 0}
            >
              {t("photos.zoomOut")}
            </Button>
            <Button
              size="small"
              variant="outlined"
              startIcon={<RestartAltIcon />}
              onClick={() => setZoomIndex(0)}
              disabled={zoomIndex === 0}
            >
              {t("photos.zoomReset")}
            </Button>
            <Button
              size="small"
              variant="outlined"
              startIcon={<ZoomInIcon />}
              onClick={() => setZoomIndex((i) => Math.min(ZOOM_STEPS.length - 1, i + 1))}
              disabled={zoomIndex === ZOOM_STEPS.length - 1}
            >
              {t("photos.zoomIn")}
            </Button>
            <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: "tabular-nums" }}>
              {t("photos.zoomPercent", { percent: Math.round(zoom * 100) })}
            </Typography>
          </Box>

          <Box sx={{ display: "flex", gap: 0.75, flexWrap: "wrap" }}>
            {photo.addedLater && <Chip size="small" color="warning" label={t("photos.addedLaterBadge")} />}
            {photo.voidedAtUtc && <Chip size="small" color="error" label={t("photos.voidedBadge")} />}
          </Box>
        </Box>

        {downloadError && (
          <Alert severity="error" role="alert">
            {downloadError}
          </Alert>
        )}

        <Box
          sx={{
            border: "1px solid",
            borderColor: "divider",
            borderRadius: 1,
            overflow: "auto",
            maxHeight: 480,
            minHeight: 240,
            display: "flex",
            justifyContent: zoom === 1 ? "center" : "flex-start",
            alignItems: zoom === 1 ? "center" : "flex-start",
            bgcolor: "background.default",
            p: 1
          }}
        >
          {loading ? (
            <CircularProgress size={32} />
          ) : loadError ? (
            <Alert severity="error" role="alert">
              {loadError}
            </Alert>
          ) : displayUrl ? (
            <Box
              component="img"
              src={displayUrl}
              alt={altText}
              sx={{
                maxWidth: zoom === 1 ? "100%" : "none",
                maxHeight: zoom === 1 ? 450 : "none",
                transform: `scale(${zoom})`,
                transformOrigin: "top left",
                transition: "transform 150ms ease",
                opacity: photo.voidedAtUtc ? 0.6 : 1
              }}
            />
          ) : null}
        </Box>

        <Divider />

        <Stack spacing={0.75} sx={{ fontSize: "0.875rem" }}>
          {photo.caption && (
            <Typography variant="body2">
              <strong>{t("photos.captionLabel")}:</strong> {photo.caption}
            </Typography>
          )}
          <Typography variant="body2">
            <strong>{t("photos.uploadedByLabel")}:</strong> {photo.uploadedByName}
          </Typography>
          <Typography variant="body2">
            <strong>{t(timeZone ? "photos.recordedAtLabel" : "photos.recordedAtUtcLabel")}:</strong>{" "}
            <Ltr>{formatDateTimeWithTimeZone(photo.uploadedAtUtc, { timeZone: timeZone ?? "UTC" })}</Ltr>
          </Typography>
          {photo.deviceCapturedAtText && (
            <Typography variant="body2">
              <strong>{t("photos.deviceCapturedAtLabel")}:</strong>{" "}
              <Ltr>{photo.deviceCapturedAtText}</Ltr> ({t("photos.deviceReportedTimeHint")})
            </Typography>
          )}
          <Typography variant="body2">
            <strong>{t("photos.sha256Label")}:</strong>{" "}
            <Ltr>
              <Box component="code" sx={{ fontSize: "0.8rem", wordBreak: "break-all" }}>
                {photo.sha256}
              </Box>
            </Ltr>
            {" · "}
            <strong>{t("photos.sizeLabel")}:</strong> <Ltr>{formatBytes(photo.sizeBytes)}</Ltr>
          </Typography>
          {photo.addedLater && photo.addedLaterReason && (
            <Typography variant="body2">
              <strong>{t("photos.addedLaterReasonDisplay")}:</strong> {photo.addedLaterReason}
            </Typography>
          )}
          {photo.voidedAtUtc && (
            <Alert severity="warning" sx={{ mt: 1 }}>
              <Stack spacing={0.5}>
                <Typography variant="body2">
                  <strong>{t("photos.voidedByLabel")}:</strong> {photo.voidedByName ?? "-"} {" · "}
                  <strong>{t("photos.voidedAtLabel")}:</strong>{" "}
                  <Ltr>{formatDateTimeWithTimeZone(photo.voidedAtUtc, { timeZone: timeZone ?? "UTC" })}</Ltr>
                </Typography>
                {photo.voidReason && (
                  <Typography variant="body2">
                    <strong>{t("photos.voidReasonDisplay")}:</strong> {photo.voidReason}
                  </Typography>
                )}
              </Stack>
            </Alert>
          )}
        </Stack>
      </Stack>
    </FloatingDialog>
  );
}
