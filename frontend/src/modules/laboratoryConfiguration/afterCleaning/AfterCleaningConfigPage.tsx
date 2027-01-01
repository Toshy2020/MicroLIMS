import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Paper, Stack, Typography, useMediaQuery, useTheme } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { i18n, useTranslation } from "../../../i18n";
import { AuditHistoryDialog } from "../../../components/AuditHistoryDialog";
import { ConfirmationDialog } from "../../../components/ConfirmationDialog";
import { DraftGuard } from "../../../components/DraftGuard";
import type { SummaryTile } from "../../../components/lab";
import { useHasPermission } from "../../../contexts/AuthContext";
import { useEditableTestCodes } from "../../../hooks/useEditableTestCodes";
import { useTestDefinitions } from "../../../hooks/useTestDefinitions";
import { PERMISSIONS } from "../../../routes/routes";
import { getErrorMessage } from "../../../utils/errorMessage";
import { PlacesDetailHeader, PlacesLayout, PlacesMasterList, usePlacesLoader, type PlacesMasterItem } from "../places";
import { AfterCleaningConfigService } from "./services/AfterCleaningConfigService";
import { type Machine, type MachinePart, type PartConfig, acTestTypeLabel, isPathogenConfig, limitsToCheck } from "./acConfigTypes";
import { AcPartCard } from "./components/AcPartCard";
import { AcCountTestPanel, AcMachinePanel, AcPartPanel, AcPathogenPanel } from "./components/AcPanels";

type Filter = "all" | "attention";
type PendingDelete =
  | { kind: "machine"; machine: Machine }
  | { kind: "part"; part: MachinePart }
  | { kind: "config"; config: PartConfig; part: MachinePart };

