import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Paper, Stack, TextField, Typography, useMediaQuery, useTheme } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import ContentPasteIcon from "@mui/icons-material/ContentPaste";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { i18n, useTranslation } from "../../../i18n";
import { AuditHistoryDialog } from "../../../components/AuditHistoryDialog";
import { ConfirmationDialog } from "../../../components/ConfirmationDialog";
import { DraftGuard } from "../../../components/DraftGuard";
import { PastePreviewDialog } from "../../../components/entry/PastePreviewDialog";
import type { SummaryTile } from "../../../components/lab";
import { useHasPermission } from "../../../contexts/AuthContext";
import { useEditableTestCodes } from "../../../hooks/useEditableTestCodes";
import { useTestDefinitions } from "../../../hooks/useTestDefinitions";
import { PERMISSIONS } from "../../../routes/routes";
import { getErrorMessage } from "../../../utils/errorMessage";
import { PlacesDetailHeader, PlacesLayout, PlacesMasterList, usePlacesLoader, type PlacesMasterItem } from "../places";
import { WaterConfigService } from "./services/WaterConfigService";
import { WaterDepartmentPanel } from "./components/WaterDepartmentPanel";
import { WaterLocationList } from "./components/WaterLocationList";
import { WaterLocationPanel } from "./components/WaterLocationPanel";
import { WaterLocationPendingList } from "./components/WaterLocationPendingList";
import { useWaterPaste } from "./useWaterPaste";
import { pointHealth, type PointHealth, type SamplingConfig, type SamplingPoint, type WaterDept } from "./waterConfigTypes";

type Filter = "all" | "attention";
const NO_CONFIGS: SamplingConfig[] = [];

