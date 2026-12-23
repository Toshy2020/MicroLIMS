import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  FormControl,
  InputLabel,
  MenuItem,
  Select,
  Stack,
  TextField,
  Typography
} from "@mui/material";
import CameraAltIcon from "@mui/icons-material/CameraAlt";
import UploadFileIcon from "@mui/icons-material/UploadFile";
import ReplayIcon from "@mui/icons-material/Replay";
import { toast } from "sonner";
import { FloatingDialog } from "../FloatingDialog";
import { useOptionalAuth } from "../../contexts/AuthContext";
import { useTranslation } from "../../i18n";
import { CameraError, cameraService } from "../../services/camera";
import {
  evidencePhotoService,
  type EvidencePhotoItem,
  type PhotoTarget
} from "../../services/evidencePhotoService";
import { isNetworkUploadError, photoQueue, type QueuedPhotoEntry } from "../../services/photoQueue";
import { getErrorMessage } from "../../utils/errorMessage";

const MAX_PHOTO_BYTES = 26_214_400;
const ALLOWED_EXTENSIONS = [".jpg", ".jpeg", ".png", ".webp"];
const ALLOWED_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"];

export interface CameraCaptureDialogProps {
  open: boolean;
  onClose: () => void;
  target: PhotoTarget;
  requireAddedLaterReason?: boolean;
  onUploaded?: (photo: EvidencePhotoItem) => void;
  onQueued?: (item: QueuedPhotoEntry) => void;
}

function isAllowedImageFile(file: File): boolean {
  const lower = file.name.toLowerCase();
  const hasValidExt = ALLOWED_EXTENSIONS.some((ext) => lower.endsWith(ext));
  const hasValidMime = !file.type || ALLOWED_MIME_TYPES.includes(file.type.toLowerCase());
  return hasValidExt && hasValidMime;
}

