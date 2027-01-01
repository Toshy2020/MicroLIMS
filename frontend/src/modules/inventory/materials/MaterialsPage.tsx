import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Navigate, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { Box, Button, Alert, AlertTitle, IconButton, Menu, MenuItem, useMediaQuery, useTheme } from "@mui/material";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import AddIcon from "@mui/icons-material/Add";
import { LabPage, RegisterTable, NumericCell } from "../../../components/lab";
import type { RegisterColumn } from "../../../components/lab";
import { monospaceFontFamily } from "../../../theme/palette";
import { MetaBadge, StatusBadge } from "../../../components/StatusBadge";
import { statusLabel } from "../../../theme/statusTokens";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { PrintableTable } from "../../../components/PrintableTable";
import { AuditHistoryDialog } from "../../../components/AuditHistoryDialog";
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
import { MaterialService } from "./services/MaterialService";
import {
  MaterialFilterState,
  MaterialItem,
  MaterialKpiFilter,
  MATERIAL_USE_STATUSES
} from "./types/materialTypes";
import { MaterialKpiCards } from "./components/MaterialKpiCards";
import { MaterialFilterBar, MATERIAL_TYPE_OPTIONS } from "./components/MaterialFilterBar";
import { MaterialWizard } from "./materialWizard/MaterialWizard";
import { FavouriteMenuItem } from "../../navigation/FavouriteStar";
import { PrintStockDialog, type StockPrint } from "./components/PrintStockDialog";
import { MaterialReleaseDialog } from "./components/MaterialReleaseDialog";
import { PrintLabelsDialog } from "../../../components/labels/PrintLabelsDialog";
import { usePostCreateLabelPrint } from "../../../components/labels/usePostCreateLabelPrint";
import { positiveInt } from "../../retention/pageAddress";
import { awaitsDecision, expiresWithin, LEGACY_KPI, LEGACY_STATUS, matchesKpi } from "./materialStatus";

const MATERIAL_TYPE_LABEL_MAP = new Map<string, string>(
  MATERIAL_TYPE_OPTIONS.map((opt) => [opt.value, opt.label])
);

// An Other lot shows its category; lots received before categories fall back to their stored custom type or type.
function getMaterialTypeDisplay(item: { materialType: string; customType?: string | null; categoryName?: string | null }, label: (value: string) => string | undefined = (value) => MATERIAL_TYPE_LABEL_MAP.get(value)): string {
  if (item.categoryName && item.categoryName.trim()) {
    return item.categoryName.trim();
  }
  if (item.customType && item.customType.trim()) {
    return item.customType.trim();
  }
  return label(item.materialType) ?? item.materialType;
}

const TABLE_KEY = "inventory.materials";
const KPI_FILTERS: readonly MaterialKpiFilter[] = ["ready", "waiting", "low", "expiring_soon", "cannot_use"];
// What fits 1440 px with the menu open. The other columns of the table registry stay available in Columns.
const DEFAULT_COLUMNS = ["status", "materialName", "batchNumber", "quantityRemaining", "expiryDate", "location", "manufacturerName"];
const TABLE_DEFAULTS = { columns: DEFAULT_COLUMNS };
const DROPDOWN_FILTERS = ["materialType", "manufacturer", "location", "status", "expiryRange"] as const;

// The phone's second menu: printing and the favourite star, which have no room beside the title.
function PhoneMenu({ printDisabled, onPrint }: { printDisabled: boolean; onPrint: () => void }) {
  const { t } = useTranslation("inventory");
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const page = usePageFavourite();
  return (
    <>
      <IconButton aria-label={t("materials.page.moreActions")} aria-haspopup="menu" aria-expanded={anchor !== null} onClick={(e) => setAnchor(e.currentTarget)}>
        <MoreVertIcon />
      </IconButton>
      <Menu anchorEl={anchor} open={anchor !== null} onClose={() => setAnchor(null)} keepMounted={false}>
        <MenuItem disabled={printDisabled} onClick={() => { setAnchor(null); onPrint(); }}>
          {t("materials.page.print")}
        </MenuItem>
        {page && <FavouriteMenuItem favourite={page.favourite} name={page.name} />}
      </Menu>
    </>
  );
}

function textFilter(filters: Record<string, string | string[]>, name: string): string {
  const value = filters[name];
  return typeof value === "string" ? value : "";
}

