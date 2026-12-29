import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Paper, Stack, TextField, Typography, useMediaQuery, useTheme } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import ContentPasteIcon from "@mui/icons-material/ContentPaste";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { i18n, useTranslation } from "../../../i18n";
import { AuditHistoryDialog } from "../../../components/AuditHistoryDialog";
import { ConfirmationDialog } from "../../../components/ConfirmationDialog";
import { DraftGuard } from "../../../components/DraftGuard";
import { frequencyLabel } from "../../../components/configHierarchy";
import { PastePreviewDialog } from "../../../components/entry/PastePreviewDialog";
import { PendingBatchList } from "../../../components/entry/PendingBatchList";
import type { SummaryTile } from "../../../components/lab";
import { MetaBadge } from "../../../components/StatusBadge";
import { useHasPermission } from "../../../contexts/AuthContext";
import { useTestDefinitions } from "../../../hooks/useTestDefinitions";
import { PERMISSIONS } from "../../../routes/routes";
import { getErrorMessage } from "../../../utils/errorMessage";
import { PlacesDetailHeader, PlacesLayout, PlacesMasterList, usePlacesLoader, type PlacesMasterItem } from "../places";
import { EMConfigService } from "./services/EMConfigService";
import { type EmDepartment, type EmRoom, type RoomTestConfig, emTestTypeLabel } from "./emConfigTypes";
import { EmRoomCard } from "./components/EmRoomCard";
import { EmDepartmentPanel, EmRoomPanel, EmTestConfigPanel } from "./components/EmPanels";
import { getEmConfigPendingColumns, getEmRoomPendingColumns, useEmPaste } from "./useEmPaste";

type Filter = "all" | "attention";
type PendingDelete =
  | { kind: "dept"; dept: EmDepartment }
  | { kind: "room"; room: EmRoom }
  | { kind: "config"; config: RoomTestConfig; room: EmRoom };

