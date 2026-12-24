import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Chip,
  CircularProgress,
  Stack,
  TextField,
  Typography,
  useTheme
} from "@mui/material";
import CameraAltIcon from "@mui/icons-material/CameraAlt";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutlined";
import ReplayIcon from "@mui/icons-material/Replay";
import { Ltr } from "../Ltr";
import { FloatingDialog } from "../FloatingDialog";
import { CameraCaptureDialog } from "./CameraCaptureDialog";
import { PhotoRecordingContext } from "./PhotoRecordingContext";
import { PhotoViewer } from "./PhotoViewer";
import { PERMISSIONS } from "../../routes/routes";
import { useOptionalAuth } from "../../contexts/AuthContext";
import { useTranslation } from "../../i18n";
import {
  evidencePhotoService,
  type EvidencePhotoItem,
  type PhotoTarget
} from "../../services/evidencePhotoService";
import { photoQueue, targetKeyOf, type QueuedPhotoEntry } from "../../services/photoQueue";
import { getErrorMessage } from "../../utils/errorMessage";

export interface PhotoStripProps {
  target?: PhotoTarget;
  photos?: EvidencePhotoItem[];
  photoRequired?: boolean;
  requireAddedLaterReason?: boolean;
  readOnly?: boolean;
  compact?: boolean;
  label?: string;
  onPhotosChanged?: (photos: EvidencePhotoItem[]) => void;
  queuedRefreshKey?: number;
  timeZone?: string;
}

interface ThumbnailTileProps {
  photo: EvidencePhotoItem;
  index: number;
  compact: boolean;
  readOnly: boolean;
  onOpen: (photo: EvidencePhotoItem) => void;
  onVoidClick: (photo: EvidencePhotoItem) => void;
}

function ThumbnailTile({ photo, index, compact, readOnly, onOpen, onVoidClick }: ThumbnailTileProps) {
  const { t } = useTranslation();
  const theme = useTheme();
  const [thumbFailed, setThumbFailed] = useState(false);
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let createdUrl: string | null = null;

    evidencePhotoService
      .fetchThumbBlob(photo.id, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return;
        createdUrl = URL.createObjectURL(blob);
        setThumbUrl(createdUrl);
      })
      .catch(() => {
        if (!controller.signal.aborted) setThumbFailed(true);
      });

    return () => {
      controller.abort();
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [photo.id]);

  const sizePx = compact ? 56 : 76;
  const altText =
    photo.caption || t("photos.thumbnailAlt", { step: photo.stepName ?? "", index: index + 1 });
  const isVoided = Boolean(photo.voidedAtUtc);

  return (
    <Box
      sx={{
        display: "inline-flex",
        flexDirection: "column",
        alignItems: "flex-start",
        gap: 0.5,
        p: 0.5,
        borderRadius: 1,
        border: `1px solid ${isVoided ? theme.custom.status.pending.border : theme.palette.divider}`,
        bgcolor: isVoided ? theme.custom.status.pending.bg : theme.palette.background.paper,
        opacity: isVoided ? 0.72 : 1
      }}
    >
      <Box
        component="button"
        type="button"
        onClick={() => onOpen(photo)}
        aria-label={t("photos.viewPhotoAria", { label: altText })}
        sx={{
          p: 0,
          border: 0,
          background: "transparent",
          cursor: "pointer",
          width: sizePx,
          height: sizePx,
          borderRadius: 0.75,
          overflow: "hidden",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          bgcolor: theme.palette.background.default,
          "&:focus-visible": {
            outline: `2px solid ${theme.palette.primary.main}`,
            outlineOffset: 2
          }
        }}
      >
        {thumbUrl ? (
          <Box
            component="img"
            src={thumbUrl}
            alt={altText}
            onError={() => { setThumbFailed(true); setThumbUrl(null); }}
            sx={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
          />
        ) : (
          <Typography variant="caption" color="text.secondary" sx={{ px: 0.5, textAlign: "center" }}>
            {thumbFailed && <>{t("photos.thumbnailLoadFailed")} </>}
            <Ltr>#{photo.id}</Ltr>
          </Typography>
        )}
      </Box>

      <Box sx={{ display: "flex", gap: 0.5, flexWrap: "wrap", maxWidth: sizePx + 36 }}>
        {photo.addedLater && (
          <Chip size="small" color="warning" label={t("photos.addedLaterBadge")} />
        )}
        {isVoided && <Chip size="small" color="default" label={t("photos.voidedBadge")} />}
      </Box>

      {!readOnly && !isVoided && (
        <Button
          size="small"
          color="error"
          variant="text"
          startIcon={<DeleteOutlineIcon fontSize="small" />}
          onClick={() => onVoidClick(photo)}
          sx={{ px: 0.5, minHeight: 0, fontSize: "0.72rem" }}
        >
          {t("photos.voidPhoto")}
        </Button>
      )}
    </Box>
  );
}