export function AfterCleaningConfigPage() {
  const { t } = useTranslation("labConfig");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("md"));
  const navigate = useNavigate();
  const location = useLocation();
  const fromList = Boolean((location.state as { fromList?: boolean } | null)?.fromList);
  const canViewHistory = useHasPermission(PERMISSIONS.AUDIT_VIEW);
  const [searchParams, setSearchParams] = useSearchParams();
  const testDefs = useTestDefinitions();
  const { options, error: testDefsError, reload: reloadTestDefs } = testDefs;
  const { editableCodes, status: editableCodesStatus, reload: reloadEditableCodes } = useEditableTestCodes();

  const {
    parents: machines, entries, loading, hasLoadedParents, loadError, reloadAll,
    refreshParents, reloadPlace, retryFailed, removePlaceEntry, getEntry
  } = usePlacesLoader<Machine, MachinePart, PartConfig>({
    fetchParents: (signal) => AfterCleaningConfigService.getMachines(signal),
    getPlaces: (m) => m.parts ?? [],
    getPlaceId: (p) => p.id,
    fetchPlaceConfigs: (partId, signal) => AfterCleaningConfigService.getPartConfigurations(partId, signal),
    loadErrorFallback: i18n.t("afterCleaning.page.loadError", { ns: "labConfig" }),
    placeErrorFallback: i18n.t("places.partFailedTitle", { ns: "labConfig", defaultValue: "Could not load tests and limits." })
  });

  useEffect(() => {
    void reloadAll();
  }, [reloadAll]);

  const rawMachineParam = searchParams.get("machine");
  const urlSelectedId = rawMachineParam && /^\d+$/.test(rawMachineParam) ? Number(rawMachineParam) : null;
  const filter: Filter = searchParams.get("filter") === "attention" ? "attention" : "all";

  const selectedMachineId = useMemo(() => {
    if (urlSelectedId != null && machines.some((m) => m.id === urlSelectedId)) return urlSelectedId;
    if (isPhone) return null;
    return machines[0]?.id ?? null;
  }, [urlSelectedId, machines, isPhone]);

  const selectMachine = useCallback((id: number | null, pushHistory = false) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (id == null) next.delete("machine");
      else next.set("machine", String(id));
      next.delete("filter");
      return next;
    }, pushHistory ? { replace: false, state: { fromList: true } } : { replace: true });
  }, [setSearchParams]);

  const handlePhoneBack = useCallback(() => {
    if (fromList) navigate(-1);
    else selectMachine(null, false);
  }, [fromList, navigate, selectMachine]);

  const setFilter = useCallback((nextFilter: Filter) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (nextFilter === "all") next.delete("filter");
      else next.set("filter", nextFilter);
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  const [pendingSelectMachine, setPendingSelectMachine] = useState<{ id: number; push: boolean } | null>(null);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [search, setSearch] = useState("");
  const [expandedParts, setExpandedParts] = useState<Set<number>>(new Set());
  const [expandedInitializedFor, setExpandedInitializedFor] = useState<number | null>(null);
  const [machinePanel, setMachinePanel] = useState<{ open: boolean; machine: Machine | null }>({ open: false, machine: null });
  const [partPanel, setPartPanel] = useState<{ open: boolean; part: MachinePart | null }>({ open: false, part: null });
  const [countPanel, setCountPanel] = useState<{ open: boolean; part: MachinePart | null; config: PartConfig | null }>({ open: false, part: null, config: null });
  const [pathogenPanel, setPathogenPanel] = useState<{ open: boolean; part: MachinePart | null }>({ open: false, part: null });
  const [machineDirty, setMachineDirty] = useState(false);
  const [partDirty, setPartDirty] = useState(false);
  const [countDirty, setCountDirty] = useState(false);
  const [pathogenDirty, setPathogenDirty] = useState(false);
  const [historyPart, setHistoryPart] = useState<MachinePart | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const openerRef = useRef<HTMLElement | null>(null);
  const restoreFocus = useCallback(() => {
    const el = openerRef.current;
    openerRef.current = null;
    window.setTimeout(() => { if (el && document.contains(el)) el.focus(); }, 0);
  }, []);

  const selectedMachine = machines.find((m) => m.id === selectedMachineId) ?? null;
  useEffect(() => {
    if (!selectedMachine || expandedInitializedFor === selectedMachine.id) return;
    const first = selectedMachine.parts?.[0];
    setExpandedParts(first ? new Set([first.id]) : new Set());
    setExpandedInitializedFor(selectedMachine.id);
  }, [selectedMachine, expandedInitializedFor]);

  const togglePartExpand = (partId: number) =>
    setExpandedParts((prev) => { const next = new Set(prev); if (next.has(partId)) next.delete(partId); else next.add(partId); return next; });

  const testName = useCallback((code: string) => {
    const o = options.find((x) => x.code === code);
    return o?.displayName && o.displayName !== code ? o.displayName : code;
  }, [options]);

  const allParts = useMemo(() => machines.flatMap((m) => m.parts ?? []), [machines]);
  // Only status === "loaded" counts as known; stale/failed parts count once under failed.
  const failedParts = useMemo(() => allParts.filter((p) => getEntry(p.id).status === "failed"), [allParts, getEntry]);
  const loadingPartsCount = useMemo(() => allParts.filter((p) => getEntry(p.id).status === "loading").length, [allParts, getEntry]);
  const knownLoadedParts = useMemo(() => allParts.filter((p) => getEntry(p.id).status === "loaded"), [allParts, getEntry]);
  const hasUnknownParts = failedParts.length > 0 || loadingPartsCount > 0;
  const knownPartsWithoutTests = knownLoadedParts.filter((p) => (entries[p.id]?.data ?? []).length === 0).length;
  const knownPathogenCount = knownLoadedParts.flatMap((p) => entries[p.id]?.data ?? []).filter(isPathogenConfig).length;

  const q = search.trim().toLowerCase();
  const matchesPart = (p: MachinePart) => !q || p.name.toLowerCase().includes(q);
  const listItems: PlacesMasterItem[] = machines
    .filter((m) => !q || m.name.toLowerCase().includes(q) || (m.parts ?? []).some(matchesPart))
    .map((m) => {
      const parts = m.parts ?? [];
      const failedCount = parts.filter((p) => getEntry(p.id).status === "failed").length;
      const pendingLoadCount = parts.filter((p) => getEntry(p.id).status === "loading").length;
      const empty = parts.filter((p) => getEntry(p.id).status === "loaded" && (entries[p.id]?.data ?? []).length === 0).length;
      const toCheck = parts.reduce((n, p) => n + (getEntry(p.id).status === "loaded" ? limitsToCheck(entries[p.id]?.data ?? []) : 0), 0);
      const badge: PlacesMasterItem["badge"] = parts.length === 0
        ? undefined
        : failedCount > 0 ? { label: t("places.failedToLoad"), tone: "detected", shape: "attention" }
        : pendingLoadCount > 0 ? { label: t("afterCleaning.page.loading"), tone: "info", shape: "waiting" }
        : empty > 0 ? { label: t("afterCleaning.partsWithoutTests", { count: empty }), tone: "inconclusive", shape: "warning" }
        : toCheck > 0 ? { label: t("afterCleaning.card.limitsToCheck", { count: toCheck }), tone: "inconclusive", shape: "warning" }
        : { label: t("afterCleaning.page.complete"), tone: "notDetected", shape: "done" };
      return { id: m.id, title: m.name, subtitle: parts.length === 0 ? t("afterCleaning.page.noPartsYet") : t("afterCleaning.partCount", { count: parts.length }), badge };
    });

  const pathogenPanelConfigs = useMemo(() => (pathogenPanel.part ? (getEntry(pathogenPanel.part.id).data ?? []).filter(isPathogenConfig) : []), [pathogenPanel.part, getEntry]);
  const machineParts = (selectedMachine?.parts ?? []).filter(matchesPart);
  const machineFailedCount = (selectedMachine?.parts ?? []).filter((p) => getEntry(p.id).status === "failed").length;
  const machineLoadingCount = (selectedMachine?.parts ?? []).filter((p) => getEntry(p.id).status === "loading").length;
  const machineAllKnown = machineFailedCount === 0 && machineLoadingCount === 0;
  const attentionParts = machineParts.filter((p) => { const e = getEntry(p.id); return e.status === "failed" || (e.status === "loaded" && ((e.data ?? []).length === 0 || limitsToCheck(e.data ?? []) > 0)); });
  const shownParts = filter === "attention" ? attentionParts : machineParts;

  const afterMachineSaved = async (text: string, savedId?: number) => {
    const isNew = machinePanel.machine == null;
    setMachinePanel({ open: false, machine: null });
    setMachineDirty(false);
    setMessage({ text, ok: true });
    restoreFocus();
    await refreshParents();
    if (savedId != null) setPendingSelectMachine({ id: savedId, push: isPhone && isNew });
  };

  useEffect(() => {
    if (!pendingSelectMachine || machineDirty || partDirty || countDirty || pathogenDirty) return;
    const { id, push } = pendingSelectMachine;
    setPendingSelectMachine(null);
    selectMachine(id, push);
  }, [pendingSelectMachine, machineDirty, partDirty, countDirty, pathogenDirty, selectMachine]);
  const closeAllPanels = () => {
    setMachinePanel({ open: false, machine: null });
    setPartPanel({ open: false, part: null });
    setCountPanel({ open: false, part: null, config: null });
    setPathogenPanel({ open: false, part: null });
    setMachineDirty(false);
    setPartDirty(false);
    setCountDirty(false);
    setPathogenDirty(false);
  };
  const afterPartSaved = async (text: string, machineId?: number, partId?: number) => { setPartPanel({ open: false, part: null }); setPartDirty(false); setMessage({ text, ok: true }); restoreFocus(); await refreshParents(); if (machineId != null) selectMachine(machineId, false); if (partId != null) await reloadPlace(partId); };
  const afterConfigSaved = async (text: string, partId?: number) => { setCountPanel({ open: false, part: null, config: null }); setPathogenPanel({ open: false, part: null }); setCountDirty(false); setPathogenDirty(false); setMessage({ text, ok: true }); restoreFocus(); if (partId != null) await reloadPlace(partId); };

  const confirmDelete = async () => {
    if (!pendingDelete || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      if (pendingDelete.kind === "machine") {
        await AfterCleaningConfigService.deleteMachine(pendingDelete.machine.id);
        setMessage({ text: t("afterCleaning.page.machineDeleted", { name: pendingDelete.machine.name }), ok: true });
        setPendingDelete(null);
        const updated = await refreshParents();
        if (selectedMachineId === pendingDelete.machine.id) selectMachine(updated?.[0]?.id ?? null, false);
      } else if (pendingDelete.kind === "part") {
        await AfterCleaningConfigService.deleteMachinePart(pendingDelete.part.id);
        removePlaceEntry(pendingDelete.part.id);
        setMessage({ text: t("afterCleaning.page.partDeleted", { name: pendingDelete.part.name }), ok: true });
        setPendingDelete(null);
        await refreshParents();
      } else {
        await AfterCleaningConfigService.deletePartConfiguration(pendingDelete.config.id);
        setMessage({ text: t("afterCleaning.page.testRemoved", { part: pendingDelete.part.name }), ok: true });
        setPendingDelete(null);
        await reloadPlace(pendingDelete.part.id);
      }
      restoreFocus();
    } catch (e: unknown) {
      setDeleteError(getErrorMessage(e, t("afterCleaning.page.deleteError")));
    } finally {
      setDeleting(false);
    }
  };

  const deleteMessage = !pendingDelete ? ""
    : pendingDelete.kind === "machine" ? t("afterCleaning.page.deleteMachine", { name: pendingDelete.machine.name })
    : pendingDelete.kind === "part" ? t("afterCleaning.page.deletePart", { name: pendingDelete.part.name })
    : t("afterCleaning.page.removeTest", { type: t(`afterCleaning.sampleTypes.${pendingDelete.config.testType}`, { defaultValue: acTestTypeLabel(pendingDelete.config.testType) }), code: pendingDelete.config.testCode, part: pendingDelete.part.name });

  const initialLoadFailed = Boolean(loadError && !hasLoadedParents);
  const tiles: SummaryTile[] = initialLoadFailed
    ? [
        { label: t("afterCleaning.page.tiles.machines"), value: "—" },
        { label: t("afterCleaning.page.tiles.parts"), value: "—" },
        { label: t("afterCleaning.page.tiles.pathogens"), value: "—" },
        { label: t("afterCleaning.page.tiles.partsWithoutTests"), value: "—" }
      ]
    : [
        { label: t("afterCleaning.page.tiles.machines"), value: machines.length },
        { label: t("afterCleaning.page.tiles.parts"), value: allParts.length },
        failedParts.length > 0
          ? { label: t("places.failedToLoad"), value: t("afterCleaning.partCount", { count: failedParts.length }), tone: "detected", alarm: true }
          : { label: t("afterCleaning.page.tiles.pathogens"), value: hasUnknownParts ? t("places.knownCount", { count: knownPathogenCount }) : knownPathogenCount },
        { label: t("afterCleaning.page.tiles.partsWithoutTests"), value: hasUnknownParts ? t("places.knownCount", { count: knownPartsWithoutTests }) : t("afterCleaning.partCount", { count: knownPartsWithoutTests }), tone: knownPartsWithoutTests > 0 ? "inconclusive" : undefined }
      ];

  const anyUnsaved = machineDirty || partDirty || countDirty || pathogenDirty;

  return (
    <>
      <DraftGuard dirty={anyUnsaved} onDiscard={closeAllPanels} />
      <PlacesLayout
        title={t("afterCleaning.page.title")}
        moreLabel={t("itemsRecord.moreActions")}
        primaryAction={{ id: "add-part", label: t("afterCleaning.page.addPart"), icon: <AddIcon />, disabled: machines.length === 0, onClick: (opener) => { openerRef.current = opener ?? (document.activeElement as HTMLElement | null); setPartPanel({ open: true, part: null }); } }}
        secondaryActions={[{ id: "add-machine", label: t("afterCleaning.page.addMachine"), onClick: (opener) => { openerRef.current = opener ?? (document.activeElement as HTMLElement | null); setMachinePanel({ open: true, machine: null }); } }]}
        tiles={tiles}
        loadErrorBanner={loadError ? { message: loadError, onRetry: () => void reloadAll(), retryLabel: t("afterCleaning.page.retry") } : null}
        failedBanner={failedParts.length > 0 ? { message: t("afterCleaning.page.failedBanner", { count: failedParts.length, names: failedParts.map((p) => p.name).join(", ") }), onRetry: () => void retryFailed(), retryLabel: t("afterCleaning.page.retry") } : null}
        testDefsBanner={testDefsError ? { message: t("afterCleaning.prep.testDefsLoadError"), onRetry: () => void reloadTestDefs().catch(() => {}), retryLabel: t("afterCleaning.page.retry") } : null}
        topSlot={
          <>
            {editableCodesStatus === "failed" && (
              <Alert severity="warning" action={<Button color="inherit" size="small" onClick={() => void reloadEditableCodes()}>{t("afterCleaning.page.retry")}</Button>}>
                {t("places.editableCodesUnknown")}
              </Alert>
            )}
            {message && <Alert severity={message.ok ? "success" : "error"} onClose={() => setMessage(null)}>{message.text}</Alert>}
          </>
        }
        masterSlot={<PlacesMasterList searchLabel={t("afterCleaning.page.searchLabel")} searchPlaceholder={t("afterCleaning.page.searchPlaceholder")} search={search} onSearchChange={setSearch} items={listItems} selectedId={selectedMachineId} onSelect={(id) => selectMachine(id, isPhone)} loading={loading} emptyText={initialLoadFailed ? (loadError ?? t("afterCleaning.page.loadError")) : q ? t("afterCleaning.page.noMatch") : t("afterCleaning.page.noMachines")} />}
        detailSlot={
          !selectedMachine ? (
            <Paper variant="outlined" sx={{ borderRadius: 2, p: 4, textAlign: "center" }}><Typography sx={{ fontWeight: 600 }}>{loading ? t("afterCleaning.page.loading") : initialLoadFailed ? (loadError ?? t("afterCleaning.page.loadError")) : t("afterCleaning.page.selectMachine")}</Typography></Paper>
          ) : (
            <Stack spacing={1.5}>
              <PlacesDetailHeader
                title={selectedMachine.name}
                subtitle={[t("afterCleaning.partCount", { count: (selectedMachine.parts ?? []).length }), machineFailedCount > 0 ? t("places.couldNotLoadCount", { count: machineFailedCount }) : null].filter(Boolean).join(" · ")}
                renameLabel={t("afterCleaning.page.rename")} deleteLabel={t("water.list.deleteShort")} deleteAriaLabel={t("afterCleaning.page.deleteAria", { name: selectedMachine.name })}
                onRename={(opener) => { openerRef.current = opener ?? null; setMachinePanel({ open: true, machine: selectedMachine }); }}
                onDelete={(opener) => { openerRef.current = opener ?? null; setDeleteError(null); setPendingDelete({ kind: "machine", machine: selectedMachine }); }}
                filter={filter} onFilterChange={setFilter} allCount={machineParts.length} attentionCount={attentionParts.length}
                allLabel={t("places.all")} attentionLabel={t("places.needsAttention")} filterAriaLabel={t("places.filterPartsAria")}
              />
              {shownParts.map((part) => {
                const entry = getEntry(part.id);
                return (
                  <AcPartCard
                    key={part.id} part={part} configs={entry.data} testName={testName} loadState={entry.status} hasLoaded={entry.hasLoaded}
                    expanded={expandedParts.has(part.id)} canViewHistory={canViewHistory}
                    editableCodes={editableCodes} editableCodesStatus={editableCodesStatus} testDefs={testDefs}
                    onToggleExpand={() => togglePartExpand(part.id)} onRetry={() => void reloadPlace(part.id)}
                    onHistory={(opener) => { openerRef.current = opener ?? null; setHistoryPart(part); }}
                    onEditPart={(opener) => { openerRef.current = opener ?? null; setPartPanel({ open: true, part: { ...part, machineId: selectedMachine.id } }); }}
                    onDeletePart={(opener) => { openerRef.current = opener ?? null; setDeleteError(null); setPendingDelete({ kind: "part", part }); }}
                    onAddCount={(opener) => { openerRef.current = opener ?? null; setCountPanel({ open: true, part, config: null }); }}
                    onEditCount={(config, opener) => { openerRef.current = opener ?? null; setCountPanel({ open: true, part, config }); }}
                    onDeleteCount={(config, opener) => { openerRef.current = opener ?? null; setDeleteError(null); setPendingDelete({ kind: "config", config, part }); }}
                    onEditPathogens={(opener) => { openerRef.current = opener ?? null; setPathogenPanel({ open: true, part }); }}
                  />
                );
              })}
              {shownParts.length === 0 && <Paper variant="outlined" sx={{ borderRadius: 2, p: 2.5 }}><Typography sx={{ fontSize: 14, color: "text.secondary" }}>{filter === "attention" ? (machineAllKnown ? t("afterCleaning.page.allSet") : machineLoadingCount > 0 ? t("afterCleaning.page.loading") : t("places.cannotJudgeAttention")) : q ? t("afterCleaning.page.noPartMatch") : t("afterCleaning.page.noPartsYet")}</Typography></Paper>}
              <Button variant="outlined" startIcon={<AddIcon />} onClick={(e) => { openerRef.current = e.currentTarget; setPartPanel({ open: true, part: null }); }} sx={{ minHeight: { xs: 44, sm: 40 }, borderStyle: "dashed", textTransform: "none", fontWeight: 600 }}>{t("afterCleaning.page.addPartTo", { name: selectedMachine.name })}</Button>
            </Stack>
          )
        }
        phoneShowDetail={urlSelectedId != null && selectedMachine != null}
        phoneBackLabel={t("afterCleaning.page.backToMachines")}
        onPhoneBack={handlePhoneBack}
      />

      <AcMachinePanel open={machinePanel.open} machine={machinePanel.machine} onClose={() => { setMachinePanel({ open: false, machine: null }); setMachineDirty(false); restoreFocus(); }} onSaved={(text, id) => void afterMachineSaved(text, id)} onDirtyChange={setMachineDirty} />
      <AcPartPanel open={partPanel.open} part={partPanel.part} defaultMachineId={selectedMachineId} machines={machines} onClose={() => { setPartPanel({ open: false, part: null }); setPartDirty(false); restoreFocus(); }} onSaved={(text, mId, pId) => void afterPartSaved(text, mId, pId)} onDirtyChange={setPartDirty} />
      <AcCountTestPanel open={countPanel.open} part={countPanel.part} config={countPanel.config} editableCodes={editableCodes} editableCodesStatus={editableCodesStatus} onRetryEditableCodes={() => void reloadEditableCodes()} testDefs={testDefs} onClose={() => { setCountPanel({ open: false, part: null, config: null }); setCountDirty(false); restoreFocus(); }} onSaved={(text, pId) => void afterConfigSaved(text, pId)} onDirtyChange={setCountDirty} />
      <AcPathogenPanel
        open={pathogenPanel.open} part={pathogenPanel.part} configs={pathogenPanelConfigs}
        editableCodes={editableCodes} editableCodesStatus={editableCodesStatus} onRetryEditableCodes={() => void reloadEditableCodes()} testDefs={testDefs}
        onClose={(partialSavedPartId) => { setPathogenPanel({ open: false, part: null }); setPathogenDirty(false); restoreFocus(); if (partialSavedPartId != null) void reloadPlace(partialSavedPartId); }}
        onSaved={(text, pId) => void afterConfigSaved(text, pId)} onDirtyChange={setPathogenDirty}
      />
      <ConfirmationDialog destructive open={pendingDelete != null} loading={deleting} message={pendingDelete ? <><Typography variant="body2">{deleteMessage}</Typography>{deleteError && <Alert severity="error" sx={{ mt: 1.5 }}>{deleteError}</Alert>}</> : ""} onCancel={() => { if (!deleting) { setPendingDelete(null); setDeleteError(null); } }} onConfirm={() => void confirmDelete()} onClosed={restoreFocus} />
      {canViewHistory && <AuditHistoryDialog open={historyPart != null} onClose={() => { setHistoryPart(null); restoreFocus(); }} entityName="MachinePart" entityId={historyPart?.id ?? null} recordName={historyPart?.name} note={t("afterCleaning.page.historyNote")} />}
    </>
  );
}
