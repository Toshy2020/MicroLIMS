import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link as RouterLink, Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { Box, Button, Alert, AlertTitle, IconButton, Link, Menu, MenuItem, Tab, Tabs, Typography, useMediaQuery, useTheme } from "@mui/material";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import AddIcon from "@mui/icons-material/Add";
import { LabPage, RegisterTable } from "../../../components/lab";
import type { RegisterColumn } from "../../../components/lab";
import { monospaceFontFamily } from "../../../theme/palette";
import { StatusBadge } from "../../../components/StatusBadge";
import { PrintButton } from "../../../components/PrintButton";
import { PrintableTable } from "../../../components/PrintableTable";
import { AuditHistoryDialog } from "../../../components/AuditHistoryDialog";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { Ltr } from "../../../components/Ltr";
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
import { usePageFavourite } from "../../../components/PageHeader";
import { ConfirmationDialog } from "../../../components/ConfirmationDialog";
import { serverMessage } from "../../../utils/errorMessage";
import { useTranslation } from "../../../i18n";
import { FavouriteMenuItem } from "../../navigation/FavouriteStar";
import { positiveInt } from "../../retention/pageAddress";
import { EquipmentInventoryService } from "./services/EquipmentInventoryService";
import {
  EQUIPMENT_USE_STATUSES,
  type EquipmentFilterState,
  type EquipmentInUse,
  type EquipmentItem,
  type EquipmentKpiFilter,
  type EquipmentUseStatus
} from "./types/equipmentTypes";
import { EquipmentStatusStrip } from "./components/EquipmentStatusStrip";
import { EquipmentFilterBar } from "./components/EquipmentFilterBar";
import { RegisterEquipmentDialog } from "./components/RegisterEquipmentDialog";
import { FindItemPanel } from "./components/FindItemPanel";
import { CalibrationDue, secondLine, UseStatusBadge } from "./components/equipmentCells";
import { inUseParts, LEGACY_KPI, LEGACY_STATUS, matchesCalibrationRange, CALIBRATION_RANGES } from "./equipmentStatus";

const TABLE_KEY = "inventory.equipment";
// What fits 1366 px with the menu open. The other columns of the table registry stay available in Columns.
const DEFAULT_COLUMNS = ["status", "code", "instrumentType", "calibrationDueDate", "location"];
const TABLE_DEFAULTS = { columns: DEFAULT_COLUMNS, sort: { key: "calibrationDueDate", direction: "asc" as const } };
const TABLE_OPTIONS = { ignoreParams: ["tab"] };
// The default saved view belongs to the register; on "Find an item" ?q= is what is searched for.
const FIND_TABLE_OPTIONS = { ...TABLE_OPTIONS, holdDefaultView: true };
const DROPDOWN_FILTERS = ["instrumentType", "location", "calibrationRange", "inUse"] as const;

function textFilter(filters: Record<string, string | string[]>, name: string): string {
  const value = filters[name];
  return typeof value === "string" ? value : "";
}

// The phone's second menu: printing and the favourite star, which have no room beside the title.
function PhoneMenu({ onPrint }: { onPrint: () => void }) {
  const { t } = useTranslation("inventory");
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const page = usePageFavourite();
  return (
    <>
      <IconButton aria-label={t("equipment.page.moreActions")} aria-haspopup="menu" aria-expanded={anchor !== null} onClick={(e) => setAnchor(e.currentTarget)}>
        <MoreVertIcon />
      </IconButton>
      <Menu anchorEl={anchor} open={anchor !== null} onClose={() => setAnchor(null)} keepMounted={false}>
        <MenuItem onClick={() => { setAnchor(null); onPrint(); }}>{t("equipment.page.printLabel")}</MenuItem>
        {page && <FavouriteMenuItem favourite={page.favourite} name={page.name} />}
      </Menu>
    </>
  );
}

