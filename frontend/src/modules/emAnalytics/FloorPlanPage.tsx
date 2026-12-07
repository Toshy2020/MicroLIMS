import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControl,
  FormControlLabel,
  InputLabel,
  List,
  ListItem,
  ListItemText,
  MenuItem,
  Paper,
  Select,
  Stack,
  Switch,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import MapOutlinedIcon from "@mui/icons-material/MapOutlined";
import TableRowsOutlinedIcon from "@mui/icons-material/TableRowsOutlined";
import UploadFileOutlinedIcon from "@mui/icons-material/UploadFileOutlined";
import { EmptyState } from "../../components/lab/EmptyState";
import { useAuth } from "../../contexts/AuthContext";
import { useTranslation } from "../../i18n";
import { PERMISSIONS } from "../../routes/routes";
import {
  emAnalyticsService,
  type EmAreaDto,
  type EmAreaState,
  type EmDrawingDto,
  type EmGradeDto,
  type EmMarkerDto,
  type EmMarkerReadingState,
  type EmTargetsDto
} from "../../services/emAnalyticsService";
import { getErrorMessage } from "../../utils/errorMessage";
import { EmMarkerStateBadge } from "./EmMarkerStateBadge";
import { FloorPlanListView } from "./FloorPlanListView";
import { RoomPanel } from "./RoomPanel";

const MAX_DRAWING_BYTES = 20 * 1024 * 1024;

function defaultDateRange(): { from: string; to: string } {
  const now = new Date();
  const to = formatYmd(now);
  const start = new Date(now);
  start.setDate(start.getDate() - 29);
  return { from: formatYmd(start), to };
}

function formatYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function clampUnit(value: number): number {
  const clamped = Math.min(1, Math.max(0, value));
  return Math.round(clamped * 10000) / 10000;
}

interface MarkerDialogState {
  marker?: EmMarkerDto;
  targetKind: "room" | "water";
  targetId: number | "";
  x: string;
  y: string;
}