export function PhotoStrip(props: PhotoStripProps) {
  const userId = useOptionalAuth()?.userId;
  const recording = useContext(PhotoRecordingContext);
  const key = props.target ? targetKeyOf(props.target) : "";
  return <PhotoStripTarget key={userId + ":" + key} {...props} readOnly={props.readOnly || recording.locked} timeZone={props.timeZone ?? recording.timeZone} />;
}

function PhotoStripTarget({
  target,
  photos: controlledPhotos,
  photoRequired = false,
  requireAddedLaterReason = false,
  readOnly: locked = false,
  compact = false,
  label,
  onPhotosChanged,
  queuedRefreshKey = 0,
  timeZone
}: PhotoStripProps) {
  const { t } = useTranslation();
  const auth = useOptionalAuth();
  const userId = auth?.userId ?? null;
  const readOnly = locked || (auth != null && !auth.permissions.includes(PERMISSIONS.TEST_WORKFLOW_EXECUTE));
  const theme = useTheme();

  const targetType = target?.targetType;
  const targetId = target && "targetId" in target ? target.targetId : undefined;
  const stepName = target && "stepName" in target ? target.stepName : undefined;
  const testOrderId = target?.targetType === "Pending" ? target.testOrderId : undefined;
  const sampleLocationId = target?.targetType === "Pending" ? target.sampleLocationId : undefined;
  const plateKey = target?.targetType === "Pending" ? target.plateKey : undefined;

  const stableTarget = useMemo<PhotoTarget | undefined>(() => {
    switch (targetType) {
      case "CountReading":
        return { targetType: "CountReading", targetId: targetId ?? 0 };
      case "StepResult":
        return { targetType: "StepResult", targetId: targetId ?? 0 };
      case "Location":
        return stepName?.trim() ? { targetType: "Location", targetId: targetId ?? 0, stepName } : undefined;
      case "MediaChallenge":
        return { targetType: "MediaChallenge", targetId: targetId ?? 0 };
      case "Pending":
        return {
          targetType: "Pending",
          testOrderId: testOrderId ?? 0,
          stepName: stepName ?? "",
          sampleLocationId,
          plateKey
        };
    }
  }, [targetType, targetId, stepName, testOrderId, sampleLocationId, plateKey]);
  const targetKey = stableTarget ? targetKeyOf(stableTarget) : undefined;

  const [fetchedPhotos, setFetchedPhotos] = useState<EvidencePhotoItem[]>([]);
  const [loading, setLoading] = useState(controlledPhotos === undefined && Boolean(stableTarget));
  const [loadError, setLoadError] = useState<string | null>(null);

  const [queue, setQueue] = useState<{ userId: number; key: string; entries: QueuedPhotoEntry[] }>();
  const queuedEntries = queue && queue.userId === userId && queue.key === targetKey ? queue.entries : [];
  const [captureOpen, setCaptureOpen] = useState(false);
  const [viewingPhoto, setViewingPhoto] = useState<EvidencePhotoItem | null>(null);

  const [voidTarget, setVoidTarget] = useState<EvidencePhotoItem | null>(null);
  const [voidReason, setVoidReason] = useState("");
  const [voidError, setVoidError] = useState<string | null>(null);
  const [voiding, setVoiding] = useState(false);

  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  const [queuedUploads, setQueuedUploads] = useState<EvidencePhotoItem[]>([]);
  const basePhotos = controlledPhotos ?? fetchedPhotos;
  const photos = useMemo(
    () => [...basePhotos, ...queuedUploads.filter((photo) => !basePhotos.some((p) => p.id === photo.id))],
    [basePhotos, queuedUploads]
  );
  const photosRef = useRef(photos);
  photosRef.current = photos;
  const onPhotosChangedRef = useRef(onPhotosChanged);
  onPhotosChangedRef.current = onPhotosChanged;

  const loadPhotos = useCallback(
    async (signal?: AbortSignal) => {
      if (controlledPhotos !== undefined || !stableTarget) return;
      setLoading(true);
      setLoadError(null);
      try {
        const list = await evidencePhotoService.listByTarget(stableTarget, signal);
        if (signal?.aborted) return;
        setFetchedPhotos(list);
      } catch (err) {
        if (signal?.aborted) return;
        setLoadError(getErrorMessage(err, t("photos.loadListFailed")));
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [controlledPhotos, stableTarget, t]
  );

  useEffect(() => {
    if (controlledPhotos !== undefined || !stableTarget) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    void loadPhotos(controller.signal);
    return () => {
      controller.abort();
    };
  }, [controlledPhotos, stableTarget, loadPhotos]);

  const loadQueue = useCallback(async () => {
    if (!userId || userId <= 0 || !stableTarget || !targetKey) return;
    try {
      const list = await photoQueue.listForTarget(userId, stableTarget);
      if (active.current) setQueue({ userId, key: targetKey, entries: list });
    } catch {
      if (active.current) setQueue({ userId, key: targetKey, entries: [] });
    }
  }, [userId, stableTarget, targetKey]);

  useEffect(() => {
    void loadQueue();
    const refresh = () => { void loadQueue(); };
    const unsubscribe = photoQueue.subscribe(refresh);
    window.addEventListener("storage", refresh);
    return () => {
      unsubscribe();
      window.removeEventListener("storage", refresh);
    };
  }, [loadQueue, queuedRefreshKey]);

  useEffect(() => photoQueue.subscribeToUploads(({ userId: owner, target: uploadedTarget, photo }) => {
    if (owner !== userId || targetKeyOf(uploadedTarget) !== targetKey) return;
    void loadQueue();
    const current = photosRef.current;
    const next = current.some((p) => p.id === photo.id) ? current : [...current, photo];
    photosRef.current = next;
    setQueuedUploads((previous) => (previous.some((p) => p.id === photo.id) ? previous : [...previous, photo]));
    onPhotosChangedRef.current?.(next);
  }), [userId, targetKey, loadQueue]);

  const activeCount = useMemo(() => photos.filter((p) => !p.voidedAtUtc).length, [photos]);
  const hasVoided = photos.length > activeCount;

  const handleUploaded = (uploaded: EvidencePhotoItem) => {
    if (!active.current) return;
    const current = photosRef.current;
    const next = current.some((p) => p.id === uploaded.id) ? current : [...current, uploaded];
    photosRef.current = next;
    if (controlledPhotos === undefined) {
      setFetchedPhotos((prev) => (prev.some((p) => p.id === uploaded.id) ? prev : [...prev, uploaded]));
    }
    onPhotosChangedRef.current?.(next);
  };

  const handleRetryQueued = async (entry: QueuedPhotoEntry) => {
    if (!userId || readOnly) return;
    await photoQueue.retryItem(userId, entry.id);
  };

  const handleDiscardQueued = async (entry: QueuedPhotoEntry) => {
    if (!userId) return;
    await photoQueue.discardItem(userId, entry.id);
  };

  const handleConfirmVoid = async () => {
    if (!voidTarget || readOnly) return;
    const trimmed = voidReason.trim();
    if (trimmed.length < 10 || trimmed.length > 1000) {
      setVoidError(t("photos.voidReasonValidation"));
      return;
    }
    setVoiding(true);
    setVoidError(null);
    try {
      const updated = await evidencePhotoService.voidPhoto(voidTarget.id, trimmed);
      if (!active.current) return;
      const current = photosRef.current;
      const next = current.map((p) => (p.id === updated.id ? updated : p));
      photosRef.current = next;
      setQueuedUploads((previous) => previous.map((p) => (p.id === updated.id ? updated : p)));
      if (controlledPhotos === undefined) {
        setFetchedPhotos((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      }
      onPhotosChangedRef.current?.(next);
      if (viewingPhoto?.id === updated.id) {
        setViewingPhoto(updated);
      }
      setVoidTarget(null);
      setVoidReason("");
    } catch (err) {
      setVoidError(getErrorMessage(err, t("photos.loadListFailed")));
    } finally {
      setVoiding(false);
    }
  };

  const headingLabel = label ?? t("photos.sectionHeading");

  return (
    <Box
      sx={{
        p: compact ? 1 : 1.5,
        borderRadius: 1,
        border: `1px solid ${theme.palette.divider}`,
        bgcolor: theme.palette.background.paper
      }}
    >
      <Stack spacing={compact ? 1 : 1.25}>
        <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 1 }}>
          <Box sx={{ display: "flex", alignItems: "center", gap: 0.75, flexWrap: "wrap" }}>
            <Typography variant={compact ? "caption" : "subtitle2"} sx={{ fontWeight: 600 }}>
              {headingLabel}
            </Typography>
            {photoRequired && (
              <Chip
                size="small"
                label={t("photos.photoRequiredBadge")}
                sx={{
                  bgcolor: theme.custom.status.action.bg,
                  color: theme.custom.status.action.text,
                  border: `1px solid ${theme.custom.status.action.border}`
                }}
              />
            )}
            {photos.length > 0 && (
              <Chip
                size="small"
                variant="outlined"
                label={
                  hasVoided
                    ? t("photos.countSummaryWithVoided", { active: activeCount, total: photos.length })
                    : t("photos.countSummary", { count: activeCount })
                }
              />
            )}
          </Box>

          {!readOnly && stableTarget && (
            <Button
              size="small"
              variant="outlined"
              startIcon={<CameraAltIcon />}
              onClick={() => setCaptureOpen(true)}
            >
              {t("photos.takeOrAddPhoto")}
            </Button>
          )}
        </Box>

        {loadError && (
          <Alert severity="error" role="alert">
            {loadError}
          </Alert>
        )}

        {loading && <CircularProgress size={20} />}

        {queuedEntries.length > 0 && (
          <Stack spacing={1}>
            {queuedEntries.map((entry) => (
              <Box
                key={entry.id}
                sx={{
                  p: 1,
                  borderRadius: 1,
                  border: `1px solid ${
                    entry.state === "failed"
                      ? theme.custom.status.detected.border
                      : theme.custom.status.inconclusive.border
                  }`,
                  bgcolor:
                    entry.state === "failed"
                      ? theme.custom.status.detected.bg
                      : theme.custom.status.inconclusive.bg
                }}
              >
                <Stack spacing={0.75}>
                  <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 1 }}>
                    <Box sx={{ display: "flex", alignItems: "center", gap: 0.75, flexWrap: "wrap" }}>
                      {entry.state === "pending" ? (
                        <Chip size="small" color="warning" label={t("photos.notYetRecordedBadge")} />
                      ) : null}
                      <Typography variant="caption" sx={{ fontWeight: 600 }}>
                        {entry.fileName}
                      </Typography>
                      {entry.caption && (
                        <Typography variant="caption" color="text.secondary">
                          {entry.caption}
                        </Typography>
                      )}
                    </Box>

                    <Box sx={{ display: "flex", gap: 0.75 }}>
                      <Button
                        size="small"
                        variant="outlined"
                        startIcon={<ReplayIcon fontSize="small" />}
                        disabled={readOnly}
                        onClick={() => void handleRetryQueued(entry)}
                      >
                        {t("photos.retryUpload")}
                      </Button>
                      <Button
                        size="small"
                        color="error"
                        variant="text"
                        onClick={() => void handleDiscardQueued(entry)}
                      >
                        {t("photos.discardQueued")}
                      </Button>
                    </Box>
                  </Box>

                  {entry.state === "failed" && (
                    <Alert severity="error" role="alert" sx={{ py: 0 }}>
                      {t("photos.uploadFailedAlert", { reason: entry.rejectReason ?? "" })}
                    </Alert>
                  )}
                </Stack>
              </Box>
            ))}
          </Stack>
        )}

        {photos.length > 0 && (
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1 }}>
            {photos.map((photo, idx) => (
              <ThumbnailTile
                key={photo.id}
                photo={photo}
                index={idx}
                compact={compact}
                readOnly={readOnly}
                onOpen={setViewingPhoto}
                onVoidClick={(p) => {
                  setVoidTarget(p);
                  setVoidReason("");
                  setVoidError(null);
                }}
              />
            ))}
          </Box>
        )}
      </Stack>

      {stableTarget && <CameraCaptureDialog
        open={captureOpen && !readOnly}
        onClose={() => setCaptureOpen(false)}
        target={stableTarget}
        requireAddedLaterReason={requireAddedLaterReason}
        onUploaded={handleUploaded}
        onQueued={() => {
          void loadQueue();
        }}
      />}

      <PhotoViewer
        open={Boolean(viewingPhoto)}
        photo={viewingPhoto}
        onClose={() => setViewingPhoto(null)}
        canVoid={!readOnly}
        onVoidClick={(p) => {
          setVoidTarget(p);
          setVoidReason("");
          setVoidError(null);
        }}
        timeZone={timeZone}
      />

      <FloatingDialog
        open={Boolean(voidTarget) && !readOnly}
        onClose={() => {
          if (!voiding) setVoidTarget(null);
        }}
        busy={voiding}
        title={t("photos.voidDialogTitle")}
        maxWidth="xs"
        actions={
          <>
            <Button onClick={() => setVoidTarget(null)} disabled={voiding}>
              {t("actions.cancel")}
            </Button>
            <Button
              variant="contained"
              color="error"
              onClick={() => void handleConfirmVoid()}
              disabled={voiding}
              startIcon={voiding ? <CircularProgress size={16} color="inherit" /> : undefined}
            >
              {t("photos.confirmVoid")}
            </Button>
          </>
        }
      >
        <Stack spacing={1.5}>
          <Typography variant="body2">{t("photos.voidDialogPrompt")}</Typography>
          {voidError && (
            <Alert severity="error" role="alert">
              {voidError}
            </Alert>
          )}
          <TextField
            required
            multiline
            minRows={2}
            label={t("photos.voidReasonLabel")}
            value={voidReason}
            onChange={(e) => setVoidReason(e.target.value)}
            helperText={t("photos.voidReasonHelper")}
            slotProps={{ htmlInput: { maxLength: 1000 } }}
            fullWidth
            size="small"
            disabled={voiding}
          />
        </Stack>
      </FloatingDialog>
    </Box>
  );
}