export function EMConfigPage() {
  const { t } = useTranslation("labConfig");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("md"));
  const navigate = useNavigate();
  const location = useLocation();
  const fromList = Boolean((location.state as { fromList?: boolean } | null)?.fromList);
  const canViewHistory = useHasPermission(PERMISSIONS.AUDIT_VIEW);
  const [searchParams, setSearchParams] = useSearchParams();
  const testDefs = useTestDefinitions();
  const { options: testOptions, error: testDefsError, reload: reloadTestDefs } = testDefs;

  const {
    parents: departments, entries, loading, hasLoadedParents, loadError, reloadAll,
    refreshParents, reloadPlace, reloadPlaces, retryFailed, removePlaceEntry, getEntry
  } = usePlacesLoader<EmDepartment, EmRoom, RoomTestConfig>({
    fetchParents: (signal) => EMConfigService.getDepartments(signal),
    getPlaces: (d) => d.rooms ?? [],
    getPlaceId: (r) => r.id,
    fetchPlaceConfigs: (roomId, signal) => EMConfigService.getRoomTestConfigurations(roomId, signal),
    loadErrorFallback: i18n.t("environmentalMonitoring.page.loadError", { ns: "labConfig" }),
    placeErrorFallback: i18n.t("places.roomFailedTitle", { ns: "labConfig" })
  });

  useEffect(() => {
    void reloadAll();
  }, [reloadAll]);

  const rawDeptParam = searchParams.get("department");
  const urlSelectedId = rawDeptParam && /^\d+$/.test(rawDeptParam) ? Number(rawDeptParam) : null;
  const filter: Filter = searchParams.get("filter") === "attention" ? "attention" : "all";

  const selectedDeptId = useMemo(() => {
    if (urlSelectedId != null && departments.some((d) => d.id === urlSelectedId)) return urlSelectedId;
    if (isPhone) return null;
    return departments[0]?.id ?? null;
  }, [urlSelectedId, departments, isPhone]);

  const selectDept = useCallback((id: number | null, pushHistory = false) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (id == null) next.delete("department");
      else next.set("department", String(id));
      next.delete("filter");
      return next;
    }, pushHistory ? { replace: false, state: { fromList: true } } : { replace: true });
  }, [setSearchParams]);

  const handlePhoneBack = useCallback(() => {
    if (fromList) navigate(-1);
    else selectDept(null, false);
  }, [fromList, navigate, selectDept]);

  const setFilter = useCallback((nextFilter: Filter) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (nextFilter === "all") next.delete("filter");
      else next.set("filter", nextFilter);
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  const [pendingSelectDept, setPendingSelectDept] = useState<{ id: number; push: boolean } | null>(null);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [search, setSearch] = useState("");
  const [expandedRooms, setExpandedRooms] = useState<Set<number>>(new Set());
  const [expandedInitializedFor, setExpandedInitializedFor] = useState<number | null>(null);
  const [deptPanel, setDeptPanel] = useState<{ open: boolean; dept: EmDepartment | null }>({ open: false, dept: null });
  const [roomPanel, setRoomPanel] = useState<{ open: boolean; room: EmRoom | null }>({ open: false, room: null });
  const [configPanel, setConfigPanel] = useState<{ open: boolean; room: EmRoom | null; config: RoomTestConfig | null }>({ open: false, room: null, config: null });
  const [deptDirty, setDeptDirty] = useState(false);
  const [roomDirty, setRoomDirty] = useState(false);
  const [configDirty, setConfigDirty] = useState(false);
  const [historyRoom, setHistoryRoom] = useState<EmRoom | null>(null);
  const [pendingDelete, setPendingDelete] = useState<PendingDelete | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const openerRef = useRef<HTMLElement | null>(null);
  const restoreFocus = useCallback(() => {
    const el = openerRef.current;
    openerRef.current = null;
    window.setTimeout(() => { if (el && document.contains(el)) el.focus(); }, 0);
  }, []);

  const selectedDept = departments.find((d) => d.id === selectedDeptId) ?? null;
  useEffect(() => {
    if (!selectedDept || expandedInitializedFor === selectedDept.id) return;
    const first = selectedDept.rooms?.[0];
    setExpandedRooms(first ? new Set([first.id]) : new Set());
    setExpandedInitializedFor(selectedDept.id);
  }, [selectedDept, expandedInitializedFor]);

  const toggleRoomExpand = (roomId: number) =>
    setExpandedRooms((prev) => { const next = new Set(prev); if (next.has(roomId)) next.delete(roomId); else next.add(roomId); return next; });

  const allRooms = useMemo(() => departments.flatMap((d) => d.rooms ?? []), [departments]);
  const configsByRoom = useMemo(() => Object.fromEntries(allRooms.map((r) => [r.id, entries[r.id]?.data ?? []])) as Record<number, RoomTestConfig[]>, [allRooms, entries]);
  const anyModalOpen = deptPanel.open || roomPanel.open || configPanel.open || pendingDelete !== null || historyRoom !== null;
  const paste = useEmPaste({ departments, configsByRoom, testOptions, anyModalOpen, onMessage: setMessage, refreshParents, reloadPlaces });

  // Only status === "loaded" counts as known; stale/failed rooms count once under failed.
  const failedRooms = useMemo(() => allRooms.filter((r) => getEntry(r.id).status === "failed"), [allRooms, getEntry]);
  const loadingRoomsCount = useMemo(() => allRooms.filter((r) => getEntry(r.id).status === "loading").length, [allRooms, getEntry]);
  const knownLoadedRooms = useMemo(() => allRooms.filter((r) => getEntry(r.id).status === "loaded"), [allRooms, getEntry]);
  const hasUnknownRooms = failedRooms.length > 0 || loadingRoomsCount > 0;
  const knownRoomsWithoutTests = knownLoadedRooms.filter((r) => (entries[r.id]?.data ?? []).length === 0).length;
  const knownConfigCount = knownLoadedRooms.reduce((n, r) => n + (entries[r.id]?.data ?? []).length, 0);

  const q = search.trim().toLowerCase();
  const matchesRoom = (r: EmRoom) => !q || r.name.toLowerCase().includes(q);
  const listItems: PlacesMasterItem[] = departments
    .filter((d) => !q || d.name.toLowerCase().includes(q) || (d.rooms ?? []).some(matchesRoom))
    .map((d) => {
      const rooms = d.rooms ?? [];
      const failedCount = rooms.filter((r) => getEntry(r.id).status === "failed").length;
      const pendingLoadCount = rooms.filter((r) => getEntry(r.id).status === "loading").length;
      const empty = rooms.filter((r) => getEntry(r.id).status === "loaded" && (entries[r.id]?.data ?? []).length === 0).length;
      const badge: PlacesMasterItem["badge"] = rooms.length === 0
        ? undefined
        : failedCount > 0 ? { label: t("places.failedToLoad"), tone: "detected", shape: "attention" }
        : pendingLoadCount > 0 ? { label: t("environmentalMonitoring.page.loading"), tone: "info", shape: "waiting" }
        : empty > 0 ? { label: t("environmentalMonitoring.roomsWithoutTests", { count: empty }), tone: "inconclusive", shape: "warning" }
        : { label: t("environmentalMonitoring.page.complete"), tone: "notDetected", shape: "done" };
      return { id: d.id, title: d.name, subtitle: [rooms.length === 0 ? t("environmentalMonitoring.page.noRoomsYet") : t("environmentalMonitoring.roomCount", { count: rooms.length }), frequencyLabel(d) || d.testingFrequency].filter(Boolean).join(" · "), badge };
    });

  const deptRooms = (selectedDept?.rooms ?? []).filter(matchesRoom);
  const deptFailedCount = (selectedDept?.rooms ?? []).filter((r) => getEntry(r.id).status === "failed").length;
  const deptLoadingCount = (selectedDept?.rooms ?? []).filter((r) => getEntry(r.id).status === "loading").length;
  const deptAllKnown = deptFailedCount === 0 && deptLoadingCount === 0;
  const attentionRooms = deptRooms.filter((r) => { const e = getEntry(r.id); return e.status === "failed" || (e.status === "loaded" && e.data.length === 0); });
  const shownRooms = filter === "attention" ? attentionRooms : deptRooms;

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
    if (!pendingSelectDept || deptDirty || roomDirty || configDirty) return;
    const { id, push } = pendingSelectDept;
    setPendingSelectDept(null);
    selectDept(id, push);
  }, [pendingSelectDept, deptDirty, roomDirty, configDirty, selectDept]);
  const closeAllPanels = () => {
    setDeptPanel({ open: false, dept: null });
    setRoomPanel({ open: false, room: null });
    setConfigPanel({ open: false, room: null, config: null });
    setDeptDirty(false);
    setRoomDirty(false);
    setConfigDirty(false);
  };
  const afterRoomSaved = async (text: string, departmentId?: number, roomId?: number) => { setRoomPanel({ open: false, room: null }); setRoomDirty(false); setMessage({ text, ok: true }); restoreFocus(); await refreshParents(); if (departmentId != null) selectDept(departmentId, false); if (roomId != null) await reloadPlace(roomId); };
  const afterConfigSaved = async (text: string, roomId?: number) => { setConfigPanel({ open: false, room: null, config: null }); setConfigDirty(false); setMessage({ text, ok: true }); restoreFocus(); if (roomId != null) await reloadPlace(roomId); };

  const confirmDelete = async () => {
    if (!pendingDelete || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      if (pendingDelete.kind === "dept") {
        await EMConfigService.deleteDepartment(pendingDelete.dept.id);
        setMessage({ text: t("environmentalMonitoring.page.deptDeleted", { name: pendingDelete.dept.name }), ok: true });
        setPendingDelete(null);
        const updated = await refreshParents();
        if (selectedDeptId === pendingDelete.dept.id) selectDept(updated?.[0]?.id ?? null, false);
      } else if (pendingDelete.kind === "room") {
        await EMConfigService.deleteRoom(pendingDelete.room.id);
        removePlaceEntry(pendingDelete.room.id);
        setMessage({ text: t("environmentalMonitoring.page.roomDeleted", { name: pendingDelete.room.name }), ok: true });
        setPendingDelete(null);
        await refreshParents();
      } else {
        await EMConfigService.deleteRoomTestConfiguration(pendingDelete.config.id);
        setMessage({ text: t("environmentalMonitoring.page.testRemoved", { room: pendingDelete.room.name }), ok: true });
        setPendingDelete(null);
        await reloadPlace(pendingDelete.room.id);
      }
      restoreFocus();
    } catch (e: unknown) {
      setDeleteError(getErrorMessage(e, t("environmentalMonitoring.page.deleteError")));
    } finally {
      setDeleting(false);
    }
  };

  const deleteMessage = !pendingDelete ? ""
    : pendingDelete.kind === "dept" ? t("environmentalMonitoring.page.deleteDept", { name: pendingDelete.dept.name })
    : pendingDelete.kind === "room" ? t("environmentalMonitoring.page.deleteRoom", { name: pendingDelete.room.name })
    : t("environmentalMonitoring.page.removeTest", { type: t(`environmentalMonitoring.testTypes.${pendingDelete.config.testType}`, { defaultValue: emTestTypeLabel(pendingDelete.config.testType) }), code: pendingDelete.config.testCode, room: pendingDelete.room.name });

  const initialLoadFailed = Boolean(loadError && !hasLoadedParents);
  const tiles: SummaryTile[] = initialLoadFailed
    ? [
        { label: t("environmentalMonitoring.page.tiles.departments"), value: "—" },
        { label: t("environmentalMonitoring.page.tiles.rooms"), value: "—" },
        { label: t("environmentalMonitoring.page.tiles.testsConfigured"), value: "—" },
        { label: t("environmentalMonitoring.page.tiles.roomsWithoutTests"), value: "—" }
      ]
    : [
        { label: t("environmentalMonitoring.page.tiles.departments"), value: departments.length },
        { label: t("environmentalMonitoring.page.tiles.rooms"), value: allRooms.length },
        failedRooms.length > 0
          ? { label: t("places.failedToLoad"), value: t("environmentalMonitoring.roomCount", { count: failedRooms.length }), tone: "detected", alarm: true }
          : { label: t("environmentalMonitoring.page.tiles.testsConfigured"), value: hasUnknownRooms ? t("places.knownCount", { count: knownConfigCount }) : knownConfigCount },
        { label: t("environmentalMonitoring.page.tiles.roomsWithoutTests"), value: hasUnknownRooms ? t("places.knownCount", { count: knownRoomsWithoutTests }) : t("environmentalMonitoring.roomCount", { count: knownRoomsWithoutTests }), tone: knownRoomsWithoutTests > 0 ? "inconclusive" : undefined }
      ];

  const anyPanelDirty = deptDirty || roomDirty || configDirty;

  return (
    <>
      <DraftGuard dirty={anyPanelDirty || paste.pendingRooms.length > 0 || paste.pendingConfigs.length > 0} guardSearch={anyPanelDirty} onDiscard={closeAllPanels} />
      <PlacesLayout
        title={t("environmentalMonitoring.page.title")}
        moreLabel={t("itemsRecord.moreActions")}
        primaryAction={{ id: "add-room", label: t("environmentalMonitoring.page.addRoom"), icon: <AddIcon />, disabled: departments.length === 0, onClick: (opener) => { openerRef.current = opener ?? (document.activeElement as HTMLElement | null); setRoomPanel({ open: true, room: null }); } }}
        secondaryActions={[
          { id: "paste-rooms", label: t("environmentalMonitoring.page.pasteRooms"), icon: <ContentPasteIcon />, disabled: departments.length === 0, ariaExpanded: paste.pasteMode === "rooms", onClick: () => paste.setPasteMode((m) => (m === "rooms" ? null : "rooms")) },
          { id: "paste-configs", label: t("environmentalMonitoring.page.pasteConfigs"), icon: <ContentPasteIcon />, disabled: allRooms.length === 0, ariaExpanded: paste.pasteMode === "configs", onClick: () => paste.setPasteMode((m) => (m === "configs" ? null : "configs")) },
          { id: "add-department", label: t("environmentalMonitoring.page.addDepartment"), onClick: (opener) => { openerRef.current = opener ?? (document.activeElement as HTMLElement | null); setDeptPanel({ open: true, dept: null }); } }
        ]}
        tiles={tiles}
        loadErrorBanner={loadError ? { message: loadError, onRetry: () => void reloadAll(), retryLabel: t("environmentalMonitoring.page.retry") } : null}
        failedBanner={failedRooms.length > 0 ? { message: t("environmentalMonitoring.page.failedBanner", { count: failedRooms.length, names: failedRooms.map((r) => r.name).join(", ") }), onRetry: () => void retryFailed(), retryLabel: t("environmentalMonitoring.page.retry") } : null}
        testDefsBanner={testDefsError ? { message: t("environmentalMonitoring.testPanel.testDefsLoadError"), onRetry: () => void reloadTestDefs().catch(() => {}), retryLabel: t("environmentalMonitoring.page.retry") } : null}
        topSlot={
          <>
            {paste.pasteMode !== null && (
              <Paper variant="outlined" sx={{ p: 2, borderRadius: 2 }}>
                <Stack direction={{ xs: "column", sm: "row" }} spacing={1.5} sx={{ alignItems: { sm: "flex-start" } }}>
                  <TextField autoFocus size="small" fullWidth label={paste.pasteMode === "rooms" ? t("environmentalMonitoring.page.pasteRoomsLabel") : t("environmentalMonitoring.page.pasteConfigsLabel")} placeholder={paste.pasteMode === "rooms" ? t("environmentalMonitoring.page.pasteRoomsPlaceholder") : t("environmentalMonitoring.page.pasteConfigsPlaceholder")} value="" onChange={() => {}} onPaste={paste.handlePasteInput} helperText={paste.pasteMode === "rooms" ? t("environmentalMonitoring.page.pasteRoomsHelper") : t("environmentalMonitoring.page.pasteConfigsHelper")} />
                  <Button onClick={() => paste.setPasteMode(null)} sx={{ textTransform: "none", flexShrink: 0, minHeight: { xs: 44, sm: "auto" } }}>{t("environmentalMonitoring.page.close")}</Button>
                </Stack>
              </Paper>
            )}
            {message && <Alert severity={message.ok ? "success" : "error"} onClose={() => setMessage(null)}>{message.text}</Alert>}
            <PendingBatchList title={t("environmentalMonitoring.page.pendingRoomsTitle", { count: paste.pendingRooms.length })} subtitle={t("environmentalMonitoring.page.pendingSubtitle", { items: t("environmentalMonitoring.roomCount", { count: paste.pendingRooms.length }) })} ariaLabel={t("environmentalMonitoring.page.pendingRoomsAria")} columns={getEmRoomPendingColumns(t)} rows={paste.pendingRooms} getRowKey={(r, i) => `${r.departmentId}-${r.name}-${i}`} getRowLabel={(r) => r.name} saving={paste.savingRooms} error={paste.roomsBatchError} onSave={paste.saveRoomsBatch} onDiscard={paste.requestDiscardRooms} onRemoveRow={(i) => { paste.setPendingRooms((prev) => prev.filter((_, idx) => idx !== i)); paste.setRoomsBatchError(null); }} />
            <PendingBatchList title={t("environmentalMonitoring.page.pendingConfigsTitle", { count: paste.pendingConfigs.length })} subtitle={t("environmentalMonitoring.page.pendingSubtitle", { items: t("environmentalMonitoring.configCount", { count: paste.pendingConfigs.length }) })} ariaLabel={t("environmentalMonitoring.page.pendingConfigsAria")} columns={getEmConfigPendingColumns(t)} rows={paste.pendingConfigs} getRowKey={(r, i) => `${r.roomId}-${r.testType}-${r.testCode}-${i}`} getRowLabel={(r) => `${r.roomName} ${r.testCode}`} saving={paste.savingConfigs} error={paste.configsBatchError} onSave={paste.saveConfigsBatch} onDiscard={paste.requestDiscardConfigs} onRemoveRow={(i) => { paste.setPendingConfigs((prev) => prev.filter((_, idx) => idx !== i)); paste.setConfigsBatchError(null); }} />
          </>
        }
        masterSlot={<PlacesMasterList searchLabel={t("environmentalMonitoring.page.searchLabel")} searchPlaceholder={t("environmentalMonitoring.page.searchPlaceholder")} search={search} onSearchChange={setSearch} items={listItems} selectedId={selectedDeptId} onSelect={(id) => selectDept(id, isPhone)} loading={loading} emptyText={initialLoadFailed ? (loadError ?? t("environmentalMonitoring.page.loadError")) : q ? t("environmentalMonitoring.page.noMatch") : t("environmentalMonitoring.page.noDepartments")} />}
        detailSlot={
          !selectedDept ? (
            <Paper variant="outlined" sx={{ borderRadius: 2, p: 4, textAlign: "center" }}><Typography sx={{ fontWeight: 600 }}>{loading ? t("environmentalMonitoring.page.loading") : initialLoadFailed ? (loadError ?? t("environmentalMonitoring.page.loadError")) : t("environmentalMonitoring.page.selectDepartment")}</Typography></Paper>
          ) : (
            <Stack spacing={1.5}>
              <PlacesDetailHeader
                title={selectedDept.name}
                subtitle={[t("environmentalMonitoring.roomCount", { count: (selectedDept.rooms ?? []).length }), deptFailedCount > 0 ? t("places.couldNotLoadCount", { count: deptFailedCount }) : null].filter(Boolean).join(" · ")}
                badges={<>{selectedDept.class && <MetaBadge label={selectedDept.class} />}{(frequencyLabel(selectedDept) || selectedDept.testingFrequency) && (() => { const raw = frequencyLabel(selectedDept) || selectedDept.testingFrequency; const freqInSentence = raw ? raw.charAt(0).toLowerCase() + raw.slice(1) : ""; return <MetaBadge label={t("environmentalMonitoring.page.tested", { frequency: freqInSentence })} />; })()}</>}
                renameLabel={t("environmentalMonitoring.page.editDepartment")} deleteLabel={t("water.list.deleteShort")} deleteAriaLabel={t("environmentalMonitoring.page.deleteAria", { name: selectedDept.name })}
                onRename={(opener) => { openerRef.current = opener ?? null; setDeptPanel({ open: true, dept: selectedDept }); }}
                onDelete={(opener) => { openerRef.current = opener ?? null; setDeleteError(null); setPendingDelete({ kind: "dept", dept: selectedDept }); }}
                filter={filter} onFilterChange={setFilter} allCount={deptRooms.length} attentionCount={attentionRooms.length}
                allLabel={t("places.all")} attentionLabel={t("places.needsAttention")} filterAriaLabel={t("places.filterRoomsAria")}
              />
              {shownRooms.map((room) => {
                const entry = getEntry(room.id);
                return (
                  <EmRoomCard
                    key={room.id} room={room} deptFrequency={selectedDept} configs={entry.data} loadState={entry.status} hasLoaded={entry.hasLoaded}
                    expanded={expandedRooms.has(room.id)} canViewHistory={canViewHistory}
                    onToggleExpand={() => toggleRoomExpand(room.id)} onRetry={() => void reloadPlace(room.id)}
                    onHistory={(opener) => { openerRef.current = opener ?? null; setHistoryRoom(room); }}
                    onEditRoom={(opener) => { openerRef.current = opener ?? null; setRoomPanel({ open: true, room: { ...room, departmentId: selectedDept.id } }); }}
                    onDeleteRoom={(opener) => { openerRef.current = opener ?? null; setDeleteError(null); setPendingDelete({ kind: "room", room }); }}
                    onAddConfig={(opener) => { openerRef.current = opener ?? null; setConfigPanel({ open: true, room, config: null }); }}
                    onEditConfig={(config, opener) => { openerRef.current = opener ?? null; setConfigPanel({ open: true, room, config }); }}
                    onDeleteConfig={(config, opener) => { openerRef.current = opener ?? null; setDeleteError(null); setPendingDelete({ kind: "config", config, room }); }}
                  />
                );
              })}
              {shownRooms.length === 0 && <Paper variant="outlined" sx={{ borderRadius: 2, p: 2.5 }}><Typography sx={{ fontSize: 14, color: "text.secondary" }}>{filter === "attention" ? (deptAllKnown ? t("environmentalMonitoring.page.allSet") : deptLoadingCount > 0 ? t("environmentalMonitoring.page.loading") : t("places.cannotJudgeAttention")) : q ? t("environmentalMonitoring.page.noRoomMatch") : t("environmentalMonitoring.page.noRoomsYet")}</Typography></Paper>}
              <Button variant="outlined" startIcon={<AddIcon />} onClick={(e) => { openerRef.current = e.currentTarget; setRoomPanel({ open: true, room: null }); }} sx={{ minHeight: { xs: 44, sm: 40 }, borderStyle: "dashed", textTransform: "none", fontWeight: 600 }}>{t("environmentalMonitoring.page.addRoomTo", { name: selectedDept.name })}</Button>
            </Stack>
          )
        }
        phoneShowDetail={urlSelectedId != null && selectedDept != null}
        phoneBackLabel={t("environmentalMonitoring.page.backToDepartments")}
        onPhoneBack={handlePhoneBack}
      />

      <EmDepartmentPanel open={deptPanel.open} dept={deptPanel.dept} onClose={() => { setDeptPanel({ open: false, dept: null }); setDeptDirty(false); restoreFocus(); }} onSaved={(text, id) => void afterDeptSaved(text, id)} onDirtyChange={setDeptDirty} />
      <EmRoomPanel open={roomPanel.open} room={roomPanel.room} defaultDepartmentId={selectedDeptId} departments={departments} onClose={() => { setRoomPanel({ open: false, room: null }); setRoomDirty(false); restoreFocus(); }} onSaved={(text, deptId, roomId) => void afterRoomSaved(text, deptId, roomId)} onDirtyChange={setRoomDirty} />
      <EmTestConfigPanel open={configPanel.open} room={configPanel.room} config={configPanel.config} testDefs={testDefs} onClose={() => { setConfigPanel({ open: false, room: null, config: null }); setConfigDirty(false); restoreFocus(); }} onSaved={(text, roomId) => void afterConfigSaved(text, roomId)} onDirtyChange={setConfigDirty} />
      <ConfirmationDialog destructive open={pendingDelete != null} loading={deleting} message={pendingDelete ? <><Typography variant="body2">{deleteMessage}</Typography>{deleteError && <Alert severity="error" sx={{ mt: 1.5 }}>{deleteError}</Alert>}</> : ""} onCancel={() => { if (!deleting) { setPendingDelete(null); setDeleteError(null); } }} onConfirm={() => void confirmDelete()} onClosed={restoreFocus} />
      {canViewHistory && <AuditHistoryDialog open={historyRoom != null} onClose={() => { setHistoryRoom(null); restoreFocus(); }} entityName="Room" entityId={historyRoom?.id ?? null} recordName={historyRoom?.name} note={t("environmentalMonitoring.page.historyNote")} />}
      {paste.pastePreview && <PastePreviewDialog open plan={paste.pastePreview.mode === "rooms" ? paste.roomPastePlan : paste.configPastePlan} cells={paste.pastePreview.cells} onAccept={paste.handleAcceptPaste} onCancel={() => paste.setPastePreview(null)} />}
      {paste.discardRoomsConfirmation}
      {paste.discardConfigsConfirmation}
    </>
  );
}
