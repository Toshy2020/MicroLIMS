import { useEffect, useMemo, useRef, useState } from "react";
import {
  Box, Paper, Stack, Typography, TextField, Button, Alert,
  Grid, CircularProgress, useTheme
} from "@mui/material";
import SearchIcon from "@mui/icons-material/Search";
import PlaceIcon from "@mui/icons-material/Place";
import HistoryIcon from "@mui/icons-material/History";
import InfoOutlinedIcon from "@mui/icons-material/InfoOutlined";
import { useNavigate } from "react-router-dom";
import { RegisterTable } from "../../../../components/lab";
import type { RegisterColumn } from "../../../../components/lab";
import { StatusBadge } from "../../../../components/StatusBadge";
import { monospaceFontFamily } from "../../../../theme/palette";

import {
  EquipmentInventoryService, ActiveEquipmentDto, EquipmentActivityDto, WhereIsItResultDto
} from "../services/EquipmentInventoryService";
import { formatDateTimeWithTimeZone, formatLabCalendarDate } from "../../../../utils/formatDate";
import { clickable } from "../../../../utils/clickable";
import { DateField } from "../../../../components/DateField";
import { Trans } from "react-i18next";
import { Ltr } from "../../../../components/Ltr";
import { useTranslation } from "../../../../i18n";

interface ActiveEquipmentViewProps {
  onOpenDetails: (equipmentId: number) => void;
  // Set when the page was opened from a lab workspace (?lab=MICRO|FP):
  // only that lab's assets are listed, same as the register tab.
  labSectionId?: number | null;
}