export function CameraCaptureDialog({
  open,
  onClose,
  target,
  requireAddedLaterReason = false,
  onUploaded,
  onQueued
}: CameraCaptureDialogProps) {
  const { t } = useTranslation();
  const userId = useOptionalAuth()?.userId ?? null;

  const [videoEl, setVideoEl] = useState<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>("");
  const [cameraError, setCameraError] = useState<CameraError["code"] | null>(null);
  const [cameraStarting, setCameraStarting] = useState(false);

  const [selectedBlob, setSelectedBlob] = useState<Blob | null>(null);
  const [selectedFileName, setSelectedFileName] = useState<string>("plate-photo.jpg");
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [deviceCapturedAtText, setDeviceCapturedAtText] = useState<string>("");

  const [caption, setCaption] = useState("");
  const [addedLaterReason, setAddedLaterReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const stopActiveStream = useCallback(() => {
    cameraService.stopCamera(streamRef.current, videoEl);
    streamRef.current = null;
  }, [videoEl]);

  useEffect(() => {
    if (!previewUrl) return;
    return () => {
      URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  useEffect(() => {
    if (!open) {
      stopActiveStream();
      setSelectedBlob(null);
      setPreviewUrl(null);
      setCaption("");
      setAddedLaterReason("");
      setDeviceCapturedAtText("");
      setError(null);
      setCameraError(null);
      setSelectedDeviceId("");
      return;
    }

    let cancelled = false;
    cameraService.listCameras().then((devices) => {
      if (!cancelled) setCameras(devices);
    });
    return () => {
      cancelled = true;
    };
  }, [open, stopActiveStream]);

  useEffect(() => {
    if (!open || !videoEl || previewUrl) {
      return;
    }

    let cancelled = false;
    setCameraStarting(true);
    setCameraError(null);

    cameraService
      .startCamera(videoEl, selectedDeviceId ? { deviceId: selectedDeviceId } : { facingMode: "environment" })
      .then((stream) => {
        if (cancelled) {
          cameraService.stopCamera(stream, videoEl);
          return;
        }
        streamRef.current = stream;
      })
      .catch((err) => {
        if (cancelled) return;
        if (err instanceof CameraError) {
          setCameraError(err.code);
        } else {
          setCameraError("unavailable");
        }
      })
      .finally(() => {
        if (!cancelled) setCameraStarting(false);
      });

    return () => {
      cancelled = true;
      cameraService.stopCamera(streamRef.current, videoEl);
      streamRef.current = null;
    };
  }, [open, videoEl, selectedDeviceId, previewUrl]);

  const handleClose = () => {
    if (submitting) return;
    stopActiveStream();
    onClose();
  };

  const handleCapture = async () => {
    if (!videoEl) return;
    setError(null);
    try {
      const blob = await cameraService.captureFrame(videoEl);
      stopActiveStream();
      setSelectedBlob(blob);
      setSelectedFileName(`plate-${Date.now()}.jpg`);
      setDeviceCapturedAtText(new Date().toISOString());
      setPreviewUrl(URL.createObjectURL(blob));
    } catch (err) {
      setError(err instanceof Error ? err.message : t("photos.cameraUnavailableNotice"));
    }
  };

  const handleRetake = () => {
    setError(null);
    setSelectedBlob(null);
    setPreviewUrl(null);
    setDeviceCapturedAtText("");
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setError(null);

    if (!isAllowedImageFile(file)) {
      setError(t("photos.invalidFileType"));
      return;
    }
    if (file.size > MAX_PHOTO_BYTES) {
      setError(t("photos.fileTooLarge"));
      return;
    }

    stopActiveStream();
    setSelectedBlob(file);
    setSelectedFileName(file.name);
    setDeviceCapturedAtText(file.lastModified ? new Date(file.lastModified).toISOString() : new Date().toISOString());
    setPreviewUrl(URL.createObjectURL(file));
  };

  const handleUpload = async () => {
    if (!selectedBlob) return;
    setError(null);

    const trimmedReason = addedLaterReason.trim();
    if (requireAddedLaterReason && (trimmedReason.length < 10 || trimmedReason.length > 1000)) {
      setError(t("photos.addedLaterReasonValidation"));
      return;
    }

    setSubmitting(true);
    try {
      const uploaded = await evidencePhotoService.upload({
        target,
        file: selectedBlob,
        fileName: selectedFileName,
        caption: caption.trim() || undefined,
        deviceCapturedAtText: deviceCapturedAtText || undefined,
        addedLaterReason: requireAddedLaterReason ? trimmedReason : undefined,
        expectedUserId: userId ?? undefined
      });
      onUploaded?.(uploaded);
      stopActiveStream();
      onClose();
    } catch (err) {
      if (isNetworkUploadError(err) && userId) {
        let queued: QueuedPhotoEntry;
        try {
          queued = await photoQueue.enqueue({
            userId,
            target,
            file: selectedBlob,
            fileName: selectedFileName,
            contentType: selectedBlob.type || "image/jpeg",
            caption: caption.trim() || undefined,
            deviceCapturedAtText: deviceCapturedAtText || undefined,
            addedLaterReason: requireAddedLaterReason ? trimmedReason : undefined
          });
        } catch {
          setError(t("photos.queueSaveFailed"));
          return;
        }
        toast.info(t("photos.queuedOfflineToast"));
        onQueued?.(queued);
        stopActiveStream();
        onClose();
        return;
      }
      setError(getErrorMessage(err, t("photos.loadImageFailed")));
    } finally {
      setSubmitting(false);
    }
  };

  const cameraUnavailable = cameraError !== null;

  return (
    <FloatingDialog
      open={open}
      onClose={handleClose}
      busy={submitting}
      title={t("photos.captureDialogTitle")}
      maxWidth="sm"
      benchFullScreen
      actions={
        <>
          <Button onClick={handleClose} disabled={submitting}>
            {t("actions.cancel")}
          </Button>
          {previewUrl && (
            <Button
              variant="contained"
              onClick={() => void handleUpload()}
              disabled={submitting}
              startIcon={submitting ? <CircularProgress size={16} color="inherit" /> : undefined}
            >
              {submitting ? t("photos.uploading") : t("photos.useAndUpload")}
            </Button>
          )}
        </>
      }
    >
      <Stack spacing={2}>
        {error && (
          <Alert severity="error" role="alert">
            {error}
          </Alert>
        )}

        {cameraError === "permission-denied" && (
          <Alert severity="info" role="status">
            {t("photos.permissionDeniedNotice")}
          </Alert>
        )}
        {cameraError === "no-camera" && (
          <Alert severity="info" role="status">
            {t("photos.noCameraNotice")}
          </Alert>
        )}
        {cameraError === "unavailable" && (
          <Alert severity="info" role="status">
            {t("photos.cameraUnavailableNotice")}
          </Alert>
        )}

        {!previewUrl && cameras.length > 1 && !cameraUnavailable && (
          <FormControl size="small" fullWidth>
            <InputLabel id="evidence-camera-select-label">{t("photos.cameraLabel")}</InputLabel>
            <Select
              labelId="evidence-camera-select-label"
              label={t("photos.cameraLabel")}
              value={selectedDeviceId}
              onChange={(e) => setSelectedDeviceId(e.target.value)}
              inputProps={{ "aria-label": t("photos.selectCamera") }}
            >
              {cameras.map((cam, index) => (
                <MenuItem key={cam.deviceId || index} value={cam.deviceId}>
                  {cam.label || t("photos.cameraOptionFallback", { index: index + 1 })}
                </MenuItem>
              ))}
            </Select>
          </FormControl>
        )}

        {previewUrl ? (
          <Stack spacing={1.5}>
            <Box
              sx={{
                border: "1px solid",
                borderColor: "divider",
                borderRadius: 1,
                overflow: "hidden",
                display: "flex",
                justifyContent: "center",
                bgcolor: "background.default"
              }}
            >
              <Box
                component="img"
                src={previewUrl}
                alt={caption.trim() || t("photos.previewAlt")}
                sx={{ maxWidth: "100%", maxHeight: 360, objectFit: "contain" }}
              />
            </Box>
            <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
              <Button
                variant="outlined"
                startIcon={<ReplayIcon />}
                onClick={handleRetake}
                disabled={submitting}
              >
                {t("photos.retake")}
              </Button>
            </Box>
          </Stack>
        ) : (
          <Stack spacing={1.5}>
            {!cameraUnavailable && (
              <Box
                sx={{
                  border: "1px solid",
                  borderColor: "divider",
                  borderRadius: 1,
                  overflow: "hidden",
                  bgcolor: "background.default",
                  display: "flex",
                  justifyContent: "center",
                  alignItems: "center",
                  minHeight: 220,
                  position: "relative"
                }}
              >
                <Box
                  component="video"
                  ref={setVideoEl}
                  autoPlay
                  playsInline
                  muted
                  aria-label={t("photos.livePreviewAria")}
                  sx={{ width: "100%", maxHeight: 340, objectFit: "contain", display: "block" }}
                />
                {cameraStarting && (
                  <CircularProgress
                    size={28}
                    aria-label={t("photos.livePreviewAria")}
                    sx={{ position: "absolute" }}
                  />
                )}
              </Box>
            )}

            <Box sx={{ display: "flex", gap: 1.5, flexWrap: "wrap", alignItems: "center" }}>
              {!cameraUnavailable && (
                <Button
                  variant="contained"
                  startIcon={<CameraAltIcon />}
                  onClick={() => void handleCapture()}
                  disabled={cameraStarting || !videoEl}
                >
                  {t("photos.takePhoto")}
                </Button>
              )}

            </Box>
          </Stack>
        )}

        <Box sx={{ display: "flex", gap: 1.5, flexWrap: "wrap", alignItems: "center" }}>
        <Button
          variant={cameraUnavailable ? "contained" : "outlined"}
          startIcon={<UploadFileIcon />}
          onClick={() => fileInputRef.current?.click()}
          disabled={submitting}
        >
          {t("photos.chooseFile")}
        </Button>
        <input
          ref={fileInputRef}
          type="file"
          tabIndex={-1}
          disabled={submitting}
          accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
          aria-label={t("photos.chooseFile")}
          onChange={handleFileChange}
          style={{
            position: "absolute",
            width: 1,
            height: 1,
            padding: 0,
            margin: -1,
            overflow: "hidden",
            clip: "rect(0, 0, 0, 0)",
            whiteSpace: "nowrap",
            border: 0
          }}
        />
        </Box>
        <Typography variant="caption" color="text.secondary">
          {t("photos.chooseFileHelp")}
        </Typography>

        <TextField
          label={t("photos.captionLabel")}
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          slotProps={{ htmlInput: { maxLength: 200 } }}
          helperText={t("photos.captionCount", { count: caption.length })}
          fullWidth
          size="small"
          disabled={submitting}
        />

        {requireAddedLaterReason && (
          <TextField
            required
            multiline
            minRows={2}
            label={t("photos.addedLaterReasonLabel")}
            value={addedLaterReason}
            onChange={(e) => setAddedLaterReason(e.target.value)}
            slotProps={{ htmlInput: { maxLength: 1000 } }}
            helperText={t("photos.addedLaterReasonHelper")}
            fullWidth
            size="small"
            disabled={submitting}
          />
        )}
      </Stack>
    </FloatingDialog>
  );
}
