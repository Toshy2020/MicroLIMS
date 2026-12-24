import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Box, Button, Alert, AlertTitle, Typography, useTheme } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import { LabPage, RegisterTable, NumericCell } from "../../../components/lab";
import type { RegisterColumn } from "../../../components/lab";
import { monospaceFontFamily } from "../../../theme/palette";
import { StatusBadge } from "../../../components/StatusBadge";
import { PrintButton } from "../../../components/PrintButton";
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
import { ConfirmationDialog } from "../../../components/ConfirmationDialog";
import { serverMessage } from "../../../utils/errorMessage";
import { useTranslation } from "../../../i18n";
import { MaterialService } from "./services/MaterialService";
import {
  MaterialFilterState,
  MaterialItem,
  MaterialKpiFilter
} from "./types/materialTypes";
import {
  MaterialKpiCards,
  isMaterialExpiringSoon,
  isMaterialInStock,
  isMaterialLowStock,
  isMaterialOutOfStock
} from "./components/MaterialKpiCards";
import { MaterialFilterBar, MATERIAL_TYPE_OPTIONS } from "./components/MaterialFilterBar";
import { MaterialWizard } from "./materialWizard/MaterialWizard";
import { MaterialLotDetailsDialog } from "./components/MaterialLotDetailsDialog";
import { MaterialReleaseDialog } from "./components/MaterialReleaseDialog";
import { PrintLabelsDialog } from "../../../components/labels/PrintLabelsDialog";
import { usePostCreateLabelPrint } from "../../../components/labels/usePostCreateLabelPrint";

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
const KPI_FILTERS: readonly MaterialKpiFilter[] = ["in_stock", "low_stock", "out_of_stock", "expiring_soon"];
const DROPDOWN_FILTERS = ["materialType", "manufacturer", "location", "status", "expiryRange"] as const;

function textFilter(filters: Record<string, string | string[]>, name: string): string {
  const value = filters[name];
  return typeof value === "string" ? value : "";
}

