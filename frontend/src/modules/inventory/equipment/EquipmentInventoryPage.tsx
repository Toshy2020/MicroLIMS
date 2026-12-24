import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Box, Button, Alert, AlertTitle, Tabs, Tab, useTheme } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import { LabPage, RegisterTable } from "../../../components/lab";
import type { RegisterColumn } from "../../../components/lab";
import { monospaceFontFamily } from "../../../theme/palette";
import { StatusBadge } from "../../../components/StatusBadge";
import { PrintButton } from "../../../components/PrintButton";
import { PrintableTable } from "../../../components/PrintableTable";
import { AuditHistoryDialog } from "../../../components/AuditHistoryDialog";
import { TableSkeleton } from "../../../components/TableSkeleton";
import { formatLabCalendarDate } from "../../../utils/formatDate";
import { useAuth } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { useLaboratorySections } from "../../../hooks/useLaboratorySections";
import { useMyLabs } from "../../../hooks/useMyLabs";
import { useLabSwitchGuard } from "../../../hooks/useLabSwitchGuard";
import { useFocusPageHeading } from "../../../hooks/useFocusHeading";
import { useTableState } from "../../../components/lab/table/useTableState";
import { TableToolbar } from "../../../components/lab/table/TableToolbar";
import { LabScopeIndicator } from "../../../components/LabScopeIndicator";
import { LabScopeNotice } from "../../../components/LabScopeNotice";
import { LabScopeSelect } from "../../../components/LabScopeSelect";
import { ConfirmationDialog } from "../../../components/ConfirmationDialog";
import { serverMessage } from "../../../utils/errorMessage";
import { useTranslation } from "../../../i18n";
import { EquipmentInventoryService } from "./services/EquipmentInventoryService";
import {
  EquipmentFilterState,
  EquipmentItem,
  EquipmentKpiFilter
} from "./types/equipmentTypes";
import {
  EquipmentKpiCards,
  isEquipmentCalibrationDueSoon,
  isEquipmentCalibrationOverdue
} from "./components/EquipmentKpiCards";
import { EquipmentFilterBar } from "./components/EquipmentFilterBar";
import { RegisterEquipmentDialog } from "./components/RegisterEquipmentDialog";
import { EquipmentDetailsDialog } from "./components/EquipmentDetailsDialog";
import { ActiveEquipmentView } from "./components/ActiveEquipmentView";

const TABLE_KEY = "inventory.equipment";
const KPI_FILTERS: readonly EquipmentKpiFilter[] = ["in_service", "out_of_service", "calibration_overdue", "calibration_due_soon"];
const DROPDOWN_FILTERS = ["instrumentType", "status", "location", "calibrationRange"] as const;

function textFilter(filters: Record<string, string | string[]>, name: string): string {
  const value = filters[name];
  return typeof value === "string" ? value : "";
}