// Links made for the old details window (Recent, Ctrl+K, older bookmarks) carry ?equipmentId= or ?id=:
// they open the instrument's page.
export function EquipmentInventoryPage() {
  const [searchParams] = useSearchParams();
  const equipmentId = positiveInt(searchParams.get("equipmentId")) ?? positiveInt(searchParams.get("id"));
  if (equipmentId !== undefined) {
    const rest = new URLSearchParams(searchParams);
    rest.delete("equipmentId");
    rest.delete("id");
    const query = rest.toString();
    return <Navigate replace to={`/inventory/equipment/${equipmentId}`} state={{ from: `/inventory/equipment${query ? `?${query}` : ""}` }} />;
  }
  return <EquipmentRegister />;
}

function EquipmentRegister() {
  const theme = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const { t } = useTranslation("inventory");
  const { permissions } = useAuth();
  const canSeeHistory = permissions.includes(PERMISSIONS.AUDIT_VIEW);
  const viewsEverySection = permissions.includes(PERMISSIONS.SECTIONS_VIEW_ALL);

  // Menu links from each lab workspace (Task 11) append ?lab=MICRO|FP.
  // An explicit ?lab= must be in the caller's authorised sections; otherwise we
  // never fall back silently and never fetch rows for another scope.
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get("tab") === "find" ? "find" : "register";
  const rawLabParam = searchParams.get("lab")?.trim() ?? "";
  const urlRequestedLab = rawLabParam.length > 0 ? rawLabParam.toUpperCase() : null;
  const myLabs = useMyLabs();
  const { sections, loading: sectionsLoading, error: sectionsError, refreshError: sectionsRefreshError, reload: reloadSections } = useLaboratorySections();

  // Dialog states
  const [isRegisterOpen, setIsRegisterOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<EquipmentItem | null>(null);
  const [registerDirty, setRegisterDirty] = useState(false);
  const [historyFor, setHistoryFor] = useState<number | null>(null);

  const closeRegisterDialog = useCallback(() => {
    setIsRegisterOpen(false);
    setEditingItem(null);
    setRegisterDirty(false);
  }, []);

  const closeAllDialogs = useCallback(() => {
    closeRegisterDialog();
    setHistoryFor(null);
  }, [closeRegisterDialog]);

  const anyDialogDirty = isRegisterOpen && registerDirty;

  const switchGuard = useLabSwitchGuard({
    requestedLab: urlRequestedLab,
    dialogOpen: isRegisterOpen,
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

  const [items, setItems] = useState<EquipmentItem[] | null>(null);
  const [printList, setPrintList] = useState<EquipmentItem[]>([]);
  // What is inside each instrument now. A failed load is kept apart: it never reads as "nothing in use".
  const [inUse, setInUse] = useState<Map<number, EquipmentInUse> | null>(null);
  const [inUseFailed, setInUseFailed] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [scopeRefused, setScopeRefused] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);

  // Filters & status strip
  // The search, dropdowns, strip, sort and page live in the address and in saved views.
  const tableState = useTableState(TABLE_KEY, TABLE_DEFAULTS, tab === "find" ? FIND_TABLE_OPTIONS : TABLE_OPTIONS);
  const { setFilter, setSearch, applyState } = tableState;
  const stateFilters = tableState.state.filters;
  const stateSearch = tableState.state.search;
  const kpiParam = textFilter(stateFilters, "kpi");
  const kpiFilter: EquipmentKpiFilter =
    LEGACY_KPI[kpiParam]
    ?? EQUIPMENT_USE_STATUSES.find((s) => s === kpiParam)
    ?? LEGACY_STATUS[textFilter(stateFilters, "status")]
    ?? "all";
  const filters = useMemo<EquipmentFilterState>(() => {
    const text = (name: string) => textFilter(stateFilters, name);
    const range = text("calibrationRange") || (text("kpi") === "calibration_due_soon" ? "due_30" : "");
    return {
      search: stateSearch,
      instrumentType: text("instrumentType"),
      location: text("location"),
      calibrationRange: CALIBRATION_RANGES.find((r) => r === range) ?? "",
      inUse: ["in_use", "none"].find((v) => v === text("inUse")) ?? ""
    };
  }, [stateFilters, stateSearch]);

  const loadControllerRef = useRef<AbortController | null>(null);

  const loadData = async () => {
    loadControllerRef.current?.abort();
    const controller = new AbortController();
    loadControllerRef.current = controller;
    try {
      setLoading(true);
      setLoadFailed(false);
      setInUseFailed(false);
      const [allEquipment, printEquipment, inUseList] = await Promise.all([
        EquipmentInventoryService.getAll(controller.signal),
        EquipmentInventoryService.getForPrint(controller.signal),
        EquipmentInventoryService.getInUse(controller.signal).catch(() => null)
      ]);
      if (controller.signal.aborted) return;
      setScopeRefused(null);
      setItems(allEquipment);
      setPrintList(printEquipment);
      setInUse(inUseList ? new Map(inUseList.map((e) => [e.equipmentId, e])) : null);
      setInUseFailed(!inUseList);
    } catch (err: unknown) {
      if (controller.signal.aborted) return;
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status === 403) {
        setScopeRefused(serverMessage(err) || t("scope.refusedFallback", { ns: "common" }));
        setItems([]);
        setPrintList([]);
        setInUse(null);
        setHistoryFor(null);
      } else {
        setLoadFailed(true);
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
          setHistoryFor(null);
        }
        if (isRegisterOpen && !registerDirty) closeRegisterDialog();
      }
      return;
    }
    setItems(null);
    setInUse(null);
    setHistoryFor(null);
    setScopeRefused(null);
    if (!isRegisterOpen) setEditingItem(null);
    void loadData();
    return () => {
      loadControllerRef.current?.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeReady, scopeLoading, labParam]);

  // Writes the whole filter set at once: two single writes would overwrite each other.
  const writeFilters = (next: Record<string, string | string[]>) => {
    applyState(
      { filters: next, search: stateSearch, sort: tableState.state.sort, pageSize: tableState.state.pageSize },
      tableState.viewId
    );
  };

  const handleReset = () => {
    applyState(
      { filters: {}, search: "", sort: tableState.state.sort, pageSize: tableState.state.pageSize },
      tableState.viewId
    );
  };

  const handleStripSelect = (next: EquipmentKpiFilter) => {
    const nextFilters = { ...stateFilters };
    // An older address or saved view may hold the status under "status".
    delete nextFilters.status;
    if (kpiParam === "calibration_due_soon") nextFilters.calibrationRange = "due_30";
    if (next === "all") delete nextFilters.kpi;
    else nextFilters.kpi = next;
    writeFilters(nextFilters);
  };

  // The filter bar reports one changed field at a time.
  const handleFilterChange = (newFilters: EquipmentFilterState) => {
    if (newFilters.search !== filters.search) {
      setSearch(newFilters.search);
      return;
    }
    const changed = DROPDOWN_FILTERS.find((name) => newFilters[name] !== filters[name]);
    if (!changed) return;
    if (changed === "calibrationRange" && kpiParam === "calibration_due_soon") {
      const nextFilters: typeof stateFilters = { ...stateFilters, calibrationRange: newFilters.calibrationRange };
      delete nextFilters.kpi;
      writeFilters(nextFilters);
      return;
    }
    setFilter(changed, newFilters[changed]);
  };

  const scopeItems = useMemo(() => {
    if (!items) return [];
    if (!labParam) return items;
    return items.filter((item) => sectionCodeById.get(item.sectionId ?? -1) === labParam);
  }, [items, labParam, sectionCodeById]);

  const filteredItems = useMemo(() => {
    return scopeItems.filter((item) => {
      if (kpiFilter !== "all" && item.useStatus !== kpiFilter) return false;

      const q = filters.search.trim().toLowerCase();
      if (q) {
        const fields = [item.instrumentType, item.manufacturerName, item.serialNumber, item.firmwareVersion, item.code, item.location];
        if (!fields.some((value) => (value ?? "").toLowerCase().includes(q))) return false;
      }

      if (filters.instrumentType && item.instrumentType !== filters.instrumentType) return false;
      if (filters.location && item.location !== filters.location) return false;
      if (filters.calibrationRange && !matchesCalibrationRange(item, filters.calibrationRange)) return false;
      // Without the in-use list nothing can be said about what is inside, so the filter is not applied.
      if (filters.inUse && inUse) {
        if ((filters.inUse === "in_use") !== inUse.has(item.id)) return false;
      }
      return true;
    });
  }, [scopeItems, kpiFilter, filters, inUse]);

  // Shown for the whole "all laboratories" scope, so a single remaining row still says whose it is.
  const showLaboratory = !labParam && scopeOptions.length > 1;

  // Phones: the places inside the opened filters where the table's own controls are drawn.
  const [detailsSlot, setDetailsSlot] = useState<HTMLDivElement | null>(null);
  const [actionsSlot, setActionsSlot] = useState<HTMLDivElement | null>(null);
  const [sortSlot, setSortSlot] = useState<HTMLDivElement | null>(null);

  const from = `${location.pathname}${location.search}`;
  const openRecord = (eq: EquipmentItem) => navigate(`/inventory/equipment/${eq.id}`, { state: { from } });

  const openEdit = (eq: EquipmentItem) => {
    setEditingItem(eq);
    setIsRegisterOpen(true);
  };

  const labName = (eq: EquipmentItem) => (eq.sectionId != null ? sectionNameById.get(eq.sectionId) ?? "—" : "—");
  const statusOrder = (status: EquipmentUseStatus) => EQUIPMENT_USE_STATUSES.indexOf(status);

  const columns: RegisterColumn<EquipmentItem>[] = [
    {
      key: "status", label: t("equipment.page.columns.status"), sortable: true, width: "1%", nowrap: true,
      sortValue: (eq) => statusOrder(eq.useStatus),
      render: (eq) => <UseStatusBadge status={eq.useStatus} />
    },
    {
      key: "code", label: t("equipment.page.columns.code"), sortable: true, nowrap: true,
      render: (eq) => (
        <>
          <Link
            id={`equip-code-link-${eq.id}`}
            component={RouterLink}
            to={`/inventory/equipment/${eq.id}`}
            state={{ from }}
            onClick={(e) => e.stopPropagation()}
            sx={{ display: "inline-block", minHeight: 24, fontFamily: monospaceFontFamily, fontWeight: 700 }}
          >
            <Ltr>{eq.code}</Ltr>
          </Link>
          <Box component="span" sx={{ ...secondLine, fontFamily: monospaceFontFamily }}>{eq.serialNumber || "—"}</Box>
        </>
      )
    },
    {
      key: "instrumentType", label: t("equipment.page.columns.instrument"), sortable: true,
      render: (eq) => (
        <>
          <Box component="span" sx={{ display: "block", fontWeight: 600 }}>{eq.instrumentType}</Box>
          <Box component="span" sx={secondLine}>{eq.manufacturerName || "—"}</Box>
        </>
      )
    },
    {
      key: "calibrationDueDate", label: t("equipment.page.columns.calibrationDue"), sortable: true,
      // Server days; instruments without a date sort last.
      sortValue: (eq) => eq.daysToCalibrationDue,
      render: (eq) => <CalibrationDue item={eq} />
    },
    {
      key: "location", label: t("equipment.page.columns.location"), sortable: true,
      render: (eq) => (
        <>
          <Box component="span" sx={{ display: "block" }}>{eq.location}</Box>
          {eq.sectionId == null
            ? <StatusBadge status="OnHold" shape="warning" label={t("equipment.status.unassigned")} />
            : showLaboratory && <Box component="span" sx={secondLine}>{labName(eq)}</Box>}
        </>
      )
    },
    { key: "manufacturerName", label: t("equipment.page.columns.manufacturer"), sortable: true, render: (eq) => eq.manufacturerName || "—" },
    { key: "serialNumber", label: t("equipment.page.columns.serialNumber"), sortable: true, nowrap: true, render: (eq) => <Box component="span" sx={{ fontFamily: monospaceFontFamily }}>{eq.serialNumber || "—"}</Box> },
    { key: "firmwareVersion", label: t("equipment.page.columns.firmware"), sortable: true, render: (eq) => eq.firmwareVersion || "—" },
    { key: "sectionId", label: t("equipment.page.columns.laboratory"), sortable: true, sortValue: (eq) => labName(eq), render: labName }
  ];

  const renderInUse = (eq: EquipmentItem) => {
    if (inUseFailed) {
      return <Box component="span" sx={{ color: theme.custom.status.action.text }}>{t("equipment.inUse.notLoaded")}</Box>;
    }
    const entry = inUse?.get(eq.id);
    if (!entry) return "—";
    return (
      <Box component="span" sx={{ display: "block" }}>
        {inUseParts(entry, t).map((part, index) => (
          <Box component="span" key={entry.kinds[index].kind} sx={{ display: "block", whiteSpace: "nowrap" }}>
            {index === 0 && entry.removalNotRecorded > 0 && (
              <Box component="span" sx={{ fontWeight: 700, color: theme.custom.status.inconclusive.text }}>
                <span aria-hidden="true">! </span>
              </Box>
            )}
            <Link
              component={RouterLink}
              to={`/inventory/equipment/${eq.id}?tab=use`}
              state={{ from }}
              onClick={(e) => e.stopPropagation()}
              aria-label={t(
                index === 0 && entry.removalNotRecorded > 0 ? "equipment.inUse.linkNotRemoved" : "equipment.inUse.link",
                { what: part, code: eq.code, count: entry.removalNotRecorded }
              )}
              sx={{ display: "inline-block", minHeight: 24 }}
            >
              {part}
            </Link>
          </Box>
        ))}
      </Box>
    );
  };

  // Last on the desktop table; on a phone card it is the first labelled line.
  const inUseColumn = { align: "left" as const, label: t("equipment.page.columns.inUse"), render: renderInUse };
  const inUseCell = isPhone ? { leadingCell: inUseColumn } : { trailingCell: inUseColumn };

  const registerButton = (
    <Button
      variant="contained"
      color="primary"
      startIcon={<AddIcon />}
      aria-label={t("equipment.page.registerButton")}
      disabled={!scopeReady || Boolean(scopeRefused)}
      onClick={() => {
        setEditingItem(null);
        setIsRegisterOpen(true);
      }}
      sx={{ whiteSpace: "nowrap" }}
    >
      {t(isPhone ? "equipment.page.registerShort" : "equipment.page.registerButton")}
    </Button>
  );

  const isFiltered = kpiFilter !== "all" || Object.values(filters).some((v) => v !== "");

  // Each tab keeps its own search text: both use ?q=, and neither shows the other's.
  const searches = useRef({ register: "", find: "" });
  const q = searchParams.get("q") ?? "";
  useEffect(() => {
    searches.current[tab] = q;
  }, [tab, q]);
  const selectTab = (next: "register" | "find") => {
    if (next === tab) return;
    setSearchParams((prev) => {
      const copy = new URLSearchParams(prev);
      if (next === "find") copy.set("tab", "find");
      else copy.delete("tab");
      if (searches.current[next]) copy.set("q", searches.current[next]);
      else copy.delete("q");
      return copy;
    });
  };

  if (showScopeNotice) {
    return (
      <LabPage title={t("equipment.page.title")}>
        {scopeError && <LabScopeNotice kind="error" onRetry={retryScope} />}
        {scopeUnavailable && requestedLab && (
          <LabScopeNotice kind="unavailable" requestedCode={requestedLab} options={scopeOptions} onSelect={(code) => selectScope(code, true)} />
        )}
        {scopeEmpty && <LabScopeNotice kind="empty" />}
      </LabPage>
    );
  }

  // A list that could not be read is never counted as zero.
  const strip = !(loadFailed && !items) && (
    <EquipmentStatusStrip items={scopeItems} activeFilter={kpiFilter} onFilterSelect={handleStripSelect} loading={loading || !items} />
  );
  const labSelect = (
    <LabScopeSelect
      value={labParam}
      options={scopeOptions}
      allLabel={t(viewsEverySection ? "scope.allLabs" : "scope.allAssigned", { ns: "common" })}
      onChange={(code) => selectScope(code)}
    />
  );
  const scopeControl = scopeOptions.length > 1 ? labSelect : <LabScopeIndicator laboratoryName={activeScopeName} code={labParam ?? undefined} />;

  return (
    <>
      <Box className="no-print">
        <LabPage
          title={t("equipment.page.title")}
          // Phones keep one row for the title: the star moves into the menu.
          hideStar={isPhone}
          oneRowHeader={isPhone}
          // Find searches all the user's laboratories, so there is no laboratory to choose there.
          titleAside={!isPhone && scopeReady
            ? tab === "find" ? <Typography component="span" variant="body2" color="text.secondary">{t("equipment.find.allLabs")}</Typography> : scopeControl
            : undefined}
          actions={
            isPhone ? (
              <>
                {registerButton}
                <PhoneMenu onPrint={() => window.print()} />
              </>
            ) : (
              <>
                <PrintButton label={t("equipment.page.printLabel")} />
                {registerButton}
              </>
            )
          }
          kpis={
            <>
              <Box sx={{ borderBottom: 1, borderColor: "divider", mb: 1.5 }}>
                <Tabs value={tab} onChange={(_, value: "register" | "find") => selectTab(value)} aria-label={t("equipment.page.title")}>
                  <Tab value="register" id="equip-tab-register" aria-controls="equip-panel" label={t("equipment.page.tabs.register")} sx={{ fontWeight: 700, textTransform: "none", fontSize: 15 }} />
                  <Tab value="find" id="equip-tab-find" aria-controls="equip-panel" label={t("equipment.find.tab")} sx={{ fontWeight: 700, textTransform: "none", fontSize: 15 }} />
                </Tabs>
              </Box>
              {/* On a phone the strip follows the search, inside the table card. */}
              {tab === "register" && !isPhone && strip}
            </>
          }
        >
          <Box role="tabpanel" id="equip-panel" aria-labelledby={`equip-tab-${tab}`} sx={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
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

            {tab === "find" ? (
              <FindItemPanel />
            ) : (
              <>
                {loadFailed && <LoadErrorAlert message={t("equipment.page.loadError")} onRetry={handleRefresh} />}
                {inUseFailed && <LoadErrorAlert message={t("equipment.inUse.loadError")} onRetry={handleRefresh} />}
                {!(loadFailed && !items) && (
                  <Box sx={{ "& .MuiTableCell-root": { px: 1.25 } }}>
                    <RegisterTable
                      columns={columns}
                      rows={filteredItems}
                      getRowId={(eq) => eq.id}
                      tableKey={TABLE_KEY}
                      tableState={tableState}
                      phoneSortContainer={isPhone ? sortSlot : undefined}
                      toolbar={
                        <TableToolbar tableKey={TABLE_KEY} tableState={tableState} showSearch={false} defaultColumns={DEFAULT_COLUMNS} actionsContainer={isPhone ? actionsSlot : undefined}>
                          <EquipmentFilterBar
                            items={scopeItems}
                            filters={filters}
                            onFilterChange={handleFilterChange}
                            onReset={handleReset}
                            extraActive={kpiFilter !== "all"}
                            resultCount={filteredItems.length}
                            onRefresh={handleRefresh}
                            refreshing={loading}
                            inUseUnavailable={!inUse}
                            phone={isPhone ? {
                              lab: scopeControl,
                              strip,
                              detailsSlot,
                              slots: (
                                <>
                                  <Box ref={setDetailsSlot} sx={{ flexBasis: "100%" }} />
                                  <Box ref={setActionsSlot} sx={{ flexBasis: "100%" }} />
                                  <Box ref={setSortSlot} sx={{ flexBasis: "100%", "&:empty": { display: "none" } }} />
                                </>
                              )
                            } : undefined}
                          />
                        </TableToolbar>
                      }
                      loading={loading || !items}
                      pageSize={25}
                      {...inUseCell}
                      onRowClick={openRecord}
                      rowTone={(eq) => (eq.isCalibrationOverdue && eq.useStatus !== "Retired" ? "detected" : eq.calibrationDueSoon ? "inconclusive" : undefined)}
                      rowActions={(eq) => [
                        { label: t("equipment.page.actions.open"), onClick: () => openRecord(eq) },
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
                )}
              </>
            )}
          </Box>
        </LabPage>
      </Box>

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
        recordName={items?.find((e) => e.id === historyFor)?.code}
      />
    </>
  );
}