export function MaterialsPage() {
  const theme = useTheme();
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
  const [lotDetailsFor, setLotDetailsFor] = useState<MaterialItem | null>(null);
  const [lotDetailsDirty, setLotDetailsDirty] = useState(false);
  const [releaseFor, setReleaseFor] = useState<MaterialItem | null>(null);
  const [releaseDirty, setReleaseDirty] = useState(false);

  const closeAddDialog = useCallback(() => {
    setIsAddOpen(false);
    setEditingItem(null);
    setWizardDirty(false);
  }, []);

  const closeLotDetailsDialog = useCallback(() => {
    setLotDetailsFor(null);
    setLotDetailsDirty(false);
  }, []);

  const closeReleaseDialog = useCallback(() => {
    setReleaseFor(null);
    setReleaseDirty(false);
  }, []);

  const closeAllDialogs = useCallback(() => {
    closeAddDialog();
    closeLotDetailsDialog();
    closeReleaseDialog();
    setHistoryFor(null);
  }, [closeAddDialog, closeLotDetailsDialog, closeReleaseDialog]);

  const anyDialogOpen = isAddOpen || lotDetailsFor != null || releaseFor != null;
  const anyDialogDirty =
    (isAddOpen && wizardDirty) ||
    (lotDetailsFor != null && lotDetailsDirty) ||
    (releaseFor != null && releaseDirty);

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
  const [printList, setPrintList] = useState<MaterialItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [scopeRefused, setScopeRefused] = useState<string | null>(null);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);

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
  const tableState = useTableState(TABLE_KEY);
  const { setFilter, setSearch, applyState } = tableState;
  const stateFilters = tableState.state.filters;
  const stateSearch = tableState.state.search;
  const kpiParam = textFilter(stateFilters, "kpi");
  const kpiFilter: MaterialKpiFilter = KPI_FILTERS.find((k) => k === kpiParam) ?? "all";
  const filters = useMemo<MaterialFilterState>(() => {
    const text = (name: string) => textFilter(stateFilters, name);
    return {
      search: stateSearch,
      materialType: text("materialType"),
      manufacturer: text("manufacturer"),
      location: text("location"),
      status: text("status"),
      expiryRange: text("expiryRange")
    };
  }, [stateFilters, stateSearch]);

  // ?materialId= (from Recent / Ctrl+K) opens that lot's details once the list is loaded.
  const deepLinkedMaterial = useRef(false);
  const materialIdParam = searchParams.get("materialId");
  useEffect(() => {
    if (deepLinkedMaterial.current || !items || !materialIdParam) return;
    deepLinkedMaterial.current = true;
    const found = items.find((m) => m.id === Number(materialIdParam));
    if (found) setLotDetailsFor(found);
  }, [items, materialIdParam]);
  const postCreatePrint = usePostCreateLabelPrint();

  const loadControllerRef = useRef<AbortController | null>(null);

  const loadData = async () => {
    loadControllerRef.current?.abort();
    const controller = new AbortController();
    loadControllerRef.current = controller;
    try {
      setLoading(true);
      const [allMaterials, printMaterials] = await Promise.all([
        MaterialService.getAll(),
        MaterialService.getForPrint()
      ]);
      if (controller.signal.aborted) return;
      setScopeRefused(null);
      setItems(allMaterials);
      setPrintList(printMaterials);
    } catch (err: unknown) {
      if (controller.signal.aborted) return;
      const status = (err as { response?: { status?: number } })?.response?.status;
      if (status === 403) {
        setScopeRefused(serverMessage(err) || t("scope.refusedFallback", { ns: "common" }));
        setItems([]);
        setPrintList([]);
        setLotDetailsFor(null);
        setReleaseFor(null);
        setHistoryFor(null);
      } else {
        setMessage({ text: t("materials.page.loadError"), ok: false });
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
        if (isAddOpen && !wizardDirty) closeAddDialog();
        if (lotDetailsFor != null && !lotDetailsDirty) closeLotDetailsDialog();
        if (releaseFor != null && !releaseDirty) closeReleaseDialog();
        if (!anyDialogDirty) setHistoryFor(null);
      }
      return;
    }
    setItems(null);
    setLotDetailsFor(null);
    setLotDetailsDirty(false);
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
      if (kpiFilter === "in_stock" && !isMaterialInStock(item)) return false;
      if (kpiFilter === "low_stock" && !isMaterialLowStock(item)) return false;
      if (kpiFilter === "out_of_stock" && !isMaterialOutOfStock(item)) return false;
      if (kpiFilter === "expiring_soon" && !isMaterialExpiringSoon(item.expiryDate, 30)) return false;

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
      if (filters.status) {
        if (filters.status === "InStock" && (!isMaterialInStock(item) || isMaterialLowStock(item))) return false;
        if (filters.status === "LowStock" && !isMaterialLowStock(item)) return false;
        if (filters.status === "Depleted" && item.status !== "Depleted") return false;
        if (filters.status === "Expired" && item.status !== "Expired") return false;
      }

      // 7. Dropdown: Expiry Range
      if (filters.expiryRange) {
        if (filters.expiryRange === "expiring_30" && !isMaterialExpiringSoon(item.expiryDate, 30)) return false;
        if (filters.expiryRange === "expiring_60" && !isMaterialExpiringSoon(item.expiryDate, 60)) return false;
        if (filters.expiryRange === "expired" && item.status !== "Expired") return false;
        if (filters.expiryRange === "valid" && item.status === "Expired") return false;
      }

      return true;
    });
  }, [scopeItems, kpiFilter, filters]);

  // Shown for the whole "all laboratories" scope, not only while the filtered rows
  // happen to mix: a single remaining row must still say whose stock it is.
  const showLaboratoryColumn = !labParam && scopeOptions.length > 1;

  const openEdit = (m: MaterialItem) => {
    setEditingItem(m);
    setIsAddOpen(true);
  };

  const columns: RegisterColumn<MaterialItem>[] = [
    { key: "materialType", label: t("materials.columns.type"), sortable: true, sortValue: (m) => getMaterialTypeDisplay(m, typeLabel), render: (m) => <Box component="span" sx={{ whiteSpace: "nowrap" }}>{getMaterialTypeDisplay(m, typeLabel)}</Box> },
    {
      key: "materialName", label: t("materials.columns.materialName"), sortable: true,
      // Material Name + optional organism/ATCC secondary line
      render: (m) => {
        // Canonical ATCC: organism.atccNumber first, material.atccNumber as fallback
        const canonicalAtcc = m.organism?.atccNumber ?? m.atccNumber;
        const organism = m.organism?.scientificName;
        return (
          <>
            <Box sx={{ display: "flex", alignItems: "center", gap: 1, flexWrap: "wrap", fontWeight: 600 }}>
              <span>{m.materialName}</span>
              {m.materialType === "DehydratedMedia" && m.mediaProductId == null && (
                <StatusBadge status="OnHold" shape="warning" label={t("materials.page.notLinked")} />
              )}
              {(m.materialType === "ReferenceStandard" || m.materialType === "PrimaryStandard") && m.purity != null && (
                <StatusBadge status="Assigned" label={t("materials.page.purity", { value: m.purity })} icon={null} />
              )}
            </Box>
            {(organism || canonicalAtcc) && (
              <Typography
                component="div"
                sx={{ fontSize: 12, color: "text.secondary", fontWeight: 400, fontStyle: organism ? "italic" : "normal", mt: 0.25 }}
              >
                {organism && canonicalAtcc ? `${organism} · ATCC ${canonicalAtcc}` : organism ? organism : `ATCC ${canonicalAtcc}`}
              </Typography>
            )}
          </>
        );
      }
    },
    { key: "manufacturerName", label: t("materials.columns.manufacturer"), sortable: true, render: (m) => m.manufacturerName || "—" },
    {
      key: "stockId", label: t("materials.columns.stockId"), sortable: true, nowrap: true,
      sortValue: (m) => m.stockId ?? "",
      render: (m) => <Box component="span" sx={{ fontFamily: monospaceFontFamily, fontWeight: 700 }}>{m.stockId ?? "—"}</Box>
    },
    {
      key: "batchNumber", label: t("materials.columns.batchLot"), sortable: true, nowrap: true,
      render: (m) => <Box id={`lot-${m.id}`} component="span" sx={{ fontFamily: monospaceFontFamily, fontWeight: 700 }}>{m.batchNumber}</Box>
    },
    { key: "receivingDate", label: t("materials.columns.received"), sortable: true, render: (m) => <Box component="span" sx={{ whiteSpace: "nowrap" }}>{formatLabCalendarDate(m.receivingDate)}</Box> },
    {
      key: "expiryDate", label: t("materials.columns.expiry"), sortable: true,
      render: (m) => (
        <Box
          component="span"
          sx={{
            whiteSpace: "nowrap",
            color: isMaterialExpiringSoon(m.expiryDate) ? theme.custom.status.detected.text : "inherit",
            fontWeight: isMaterialExpiringSoon(m.expiryDate) ? 600 : "normal"
          }}
        >
          {m.expiryDate ? formatLabCalendarDate(m.expiryDate) : "—"}
        </Box>
      )
    },
    { key: "code", label: t("materials.columns.code"), sortable: true, nowrap: true, render: (m) => <Box component="span" sx={{ fontFamily: monospaceFontFamily }}>{m.code ?? "—"}</Box> },
    { key: "location", label: t("materials.columns.location"), sortable: true, render: (m) => m.location },
    { key: "storageCondition", label: t("materials.columns.storageCondition"), sortable: true, render: (m) => m.storageCondition || "—" },
    { key: "quantityReceived", label: t("materials.columns.qtyReceived"), numeric: true, sortable: true, render: (m) => <NumericCell value={m.quantityReceived} unit={m.unit} /> },
    {
      key: "quantityRemaining", label: t("materials.columns.qtyRemaining"), numeric: true, sortable: true,
      render: (m) => (
        <Box
          component="span"
          sx={{
            fontWeight: 700,
            color: m.quantityRemaining <= 0
              ? theme.custom.status.detected.text
              : isMaterialLowStock(m)
              ? theme.custom.status.action.text
              : theme.custom.status.notDetected.text
          }}
        >
          <NumericCell value={m.quantityRemaining} unit={m.unit} />
        </Box>
      )
    },
    { key: "minimumStockLevel", label: t("materials.columns.minStock"), numeric: true, sortable: true, render: (m) => <NumericCell value={m.minimumStockLevel} unit={m.unit} /> },
    {
      key: "status", label: t("materials.columns.status"), sortable: true,
      render: (m) => (
        <Box sx={{ display: "flex", alignItems: "center", gap: 0.5, flexWrap: "wrap" }}>
          {isMaterialLowStock(m) ? <StatusBadge status="LowStock" label={t("status.LowStock")} /> : <StatusBadge status={m.status} />}
          {m.approvalStatus === "PendingReview" && <StatusBadge status="PendingReview" label={t("materials.page.awaitingRelease")} />}
          {m.approvalStatus === "Rejected" && <StatusBadge status="Rejected" label={t("materials.page.rejected")} />}
        </Box>
      )
    }
  ];

  const addButton = (
    <Button
      variant="contained"
      color="primary"
      startIcon={<AddIcon />}
      disabled={!scopeReady || Boolean(scopeRefused)}
      onClick={() => {
        setEditingItem(null);
        setIsAddOpen(true);
      }}
      sx={{ whiteSpace: "nowrap" }}
    >
      {t("materials.page.add")}
    </Button>
  );

  const isFiltered = kpiFilter !== "all" || Object.values(filters).some((v) => v !== "");

  if (showScopeNotice) {
    return (
      <LabPage title={t("materials.page.title")} subtitle={t("materials.page.subtitle")}>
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
          subtitle={t("materials.page.subtitle")}
          actions={
            <>
              <PrintButton label={t("materials.page.print")} />
              {addButton}
            </>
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
              <MaterialKpiCards items={scopeItems} activeFilter={kpiFilter} onFilterSelect={handleKpiSelect} loading={loading || !items} />
            </>
          }
          filters={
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
            />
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

          <RegisterTable
            columns={columns}
            rows={filteredItems}
            getRowId={(m) => m.id}
            tableKey={TABLE_KEY}
            tableState={tableState}
            toolbar={<TableToolbar tableKey={TABLE_KEY} tableState={tableState} showSearch={false} />}
            loading={loading || !items}
            leadingCell={
              showLaboratoryColumn
                ? {
                    label: t("equipment.page.columns.laboratory"),
                    render: (m) => sectionNameById.get(m.sectionId) ?? "—"
                  }
                : undefined
            }
            onRowClick={(m) => setLotDetailsFor(m)}
            rowTone={(m) => (m.status === "Expired" ? "detected" : isMaterialLowStock(m) ? "inconclusive" : undefined)}
            rowActions={(m) => [
              { label: t("materials.actions.lotDetails"), onClick: () => setLotDetailsFor(m) },
              { label: t("materials.actions.edit"), onClick: () => openEdit(m) },
              ...(canRelease && m.approvalStatus === "PendingReview" ? [{ label: t("materials.actions.release"), onClick: () => setReleaseFor(m) }] : []),
              ...(canSeeHistory ? [{ label: t("materials.actions.audit"), onClick: () => setHistoryFor(m.id) }] : [])
            ]}
            empty={
              isFiltered
                ? { title: t("materials.empty.filteredTitle"), description: t("materials.empty.filteredDescription") }
                : { title: t("materials.empty.title"), description: t("materials.empty.description"), action: addButton }
            }
          />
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

      {/* Lot Details Dialog (documents) */}
      <MaterialLotDetailsDialog
        open={lotDetailsFor != null}
        material={lotDetailsFor}
        onClose={closeLotDetailsDialog}
        onDirtyChange={setLotDetailsDirty}
      />

      {/* Release gate (approve / reject) */}
      <MaterialReleaseDialog
        open={releaseFor != null}
        material={releaseFor}
        onClose={closeReleaseDialog}
        onDirtyChange={setReleaseDirty}
        onSuccess={(msg) => {
          setMessage({ text: msg, ok: true });
          loadData();
        }}
      />

      {/* Controlled Printable Document Table */}
      <PrintableTable
        title={printableTableTitle}
        subtitle="Expired and depleted items are excluded from this list."
        rows={printList}
        getRowId={(m) => m.id}
        columns={[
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
      />

      {/* Audit History Modal */}
      <AuditHistoryDialog
        open={historyFor != null}
        onClose={() => setHistoryFor(null)}
        entityName="Material"
        entityId={historyFor}
      />
    </>
  );
}