export function FloorPlanPage() {
  const { t } = useTranslation("emAnalytics");
  const { permissions } = useAuth();
  const canConfigure = permissions.includes(PERMISSIONS.EM_ANALYTICS_CONFIGURE);

  const initialDates = useMemo(() => defaultDateRange(), []);
  const [from, setFrom] = useState(initialDates.from);
  const [to, setTo] = useState(initialDates.to);
  const [viewMode, setViewMode] = useState<"plan" | "list">("plan");
  const [editMode, setEditMode] = useState(false);

  const [areas, setAreas] = useState<EmAreaDto[]>([]);
  const [selectedAreaId, setSelectedAreaId] = useState<number | "">("");
  const [targets, setTargets] = useState<EmTargetsDto>({ rooms: [], waterPoints: [], sections: [] });
  const [grades, setGrades] = useState<EmGradeDto[]>([]);
  const [drawingsState, setDrawingsState] = useState<{ areaId: number | ""; items: EmDrawingDto[] }>({
    areaId: "",
    items: []
  });
  const [areaState, setAreaState] = useState<EmAreaState | null>(null);
  const [drawingUrl, setDrawingUrl] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  const [activeRoomId, setActiveRoomId] = useState<number | null>(null);
  const [areaDialogOpen, setAreaDialogOpen] = useState(false);
  const [newAreaName, setNewAreaName] = useState("");
  const [newAreaSectionId, setNewAreaSectionId] = useState<number | "">("");
  const [markerDialog, setMarkerDialog] = useState<MarkerDialogState | null>(null);

  const canvasRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragStateRef = useRef<{ marker: EmMarkerDto; startX: number; startY: number; moved: boolean } | null>(null);
  const suppressNextClickRef = useRef(false);

  // Load base lists (areas, targets, grades)
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    Promise.all([
      emAnalyticsService.listAreas(1, 100, controller.signal),
      emAnalyticsService.getTargets(controller.signal),
      emAnalyticsService.listGrades(1, 100, controller.signal)
    ])
      .then(([areaList, targetData, gradeList]) => {
        if (controller.signal.aborted) return;
        setAreas(areaList);
        setTargets(targetData);
        setGrades(gradeList);
        setSelectedAreaId((current) =>
          current !== "" && areaList.some((a) => a.id === current) ? current : areaList[0]?.id ?? ""
        );
        setLoading(false);
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        setError(getErrorMessage(e, t("floorPlan.loadError")));
        setLoading(false);
      });
    return () => controller.abort();
  }, [reloadTick, t]);

  // Load selected area drawings and state
  useEffect(() => {
    if (selectedAreaId === "") {
      setDrawingsState({ areaId: "", items: [] });
      setAreaState(null);
      return;
    }
    const controller = new AbortController();
    const targetAreaId = selectedAreaId;
    setError(null);
    setActionError(null);
    Promise.all([
      emAnalyticsService.listDrawings(targetAreaId, 1, 100, controller.signal),
      emAnalyticsService.getAreaState(targetAreaId, from, to, controller.signal)
    ])
      .then(([drawingList, stateRes]) => {
        if (controller.signal.aborted) return;
        setDrawingsState({ areaId: targetAreaId, items: drawingList });
        setAreaState(stateRes);
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        setError(getErrorMessage(e, t("floorPlan.loadError")));
      });
    return () => controller.abort();
  }, [selectedAreaId, from, to, reloadTick, t]);

  const latestDrawing = drawingsState.areaId === selectedAreaId ? drawingsState.items[0] ?? null : null;

  // Fetch drawing blob and always revoke previous object URL
  useEffect(() => {
    if (selectedAreaId === "" || !latestDrawing) {
      setDrawingUrl(null);
      return;
    }
    const controller = new AbortController();
    let objectUrl: string | null = null;
    emAnalyticsService
      .readDrawing(selectedAreaId, latestDrawing.versionNo, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setDrawingUrl(objectUrl);
      })
      .catch((e: unknown) => {
        if (controller.signal.aborted) return;
        setDrawingUrl(null);
        setActionError(getErrorMessage(e, t("floorPlan.drawingLoadError")));
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [selectedAreaId, latestDrawing, t]);

  const roomById = useMemo(
    () => new Map(targets.rooms.map((r) => [r.id, r])),
    [targets.rooms]
  );
  const waterById = useMemo(
    () => new Map(targets.waterPoints.map((w) => [w.id, w])),
    [targets.waterPoints]
  );

  const resolveTargetName = useCallback(
    (marker: EmMarkerDto) => {
      if (marker.roomId != null) {
        return roomById.get(marker.roomId)?.name ?? t("floorPlan.unknownRoom", { id: marker.roomId });
      }
      if (marker.waterSamplingPointId != null) {
        return (
          waterById.get(marker.waterSamplingPointId)?.name ??
          t("floorPlan.unknownWaterPoint", { id: marker.waterSamplingPointId })
        );
      }
      return t("floorPlan.unknownTarget");
    },
    [roomById, waterById, t]
  );

  const selectedArea = areaState?.area ?? areas.find((a) => a.id === selectedAreaId) ?? null;

  const placedRoomIds = useMemo(
    () => new Set((areaState?.markers ?? []).map((m) => m.marker.roomId).filter((id): id is number => id != null)),
    [areaState]
  );
  const placedWaterIds = useMemo(
    () =>
      new Set(
        (areaState?.markers ?? [])
          .map((m) => m.marker.waterSamplingPointId)
          .filter((id): id is number => id != null)
      ),
    [areaState]
  );

  const scopedRooms = useMemo(() => {
    if (!selectedArea || selectedArea.sectionId == null) return targets.rooms;
    return targets.rooms.filter((r) => r.sectionIds.includes(selectedArea.sectionId!));
  }, [targets.rooms, selectedArea]);

  const scopedWaterPoints = useMemo(() => {
    if (!selectedArea || selectedArea.sectionId == null) return targets.waterPoints;
    return targets.waterPoints.filter((w) => w.sectionIds.includes(selectedArea.sectionId!));
  }, [targets.waterPoints, selectedArea]);

  const unplacedRooms = useMemo(
    () => scopedRooms.filter((r) => !placedRoomIds.has(r.id)),
    [scopedRooms, placedRoomIds]
  );

  const moveMarker = useCallback(
    async (marker: EmMarkerDto, nextX: number, nextY: number) => {
      if (selectedAreaId === "") return;
      const x = clampUnit(nextX);
      const y = clampUnit(nextY);
      setActionError(null);
      try {
        const updated = await emAnalyticsService.updateMarker(selectedAreaId, marker.id, {
          roomId: marker.roomId,
          waterSamplingPointId: marker.waterSamplingPointId,
          x,
          y,
          version: marker.version
        });
        setAreaState((prev) =>
          prev
            ? {
                ...prev,
                markers: prev.markers.map((entry) =>
                  entry.marker.id === updated.id ? { ...entry, marker: updated } : entry
                )
              }
            : prev
        );
      } catch (e: unknown) {
        setActionError(getErrorMessage(e, t("floorPlan.markerSaveError")));
      }
    },
    [selectedAreaId, t]
  );

  const handleMarkerKeyDown = (entry: EmMarkerReadingState, event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!editMode) return;
    const step = event.shiftKey ? 0.05 : 0.01;
    let dx = 0;
    let dy = 0;
    if (event.key === "ArrowLeft") dx = -step;
    else if (event.key === "ArrowRight") dx = step;
    else if (event.key === "ArrowUp") dy = -step;
    else if (event.key === "ArrowDown") dy = step;
    else return;

    event.preventDefault();
    void moveMarker(entry.marker, entry.marker.x + dx, entry.marker.y + dy);
  };

  const handleMarkerPointerUp = (event: React.PointerEvent<HTMLButtonElement>) => {
    const drag = dragStateRef.current;
    dragStateRef.current = null;
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    }
    if (!drag || !editMode || !canvasRef.current || !drag.moved) return;
    const rect = canvasRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    suppressNextClickRef.current = true;
    const nextX = (event.clientX - rect.left) / rect.width;
    const nextY = (event.clientY - rect.top) / rect.height;
    void moveMarker(drag.marker, nextX, nextY);
  };

  const handleMarkerPointerCancel = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture?.(event.pointerId);
    }
    dragStateRef.current = null;
  };

  const handleCreateArea = async () => {
    if (!newAreaName.trim()) {
      setActionError(t("floorPlan.areaNameRequired"));
      return;
    }
    setBusy(true);
    setActionError(null);
    try {
      const created = await emAnalyticsService.createArea({
        name: newAreaName.trim(),
        sectionId: newAreaSectionId === "" ? null : Number(newAreaSectionId)
      });
      setAreaDialogOpen(false);
      setNewAreaName("");
      setNewAreaSectionId("");
      setSelectedAreaId(created.id);
      setReloadTick((n) => n + 1);
    } catch (e: unknown) {
      setActionError(getErrorMessage(e, t("floorPlan.areaCreateError")));
    } finally {
      setBusy(false);
    }
  };

  const handleUploadDrawing = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || selectedAreaId === "") return;
    if (file.size > MAX_DRAWING_BYTES) {
      setActionError(t("floorPlan.drawingTooLarge"));
      return;
    }
    setBusy(true);
    setActionError(null);
    try {
      await emAnalyticsService.uploadDrawing(selectedAreaId, file);
      setReloadTick((n) => n + 1);
    } catch (e: unknown) {
      setActionError(getErrorMessage(e, t("floorPlan.drawingUploadError")));
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmMarkers = async () => {
    if (selectedAreaId === "" || !latestDrawing) return;
    setBusy(true);
    setActionError(null);
    try {
      await emAnalyticsService.confirmMarkers(selectedAreaId, latestDrawing.versionNo);
      setReloadTick((n) => n + 1);
    } catch (e: unknown) {
      setActionError(getErrorMessage(e, t("floorPlan.confirmMarkersError")));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveMarkerDialog = async () => {
    if (!markerDialog || selectedAreaId === "" || markerDialog.targetId === "") return;
    const x = Number(markerDialog.x);
    const y = Number(markerDialog.y);
    if (Number.isNaN(x) || Number.isNaN(y) || x < 0 || x > 1 || y < 0 || y > 1) {
      setActionError(t("floorPlan.coordinatesInvalid"));
      return;
    }
    setBusy(true);
    setActionError(null);
    try {
      const payload = {
        roomId: markerDialog.targetKind === "room" ? Number(markerDialog.targetId) : null,
        waterSamplingPointId: markerDialog.targetKind === "water" ? Number(markerDialog.targetId) : null,
        x,
        y,
        version: markerDialog.marker?.version ?? null
      };
      if (markerDialog.marker) {
        await emAnalyticsService.updateMarker(selectedAreaId, markerDialog.marker.id, payload);
      } else {
        await emAnalyticsService.createMarker(selectedAreaId, payload);
      }
      setMarkerDialog(null);
      setReloadTick((n) => n + 1);
    } catch (e: unknown) {
      setActionError(getErrorMessage(e, t("floorPlan.markerSaveError")));
    } finally {
      setBusy(false);
    }
  };

  const openAddMarker = (preselectedRoomId?: number) => {
    setActionError(null);
    setMarkerDialog({
      targetKind: "room",
      targetId: preselectedRoomId ?? unplacedRooms[0]?.id ?? "",
      x: "0.5",
      y: "0.5"
    });
  };

  const openEditMarker = (marker: EmMarkerDto) => {
    setActionError(null);
    setMarkerDialog({
      marker,
      targetKind: marker.roomId != null ? "room" : "water",
      targetId: marker.roomId ?? marker.waterSamplingPointId ?? "",
      x: String(marker.x),
      y: String(marker.y)
    });
  };

  const markerOptionsRooms = markerDialog?.marker
    ? scopedRooms.filter((r) => !placedRoomIds.has(r.id) || r.id === markerDialog.marker?.roomId)
    : unplacedRooms;
  const markerOptionsWater = markerDialog?.marker
    ? scopedWaterPoints.filter(
        (w) => !placedWaterIds.has(w.id) || w.id === markerDialog.marker?.waterSamplingPointId
      )
    : scopedWaterPoints.filter((w) => !placedWaterIds.has(w.id));

  return (
    <Stack spacing={2}>
      <Stack
        direction={{ xs: "column", md: "row" }}
        spacing={1.5}
        useFlexGap
        sx={{ alignItems: { md: "center" }, flexWrap: "wrap", justifyContent: "space-between" }}
      >
        <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} useFlexGap sx={{ flexWrap: "wrap" }}>
          <FormControl size="small" sx={{ minWidth: 220 }}>
            <InputLabel id="em-area-select-label">{t("floorPlan.area")}</InputLabel>
            <Select
              labelId="em-area-select-label"
              label={t("floorPlan.area")}
              value={selectedAreaId}
              onChange={(e) => setSelectedAreaId(String(e.target.value) === "" ? "" : Number(e.target.value))}
            >
              {areas.map((a) => (
                <MenuItem key={a.id} value={a.id}>
                  {a.name}
                </MenuItem>
              ))}
            </Select>
          </FormControl>

          <TextField
            size="small"
            type="date"
            label={t("filters.from")}
            slotProps={{ inputLabel: { shrink: true } }}
            value={from}
            onChange={(e) => setFrom(e.target.value)}
          />
          <TextField
            size="small"
            type="date"
            label={t("filters.to")}
            slotProps={{ inputLabel: { shrink: true } }}
            value={to}
            onChange={(e) => setTo(e.target.value)}
          />
        </Stack>

        <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap" }}>
          <ToggleButtonGroup
            size="small"
            exclusive
            value={viewMode}
            onChange={(_e, next) => {
              if (next) setViewMode(next);
            }}
            aria-label={t("floorPlan.viewModeAria")}
          >
            <ToggleButton value="plan">
              <MapOutlinedIcon fontSize="small" sx={{ mr: 0.5 }} aria-hidden="true" />
              {t("floorPlan.viewPlan")}
            </ToggleButton>
            <ToggleButton value="list">
              <TableRowsOutlinedIcon fontSize="small" sx={{ mr: 0.5 }} aria-hidden="true" />
              {t("floorPlan.viewList")}
            </ToggleButton>
          </ToggleButtonGroup>

          {canConfigure && (
            <>
              <Button variant="outlined" size="small" startIcon={<AddIcon />} onClick={() => setAreaDialogOpen(true)}>
                {t("floorPlan.newArea")}
              </Button>
              {selectedArea && (
                <FormControlLabel
                  control={
                    <Switch
                      checked={editMode}
                      onChange={(e) => setEditMode(e.target.checked)}
                    />
                  }
                  label={t("floorPlan.editMode")}
                />
              )}
            </>
          )}
        </Stack>
      </Stack>

      {error && (
        <Alert
          severity="error"
          action={
            <Button color="inherit" size="small" onClick={() => setReloadTick((n) => n + 1)}>
              {t("common.retry")}
            </Button>
          }
        >
          {error}
        </Alert>
      )}

      {actionError && (
        <Alert severity="error" onClose={() => setActionError(null)}>
          {actionError}
        </Alert>
      )}

      {selectedArea?.confirmMarkers && latestDrawing && (
        <Alert
          severity="warning"
          action={
            canConfigure ? (
              <Button color="inherit" size="small" disabled={busy} onClick={handleConfirmMarkers}>
                {t("floorPlan.confirmMarkersAction")}
              </Button>
            ) : undefined
          }
        >
          {t("floorPlan.confirmMarkersBanner")}
        </Alert>
      )}

      {canConfigure && editMode && selectedArea && (
        <Paper variant="outlined" sx={{ p: 1.5 }}>
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} useFlexGap sx={{ alignItems: { sm: "center" }, flexWrap: "wrap" }}>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg"
              hidden
              aria-label={t("floorPlan.uploadDrawing")}
              onChange={handleUploadDrawing}
            />
            <Button
              size="small"
              variant="outlined"
              startIcon={<UploadFileOutlinedIcon />}
              disabled={busy}
              onClick={() => fileInputRef.current?.click()}
            >
              {t("floorPlan.uploadDrawing")}
            </Button>
            <Button
              size="small"
              variant="contained"
              startIcon={<AddIcon />}
              disabled={busy}
              onClick={() => openAddMarker()}
            >
              {t("floorPlan.addMarker")}
            </Button>
            <Typography variant="caption" color="text.secondary">
              {t("floorPlan.keyboardMoveHint")}
            </Typography>
          </Stack>
        </Paper>
      )}

      {!loading && areas.length === 0 ? (
        <EmptyState title={t("floorPlan.noAreas")} />
      ) : (
        selectedArea && (
          <Stack direction={{ xs: "column", lg: "row" }} spacing={2} sx={{ alignItems: "stretch" }}>
            <Box sx={{ flex: 1, minWidth: 0 }}>
              {viewMode === "list" ? (
                <FloorPlanListView
                  markers={areaState?.markers ?? []}
                  resolveTargetName={resolveTargetName}
                  onSelectRoom={(id) => setActiveRoomId(id)}
                  loading={loading}
                />
              ) : (
                <Paper
                  variant="outlined"
                  sx={{ p: 1.5, position: "relative", minHeight: 380, overflow: "hidden" }}
                >
                  {latestDrawing && (
                    <Typography variant="caption" color="text.secondary" sx={{ display: "block", mb: 1 }}>
                      {t("floorPlan.drawingVersionInfo", {
                        version: latestDrawing.versionNo,
                        width: latestDrawing.width,
                        height: latestDrawing.height
                      })}
                    </Typography>
                  )}

                  <Box
                    ref={canvasRef}
                    data-testid="floor-plan-canvas"
                    sx={{
                      position: "relative",
                      width: "100%",
                      minHeight: 340,
                      bgcolor: "background.default",
                      border: "1px dashed",
                      borderColor: "divider",
                      borderRadius: 1,
                      overflow: "hidden"
                    }}
                  >
                    {drawingUrl ? (
                      <Box
                        component="img"
                        src={drawingUrl}
                        alt={t("floorPlan.drawingAlt", { name: selectedArea.name })}
                        sx={{ width: "100%", height: "auto", display: "block", userSelect: "none" }}
                        draggable={false}
                      />
                    ) : (
                      <Stack sx={{ minHeight: 340, alignItems: "center", justifyContent: "center", p: 3 }}>
                        <Typography variant="body2" color="text.secondary">
                          {t("floorPlan.noDrawingUploaded")}
                        </Typography>
                      </Stack>
                    )}

                    {(areaState?.markers ?? []).map((entry) => {
                      const targetName = resolveTargetName(entry.marker);
                      const isRoom = entry.marker.roomId != null;
                      return (
                        <Box
                          key={entry.marker.id}
                          component="button"
                          type="button"
                          data-testid={`em-marker-${entry.marker.id}`}
                          aria-label={t("floorPlan.markerAria", {
                            name: targetName,
                            state: t(`states.${entry.state}`)
                          })}
                          onPointerDown={(e) => {
                            if (!editMode) return;
                            dragStateRef.current = {
                              marker: entry.marker,
                              startX: e.clientX,
                              startY: e.clientY,
                              moved: false
                            };
                            e.currentTarget.setPointerCapture?.(e.pointerId);
                          }}
                          onPointerMove={(e) => {
                            if (!dragStateRef.current) return;
                            if (
                              Math.hypot(e.clientX - dragStateRef.current.startX, e.clientY - dragStateRef.current.startY) >= 4
                            ) {
                              dragStateRef.current.moved = true;
                            }
                          }}
                          onPointerUp={handleMarkerPointerUp}
                          onPointerCancel={handleMarkerPointerCancel}
                          onKeyDown={(e) => handleMarkerKeyDown(entry, e)}
                          onClick={() => {
                            if (suppressNextClickRef.current) {
                              suppressNextClickRef.current = false;
                              return;
                            }
                            if (editMode) openEditMarker(entry.marker);
                            else if (isRoom) setActiveRoomId(entry.marker.roomId!);
                          }}
                          sx={{
                            position: "absolute",
                            left: `${Number(entry.marker.x) * 100}%`,
                            top: `${Number(entry.marker.y) * 100}%`,
                            transform: "translate(-50%, -50%)",
                            cursor: editMode ? "move" : isRoom ? "pointer" : "default",
                            display: "inline-flex",
                            flexDirection: "column",
                            alignItems: "center",
                            gap: 0.25,
                            p: 0.5,
                            borderRadius: 1.5,
                            border: "1px solid",
                            borderColor: "divider",
                            bgcolor: "background.paper",
                            boxShadow: 2,
                            "&:focus-visible": {
                              outline: "2px solid",
                              outlineColor: "primary.main",
                              outlineOffset: 2
                            }
                          }}
                        >
                          <Typography variant="caption" sx={{ fontWeight: 700, lineHeight: 1.2 }}>
                            {targetName}
                          </Typography>
                          <EmMarkerStateBadge state={entry.state} />
                        </Box>
                      );
                    })}
                  </Box>
                </Paper>
              )}
            </Box>

            <Paper variant="outlined" sx={{ width: { xs: "100%", lg: 280 }, p: 2, flexShrink: 0 }}>
              <Typography variant="subtitle2" gutterBottom>
                {t("floorPlan.notPlaced")}
              </Typography>
              {unplacedRooms.length === 0 ? (
                <Typography variant="body2" color="text.secondary">
                  {t("floorPlan.allRoomsPlaced")}
                </Typography>
              ) : (
                <List dense disablePadding aria-label={t("floorPlan.notPlaced")}>
                  {unplacedRooms.map((room) => (
                    <ListItem
                      key={room.id}
                      disableGutters
                      secondaryAction={
                        canConfigure && editMode ? (
                          <Button size="small" onClick={() => openAddMarker(room.id)}>
                            {t("floorPlan.placeRoom")}
                          </Button>
                        ) : undefined
                      }
                    >
                      <ListItemText
                        primary={room.name}
                        secondary={room.gradeName ?? undefined}
                      />
                    </ListItem>
                  ))}
                </List>
              )}
            </Paper>
          </Stack>
        )
      )}

      <RoomPanel
        roomId={activeRoomId}
        from={from}
        to={to}
        grades={grades}
        onClose={() => setActiveRoomId(null)}
      />

      <Dialog open={areaDialogOpen} onClose={() => setAreaDialogOpen(false)} fullWidth maxWidth="xs">
        <DialogTitle>{t("floorPlan.newArea")}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField
              autoFocus
              size="small"
              required
              label={t("floorPlan.areaName")}
              value={newAreaName}
              onChange={(e) => setNewAreaName(e.target.value)}
            />
            <TextField
              select
              size="small"
              label={t("floorPlan.sectionOptional")}
              value={newAreaSectionId}
              onChange={(e) => setNewAreaSectionId(e.target.value === "" ? "" : Number(e.target.value))}
            >
              <MenuItem value="">{t("floorPlan.sharedArea")}</MenuItem>
              {targets.sections.map((s) => (
                <MenuItem key={s.id} value={s.id}>
                  {s.name}
                </MenuItem>
              ))}
            </TextField>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAreaDialogOpen(false)}>{t("common.cancel")}</Button>
          <Button variant="contained" disabled={busy} onClick={handleCreateArea}>
            {t("common.save")}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={markerDialog != null} onClose={() => setMarkerDialog(null)} fullWidth maxWidth="xs">
        <DialogTitle>
          {markerDialog?.marker ? t("floorPlan.editMarkerTitle") : t("floorPlan.addMarker")}
        </DialogTitle>
        <DialogContent>
          {markerDialog && (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <TextField
                select
                size="small"
                label={t("floorPlan.targetType")}
                value={markerDialog.targetKind}
                onChange={(e) =>
                  setMarkerDialog({
                    ...markerDialog,
                    targetKind: e.target.value as "room" | "water",
                    targetId: ""
                  })
                }
              >
                <MenuItem value="room">{t("floorPlan.targetKinds.room")}</MenuItem>
                <MenuItem value="water">{t("floorPlan.targetKinds.waterPoint")}</MenuItem>
              </TextField>

              <TextField
                select
                size="small"
                required
                label={
                  markerDialog.targetKind === "room"
                    ? t("floorPlan.targetKinds.room")
                    : t("floorPlan.targetKinds.waterPoint")
                }
                value={markerDialog.targetId}
                onChange={(e) =>
                  setMarkerDialog({
                    ...markerDialog,
                    targetId: e.target.value === "" ? "" : Number(e.target.value)
                  })
                }
              >
                {(markerDialog.targetKind === "room" ? markerOptionsRooms : markerOptionsWater).map((item) => (
                  <MenuItem key={item.id} value={item.id}>
                    {item.name}
                  </MenuItem>
                ))}
              </TextField>

              <Stack direction="row" spacing={1.5}>
                <TextField
                  size="small"
                  type="number"
                  label={t("floorPlan.coordinateX")}
                  slotProps={{ htmlInput: { min: 0, max: 1, step: 0.01 } }}
                  value={markerDialog.x}
                  onChange={(e) => setMarkerDialog({ ...markerDialog, x: e.target.value })}
                />
                <TextField
                  size="small"
                  type="number"
                  label={t("floorPlan.coordinateY")}
                  slotProps={{ htmlInput: { min: 0, max: 1, step: 0.01 } }}
                  value={markerDialog.y}
                  onChange={(e) => setMarkerDialog({ ...markerDialog, y: e.target.value })}
                />
              </Stack>
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setMarkerDialog(null)}>{t("common.cancel")}</Button>
          <Button
            variant="contained"
            disabled={busy || markerDialog?.targetId === ""}
            onClick={handleSaveMarkerDialog}
          >
            {t("common.save")}
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