export function EquipmentInventoryPage() {
  const theme = useTheme();
  const { t } = useTranslation("inventory");
  const { permissions } = useAuth();
  const canSeeHistory = permissions.includes(PERMISSIONS.AUDIT_VIEW);
  const viewsEverySection = permissions.includes(PERMISSIONS.SECTIONS_VIEW_ALL);

  // Menu links from each lab workspace (Task 11) append ?lab=MICRO|FP.
  // An explicit ?lab= must be in the caller's authorised sections; otherwise we
  // never fall back silently and never fetch rows for another scope.
  const [searchParams, setSearchParams] = useSearchParams();
  const rawLabParam = searchParams.get("lab")?.trim() ?? "";
  const urlRequestedLab = rawLabParam.length > 0 ? rawLabParam.toUpperCase() : null;
  const myLabs = useMyLabs();
  const { sections, loading: sectionsLoading, error: sectionsError, refreshError: sectionsRefreshError, reload: reloadSections } = useLaboratorySections();

  // Dialog states
  const [isRegisterOpen, setIsRegisterOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<EquipmentItem | null>(null);
  const [registerDirty, setRegisterDirty] = useState(false);
  const [detailsItem, setDetailsItem] = useState<EquipmentItem | null>(null);
  const [detailsDirty, setDetailsDirty] = useState(false);
  const [historyFor, setHistoryFor] = useState<number | null>(null);

  const closeRegisterDialog = useCallback(() => {
    setIsRegisterOpen(false);
    setEditingItem(null);
    setRegisterDirty(false);
  }, []);

  const closeDetailsDialog = useCallback(() => {
    setDetailsItem(null);
    setDetailsDirty(false);
  }, []);

  const closeAllDialogs = useCallback(() => {
    closeRegisterDialog();
    closeDetailsDialog();
    setHistoryFor(null);
  }, [closeRegisterDialog, closeDetailsDialog]);

  const anyDialogOpen = isRegisterOpen || detailsItem != null;
  const anyDialogDirty = (isRegisterOpen && registerDirty) || (detailsItem != null && detailsDirty);

  const switchGuard = useLabSwitchGuard({
    requestedLab: urlRequestedLab,
    dialogOpen: anyDialogOpen,
    dialogDirty: anyDialogDirty,
    onCloseDialog: closeAllDialogs,
    setSearchParams
  });
  const requestedLab = switchGuard.effectiveRequestedLab;

  const availableCodes = myLabs.codes;
  const scopeLoading = myLabs.loading || sectionsLoading;
  const scopeError = myLabs.error || sectionsError;
  const scopeRefreshError = myLabs.refreshError || sectionsRefreshError;
  const labParam = requestedLab && availableCodes.some((c) => c.toUpperCase() === requestedLab)
    ? availableCodes.find((c) => c.toUpperCase() === requestedLab) ?? null
    : null;
  const scopeUnavailable = !scopeLoading && !scopeError && availableCodes.length > 0 && requestedLab !== null && labParam === null;
  const scopeEmpty = !scopeLoading && !scopeError && availableCodes.length === 0;
  const scopeReady = !scopeLoading && !scopeError && !scopeUnavailable && !scopeEmpty;
  const showScopeNotice = !anyDialogDirty && (scopeError || scopeUnavailable || scopeEmpty);

  const focusKey = scopeLoading
    ? "loading"
    : scopeError
      ? "error"
      : scopeUnavailable
        ? `unavailable:${requestedLab ?? ""}`
        : scopeEmpty
          ? "empty"
          : `ready:${labParam ?? "all"}`;
  const requestFocusHeading = useFocusPageHeading(focusKey);

  const sectionCodeById = useMemo(
    () => new Map(sections.map((s) => [s.sectionId, s.sectionCode])),
    [sections]
  );
  const sectionNameById = useMemo(
    () => new Map(sections.map((s) => [s.sectionId, s.sectionName])),
    [sections]
  );
  const activeScopeName = useMemo(() => {
    if (labParam) {
      return sections.find((s) => s.sectionCode === labParam)?.sectionName
        ?? myLabs.labs.find((s) => s.sectionCode === labParam)?.sectionName
        ?? labParam;
    }
    if (viewsEverySection) {
      return t("scope.allLabs", { ns: "common" });
    }
    if (availableCodes.length === 1) {
      const only = availableCodes[0];
      return sections.find((s) => s.sectionCode === only)?.sectionName
        ?? myLabs.labs.find((s) => s.sectionCode === only)?.sectionName
        ?? only;
    }
    return t("scope.allAssigned", { ns: "common" });
  }, [labParam, viewsEverySection, sections, myLabs.labs, availableCodes, t]);
  const scopeOptions = useMemo(
    () => availableCodes.map((code) => ({
      code,
      name: sections.find((s) => s.sectionCode === code)?.sectionName
        ?? myLabs.labs.find((s) => s.sectionCode === code)?.sectionName
        ?? code
    })),
    [availableCodes, sections, myLabs.labs]
  );
  // A choice is a step the Back button undoes; correcting an address that names an unavailable
  // laboratory replaces it, so Back does not return to the refusal.
  const selectScope = (nextCode: string | null, replace = false) => {
    requestFocusHeading();
    setSearchParams((prev) => {
      const copy = new URLSearchParams(prev);
      if (nextCode) {
        copy.set("lab", nextCode);
      } else {
        copy.delete("lab");
      }
      return copy;
    }, { replace });
  };
  const retryScope = () => {
    requestFocusHeading();
    if (myLabs.error) myLabs.reload();
    if (sectionsError) reloadSections();
  };

  const [activeTab, setActiveTab] = useState(0); // 0 = Equipment Register, 1 = Active Equipment
  const [items, setItems] = useState<EquipmentItem[] | null>(null);
  const [printList, setPrintList] = useState<EquipmentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [scopeRefused, setScopeRefused] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);

  // Filters & KPI state
  // The search, dropdowns, KPI shortcut, sort and page live in the address and in saved views.
  const tableState = useTableState(TABLE_KEY);
  const { setFilter, setSearch, applyState } = tableState;
  const stateFilters = tableState.state.filters;
  const stateSearch = tableState.state.search;
  const kpiParam = textFilter(stateFilters, "kpi");
  const kpiFilter: EquipmentKpiFilter = KPI_FILTERS.find((k) => k === kpiParam) ?? "all";
  const filters = useMemo<EquipmentFilterState>(() => ({
    search: stateSearch,
    instrumentType: textFilter(stateFilters, "instrumentType"),
    status: textFilter(stateFilters, "status"),
    location: textFilter(stateFilters, "location"),
    calibrationRange: textFilter(stateFilters, "calibrationRange")
  }), [stateFilters, stateSearch]);

  // ?equipmentId= (from Recent / Ctrl+K) opens that record's details once the list is loaded.
  const deepLinkedEquipment = useRef(false);
  const equipmentIdParam = searchParams.get("equipmentId");
  useEffect(() => {
    if (deepLinkedEquipment.current || !items || !equipmentIdParam) return;
    deepLinkedEquipment.current = true;
    const found = items.find((e) => e.id === Number(equipmentIdParam));
    if (found) setDetailsItem(found);
  }, [items, equipmentIdParam]);

  const loadControllerRef = useRef<AbortController | null>(null);

  const loadData = async () => {
    loadControllerRef.current?.abort();
    const controller = new AbortController();
    loadControllerRef.current = controller;
    try {
      setLoading(true);
      const [allEquipment, printEquipment] = await Promise.all([
        EquipmentInventoryService.getAll(),
        EquipmentInventoryService.getForPrint()
      ]);
      if (controller.signal.aborted) return;
      setScopeRefused(null);
      setItems(allEquipment);
      setPrintList(printEquipment);

      if (detailsItem) {
        const refreshed = allEquipment.find((e: EquipmentItem) => e.id === detailsItem.id);
        if (refreshed) {
          setDetailsItem(refreshed);
        }
      }
    } catch (err: unknown) {
      if (controller.signal.aborted) return;
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status === 403) {
        setScopeRefused(serverMessage(err) || t("scope.refusedFallback", { ns: "common" }));
        setItems([]);
        setPrintList([]);
        setDetailsItem(null);
        setHistoryFor(null);
      } else {
        setMessage({ text: t("equipment.page.loadError"), ok: false });
      }
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  };

  const handleRefresh = () => {
    myLabs.reload({ silent: true });
    reloadSections({ silent: true });
    void loadData();
  };

  useEffect(() => {
    if (!scopeReady) {
      loadControllerRef.current?.abort();
      if (!scopeLoading) {
        if (!anyDialogDirty) {
          setItems(null);
          setPrintList([]);
        }
        if (isRegisterOpen && !registerDirty) closeRegisterDialog();
        if (detailsItem != null && !detailsDirty) closeDetailsDialog();
        if (!anyDialogDirty) setHistoryFor(null);
      }
      return;
    }
    setItems(null);
    setDetailsItem(null);
    setDetailsDirty(false);
    setHistoryFor(null);
    setScopeRefused(null);
    if (!isRegisterOpen) setEditingItem(null);
    void loadData();
    return () => {
      loadControllerRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeReady, scopeLoading, labParam]);

  const handleReset = () => {
    applyState(
      { filters: {}, search: "", sort: tableState.state.sort, pageSize: tableState.state.pageSize },
      tableState.viewId
    );
  };

  const handleKpiSelect = (newKpi: EquipmentKpiFilter) => {
    setFilter("kpi", newKpi === "all" ? null : newKpi);
  };

  // The filter bar reports one changed field at a time.
  const handleFilterChange = (newFilters: EquipmentFilterState) => {
    if (newFilters.search !== filters.search) {
      setSearch(newFilters.search);
      return;
    }
    const changed = DROPDOWN_FILTERS.find((name) => newFilters[name] !== filters[name]);
    if (changed) setFilter(changed, newFilters[changed]);
  };

  const scopeItems = useMemo(() => {
    if (!items) return [];
    if (!labParam) return items;
    return items.filter((item) => sectionCodeById.get(item.sectionId ?? -1) === labParam);
  }, [items, labParam, sectionCodeById]);

  const filteredItems = useMemo(() => {
    return scopeItems.filter((item) => {
      if (kpiFilter === "in_service" && item.status !== "InService") return false;
      if (kpiFilter === "out_of_service" && item.status !== "OutOfService" && item.status !== "Retired") return false;
      if (kpiFilter === "calibration_overdue" && !isEquipmentCalibrationOverdue(item)) return false;
      if (kpiFilter === "calibration_due_soon" && !isEquipmentCalibrationDueSoon(item, 30)) return false;

      const q = filters.search.trim().toLowerCase();
      if (q) {
        const matchesType = (item.instrumentType ?? "").toLowerCase().includes(q);
        const matchesMfg = (item.manufacturerName ?? "").toLowerCase().includes(q);
        const matchesSerial = (item.serialNumber ?? "").toLowerCase().includes(q);
        const matchesFw = (item.firmwareVersion ?? "").toLowerCase().includes(q);
        const matchesCode = (item.code ?? "").toLowerCase().includes(q);
        const matchesLoc = (item.location ?? "").toLowerCase().includes(q);
        if (!matchesType && !matchesMfg && !matchesSerial && !matchesFw && !matchesCode && !matchesLoc) {
          return false;
        }
      }

      if (filters.instrumentType && item.instrumentType !== filters.instrumentType) {
        return false;
      }

      if (filters.status && item.status !== filters.status) {
        return false;
      }

      if (filters.location && item.location !== filters.location) {
        return false;
      }

      if (filters.calibrationRange) {
        if (filters.calibrationRange === "overdue" && !isEquipmentCalibrationOverdue(item)) return false;
        if (filters.calibrationRange === "due_30" && !isEquipmentCalibrationDueSoon(item, 30)) return false;
        if (filters.calibrationRange === "due_60" && !isEquipmentCalibrationDueSoon(item, 60)) return false;
        if (filters.calibrationRange === "valid" && isEquipmentCalibrationOverdue(item)) return false;
      }

      return true;
    });
  }, [scopeItems, kpiFilter, filters]);

  const openEdit = (eq: EquipmentItem) => {
    setEditingItem(eq);
    setIsRegisterOpen(true);
  };

  const columns: RegisterColumn<EquipmentItem>[] = [
    { key: "instrumentType", label: t("equipment.page.columns.type"), sortable: true, render: (eq) => <Box component="span" sx={{ fontWeight: 600, whiteSpace: "nowrap" }}>{eq.instrumentType}</Box> },
    { key: "manufacturerName", label: t("equipment.page.columns.manufacturer"), sortable: true, render: (eq) => eq.manufacturerName || "—" },
    { key: "serialNumber", label: t("equipment.page.columns.serialNumber"), sortable: true, nowrap: true, render: (eq) => <Box component="span" sx={{ fontFamily: monospaceFontFamily }}>{eq.serialNumber || "—"}</Box> },
    { key: "firmwareVersion", label: t("equipment.page.columns.firmware"), sortable: true, render: (eq) => eq.firmwareVersion || "—" },
    {
      key: "code", label: t("equipment.page.columns.code"), sortable: true, nowrap: true,
      render: (eq) => <Box id={`equip-code-link-${eq.id}`} component="span" sx={{ fontFamily: monospaceFontFamily, fontWeight: 700 }}>{eq.code}</Box>
    },
    { key: "location", label: t("equipment.page.columns.location"), sortable: true, render: (eq) => eq.location },
    {
      key: "calibrationDueDate", label: t("equipment.page.columns.calibrationDue"), sortable: true,
      render: (eq) => {
        const isOverdue = isEquipmentCalibrationOverdue(eq);
        const isDueSoon = isEquipmentCalibrationDueSoon(eq, 30);
        return (
          <Box sx={{ display: "flex", alignItems: "center", gap: 1, whiteSpace: "nowrap" }}>
            <Box
              component="span"
              sx={{
                fontVariantNumeric: "tabular-nums",
                fontWeight: isOverdue || isDueSoon ? 600 : "normal",
                color: isOverdue
                  ? theme.custom.status.detected.text
                  : isDueSoon
                  ? theme.custom.status.inconclusive.text
                  : "inherit"
              }}
            >
              {eq.calibrationDueDate ? formatLabCalendarDate(eq.calibrationDueDate) : "—"}
            </Box>
            {isOverdue && <StatusBadge status="Overdue" label={t("equipment.status.overdue")} />}
            {isDueSoon && <StatusBadge status="Due Soon" label={t("equipment.status.dueSoon")} />}
          </Box>
        );
      }
    },
    {
      key: "sectionId", label: t("equipment.page.columns.laboratory"), sortable: true, sortValue: (eq) => (eq.sectionId != null ? sectionNameById.get(eq.sectionId) ?? "" : ""),
      render: (eq) => (eq.sectionId != null ? sectionNameById.get(eq.sectionId) ?? "—" : <StatusBadge status="OnHold" shape="warning" label={t("equipment.status.unassigned")} />)
    },
    { key: "status", label: t("equipment.page.columns.status"), sortable: true, render: (eq) => <StatusBadge status={eq.status} label={t(`equipment.status.${eq.status}`)} /> }
  ];

  const registerButton = (
    <Button
      variant="contained"
      color="primary"
      startIcon={<AddIcon />}
      disabled={!scopeReady || Boolean(scopeRefused)}
      onClick={() => {
        setEditingItem(null);
        setIsRegisterOpen(true);
      }}
      sx={{ whiteSpace: "nowrap" }}
    >
      {t("equipment.page.registerButton")}
    </Button>
  );

  const isFiltered = kpiFilter !== "all" || Object.values(filters).some((v) => v !== "");

  if (showScopeNotice) {
    return (
      <LabPage title={t("equipment.page.title")} subtitle={t("equipment.page.subtitle")}>
        {scopeError && <LabScopeNotice kind="error" onRetry={retryScope} />}
        {scopeUnavailable && requestedLab && (
          <LabScopeNotice kind="unavailable" requestedCode={requestedLab} options={scopeOptions} onSelect={(code) => selectScope(code, true)} />
        )}
        {scopeEmpty && <LabScopeNotice kind="empty" />}
      </LabPage>
    );
  }

  return (
    <>
      <Box className="no-print">
        <LabPage
          title={t("equipment.page.title")}
          subtitle={t("equipment.page.subtitle")}
          actions={
            activeTab === 0 ? (
              <>
                <PrintButton label={t("equipment.page.printLabel")} />
                {registerButton}
              </>
            ) : undefined
          }
          kpis={
            <>
              {scopeReady && (
                <Box sx={{ mb: 1, display: "flex", alignItems: "center", flexWrap: "wrap", gap: 1.5 }}>
                  <LabScopeIndicator laboratoryName={activeScopeName} code={labParam ?? undefined} />
                  <LabScopeSelect
                    value={labParam}
                    options={scopeOptions}
                    allLabel={t(viewsEverySection ? "scope.allLabs" : "scope.allAssigned", { ns: "common" })}
                    onChange={(code) => selectScope(code)}
                  />
                </Box>
              )}
              {/* Tabs Navigation: Equipment Register vs Active Equipment */}
              <Box sx={{ borderBottom: 1, borderColor: "divider" }}>
                <Tabs value={activeTab} onChange={(_, val) => setActiveTab(val)}>
                  <Tab label={t("equipment.page.tabs.register")} sx={{ fontWeight: 700, textTransform: "none", fontSize: 15 }} />
                  <Tab label={t("equipment.page.tabs.active")} sx={{ fontWeight: 700, textTransform: "none", fontSize: 15 }} />
                </Tabs>
              </Box>
              {activeTab === 0 && (
                <EquipmentKpiCards
                  items={scopeItems}
                  activeFilter={kpiFilter}
                  onFilterSelect={handleKpiSelect}
                  loading={loading || !items}
                />
              )}
            </>
          }
          filters={
            activeTab === 0 ? (
              <EquipmentFilterBar
                items={scopeItems}
                filters={filters}
                onFilterChange={handleFilterChange}
                onReset={handleReset}
                extraActive={kpiFilter !== "all"}
                resultCount={filteredItems.length}
                onRefresh={handleRefresh}
                refreshing={loading}
              />
            ) : undefined
          }
        >
          {scopeRefreshError && !scopeRefused && (
            <Alert severity="error">
              {t("scope.refreshError", { ns: "common" })}
            </Alert>
          )}
          {scopeRefused && (
            <Alert severity="error">
              <AlertTitle>{t("scope.refusedTitle", { ns: "common" })}</AlertTitle>
              {scopeRefused}
            </Alert>
          )}
          {message && (
            <Alert severity={message.ok ? "success" : "error"} onClose={() => setMessage(null)}>
              {message.text}
            </Alert>
          )}

          {activeTab === 0 ? (
            <Box sx={{ "& .MuiTableCell-root": { px: 1.25 } }}>
              <RegisterTable
                columns={columns}
                rows={filteredItems}
                getRowId={(eq) => eq.id}
                tableKey={TABLE_KEY}
                tableState={tableState}
                toolbar={<TableToolbar tableKey={TABLE_KEY} tableState={tableState} showSearch={false} />}
                loading={loading || !items}
                pageSize={25}
                onRowClick={(eq) => setDetailsItem(eq)}
                rowTone={(eq) => (isEquipmentCalibrationOverdue(eq) ? "detected" : isEquipmentCalibrationDueSoon(eq, 30) ? "inconclusive" : undefined)}
                rowActions={(eq) => [
                  { label: t("equipment.page.actions.detailsAndDocs"), onClick: () => setDetailsItem(eq) },
                  { label: t("equipment.page.actions.edit"), onClick: () => openEdit(eq) },
                  ...(canSeeHistory ? [{ label: t("equipment.page.actions.auditHistory"), onClick: () => setHistoryFor(eq.id) }] : [])
                ]}
                empty={
                  isFiltered
                    ? { title: t("equipment.page.emptyFiltered.title"), description: t("equipment.page.emptyFiltered.description") }
                    : { title: t("equipment.page.empty.title"), description: t("equipment.page.empty.description"), action: registerButton }
                }
              />
            </Box>
          ) : scopeRefused ? null : loading || !items ? (
            <TableSkeleton rows={8} cols={7} hasContainer={false} />
          ) : (
            /* Active Equipment View (Tab 1) */
            <ActiveEquipmentView
              labSectionId={labParam ? sections.find((s) => s.sectionCode === labParam)?.sectionId ?? -1 : null}
              onOpenDetails={(eqId) => {
                const eq = items.find((e) => e.id === eqId);
                if (eq) setDetailsItem(eq);
              }}
            />
          )}
        </LabPage>
      </Box>

      {/* Equipment Details & Controlled Documents Dialog */}
      <EquipmentDetailsDialog
        open={detailsItem != null}
        equipment={detailsItem}
        onClose={closeDetailsDialog}
        onDirtyChange={setDetailsDirty}
        onEditEquipment={(eq) => {
          setEditingItem(eq);
          setIsRegisterOpen(true);
        }}
        onEquipmentUpdated={loadData}
      />

      {/* Register / Edit Modal Dialog */}
      <RegisterEquipmentDialog
        open={isRegisterOpen}
        onClose={closeRegisterDialog}
        onSuccess={(msg) => {
          setMessage({ text: msg, ok: true });
          loadData();
        }}
        editingItem={editingItem}
        onDirtyChange={setRegisterDirty}
        guardSearch={false}
      />

      <ConfirmationDialog
        open={switchGuard.confirmDiscardOpen}
        onCancel={switchGuard.cancelSwitch}
        onConfirm={switchGuard.confirmSwitch}
        title={t("scope.discardTitle", { ns: "common" })}
        message={t("scope.discardMessage", { ns: "common" })}
        confirmText={t("scope.discardConfirm", { ns: "common" })}
        destructive
      />

      {/* Controlled Printable Document Table */}
      <PrintableTable
        title="Equipment Register: Microbiology Lab"
        subtitle="Out-of-service and retired instruments are excluded from this list."
        rows={printList}
        getRowId={(eq) => eq.id}
        columns={[
          { label: "Type", render: (eq) => eq.instrumentType },
          { label: "Manufacturer", render: (eq) => eq.manufacturerName || "—" },
          { label: "Serial No.", render: (eq) => eq.serialNumber || "—" },
          { label: "Firmware", render: (eq) => eq.firmwareVersion || "—" },
          { label: "Code", render: (eq) => eq.code },
          { label: "Location", render: (eq) => eq.location },
          { label: "Calibration Due", render: (eq) => (eq.calibrationDueDate ? formatLabCalendarDate(eq.calibrationDueDate, { english: true }) : "—") }
        ]}
      />

      {/* Audit History Modal */}
      <AuditHistoryDialog
        open={historyFor != null}
        onClose={() => setHistoryFor(null)}
        entityName="EquipmentInventory"
        entityId={historyFor}
      />
    </>
  );
}