// Links made for the lot window (Recent, Ctrl+K, older bookmarks) carry ?materialId=: they open the lot's page.
export function MaterialsPage() {
  const [searchParams] = useSearchParams();
  const lotId = positiveInt(searchParams.get("materialId"));
  if (lotId !== undefined) {
    const rest = new URLSearchParams(searchParams);
    rest.delete("materialId");
    const query = rest.toString();
    return <Navigate replace to={`/inventory/materials/${lotId}`} state={{ from: `/inventory/materials${query ? `?${query}` : ""}` }} />;
  }
  return <MaterialsRegister />;
}

function MaterialsRegister() {
  const theme = useTheme();
  const navigate = useNavigate();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const location = useLocation();
  const { t } = useTranslation("inventory");
  const typeLabel = (value: string) => (MATERIAL_TYPE_LABEL_MAP.has(value) ? t(`types.${value}`) : undefined);
  const { permissions } = useAuth();
  const canSeeHistory = permissions.includes(PERMISSIONS.AUDIT_VIEW);
  const canRelease = permissions.includes(PERMISSIONS.MATERIALS_RELEASE);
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
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<MaterialItem | null>(null);
  const [wizardDirty, setWizardDirty] = useState(false);
  const [historyFor, setHistoryFor] = useState<number | null>(null);
  const [printOpen, setPrintOpen] = useState(false);
  const [releaseFor, setReleaseFor] = useState<MaterialItem | null>(null);
  const [releaseDirty, setReleaseDirty] = useState(false);

  const closeAddDialog = useCallback(() => {
    setIsAddOpen(false);
    setEditingItem(null);
    setWizardDirty(false);
  }, []);

  const closeReleaseDialog = useCallback(() => {
    setReleaseFor(null);
    setReleaseDirty(false);
  }, []);

  const closeAllDialogs = useCallback(() => {
    closeAddDialog();
    closeReleaseDialog();
    setHistoryFor(null);
    setPrintOpen(false);
  }, [closeAddDialog, closeReleaseDialog]);

  const anyDialogOpen = isAddOpen || releaseFor != null || printOpen;
  const anyDialogDirty = (isAddOpen && wizardDirty) || (releaseFor != null && releaseDirty);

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
  const sectionNameById = useMemo(
    () => new Map(sections.map((s) => [s.sectionId, s.sectionName])),
    [sections]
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

  // The laboratories whose material types the Type filter offers: the chosen one, or all of the user's.
  const typeSectionIds = useMemo(() => {
    const codes = labParam ? [labParam] : availableCodes;
    return sections.filter((s) => codes.includes(s.sectionCode)).map((s) => s.sectionId);
  }, [labParam, availableCodes, sections]);

  const [items, setItems] = useState<MaterialItem[] | null>(null);
  // The printed table: the list without held lots as loaded, or the one chosen in the print window.
  const [print, setPrint] = useState<StockPrint | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  // True from the moment the user's print list is read until it is printed: a page load that ends
  // in between must not put its own list on paper instead.
  const printPending = useRef(false);
  const [scopeRefused, setScopeRefused] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);

  // The printed list is the chosen laboratory's.
  const printList = useMemo(() => {
    if (!print) return [];
    if (!labParam) return print.rows;
    return print.rows.filter((row) => sectionCodeById.get(row.sectionId) === labParam);
  }, [print, labParam, sectionCodeById]);

  const printableTableTitle = useMemo(() => {
    let effectiveCode: string | undefined;
    let singleSectionId: number | undefined;

    if (labParam) {
      effectiveCode = labParam;
    } else if (printList.length > 0) {
      const firstSectionId = printList[0].sectionId;
      if (printList.every((row) => row.sectionId === firstSectionId)) {
        singleSectionId = firstSectionId;
        effectiveCode = sectionCodeById.get(firstSectionId);
      }
    }

    if (effectiveCode === "MICRO") {
      return "Materials in Stock: Microbiology Lab";
    }
    if (effectiveCode === "FP") {
      return "Materials in Stock: Physicochemical Lab";
    }
    if (effectiveCode) {
      const sec = sections.find((s) => s.sectionCode === effectiveCode);
      if (sec?.sectionName) {
        return `Materials in Stock: ${sec.sectionName}`;
      }
    }
    if (singleSectionId != null) {
      const sec = sections.find((s) => s.sectionId === singleSectionId);
      if (sec?.sectionName) {
        return `Materials in Stock: ${sec.sectionName}`;
      }
    }

    return "Materials in Stock: All Laboratories";
  }, [labParam, printList, sections, sectionCodeById]);

  // Filters & KPI state
  // The search, dropdowns, KPI shortcut, sort and page live in the address and in saved views.
  const tableState = useTableState(TABLE_KEY, TABLE_DEFAULTS);
  const { setFilter, setSearch, applyState } = tableState;
  const stateFilters = tableState.state.filters;
  const stateSearch = tableState.state.search;
  const kpiParam = textFilter(stateFilters, "kpi");
  const kpiFilter: MaterialKpiFilter = LEGACY_KPI[kpiParam] ?? KPI_FILTERS.find((k) => k === kpiParam) ?? "all";
  const filters = useMemo<MaterialFilterState>(() => {
    const text = (name: string) => textFilter(stateFilters, name);
    return {
      search: stateSearch,
      materialType: text("materialType"),
      manufacturer: text("manufacturer"),
      location: text("location"),
      status: LEGACY_STATUS[text("status")] ?? MATERIAL_USE_STATUSES.find((s) => s === text("status")) ?? "",
      expiryRange: ["expiring_30", "expiring_60", "expired", "valid"].find((r) => r === text("expiryRange")) ?? ""
    };
  }, [stateFilters, stateSearch]);

  const postCreatePrint = usePostCreateLabelPrint();

  const loadControllerRef = useRef<AbortController | null>(null);

  const loadData = async () => {
    loadControllerRef.current?.abort();
    const controller = new AbortController();
    loadControllerRef.current = controller;
    try {
      setLoading(true);
      setLoadFailed(false);
      const [allMaterials, printMaterials] = await Promise.all([
        MaterialService.getAll(),
        // The printed list failing never takes the list off the screen; the print window reads it again.
        MaterialService.getForPrint().catch(() => null)
      ]);
      if (controller.signal.aborted) return;
      setScopeRefused(null);
      setItems(allMaterials);
      if (!printPending.current) setPrint(printMaterials ? { rows: printMaterials, includeHeld: false } : null);
    } catch (err: unknown) {
      if (controller.signal.aborted) return;
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status === 403) {
        setScopeRefused(serverMessage(err) || t("scope.refusedFallback", { ns: "common" }));
        setItems([]);
        setPrint(null);
        setReleaseFor(null);
        setHistoryFor(null);
        setPrintOpen(false);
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
          setPrint(null);
        }
        if (isAddOpen && !wizardDirty) closeAddDialog();
        setPrintOpen(false);
        if (releaseFor != null && !releaseDirty) closeReleaseDialog();
        if (!anyDialogDirty) setHistoryFor(null);
      }
      return;
    }
    setItems(null);
    setPrint(null);
    printPending.current = false;
    setPrintOpen(false);
    setReleaseFor(null);
    setReleaseDirty(false);
    setHistoryFor(null);
    setScopeRefused(null);
    if (!isAddOpen) setEditingItem(null);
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

  const handleKpiSelect = (newKpi: MaterialKpiFilter) => {
    setFilter("kpi", newKpi === "all" ? null : newKpi);
  };

  // The filter bar reports one changed field at a time.
  const handleFilterChange = (newFilters: MaterialFilterState) => {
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
    return items.filter((item) => sectionCodeById.get(item.sectionId) === labParam);
  }, [items, labParam, sectionCodeById]);

  const printableHasMultipleLabs = useMemo(
    () => new Set(printList.map((m) => m.sectionId)).size > 1,
    [printList]
  );

  // Filtered dataset combining KPI shortcuts + form filters
  const filteredItems = useMemo(() => {
    return scopeItems.filter((item) => {
      // 1. KPI Shortcut Filter
      if (!matchesKpi(item, kpiFilter)) return false;

      // 2. Search Text Query
      const q = filters.search.trim().toLowerCase();
      if (q) {
        const matchesName = item.materialName.toLowerCase().includes(q);
        const matchesLot = item.batchNumber.toLowerCase().includes(q) || (item.stockId ?? "").toLowerCase().includes(q);
        const matchesCode = (item.code ?? "").toLowerCase().includes(q);
        const matchesMfg = (item.manufacturerName ?? "").toLowerCase().includes(q);
        const matchesLoc = (item.location ?? "").toLowerCase().includes(q);
        const matchesOrganism = (item.organism?.scientificName ?? "").toLowerCase().includes(q);
        const matchesAtcc = (item.atccNumber ?? "").toLowerCase().includes(q);
        if (!matchesName && !matchesLot && !matchesCode && !matchesMfg && !matchesLoc && !matchesOrganism && !matchesAtcc) {
          return false;
        }
      }

      // 3. Dropdown: Material Type
      if (filters.materialType) {
        if (filters.materialType.startsWith("custom:")) {
          const customName = filters.materialType.slice("custom:".length);
          if (item.customType !== customName) {
            return false;
          }
        } else if (filters.materialType.startsWith("category:")) {
          if (item.materialCategoryId !== Number(filters.materialType.slice("category:".length))) {
            return false;
          }
        } else if (item.materialType !== filters.materialType) {
          return false;
        }
      }

      // 4. Dropdown: Manufacturer
      if (filters.manufacturer && item.manufacturerName !== filters.manufacturer) {
        return false;
      }

      // 5. Dropdown: Location
      if (filters.location && item.location !== filters.location) {
        return false;
      }

      // 6. Dropdown: Status
      if (filters.status && item.useStatus !== filters.status) return false;

      // 7. Dropdown: Expiry Range
      if (filters.expiryRange === "expiring_30" && !expiresWithin(item, 30)) return false;
      if (filters.expiryRange === "expiring_60" && !expiresWithin(item, 60)) return false;
      if (filters.expiryRange === "expired" && item.status !== "Expired") return false;
      if (filters.expiryRange === "valid" && item.status === "Expired") return false;

      return true;
    });
  }, [scopeItems, kpiFilter, filters]);

  // Shown for the whole "all laboratories" scope, not only while the filtered rows
  // happen to mix: a single remaining row must still say whose stock it is.
  const showLaboratoryColumn = !labParam && scopeOptions.length > 1;

  // Phones: the places inside the opened filters where the table's own controls are drawn.
  const [detailsSlot, setDetailsSlot] = useState<HTMLDivElement | null>(null);
  const [actionsSlot, setActionsSlot] = useState<HTMLDivElement | null>(null);
  const [sortSlot, setSortSlot] = useState<HTMLDivElement | null>(null);

  const openLot = (m: MaterialItem) =>
    navigate(`/inventory/materials/${m.id}`, { state: { from: `${location.pathname}${location.search}` } });

  const openEdit = (m: MaterialItem) => {
    setEditingItem(m);
    setIsAddOpen(true);
  };

  const secondLine = { display: "block", fontSize: 12, color: "text.secondary", fontWeight: 400 } as const;

  const columns: RegisterColumn<MaterialItem>[] = [
    {
      key: "status", label: t("materials.columns.status"), sortable: true, width: "1%", nowrap: true,
      sortValue: (m) => (m.useStatus ? statusLabel(m.useStatus) : ""),
      render: (m) => (m.useStatus ? <StatusBadge status={m.useStatus} /> : "—")
    },
    {
      key: "materialName", label: t("materials.columns.material"), sortable: true, width: "35%",
      // Name, then category or type with the organism / ATCC number.
      render: (m) => {
        // Canonical ATCC: organism.atccNumber first, material.atccNumber as fallback
        const canonicalAtcc = m.organism?.atccNumber ?? m.atccNumber;
        const organism = m.organism?.scientificName;
        return (
          <Box sx={{ minWidth: { sm: 200 } }}>
            <Box component="span" sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap", fontWeight: 600 }}>
              <span>{m.materialName}</span>
              {m.materialType === "DehydratedMedia" && m.mediaProductId == null && (
                <StatusBadge status="OnHold" shape="warning" label={t("materials.page.notLinked")} />
              )}
              {(m.materialType === "ReferenceStandard" || m.materialType === "PrimaryStandard") && m.purity != null && (
                <MetaBadge label={t("materials.page.purity", { value: m.purity })} />
              )}
            </Box>
            <Box component="span" sx={secondLine}>
              {getMaterialTypeDisplay(m, typeLabel)}
              {organism && <> · <i>{organism}</i></>}
              {canonicalAtcc && ` · ATCC ${canonicalAtcc}`}
            </Box>
          </Box>
        );
      }
    },
    {
      key: "batchNumber", label: t("materials.columns.lot"), sortable: true, width: "1%",
      render: (m) => (
        <>
          <Box id={`lot-${m.id}`} component="span" sx={{ fontFamily: monospaceFontFamily, fontWeight: 700, whiteSpace: "nowrap" }}>{m.batchNumber}</Box>
          <Box component="span" sx={{ ...secondLine, fontFamily: monospaceFontFamily, whiteSpace: "nowrap" }}>{m.stockId ?? "—"}</Box>
        </>
      )
    },
    {
      key: "quantityRemaining", label: t("materials.columns.remaining"), numeric: true, sortable: true,
      render: (m) => (
        <>
          <Box component="span" sx={{ display: "block", whiteSpace: "nowrap" }}>
            <Box component="span" sx={{ fontWeight: 700 }}><NumericCell value={m.quantityRemaining} /></Box>{" "}
            {t("materials.page.ofReceived", { value: `${m.quantityReceived} ${m.unit}` })}
          </Box>
          {m.minimumStockLevel != null && (
            <Box component="span" sx={{ ...secondLine, whiteSpace: "nowrap" }}>{t("materials.page.minimum", { value: `${m.minimumStockLevel} ${m.unit}` })}</Box>
          )}
        </>
      )
    },
    {
      key: "expiryDate", label: t("materials.columns.expiry"), sortable: true,
      render: (m) => (
        <>
          <Box component="span" sx={{ whiteSpace: "nowrap" }}>{m.expiryDate ? formatLabCalendarDate(m.expiryDate) : "—"}</Box>
          {m.expiresSoon && (
            <Box component="span" sx={{ ...secondLine, color: theme.custom.status.action.text, fontWeight: 600 }}>
              {t("materials.page.expiresSoon")}
            </Box>
          )}
        </>
      )
    },
    {
      key: "location", label: t("materials.columns.location"), sortable: true,
      render: (m) => (
        <>
          <Box component="span">{m.location}</Box>
          {m.storageCondition && <Box component="span" sx={secondLine}>{m.storageCondition}</Box>}
        </>
      )
    },
    {
      key: "manufacturerName", label: t("materials.columns.manufacturer"), sortable: true,
      render: (m) => (
        <>
          <Box component="span">{m.manufacturerName || "—"}</Box>
          {m.code && <Box component="span" sx={{ ...secondLine, fontFamily: monospaceFontFamily }}>{m.code}</Box>}
        </>
      )
    },
    { key: "materialType", label: t("materials.columns.type"), sortable: true, sortValue: (m) => getMaterialTypeDisplay(m, typeLabel), render: (m) => getMaterialTypeDisplay(m, typeLabel) },
    {
      key: "stockId", label: t("materials.columns.stockId"), sortable: true, nowrap: true,
      sortValue: (m) => m.stockId ?? "",
      render: (m) => <Box component="span" sx={{ fontFamily: monospaceFontFamily, fontWeight: 700, whiteSpace: "nowrap" }}>{m.stockId ?? "—"}</Box>
    },
    { key: "receivingDate", label: t("materials.columns.received"), sortable: true, render: (m) => <Box component="span" sx={{ whiteSpace: "nowrap" }}>{formatLabCalendarDate(m.receivingDate)}</Box> },
    { key: "code", label: t("materials.columns.code"), sortable: true, nowrap: true, render: (m) => <Box component="span" sx={{ fontFamily: monospaceFontFamily }}>{m.code ?? "—"}</Box> },
    { key: "storageCondition", label: t("materials.columns.storageCondition"), sortable: true, render: (m) => m.storageCondition || "—" },
    { key: "quantityReceived", label: t("materials.columns.qtyReceived"), numeric: true, sortable: true, render: (m) => <NumericCell value={m.quantityReceived} unit={m.unit} /> },
    { key: "minimumStockLevel", label: t("materials.columns.minStock"), numeric: true, sortable: true, render: (m) => <NumericCell value={m.minimumStockLevel} unit={m.unit} /> }
  ];

  // Last on the desktop table; on a phone card it is a labelled line, not a bare name beside the status.
  const laboratoryColumn = {
    align: "left" as const,
    label: t("equipment.page.columns.laboratory"),
    render: (m: MaterialItem) => sectionNameById.get(m.sectionId) ?? "—"
  };
  const laboratoryCell = !showLaboratoryColumn ? {} : isPhone ? { leadingCell: laboratoryColumn } : { trailingCell: laboratoryColumn };

  const printDisabled = !scopeReady || Boolean(scopeRefused);
  // A list that could not be read is never counted as zero.
  const strip = !(loadFailed && !items) && (
    <MaterialKpiCards items={scopeItems} activeFilter={kpiFilter} onFilterSelect={handleKpiSelect} loading={loading || !items} />
  );
  const labSelect = (
    <LabScopeSelect
      value={labParam}
      options={scopeOptions}
      allLabel={t(viewsEverySection ? "scope.allLabs" : "scope.allAssigned", { ns: "common" })}
      onChange={(code) => selectScope(code)}
    />
  );

  const addButton = (
    <Button
      variant="contained"
      color="primary"
      startIcon={<AddIcon />}
      aria-label={t("materials.page.add")}
      disabled={!scopeReady || Boolean(scopeRefused)}
      onClick={() => {
        setEditingItem(null);
        setIsAddOpen(true);
      }}
      sx={{ whiteSpace: "nowrap" }}
    >
      {t(isPhone ? "materials.page.addShort" : "materials.page.add")}
    </Button>
  );

  const isFiltered = kpiFilter !== "all" || Object.values(filters).some((v) => v !== "");

  if (showScopeNotice) {
    return (
      <LabPage title={t("materials.page.title")}>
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
          title={t("materials.page.title")}
          // Phones keep one row for the title: the star moves into the menu.
          hideStar={isPhone}
          oneRowHeader={isPhone}
          titleAside={!isPhone && scopeReady ? (
            scopeOptions.length > 1 ? labSelect : <LabScopeIndicator laboratoryName={activeScopeName} code={labParam ?? undefined} />
          ) : undefined}
          actions={
            isPhone ? (
              <>
                {addButton}
                <PhoneMenu printDisabled={printDisabled} onPrint={() => setPrintOpen(true)} />
              </>
            ) : (
              <>
                <Button variant="outlined" disabled={printDisabled} onClick={() => setPrintOpen(true)}>
                  {t("materials.page.print")}
                </Button>
                {addButton}
              </>
            )
          }
          // On a phone the strip follows the search, inside the table card.
          kpis={isPhone ? undefined : strip}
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
          {loadFailed && <LoadErrorAlert message={t("materials.page.loadError")} onRetry={handleRefresh} />}
          {message && (
            <Alert severity={message.ok ? "success" : "error"} onClose={() => setMessage(null)}>
              {message.text}
            </Alert>
          )}

          {/* Narrower cell padding so the columns fit beside the menu at 1440 px. */}
          {!(loadFailed && !items) && <Box sx={{ "& .MuiTableCell-root": { px: 1.25 } }}><RegisterTable
            columns={columns}
            rows={filteredItems}
            getRowId={(m) => m.id}
            tableKey={TABLE_KEY}
            tableState={tableState}
            phoneSortContainer={isPhone ? sortSlot : undefined}
            toolbar={
              <TableToolbar tableKey={TABLE_KEY} tableState={tableState} showSearch={false} defaultColumns={DEFAULT_COLUMNS} actionsContainer={isPhone ? actionsSlot : undefined}>
                <MaterialFilterBar
                  items={scopeItems}
                  filters={filters}
                  onFilterChange={handleFilterChange}
                  onReset={handleReset}
                  extraActive={kpiFilter !== "all"}
                  resultCount={filteredItems.length}
                  onRefresh={handleRefresh}
                  refreshing={loading}
                  sectionIds={typeSectionIds}
                  phone={isPhone ? {
                    lab: scopeOptions.length > 1 ? labSelect : <LabScopeIndicator laboratoryName={activeScopeName} code={labParam ?? undefined} />,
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
            {...laboratoryCell}
            onRowClick={openLot}
            rowTone={(m) => (m.useStatus === "Expired" || m.useStatus === "Rejected" ? "detected" : m.useStatus === "Low" ? "inconclusive" : undefined)}
            rowActions={(m) => [
              { label: t("materials.actions.lotDetails"), onClick: () => openLot(m) },
              { label: t("materials.actions.edit"), onClick: () => openEdit(m) },
              ...(canRelease && awaitsDecision(m) ? [{ label: t("materials.actions.release"), onClick: () => setReleaseFor(m) }] : []),
              ...(canSeeHistory ? [{ label: t("materials.actions.audit"), onClick: () => setHistoryFor(m.id) }] : [])
            ]}
            empty={
              isFiltered
                ? { title: t("materials.empty.filteredTitle"), description: t("materials.empty.filteredDescription") }
                : { title: t("materials.empty.title"), description: t("materials.empty.description"), action: addButton }
            }
          /></Box>}
        </LabPage>
      </Box>

      {/* Add / Edit Modal Dialog */}
      <MaterialWizard
        open={isAddOpen}
        onClose={closeAddDialog}
        onSuccess={(msg, created) => {
          setMessage({ text: msg, ok: true });
          loadData();
          if (created?.stockId) {
            postCreatePrint.offerPrint([
              {
                entityType: "MaterialStockLot",
                entityId: created.id,
                code: created.stockId,
                displayName: created.materialName || created.stockId
              }
            ]);
          }
        }}
        editingItem={editingItem}
        onDirtyChange={setWizardDirty}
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

      <PrintLabelsDialog
        open={postCreatePrint.dialogOpen}
        targets={postCreatePrint.targets}
        onClose={postCreatePrint.closeDialog}
      />

      <PrintStockDialog
        open={printOpen}
        laboratoryName={activeScopeName}
        onClose={() => setPrintOpen(false)}
        onReady={(chosen) => {
          printPending.current = true;
          setPrint(chosen);
        }}
        onPrint={() => {
          window.print();
          printPending.current = false;
        }}
      />

      {/* Release gate (approve / reject) */}
      <MaterialReleaseDialog
        open={releaseFor != null}
        material={releaseFor}
        onClose={closeReleaseDialog}
        onDirtyChange={setReleaseDirty}
        onReread={handleRefresh}
        onSuccess={(msg) => {
          setMessage({ text: msg, ok: true });
          loadData();
        }}
      />

      {/* Controlled Printable Document Table */}
      {print && <PrintableTable
        title={printableTableTitle}
        subtitle={
          print.includeHeld
            ? "Lots waiting for release, rejected or without certificate are included and marked in the Status column. Expired and used up lots are never listed."
            : "Lots waiting for release, rejected or without certificate are left out. Expired and used up lots are never listed."
        }
        rows={printList}
        getRowId={(m) => m.id}
        columns={[
          ...(print.includeHeld
            ? [{ label: "Status", render: (m: MaterialItem) => (m.useStatus ? statusLabel(m.useStatus) : "—") }]
            : []),
          { label: "Type", render: (m) => getMaterialTypeDisplay(m) },
          { label: "Name", render: (m) => m.materialName },
          { label: "Manufacturer", render: (m) => m.manufacturerName },
          { label: "Stock ID", render: (m) => m.stockId ?? "—" },
          { label: "Batch/Lot", render: (m) => m.batchNumber },
          { label: "Received", render: (m) => formatLabCalendarDate(m.receivingDate, { english: true }) },
          { label: "Expiry", render: (m) => (m.expiryDate ? formatLabCalendarDate(m.expiryDate, { english: true }) : "—") },
          { label: "Code", render: (m) => m.code ?? "—" },
          { label: "Location", render: (m) => m.location },
          ...(printableHasMultipleLabs
            ? [{ label: "Laboratory", render: (m: MaterialItem) => sectionNameById.get(m.sectionId) ?? "—" }]
            : []),
          { label: "Storage Condition", render: (m) => m.storageCondition || "—" },
          { label: "Qty Remaining", render: (m) => `${m.quantityRemaining} ${m.unit}` }
        ]}
      />}

      {/* Audit History Modal */}
      <AuditHistoryDialog
        open={historyFor != null}
        onClose={() => setHistoryFor(null)}
        entityName="Material"
        entityId={historyFor}
        recordName={items?.find((m) => m.id === historyFor)?.stockId}
      />
    </>
  );
}