export function ActiveEquipmentView({ onOpenDetails, labSectionId }: ActiveEquipmentViewProps) {
  const navigate = useNavigate();
  const theme = useTheme();
  const { t } = useTranslation("inventory");

  // Active Equipment state
  const [allEquipment, setAllEquipment] = useState<ActiveEquipmentDto[]>([]);
  const activeEquipment = useMemo(
    () => (labSectionId == null ? allEquipment : allEquipment.filter((eq) => eq.sectionId === labSectionId)),
    [allEquipment, labSectionId]
  );
  const [selectedEqId, setSelectedEqId] = useState<number | null>(null);
  const [loadingActive, setLoadingActive] = useState(true);

  // Selected Equipment Activities state
  const [activities, setActivities] = useState<EquipmentActivityDto[]>([]);
  const [loadingActivities, setLoadingActivities] = useState(false);

  // Activity History state
  const [historyItemCode, setHistoryItemCode] = useState("");
  const [historyFromDate, setHistoryFromDate] = useState("");
  const [historyToDate, setHistoryToDate] = useState("");
  const [historyResults, setHistoryResults] = useState<EquipmentActivityDto[] | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // "Where is it?" search state
  const [whereQuery, setWhereQuery] = useState("");
  const [whereResult, setWhereResult] = useState<WhereIsItResultDto | null>(null);
  const [loadingWhere, setLoadingWhere] = useState(false);

  // Load Active Equipment List on mount
  const activeControllerRef = useRef<AbortController | null>(null);
  const activeGenRef = useRef(0);
  const detailsControllerRef = useRef<AbortController | null>(null);
  const historyControllerRef = useRef<AbortController | null>(null);
  const whereControllerRef = useRef<AbortController | null>(null);
  const activitiesGenRef = useRef(0);
  const historyGenRef = useRef(0);
  const whereGenRef = useRef(0);
  const prevLabSectionIdRef = useRef(labSectionId);

  const loadActiveEquipment = async () => {
    activeControllerRef.current?.abort();
    const controller = new AbortController();
    activeControllerRef.current = controller;
    const gen = ++activeGenRef.current;
    try {
      setLoadingActive(true);
      const data = await EquipmentInventoryService.getActiveEquipment();
      if (!controller.signal.aborted && gen === activeGenRef.current) setAllEquipment(data);
    } catch {
      // Error handled
    } finally {
      if (gen === activeGenRef.current) setLoadingActive(false);
    }
  };

  useEffect(() => {
    void loadActiveEquipment();
    return () => {
      activeControllerRef.current?.abort();
      detailsControllerRef.current?.abort();
      historyControllerRef.current?.abort();
      whereControllerRef.current?.abort();
    };
  }, []);

  // Clear "Where is it?" search state when the laboratory scope changes.
  useEffect(() => {
    if (prevLabSectionIdRef.current === labSectionId) return;
    prevLabSectionIdRef.current = labSectionId;
    whereControllerRef.current?.abort();
    whereGenRef.current += 1;
    setWhereResult(null);
    setWhereQuery("");
    setLoadingWhere(false);
  }, [labSectionId]);

  // Keep the selection inside the visible (lab-filtered) list and clear stale
  // activities/history when the laboratory scope changes.
  useEffect(() => {
    if (!activeEquipment.some((eq) => eq.id === selectedEqId)) {
      detailsControllerRef.current?.abort();
      historyControllerRef.current?.abort();
      activitiesGenRef.current += 1;
      historyGenRef.current += 1;
      setActivities([]);
      setHistoryResults(null);
      setLoadingActivities(false);
      setLoadingHistory(false);
      setSelectedEqId(activeEquipment[0]?.id ?? null);
    }
  }, [activeEquipment, selectedEqId]);

  // Load active activities when selected equipment changes
  useEffect(() => {
    detailsControllerRef.current?.abort();
    historyControllerRef.current?.abort();
    const controller = new AbortController();
    detailsControllerRef.current = controller;
    if (selectedEqId) {
      void loadActivitiesForEquipment(selectedEqId, controller.signal);
      void loadHistoryForEquipment(selectedEqId, controller.signal);
    } else {
      activitiesGenRef.current += 1;
      historyGenRef.current += 1;
      setActivities([]);
      setHistoryResults(null);
      setLoadingActivities(false);
      setLoadingHistory(false);
    }
    return () => {
      controller.abort();
      historyControllerRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedEqId]);

  const loadActivitiesForEquipment = async (eqId: number, signal?: AbortSignal) => {
    const gen = ++activitiesGenRef.current;
    try {
      setLoadingActivities(true);
      const acts = await EquipmentInventoryService.getActiveActivities(eqId);
      if (!signal?.aborted && gen === activitiesGenRef.current) setActivities(acts);
    } catch {
      if (!signal?.aborted && gen === activitiesGenRef.current) setActivities([]);
    } finally {
      if (gen === activitiesGenRef.current) setLoadingActivities(false);
    }
  };

  const loadHistoryForEquipment = async (eqId: number, signal?: AbortSignal) => {
    historyControllerRef.current?.abort();
    const ownController = new AbortController();
    historyControllerRef.current = ownController;
    const gen = ++historyGenRef.current;
    const isAborted = () => Boolean(signal?.aborted) || ownController.signal.aborted;
    try {
      setLoadingHistory(true);
      const history = await EquipmentInventoryService.getHistory(eqId, {
        itemCode: historyItemCode || undefined,
        fromDate: historyFromDate || undefined,
        toDate: historyToDate || undefined,
      });
      if (!isAborted() && gen === historyGenRef.current) setHistoryResults(history);
    } catch {
      if (!isAborted() && gen === historyGenRef.current) setHistoryResults([]);
    } finally {
      if (gen === historyGenRef.current) setLoadingHistory(false);
    }
  };

  const handleHistorySearch = (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedEqId) {
      void loadHistoryForEquipment(selectedEqId);
    }
  };

  const handleWhereIsItSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!whereQuery.trim()) return;
    whereControllerRef.current?.abort();
    const controller = new AbortController();
    whereControllerRef.current = controller;
    const gen = ++whereGenRef.current;
    try {
      setLoadingWhere(true);
      const res = await EquipmentInventoryService.whereIsIt(whereQuery);
      if (!controller.signal.aborted && gen === whereGenRef.current) setWhereResult(res);
    } catch {
      if (!controller.signal.aborted && gen === whereGenRef.current) setWhereResult(null);
    } finally {
      if (gen === whereGenRef.current) setLoadingWhere(false);
    }
  };

  const activityRoute = (act: EquipmentActivityDto): string | null =>
    act.entityType === "Sample"
      ? "/receiving-testing"
      : act.entityType === "Media"
      ? "/laboratory-configuration/media"
      : act.entityType === "Cryovial"
      ? "/laboratory-configuration/cryovials"
      : null;

  const whereColumns: RegisterColumn<WhereIsItResultDto["history"][number]>[] = [
    { key: "equipmentCode", label: t("equipment.active.columns.equipment"), sortable: true, render: (h) => <Box component="span" sx={{ fontWeight: 600, fontFamily: monospaceFontFamily }}><Ltr>{h.equipmentCode}</Ltr> ({h.equipmentName})</Box> },
    { key: "activityType", label: t("equipment.active.columns.activity"), sortable: true },
    { key: "startedOn", label: t("equipment.active.columns.startedOn"), sortable: true, render: (h) => formatDateTimeWithTimeZone(h.startedOn) },
    { key: "performedBy", label: t("equipment.active.columns.startedBy"), sortable: true },
    { key: "completedOn", label: t("equipment.active.columns.endedOn"), sortable: true, render: (h) => (h.completedOn ? formatDateTimeWithTimeZone(h.completedOn) : t("equipment.active.statusActive")) },
    { key: "completedBy", label: t("equipment.active.columns.endedBy"), sortable: true, render: (h) => h.completedBy ?? "—" }
  ];

  const activityColumns: RegisterColumn<EquipmentActivityDto>[] = [
    { key: "itemName", label: t("equipment.active.columns.itemActivity"), sortable: true, render: (a) => <Box component="span" sx={{ fontWeight: 600 }}>{a.itemName}</Box> },
    { key: "itemCode", label: t("equipment.active.columns.itemCode"), sortable: true, render: (a) => <Box component="span" sx={{ fontWeight: 700, fontFamily: monospaceFontFamily }}><Ltr>{a.itemCode}</Ltr></Box> },
    { key: "activityType", label: t("equipment.active.columns.activityType"), sortable: true },
    { key: "mediaDescription", label: t("equipment.active.columns.mediaDescription") },
    { key: "startedOn", label: t("equipment.active.columns.startedOn"), sortable: true, render: (a) => formatDateTimeWithTimeZone(a.startedOn) },
    { key: "startedBy", label: t("equipment.active.columns.startedBy"), sortable: true },
    { key: "expectedCompletion", label: t("equipment.active.columns.expectedCompletion"), sortable: true, render: (a) => (a.expectedCompletion ? formatDateTimeWithTimeZone(a.expectedCompletion) : t("equipment.active.notAvailable")) }
  ];

  const historyColumns: RegisterColumn<EquipmentActivityDto>[] = [
    { key: "itemName", label: t("equipment.active.columns.itemActivity"), sortable: true, render: (h) => <Box component="span" sx={{ fontWeight: 600 }}>{h.itemName}</Box> },
    { key: "itemCode", label: t("equipment.active.columns.itemCode"), sortable: true, render: (h) => <Box component="span" sx={{ fontWeight: 700, fontFamily: monospaceFontFamily }}><Ltr>{h.itemCode}</Ltr></Box> },
    { key: "activityType", label: t("equipment.active.columns.activityType"), sortable: true },
    { key: "mediaDescription", label: t("equipment.active.columns.mediaDescription") },
    { key: "startedOn", label: t("equipment.active.columns.startedOn"), sortable: true, render: (h) => formatDateTimeWithTimeZone(h.startedOn) },
    { key: "startedBy", label: t("equipment.active.columns.startedBy"), sortable: true },
    { key: "completedOn", label: t("equipment.active.columns.endedOn"), sortable: true, render: (h) => (h.completedOn ? formatDateTimeWithTimeZone(h.completedOn) : <StatusBadge status="Active" label={t("equipment.active.statusActive")} />) },
    { key: "completedBy", label: t("equipment.active.columns.endedBy"), sortable: true, render: (h) => h.completedBy ?? "—" }
  ];

  const selectedEquipment = activeEquipment.find((e) => e.id === selectedEqId);

  return (
    <Stack spacing={3}>
      {/* 1. Global "Where is it?" Traceability Search Bar */}
      <Paper sx={{ p: 2.5, borderRadius: 2, border: "1px solid", borderColor: "divider" }}>
        <Stack spacing={2}>
          <Stack direction="row" spacing={1} sx={{
            alignItems: "center"
          }}>
            <PlaceIcon color="primary" />
            <Typography variant="subtitle1" sx={{
              fontWeight: 700
            }}>
              {t("equipment.active.whereTitle")}
            </Typography>
          </Stack>
          <Box component="form" onSubmit={handleWhereIsItSearch} sx={{ display: "flex", gap: 1.5 }}>
            <TextField
              size="small"
              fullWidth
              placeholder={t("equipment.active.wherePlaceholder")}
              value={whereQuery}
              onChange={(e) => setWhereQuery(e.target.value)}
              slotProps={{ htmlInput: { "aria-label": t("equipment.active.whereAria") } }}
            />
            <Button
              type="submit"
              variant="contained"
              color="primary"
              startIcon={<SearchIcon />}
              disabled={loadingWhere}
              sx={{ whiteSpace: "nowrap", px: 3 }}
            >
              {loadingWhere ? t("equipment.active.searching") : t("equipment.active.whereButton")}
            </Button>
          </Box>

          {/* Where is it? Search Results Display */}
          {whereResult && (
            <Paper variant="outlined" sx={{ p: 2, bgcolor: "background.paper", mt: 1 }}>
              <Typography
                variant="subtitle2"
                sx={{
                  fontWeight: 700,
                  mb: 1.5
                }}>
                {t("equipment.active.traceabilityResultsFor", { term: whereResult.searchTerm })}
              </Typography>

              {whereResult.currentActivity ? (
                <Box sx={{ mb: 2, p: 2, bgcolor: theme.custom.status.notDetected.bg, border: "1px solid", borderColor: theme.custom.status.notDetected.border, borderRadius: 1.5 }}>
                  <Stack
                    direction="row"
                    sx={{
                      justifyContent: "space-between",
                      alignItems: "center"
                    }}>
                    <Box>
                      <Typography
                        variant="body2"
                        sx={{
                          fontWeight: 700,
                          color: "success.dark"
                        }}>
                        {t("equipment.active.currentLocation", { code: whereResult.currentEquipmentCode, name: whereResult.currentEquipmentName })}
                      </Typography>
                      <Typography variant="body2">
                        <Trans
                          i18nKey="equipment.active.currentActivitySummary"
                          ns="inventory"
                          values={{
                            activityType: whereResult.currentActivity.activityType,
                            itemName: whereResult.currentActivity.itemName,
                            itemCode: whereResult.currentActivity.itemCode
                          }}
                          components={{ bold1: <strong />, bold2: <strong /> }}
                        />
                      </Typography>
                      <Typography variant="caption" sx={{
                        color: "text.secondary"
                      }}>
                        {t("equipment.active.startedBySummary", {
                          startedOn: formatDateTimeWithTimeZone(whereResult.currentActivity.startedOn),
                          analyst: whereResult.currentActivity.startedBy
                        })}
                      </Typography>
                    </Box>
                    <StatusBadge status="Active" label={t("equipment.active.activeLocation")} />
                  </Stack>
                </Box>
              ) : (
                <Alert severity="info" sx={{ mb: 2, fontSize: 13 }}>
                  {t("equipment.active.notCurrentlyActive")}
                </Alert>
              )}

              {whereResult.history.length > 0 ? (
                <>
                  <RegisterTable
                    columns={whereColumns}
                    rows={whereResult.history}
                    getRowId={(h) => `${h.equipmentCode}-${h.startedOn}-${h.activityType}`}
                    pageSize={25}
                    empty={{ title: t("equipment.active.noLocationHistory") }}
                  />
                </>
              ) : (
                <Typography
                  variant="body2"
                  align="center"
                  sx={{
                    color: "text.secondary",
                    py: 1
                  }}>
                  {t("equipment.active.noLocationHistory")}
                </Typography>
              )}
            </Paper>
          )}
        </Stack>
      </Paper>

      {/* 2. Main Active Equipment Split Layout */}
      <Grid container spacing={3}>
        {/* LEFT PANEL: Active Equipment List */}
        <Grid
          size={{
            xs: 12,
            md: 4
          }}>
          <Paper sx={{ p: 2, borderRadius: 2, border: "1px solid", borderColor: "divider", minHeight: 500 }}>
            <Typography
              variant="subtitle1"
              sx={{
                fontWeight: 700,
                mb: 0.25
              }}>
              {t("equipment.active.equipmentCount", { count: activeEquipment.length })}
            </Typography>
            <Typography
              variant="caption"
              sx={{
                color: "text.secondary",
                display: "block",
                mb: 2
              }}>
              {t("equipment.active.inUseSummary", { count: activeEquipment.filter((e) => e.activeItemCount > 0).length })}
            </Typography>

            {loadingActive ? (
              <Box
                sx={{
                  textAlign: "center",
                  py: 4
                }}><CircularProgress size={32} /></Box>
            ) : activeEquipment.length === 0 ? (
              <Alert severity="info" sx={{ fontSize: 13 }}>
                {t("equipment.active.noEquipment")}
              </Alert>
            ) : (
              <Stack spacing={1.5}>
                {activeEquipment.map((eq) => {
                  const isSelected = eq.id === selectedEqId;
                  const isInUse = eq.activeItemCount > 0;
                  return (
                    <Paper
                      key={eq.id}
                      elevation={isSelected ? 2 : 0}
                      onClick={() => setSelectedEqId(eq.id)}
                      sx={{
                        p: 2,
                        cursor: "pointer",
                        border: "1px solid",
                        borderColor: isSelected ? "primary.main" : "divider",
                        bgcolor: isSelected ? theme.custom.status.purple.bg : "background.paper",
                        opacity: isInUse ? 1 : 0.75,
                        transition: "all 0.15s ease-in-out",
                        "&:hover": { borderColor: "primary.main", bgcolor: isSelected ? theme.custom.status.purple.bg : "action.hover", opacity: 1 }
                      }}
                      {...clickable(() => setSelectedEqId(eq.id), { pressed: selectedEqId === eq.id })}
                    >
                      <Stack
                        direction="row"
                        sx={{
                          justifyContent: "space-between",
                          alignItems: "flex-start",
                          mb: 1
                        }}>
                        <Typography sx={{ fontFamily: "monospace", fontWeight: 700, fontSize: 14, color: "primary.main" }}>
                          <Ltr>{eq.code}</Ltr>
                        </Typography>
                        <StatusBadge
                          status={isInUse ? "InUse" : "Idle"}
                          label={isInUse ? t("equipment.active.itemCount", { count: eq.activeItemCount }) : t("equipment.active.idle")}
                        />
                      </Stack>
                      <Typography sx={{ fontWeight: 600, fontSize: 13 }}>{eq.instrumentType}</Typography>
                      <Typography sx={{ fontSize: 12, color: "text.secondary", mt: 0.5 }}>{eq.location}</Typography>
                      <Typography sx={{ fontSize: 12, color: "text.secondary", mt: 1 }}>{eq.primaryActivityCategory}</Typography>
                    </Paper>
                  );
                })}
              </Stack>
            )}
          </Paper>
        </Grid>

        {/* RIGHT MAIN PANEL: Selected Equipment Details & Activities */}
        <Grid
          size={{
            xs: 12,
            md: 8
          }}>
          {selectedEquipment ? (
            <Stack spacing={3}>
              {/* Equipment Info Header Card */}
              <Paper sx={{ p: 2.5, borderRadius: 2, border: "1px solid", borderColor: "divider" }}>
                <Stack
                  direction="row"
                  sx={{
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    mb: 2
                  }}>
                  <Box>
                    <Typography variant="h6" sx={{
                      fontWeight: 700
                    }}>
                      <Ltr>{selectedEquipment.code}</Ltr>: {selectedEquipment.instrumentType}
                    </Typography>
                    <Typography variant="body2" sx={{
                      color: "text.secondary"
                    }}>
                      {t("equipment.active.locationValue", { location: selectedEquipment.location })}
                    </Typography>
                  </Box>
                  <Stack direction="row" spacing={1} sx={{
                    alignItems: "center"
                  }}>
                    <StatusBadge
                      status={selectedEquipment.activeItemCount > 0 ? "InUse" : "Idle"}
                      label={selectedEquipment.activeItemCount > 0 ? t("equipment.active.inUse") : t("equipment.active.idle")}
                    />
                    <Button size="small" variant="outlined" startIcon={<InfoOutlinedIcon />} onClick={() => onOpenDetails(selectedEquipment.id)}>
                      {t("equipment.active.equipmentDetails")}
                    </Button>
                  </Stack>
                </Stack>

                <Grid container spacing={2} sx={{ pt: 1, borderTop: "1px solid", borderTopColor: "divider" }}>
                  <Grid
                    size={{
                      xs: 6,
                      sm: 3
                    }}>
                    <Typography
                      variant="caption"
                      sx={{
                        color: "text.secondary",
                        display: "block"
                      }}>{t("equipment.active.manufacturer")}</Typography>
                    <Typography variant="body2" sx={{
                      fontWeight: 600
                    }}>{selectedEquipment.manufacturerName || "—"}</Typography>
                  </Grid>
                  <Grid
                    size={{
                      xs: 6,
                      sm: 3
                    }}>
                    <Typography
                      variant="caption"
                      sx={{
                        color: "text.secondary",
                        display: "block"
                      }}>{t("equipment.active.setTemperature")}</Typography>
                    <Typography variant="body2" sx={{
                      fontWeight: 600
                    }}>
                      {selectedEquipment.setPointTemperature ? <Ltr>{`${selectedEquipment.setPointTemperature} °C`}</Ltr> : t("equipment.active.notAvailable")}
                    </Typography>
                  </Grid>
                  <Grid
                    size={{
                      xs: 6,
                      sm: 3
                    }}>
                    <Typography
                      variant="caption"
                      sx={{
                        color: "text.secondary",
                        display: "block"
                      }}>{t("equipment.active.calibrationDue")}</Typography>
                    <Typography variant="body2" sx={{
                      fontWeight: 600
                    }}>
                      {selectedEquipment.calibrationDueDate ? formatLabCalendarDate(selectedEquipment.calibrationDueDate) : "—"}
                    </Typography>
                  </Grid>
                  <Grid
                    size={{
                      xs: 6,
                      sm: 3
                    }}>
                    <Typography
                      variant="caption"
                      sx={{
                        color: "text.secondary",
                        display: "block"
                      }}>{t("equipment.active.currentActiveItems")}</Typography>
                    <Typography
                      variant="body2"
                      sx={{
                        fontWeight: 700,
                        color: "primary.main"
                      }}>{selectedEquipment.activeItemCount}</Typography>
                  </Grid>
                </Grid>
              </Paper>

              {/* Current Activities / Items Table */}
              <Paper sx={{ p: 2.5, borderRadius: 2, border: "1px solid", borderColor: "divider" }}>
                <Typography
                  variant="subtitle1"
                  sx={{
                    fontWeight: 700,
                    mb: 1.5
                  }}>
                  {t("equipment.active.currentActivitiesCount", { count: activities.length })}
                </Typography>

                {loadingActivities ? (
                  <Box
                    sx={{
                      textAlign: "center",
                      py: 3
                    }}><CircularProgress size={28} /></Box>
                ) : activities.length === 0 ? (
                  <Alert severity="info" sx={{ fontSize: 13 }}>{t("equipment.active.noActiveActivities")}</Alert>
                ) : (
                  <>
                    <RegisterTable
                      columns={activityColumns}
                      rows={activities}
                      getRowId={(act) => act.activityId}
                      pageSize={25}
                      onRowClick={(act) => { const route = activityRoute(act); if (route) navigate(route); }}
                      rowActions={(act) => {
                        const route = activityRoute(act);
                        return route ? [{ label: t("equipment.active.viewWorkspace"), onClick: () => navigate(route) }] : [];
                      }}
                      empty={{ title: t("equipment.active.noActiveActivities") }}
                    />
                  </>
                )}
              </Paper>

              {/* Date-to-Date Activity History Search */}
              <Paper sx={{ p: 2.5, borderRadius: 2, border: "1px solid", borderColor: "divider" }}>
                <Stack spacing={2}>
                  <Stack direction="row" spacing={1} sx={{
                    alignItems: "center"
                  }}>
                    <HistoryIcon color="action" />
                    <Typography variant="subtitle1" sx={{
                      fontWeight: 700
                    }}>
                      {t("equipment.active.searchHistoryTitle", { code: selectedEquipment.code })}
                    </Typography>
                  </Stack>

                  <Box component="form" onSubmit={handleHistorySearch}>
                    <Grid container spacing={2} sx={{
                      alignItems: "center"
                    }}>
                      <Grid
                        size={{
                          xs: 12,
                          sm: 4
                        }}>
                        <TextField
                          size="small"
                          label={t("equipment.active.itemCodeFilter")}
                          placeholder={t("equipment.active.itemCodePlaceholder")}
                          value={historyItemCode}
                          onChange={(e) => setHistoryItemCode(e.target.value)}
                          fullWidth
                        />
                      </Grid>
                      <Grid
                        size={{
                          xs: 6,
                          sm: 3
                        }}>
                        <DateField
                          label={t("equipment.active.fromDate")}
                          value={historyFromDate}
                          onChange={(v) => setHistoryFromDate(v)}
                          fullWidth
                        />
                      </Grid>
                      <Grid
                        size={{
                          xs: 6,
                          sm: 3
                        }}>
                        <DateField
                          label={t("equipment.active.toDate")}
                          value={historyToDate}
                          onChange={(v) => setHistoryToDate(v)}
                          fullWidth
                        />
                      </Grid>
                      <Grid
                        size={{
                          xs: 12,
                          sm: 2
                        }}>
                        <Button type="submit" variant="outlined" color="primary" fullWidth aria-busy={loadingHistory}>
                          {loadingHistory ? t("equipment.active.searching") : t("equipment.active.search")}
                        </Button>
                      </Grid>
                    </Grid>
                  </Box>

                  {historyResults && (
                    <Box sx={{ mt: 1 }}>
                      <RegisterTable
                        columns={historyColumns}
                        rows={historyResults}
                        getRowId={(h) => h.activityId}
                        pageSize={25}
                        empty={{ title: t("equipment.active.noHistoricalActivities") }}
                      />
                    </Box>
                  )}
                </Stack>
              </Paper>
            </Stack>
          ) : (
            <Paper sx={{ p: 4, textAlign: "center", borderRadius: 2, border: "1px solid", borderColor: "divider" }}>
              <Typography variant="body1" sx={{
                color: "text.secondary"
              }}>
                {t("equipment.active.selectPrompt")}
              </Typography>
            </Paper>
          )}
        </Grid>
      </Grid>
    </Stack>
  );
}