export function WaterConfigPage() {
  const { t } = useTranslation("labConfig");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("md"));
  const navigate = useNavigate();
  const location = useLocation();
  const fromList = Boolean((location.state as { fromList?: boolean } | null)?.fromList);
  const canViewHistory = useHasPermission(PERMISSIONS.AUDIT_VIEW);
  const [searchParams, setSearchParams] = useSearchParams();
  const testDefs = useTestDefinitions();
  const { options, loading: testDefsLoading, error: testDefsError, reload: reloadTestDefs } = testDefs;
  const testDefsUnavailable = Boolean(testDefsLoading || testDefsError);
  const { editableCodes, status: editableCodesStatus, reload: reloadEditableCodes } = useEditableTestCodes();

  const {
    parents: departments, entries, loading, hasLoadedParents, loadError, reloadAll,
    refreshParents, reloadPlace, reloadPlaces, retryFailed, removePlaceEntry, getEntry
  } = usePlacesLoader<WaterDept, SamplingPoint, SamplingConfig>({
    fetchParents: (signal) => WaterConfigService.getWaterDepartments(signal),
    getPlaces: (d) => d.samplingPoints ?? [],
    getPlaceId: (p) => p.id,
    fetchPlaceConfigs: (pointId, signal) => WaterConfigService.getSamplingConfigurations(pointId, signal),
    loadErrorFallback: i18n.t("water.page.loadError", { ns: "labConfig" }),
    placeErrorFallback: i18n.t("places.cardFailedTitle", { ns: "labConfig" })
  });

  useEffect(() => {
    void reloadAll();
  }, [reloadAll]);

  const rawSystemParam = searchParams.get("system");
  const urlSelectedId = rawSystemParam && /^\d+$/.test(rawSystemParam) ? Number(rawSystemParam) : null;
  const filter: Filter = searchParams.get("filter") === "attention" ? "attention" : "all";

  const selectedDeptId = useMemo(() => {
    if (urlSelectedId != null && departments.some((d) => d.id === urlSelectedId)) return urlSelectedId;
    if (isPhone) return null;
    return departments[0]?.id ?? null;
  }, [urlSelectedId, departments, isPhone]);

  const selectDept = useCallback(
    (id: number | null, pushHistory = false) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (id == null) next.delete("system");
          else next.set("system", String(id));
          next.delete("filter");
          return next;
        },
        pushHistory ? { replace: false, state: { fromList: true } } : { replace: true }
      );
    },
    [setSearchParams]
  );

  const handlePhoneBack = useCallback(() => {
    if (fromList) navigate(-1);
    else selectDept(null, false);
  }, [fromList, navigate, selectDept]);

  const setFilter = useCallback(
    (nextFilter: Filter) => {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        if (nextFilter === "all") next.delete("filter");
        else next.set("filter", nextFilter);
        return next;
      }, { replace: true });
    },
    [setSearchParams]
  );

  const [pendingSelectDept, setPendingSelectDept] = useState<{ id: number; push: boolean } | null>(null);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [search, setSearch] = useState("");
  const [deptPanel, setDeptPanel] = useState<{ open: boolean; dept: WaterDept | null }>({ open: false, dept: null });
  const [pointPanel, setPointPanel] = useState<{ open: boolean; point: SamplingPoint | null }>({ open: false, point: null });
  const [deptDirty, setDeptDirty] = useState(false);
  const [pointDirty, setPointDirty] = useState(false);
  const [historyPoint, setHistoryPoint] = useState<SamplingPoint | null>(null);
  const [pendingDeleteDept, setPendingDeleteDept] = useState<WaterDept | null>(null);
  const [pendingDeletePoint, setPendingDeletePoint] = useState<SamplingPoint | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const openerRef = useRef<HTMLElement | null>(null);
  const restoreFocus = useCallback(() => {
    const el = openerRef.current;
    openerRef.current = null;
    window.setTimeout(() => { if (el && document.contains(el)) el.focus(); }, 0);
  }, []);

  const isCountTest = useCallback((code: string) => options.find((o) => o.code === code)?.workflowType === "CountTest", [options]);
  const testName = useCallback((code: string) => options.find((o) => o.code === code)?.displayName || code, [options]);
  const allPoints = useMemo(() => departments.flatMap((d) => d.samplingPoints ?? []), [departments]);

  const anyModalOpen = deptPanel.open || pointPanel.open || pendingDeleteDept !== null || pendingDeletePoint !== null || historyPoint !== null;
  const paste = useWaterPaste({ departments, allPoints, options, anyModalOpen, onMessage: setMessage, refreshParents, reloadPlaces });

  const healthByPoint = useMemo(() => {
    const map: Record<number, PointHealth> = {};
    for (const p of allPoints) map[p.id] = pointHealth(p, entries[p.id]?.data ?? [], isCountTest);
    return map;
  }, [allPoints, entries, isCountTest]);

  // Only status === "loaded" counts as known; stale/failed places count once under failed.
  const failedPoints = useMemo(() => allPoints.filter((p) => getEntry(p.id).status === "failed"), [allPoints, getEntry]);
  const loadingPointsCount = useMemo(() => allPoints.filter((p) => getEntry(p.id).status === "loading").length, [allPoints, getEntry]);
  const knownLoadedPoints = useMemo(() => allPoints.filter((p) => getEntry(p.id).status === "loaded"), [allPoints, getEntry]);
  const hasUnknownPoints = failedPoints.length > 0 || loadingPointsCount > 0;
  const knownMissingLimitsCount = useMemo(() => (testDefsUnavailable ? 0 : knownLoadedPoints.filter((p) => (healthByPoint[p.id]?.missingLimitCodes.length ?? 0) > 0).length), [knownLoadedPoints, healthByPoint, testDefsUnavailable]);
  const knownNoTestsCount = useMemo(() => knownLoadedPoints.filter((p) => healthByPoint[p.id]?.noTests).length, [knownLoadedPoints, healthByPoint]);

  const q = search.trim().toLowerCase();
  const matchesPoint = (p: SamplingPoint) => !q || p.code.toLowerCase().includes(q) || (p.location ?? "").toLowerCase().includes(q);
  const pointNeedsAttention = (p: SamplingPoint) => {
    const entry = getEntry(p.id);
    if (entry.status === "failed") return true;
    if (entry.status !== "loaded") return false;
    const h = healthByPoint[p.id];
    return Boolean(h && (h.noTests || (!testDefsUnavailable && h.missingLimitCodes.length > 0)));
  };

  const listItems: PlacesMasterItem[] = departments
    .filter((d) => !q || d.name.toLowerCase().includes(q) || (d.samplingPoints ?? []).some(matchesPoint))
    .map((d) => {
      const pts = d.samplingPoints ?? [];
      const failedCount = pts.filter((p) => getEntry(p.id).status === "failed").length;
      const pendingLoadCount = pts.filter((p) => getEntry(p.id).status === "loading").length;
      const attentionCount = pts.filter(pointNeedsAttention).length;
      const noTestsCount = pts.filter((p) => getEntry(p.id).status === "loaded" && healthByPoint[p.id]?.noTests).length;
      const badge: PlacesMasterItem["badge"] = pts.length === 0
        ? undefined
        : failedCount > 0
          ? { label: t("places.failedToLoad"), tone: "detected", shape: "attention" }
          : pendingLoadCount > 0
            ? { label: t("water.page.loading"), tone: "info", shape: "waiting" }
            : testDefsUnavailable
              ? noTestsCount > 0
                ? { label: t("water.page.needAttention", { count: noTestsCount }), tone: "inconclusive", shape: "warning" }
                : undefined
              : attentionCount > 0
                ? { label: t("water.page.needAttention", { count: attentionCount }), tone: "inconclusive", shape: "warning" }
                : { label: t("water.page.complete"), tone: "notDetected", shape: "done" };
      return { id: d.id, title: d.name, subtitle: pts.length === 0 ? t("water.page.noLocationsYet") : t("water.sampleLocationCount", { count: pts.length }), badge };
    });

  const pointPanelConfigs = useMemo(() => (pointPanel.point ? getEntry(pointPanel.point.id).data ?? NO_CONFIGS : NO_CONFIGS), [pointPanel.point, getEntry]);
  const selectedDept = departments.find((d) => d.id === selectedDeptId) ?? null;
  const deptPoints = (selectedDept?.samplingPoints ?? []).filter(matchesPoint);
  const deptFailedCount = (selectedDept?.samplingPoints ?? []).filter((p) => getEntry(p.id).status === "failed").length;
  const deptLoadingCount = (selectedDept?.samplingPoints ?? []).filter((p) => getEntry(p.id).status === "loading").length;
  const deptAllKnown = deptFailedCount === 0 && deptLoadingCount === 0 && !testDefsUnavailable;
  const attentionPoints = deptPoints.filter(pointNeedsAttention);
  const shownPoints = filter === "attention" ? attentionPoints : deptPoints;

  const afterDeptSaved = async (text: string, savedId?: number) => {
    const isNew = deptPanel.dept == null;
    setDeptPanel({ open: false, dept: null });
    setDeptDirty(false);
    setMessage({ text, ok: true });
    restoreFocus();
    await refreshParents();
    if (savedId != null) setPendingSelectDept({ id: savedId, push: isPhone && isNew });
  };

  useEffect(() => {
    if (!pendingSelectDept || deptDirty || pointDirty) return;
    const { id, push } = pendingSelectDept;
    setPendingSelectDept(null);
    selectDept(id, push);
  }, [pendingSelectDept, deptDirty, pointDirty, selectDept]);

  const closeAllPanels = () => {
    setDeptPanel({ open: false, dept: null });
    setPointPanel({ open: false, point: null });
    setDeptDirty(false);
    setPointDirty(false);
  };

  const afterPointSaved = async (text: string, savedId?: number) => {
    setPointPanel({ open: false, point: null });
    setPointDirty(false);
    setMessage({ text, ok: true });
    restoreFocus();
    await refreshParents();
    if (savedId != null) await reloadPlace(savedId);
  };

  const closePointPanel = (partialSavedPointId?: number | null) => {
    setPointPanel({ open: false, point: null });
    setPointDirty(false);
    restoreFocus();
    if (partialSavedPointId != null) {
      void refreshParents();
      void reloadPlace(partialSavedPointId);
    }
  };

  const confirmDeleteDept = async () => {
    if (!pendingDeleteDept || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await WaterConfigService.deleteWaterDepartment(pendingDeleteDept.id);
      const { name, id } = pendingDeleteDept;
      setPendingDeleteDept(null);
      setMessage({ text: t("water.page.deleted", { name }), ok: true });
      restoreFocus();
      const updated = await refreshParents();
      if (selectedDeptId === id) selectDept(updated?.[0]?.id ?? null, false);
    } catch (e: unknown) {
      setDeleteError(getErrorMessage(e, t("water.page.deleteDeptError")));
    } finally {
      setDeleting(false);
    }
  };

  const confirmDeletePoint = async () => {
    if (!pendingDeletePoint || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      await WaterConfigService.deleteSamplingPoint(pendingDeletePoint.id);
      const { code, id } = pendingDeletePoint;
      setPendingDeletePoint(null);
      removePlaceEntry(id);
      setMessage({ text: t("water.page.pointDeleted", { code }), ok: true });
      restoreFocus();
      await refreshParents();
    } catch (e: unknown) {
      setDeleteError(getErrorMessage(e, t("water.page.deletePointError")));
    } finally {
      setDeleting(false);
    }
  };

  const initialLoadFailed = Boolean(loadError && !hasLoadedParents);
  const tiles: SummaryTile[] = initialLoadFailed
    ? [
        { label: t("water.page.tiles.systems"), value: "—" },
        { label: t("water.page.tiles.locations"), value: "—" },
        { label: t("water.page.tiles.missingLimits"), value: "—" },
        { label: t("water.page.tiles.noTests"), value: "—" }
      ]
    : [
        { label: t("water.page.tiles.systems"), value: departments.length },
        { label: t("water.page.tiles.locations"), value: allPoints.length },
        failedPoints.length > 0
          ? { label: t("places.failedToLoad"), value: t("water.locationCount", { count: failedPoints.length }), tone: "detected", alarm: true }
          : {
              label: t("water.page.tiles.missingLimits"),
              value: testDefsUnavailable ? "—" : hasUnknownPoints ? t("places.knownCount", { count: knownMissingLimitsCount }) : t("water.locationCount", { count: knownMissingLimitsCount }),
              tone: !testDefsUnavailable && knownMissingLimitsCount > 0 ? "inconclusive" : undefined,
              alarm: !testDefsUnavailable && knownMissingLimitsCount > 0
            },
        { label: t("water.page.tiles.noTests"), value: hasUnknownPoints ? t("places.knownCount", { count: knownNoTestsCount }) : knownNoTestsCount, tone: knownNoTestsCount > 0 ? "inconclusive" : undefined }
      ];

  const anyPanelDirty = deptDirty || pointDirty;

  return (
    <>
      <DraftGuard dirty={anyPanelDirty || paste.pendingPoints.length > 0} guardSearch={anyPanelDirty} onDiscard={closeAllPanels} />
      <PlacesLayout
        title={t("water.page.title")}
        moreLabel={t("itemsRecord.moreActions")}
        primaryAction={{
          id: "add-point",
          label: t("water.page.addLocation"),
          icon: <AddIcon />,
          disabled: departments.length === 0,
          onClick: (opener) => { openerRef.current = opener ?? (document.activeElement as HTMLElement | null); setPointPanel({ open: true, point: null }); }
        }}
        secondaryActions={[
          { id: "paste-points", label: t("water.page.pasteLocations"), icon: <ContentPasteIcon />, disabled: departments.length === 0, ariaExpanded: paste.pasteBarOpen, onClick: () => paste.setPasteBarOpen((v) => !v) },
          { id: "add-system", label: t("water.page.addSystem"), onClick: (opener) => { openerRef.current = opener ?? (document.activeElement as HTMLElement | null); setDeptPanel({ open: true, dept: null }); } }
        ]}
        tiles={tiles}
        loadErrorBanner={loadError ? { message: loadError, onRetry: () => void reloadAll(), retryLabel: t("water.page.retry") } : null}
        failedBanner={failedPoints.length > 0 ? { message: t("water.page.failedBanner", { count: failedPoints.length, codes: failedPoints.map((p) => p.code).join(", ") }), onRetry: () => void retryFailed(), retryLabel: t("water.page.retry") } : null}
        testDefsBanner={testDefsError ? { message: t("water.prep.testDefsLoadError"), onRetry: () => void reloadTestDefs().catch(() => {}), retryLabel: t("water.page.retry") } : null}
        topSlot={
          <>
            {editableCodesStatus === "failed" && (
              <Alert severity="warning" action={<Button color="inherit" size="small" onClick={() => void reloadEditableCodes()}>{t("water.page.retry")}</Button>}>
                {t("places.editableCodesUnknown")}
              </Alert>
            )}
            {paste.pasteBarOpen && (
              <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
                <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} sx={{ alignItems: { sm: "flex-start" } }}>
                  <TextField autoFocus size="small" fullWidth label={t("water.page.pasteLabel")} placeholder={t("water.page.pastePlaceholder")} value="" onChange={() => {}} onPaste={paste.handlePasteInput} helperText={t("water.page.pasteHelper")} />
                  <Button onClick={() => paste.setPasteBarOpen(false)} sx={{ textTransform: "none", flexShrink: 0, minHeight: { xs: 44, sm: "auto" } }}>{t("water.page.close")}</Button>
                </Stack>
              </Paper>
            )}
            {message && <Alert severity={message.ok ? "success" : "error"} onClose={() => setMessage(null)}>{message.text}</Alert>}
            <WaterLocationPendingList rows={paste.pendingPoints} saving={paste.savingBatch} error={paste.batchError} onSave={paste.saveBatch} onDiscard={paste.requestDiscardPending} onRemoveRow={(i) => { paste.setPendingPoints((prev) => prev.filter((_, idx) => idx !== i)); paste.setBatchError(null); }} />
          </>
        }
        masterSlot={
          <PlacesMasterList searchLabel={t("water.page.searchLabel")} searchPlaceholder={t("water.page.searchPlaceholder")} search={search} onSearchChange={setSearch} items={listItems} selectedId={selectedDeptId} onSelect={(id) => selectDept(id, isPhone)} loading={loading} emptyText={initialLoadFailed ? (loadError ?? t("water.page.loadError")) : q ? t("water.page.noMatch") : t("water.page.noSystems")} />
        }
        detailSlot={
          !selectedDept ? (
            <Paper variant="outlined" sx={{ borderRadius: 2, p: 4, textAlign: "center" }}>
              <Typography sx={{ fontWeight: 600 }}>{loading ? t("water.page.loading") : initialLoadFailed ? (loadError ?? t("water.page.loadError")) : t("water.page.selectSystem")}</Typography>
            </Paper>
          ) : (
            <Stack spacing={1.5}>
              <PlacesDetailHeader
                title={selectedDept.name}
                subtitle={[t("water.sampleLocationCount", { count: (selectedDept.samplingPoints ?? []).length }), deptFailedCount > 0 ? t("places.couldNotLoadCount", { count: deptFailedCount }) : null].filter(Boolean).join(" · ")}
                renameLabel={t("water.page.renameSystem")} deleteLabel={t("water.list.deleteShort")} deleteAriaLabel={t("water.page.deleteAria", { name: selectedDept.name })}
                onRename={(opener) => { openerRef.current = opener ?? null; setDeptPanel({ open: true, dept: selectedDept }); }}
                onDelete={(opener) => { openerRef.current = opener ?? null; setDeleteError(null); setPendingDeleteDept(selectedDept); }}
                filter={filter} onFilterChange={setFilter} allCount={deptPoints.length} attentionCount={attentionPoints.length}
                allLabel={t("places.all")} attentionLabel={t("places.needsAttention")} filterAriaLabel={t("places.filterAria")}
              />
              {shownPoints.length === 0 && (
                <Paper variant="outlined" sx={{ borderRadius: 2, p: 2.5 }}>
                  <Typography sx={{ fontSize: 14, color: "text.secondary" }}>
                    {filter === "attention"
                      ? (deptAllKnown
                          ? t("water.page.allSet")
                          : deptLoadingCount > 0 || testDefsLoading
                            ? t("water.page.loading")
                            : t("places.cannotJudgeAttention"))
                      : q ? t("water.page.noSearchMatch") : t("water.page.noLocations")}
                  </Typography>
                </Paper>
              )}
              <WaterLocationList
                systemKey={selectedDept.id} points={shownPoints} getEntry={getEntry} healthByPoint={healthByPoint}
                isCountTest={isCountTest} testName={testName} testDefsError={testDefsError} testDefsLoading={testDefsLoading} testDefs={testDefs}
                canViewHistory={canViewHistory}
                onEdit={(p, opener) => { openerRef.current = opener ?? null; setPointPanel({ open: true, point: p }); }}
                onDelete={(p, opener) => { openerRef.current = opener ?? null; setDeleteError(null); setPendingDeletePoint(p); }}
                onRetry={(pointId) => void reloadPlace(pointId)}
                onHistory={(p, opener) => { openerRef.current = opener ?? null; setHistoryPoint(p); }}
                onAdd={(opener) => { openerRef.current = opener ?? null; setPointPanel({ open: true, point: null }); }}
                addLabel={t("water.page.addLocationTo", { name: selectedDept.name })} editableCodes={editableCodes} editableCodesStatus={editableCodesStatus}
              />
            </Stack>
          )
        }
        phoneShowDetail={urlSelectedId != null && selectedDept != null}
        phoneBackLabel={t("water.page.backToSystems")}
        onPhoneBack={handlePhoneBack}
      />

      <WaterDepartmentPanel open={deptPanel.open} dept={deptPanel.dept} onClose={() => { setDeptPanel({ open: false, dept: null }); setDeptDirty(false); restoreFocus(); }} onSaved={(text, id) => void afterDeptSaved(text, id)} onDirtyChange={setDeptDirty} />
      <WaterLocationPanel open={pointPanel.open} point={pointPanel.point} defaultDepartmentId={selectedDeptId} departments={departments} configs={pointPanelConfigs} isCountTest={isCountTest} editableCodes={editableCodes} editableCodesStatus={editableCodesStatus} onRetryEditableCodes={() => void reloadEditableCodes()} testDefs={testDefs} onClose={closePointPanel} onSaved={(text, savedId) => void afterPointSaved(text, savedId)} onDirtyChange={setPointDirty} />
      <ConfirmationDialog destructive open={pendingDeleteDept != null} loading={deleting} message={pendingDeleteDept ? <><Typography variant="body2">{t("water.page.deleteDeptConfirm", { name: pendingDeleteDept.name })}</Typography>{deleteError && <Alert severity="error" sx={{ mt: 1.5 }}>{deleteError}</Alert>}</> : ""} onCancel={() => { if (!deleting) { setPendingDeleteDept(null); setDeleteError(null); } }} onConfirm={() => void confirmDeleteDept()} onClosed={restoreFocus} />
      <ConfirmationDialog destructive open={pendingDeletePoint != null} loading={deleting} message={pendingDeletePoint ? <><Typography variant="body2">{t("water.page.deletePointConfirm", { code: pendingDeletePoint.code })}</Typography>{deleteError && <Alert severity="error" sx={{ mt: 1.5 }}>{deleteError}</Alert>}</> : ""} onCancel={() => { if (!deleting) { setPendingDeletePoint(null); setDeleteError(null); } }} onConfirm={() => void confirmDeletePoint()} onClosed={restoreFocus} />
      {canViewHistory && <AuditHistoryDialog open={historyPoint != null} onClose={() => { setHistoryPoint(null); restoreFocus(); }} entityName="WaterSamplingPoint" entityId={historyPoint?.id ?? null} recordName={historyPoint?.code} note={t("water.page.historyNote")} />}
      {paste.pasteCells && <PastePreviewDialog open plan={paste.pastePlan} cells={paste.pasteCells} onAccept={paste.handleAcceptPaste} onCancel={() => paste.setPasteCells(null)} />}
      {paste.discardPendingConfirmation}
    </>
  );
}
