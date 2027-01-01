import { useCallback, useMemo, useRef, useState } from "react";
import { Box, Button, Collapse, FormControl, Link, Menu, MenuItem, Select, Stack, Typography, useMediaQuery, useTheme } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import TuneIcon from "@mui/icons-material/Tune";
import { Link as RouterLink, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { AuditHistoryDialog } from "../../../../components/AuditHistoryDialog";
import { DraftGuard } from "../../../../components/DraftGuard";
import { LabScopeNotice } from "../../../../components/LabScopeNotice";
import { LabScopeSelect } from "../../../../components/LabScopeSelect";
import { LoadErrorAlert } from "../../../../components/LoadErrorAlert";
import { Ltr } from "../../../../components/Ltr";
import { MetaBadge } from "../../../../components/StatusBadge";
import { FilterBar, LabPage, PartialOutageBanner, RegisterTable, type RegisterColumn } from "../../../../components/lab";
import { TableToolbar } from "../../../../components/lab/table/TableToolbar";
import { useTableState } from "../../../../components/lab/table/useTableState";
import { useOptionalAuth } from "../../../../contexts/AuthContext";
import { useLaboratorySections } from "../../../../hooks/useLaboratorySections";
import { useTranslation } from "../../../../i18n";
import { PERMISSIONS } from "../../../../routes/routes";
import { monospaceFontFamily } from "../../../../theme/palette";
import type { EquipmentItem } from "../../../inventory/equipment/types/equipmentTypes";
import { EquipmentPasteSection } from "../EquipmentPasteSection";
import { EquipmentWizard } from "../equipmentWizard/EquipmentWizard";
import type { EquipmentFormModel } from "../equipmentWizard/equipmentFormModel";
import type { ConfiguredEquipmentSummary } from "../services/EquipmentConfigurationService";
import { ChemistryInstrumentDialog } from "./ChemistryInstrumentDialog";
import {
  ALL_EQUIPMENT_TYPES,
  formatEquipmentType,
  inferMicroTypeFromText,
  isChemistryEquipmentType,
  isChemistrySectionCode,
  normalizeEquipmentTypeValue
} from "./equipmentConstants";
import { EquipmentCalibrationDueCell, EquipmentSettingsCell, EquipmentStatusCell } from "./EquipmentSettingsCells";
import { EquipmentSettingsTabs, STATUS_TABS, type StatusTab } from "./EquipmentSettingsToolbar";
import { InventoryPickerDialog } from "./InventoryPickerDialog";
import { useEquipmentSettingsData } from "./useEquipmentSettingsData";

const TABLE_KEY = "labConfig.equipmentSettings";
const DEFAULT_COLUMNS = ["readiness", "code", "name", "type", "settings", "calibrationDueDate"];
const TABLE_DEFAULTS = { columns: DEFAULT_COLUMNS, sort: { key: "code", direction: "asc" as const } };
const TABLE_OPTIONS = { ignoreParams: ["lab", "tab"] };

function parseTab(value: string | null): StatusTab {
  return STATUS_TABS.includes(value as StatusTab) ? (value as StatusTab) : "all";
}

function matchesTab(item: ConfiguredEquipmentSummary, tab: StatusTab): boolean {
  if (tab === "needs_setup") return item.readiness === "NeedsSetup";
  if (tab === "calibration_overdue") return item.readiness === "CalibrationOverdue";
  if (tab === "out_of_service") return item.readiness === "OutOfService";
  if (tab === "ready") {
    return item.readiness === "Ready" && item.isLinkedToRegister !== false && !item.registerLaboratoryMissing;
  }
  return true;
}

export function EquipmentSettingsPage() {
  const { t } = useTranslation("masterData");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const auth = useOptionalAuth();
  const canManage = auth?.permissions.includes(PERMISSIONS.MASTER_DATA_MANAGE) ?? false;
  const canSeeHistory = auth?.permissions.includes(PERMISSIONS.AUDIT_VIEW) ?? false;
  const viewsEverySection = auth?.permissions.includes(PERMISSIONS.SECTIONS_VIEW_ALL) ?? false;
  const { sectionName } = useLaboratorySections();
  const data = useEquipmentSettingsData();
  const tableState = useTableState(TABLE_KEY, TABLE_DEFAULTS, TABLE_OPTIONS);

  const selectedLabCode = searchParams.get("lab") || null;
  const statusTab = parseTab(searchParams.get("tab"));
  const searchQuery = tableState.state.search;
  const typeFilter = typeof tableState.state.filters.type === "string" ? tableState.state.filters.type : "All";

  const statusTabsRef = useRef<HTMLDivElement | null>(null);
  const focusTabsRef = useRef(false);
  const moreButtonRef = useRef<HTMLButtonElement | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filtersPanelEl, setFiltersPanelEl] = useState<HTMLDivElement | null>(null);
  const [dirty, setDirty] = useState<Record<string, boolean>>({});
  const dirtySetter = useCallback(
    (name: string) => (value: boolean) => setDirty((prev) => (Boolean(prev[name]) === value ? prev : { ...prev, [name]: value })),
    []
  );
  const [dirtyFor] = useState(() => ({
    wizard: dirtySetter("wizard"),
    chemistry: dirtySetter("chemistry"),
    paste: dirtySetter("paste")
  }));

  const updateUrlParam = useCallback(
    (key: "lab" | "tab", value: string | null) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (!value || (key === "tab" && value === "all")) next.delete(key);
          else next.set(key, value);
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);
  const [pasteBarOpen, setPasteBarOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [wizard, setWizard] = useState<
    { kind: "create"; prefill?: Partial<EquipmentFormModel> } | { kind: "edit"; target: ConfiguredEquipmentSummary } | { kind: "copy"; target: ConfiguredEquipmentSummary } | null
  >(null);
  const [chemDialog, setChemDialog] = useState<
    { kind: "create"; prefillInventory: EquipmentItem | null } | { kind: "edit"; target: ConfiguredEquipmentSummary } | null
  >(null);
  const [historyFor, setHistoryFor] = useState<ConfiguredEquipmentSummary | null>(null);

  const mySections = useMemo(() => data.mySections ?? [], [data.mySections]);
  const scopeOptions = useMemo(
    () => mySections.filter((s) => Boolean(s.sectionCode)).map((s) => ({ code: s.sectionCode, name: s.sectionName })),
    [mySections]
  );

  const labUnavailable = Boolean(
    selectedLabCode &&
    data.mySections !== null &&
    !viewsEverySection &&
    !mySections.some((s) => s.sectionCode.toUpperCase() === selectedLabCode.toUpperCase())
  );

  const selectedSectionId = useMemo(() => {
    if (!selectedLabCode) return null;
    return mySections.find((s) => s.sectionCode.toUpperCase() === selectedLabCode.toUpperCase())?.sectionId ?? null;
  }, [selectedLabCode, mySections]);

  const scopedRows = useMemo(() => {
    if (!data.summaryList) return [];
    if (!selectedLabCode) return data.summaryList;
    if (selectedSectionId != null) return data.summaryList.filter((e) => e.sectionId === selectedSectionId);
    return data.summaryList.filter((e) => (e.sectionCode ?? e.section?.sectionCode ?? e.section?.code ?? "").toUpperCase() === selectedLabCode.toUpperCase());
  }, [data.summaryList, selectedLabCode, selectedSectionId]);

  const counts = useMemo<Record<StatusTab, number>>(() => ({
    all: scopedRows.length,
    needs_setup: scopedRows.filter((r) => matchesTab(r, "needs_setup")).length,
    calibration_overdue: scopedRows.filter((r) => matchesTab(r, "calibration_overdue")).length,
    out_of_service: scopedRows.filter((r) => matchesTab(r, "out_of_service")).length,
    ready: scopedRows.filter((r) => matchesTab(r, "ready")).length
  }), [scopedRows]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedRows.filter((item) => {
      if (!matchesTab(item, statusTab)) return false;
      if (typeFilter !== "All" && normalizeEquipmentTypeValue(item.type) !== typeFilter) return false;
      if (!q) return true;
      return [
        item.code,
        item.name,
        item.manufacturerName,
        item.vendor,
        item.serialNumber,
        item.sectionName,
        item.location,
        item.inventoryLocation,
        formatEquipmentType(item.type, t)
      ].some((v) => v?.toLowerCase().includes(q));
    });
  }, [scopedRows, statusTab, typeFilter, searchQuery, t]);

  const configuredCodes = useMemo(() => new Set((data.summaryList ?? []).map((e) => e.code.toLowerCase())), [data.summaryList]);
  const editedWizardId = wizard?.kind === "edit" ? wizard.target.id : null;
  const linkedElsewhere = useMemo(
    () => (data.summaryList ?? []).flatMap((e) => (e.id !== editedWizardId && e.equipmentInventoryId != null ? [e.equipmentInventoryId] : [])),
    [data.summaryList, editedWizardId]
  );

  const resolveSectionDisplay = useCallback(
    (item: ConfiguredEquipmentSummary) =>
      item.sectionName || item.section?.sectionName || item.section?.name || sectionName(item.sectionId) || t("common.dash"),
    [sectionName, t]
  );

  const openRecord = useCallback((item: ConfiguredEquipmentSummary) => {
    navigate(`/laboratory-configuration/equipment/${item.id}`, {
      state: { from: `${location.pathname}${location.search}` }
    });
  }, [navigate, location.pathname, location.search]);

  const openEditForRow = useCallback((item: ConfiguredEquipmentSummary) => {
    if (isChemistryEquipmentType(item.type)) setChemDialog({ kind: "edit", target: item });
    else setWizard({ kind: "edit", target: item });
  }, []);

  const afterDialogSave = useCallback(async () => {
    await data.loadData();
  }, [data]);

  const focusTabsIfDone = useCallback(() => {
    if (!focusTabsRef.current) return;
    focusTabsRef.current = false;
    const container = statusTabsRef.current;
    const target =
      container?.querySelector<HTMLElement>('[aria-pressed="true"]') ??
      container?.querySelector<HTMLElement>('[role="combobox"]');
    target?.focus();
  }, []);

  if (labUnavailable && selectedLabCode) {
    return (
      <LabPage title={t("equipmentSettings.title")}>
        <LabScopeNotice kind="unavailable" requestedCode={selectedLabCode} options={scopeOptions} onSelect={(code) => updateUrlParam("lab", code)} />
      </LabPage>
    );
  }

  const canPaste = canManage && !isChemistrySectionCode(selectedLabCode);
  const labSelect = scopeOptions.length > 1 ? (
    <LabScopeSelect
      value={selectedLabCode}
      options={scopeOptions}
      allLabel={t(viewsEverySection ? "scope.allLabs" : "scope.allAssigned", { ns: "common" })}
      onChange={(nextCode) => updateUrlParam("lab", nextCode)}
    />
  ) : undefined;

  const headerActions = canManage ? (
    isPhone ? (
      <Stack direction="row" spacing={1} sx={{ width: "100%" }}>
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setPickerOpen(true)} fullWidth sx={{ fontWeight: 600, textTransform: "none", minHeight: 44 }}>
          {t("equipmentSettings.configureInstrument")}
        </Button>
        {canPaste && (
          <>
            <Button ref={moreButtonRef} variant="outlined" startIcon={<MoreVertIcon />} aria-label={t("equipmentSettings.moreActions")} onClick={(e) => setMoreAnchor(e.currentTarget)} sx={{ textTransform: "none", minHeight: 44, flexShrink: 0 }}>
              {t("equipmentSettings.moreActions")}
            </Button>
            <Menu anchorEl={moreAnchor} open={Boolean(moreAnchor)} onClose={() => { setMoreAnchor(null); moreButtonRef.current?.focus(); }}>
              <MenuItem onClick={() => { setMoreAnchor(null); setPasteBarOpen((v) => !v); moreButtonRef.current?.focus(); }} sx={{ minHeight: 44 }}>
                {t("equipmentSettings.pasteRows")}
              </MenuItem>
            </Menu>
          </>
        )}
      </Stack>
    ) : (
      <Stack direction="row" spacing={1}>
        {canPaste && (
          <Button variant="outlined" aria-expanded={pasteBarOpen} onClick={() => setPasteBarOpen((v) => !v)} sx={{ textTransform: "none", whiteSpace: "nowrap" }}>
            {t("equipmentSettings.pasteRows")}
          </Button>
        )}
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => setPickerOpen(true)} sx={{ fontWeight: 600, textTransform: "none", whiteSpace: "nowrap" }}>
          {t("equipmentSettings.configureInstrument")}
        </Button>
      </Stack>
    )
  ) : null;

  const columns: RegisterColumn<ConfiguredEquipmentSummary>[] = [
    { key: "readiness", label: t("equipmentSettings.columns.status"), sortable: true, width: "1%", nowrap: true, sortValue: (item) => item.readiness ?? "", render: (item) => <EquipmentStatusCell item={item} /> },
    {
      key: "code",
      label: t("equipmentSettings.columns.code"),
      sortable: true,
      nowrap: true,
      render: (item) => (
        <Box>
          <Link component={RouterLink} to={`/laboratory-configuration/equipment/${item.id}`} state={{ from: `${location.pathname}${location.search}` }} underline="hover" onClick={(e) => e.stopPropagation()} sx={{ fontFamily: monospaceFontFamily, fontWeight: 700, fontSize: "0.875rem", display: "inline-block", py: { xs: 0.5, sm: 0 } }}>
            <Ltr>{item.code}</Ltr>
          </Link>
          <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>{resolveSectionDisplay(item)}</Typography>
        </Box>
      )
    },
    {
      key: "name",
      label: t("equipmentSettings.columns.instrument"),
      sortable: true,
      render: (item) => (
        <Box>
          <Typography variant="body2" sx={{ fontWeight: 600 }}>{item.name}</Typography>
          {(item.manufacturerName || item.vendor) && <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>{item.manufacturerName || item.vendor}</Typography>}
        </Box>
      )
    },
    { key: "type", label: t("equipmentSettings.columns.type"), sortable: true, nowrap: true, sortValue: (item) => formatEquipmentType(item.type, t), render: (item) => <MetaBadge label={formatEquipmentType(item.type, t)} /> },
    { key: "settings", label: t("equipmentSettings.columns.settings"), render: (item) => <EquipmentSettingsCell item={item} /> },
    { key: "calibrationDueDate", label: t("equipmentSettings.columns.calibrationDue"), sortable: true, nowrap: true, sortValue: (item) => item.calibrationDueDate ?? "", render: (item) => <EquipmentCalibrationDueCell item={item} /> }
  ];

  const typeSelectControl = (
    <FormControl size="small" sx={{ minWidth: { xs: "100%", sm: 150 } }}>
      <Select
        value={typeFilter}
        onChange={(e) => tableState.setFilter("type", e.target.value === "All" ? "" : e.target.value)}
        inputProps={{ "aria-label": t("equipmentSettings.typeFilterLabel") }}
        renderValue={(val) => val === "All" ? t("equipmentSettings.typeFilterAll") : `${t("equipmentSettings.typeFilterLabel")}: ${formatEquipmentType(val, t)}`}
        sx={{ minHeight: { xs: 44, sm: undefined } }}
      >
        <MenuItem value="All">{t("equipmentSettings.typeFilterAll")}</MenuItem>
        {ALL_EQUIPMENT_TYPES.map((opt) => <MenuItem key={opt.value} value={opt.value}>{formatEquipmentType(opt.value, t)}</MenuItem>)}
      </Select>
    </FormControl>
  );

  const filtersActive = (data.summaryList?.length ?? 0) > 0 && (Boolean(searchQuery.trim()) || statusTab !== "all" || typeFilter !== "All");

  return (
    <LabPage
      title={t("equipmentSettings.title")}
      titleAside={labSelect}
      actions={headerActions}
      kpis={<EquipmentSettingsTabs statusTab={statusTab} counts={counts} isPhone={isPhone} loading={data.loading && !data.summaryList} hideTabs={Boolean(data.loadError && !data.summaryList)} tabsRef={statusTabsRef} onChange={(next) => updateUrlParam("tab", next)} />}
    >
      <DraftGuard dirty={Object.values(dirty).some(Boolean)} guardSearch={false} />
      {data.outageSources.length > 0 && <PartialOutageBanner sources={data.outageSources} onRetry={() => void data.loadData()} />}
      {data.loadError && <LoadErrorAlert message={data.loadError} onRetry={() => void data.loadData()} />}

      <EquipmentPasteSection
        pasteBarOpen={pasteBarOpen}
        onClosePasteBar={() => setPasteBarOpen(false)}
        modalOpen={pickerOpen || wizard !== null || chemDialog !== null}
        existingEquipment={data.summaryList ?? []}
        mySections={mySections}
        inventoryList={data.inventoryList ?? []}
        dataSystemRequiredTypes={data.dataSystemRequiredTypes ?? []}
        onDirtyChange={dirtyFor.paste}
        onCreated={afterDialogSave}
      />

      {!(data.loadError && !data.summaryList) && (
        <RegisterTable
          tableKey={TABLE_KEY}
          tableState={tableState}
          toolbar={
            <TableToolbar tableKey={TABLE_KEY} tableState={tableState} showSearch={false} defaultColumns={DEFAULT_COLUMNS}>
              <FilterBar embedded search={searchQuery} onSearch={tableState.setSearch} placeholder={t("equipmentSettings.searchPlaceholder")} searchAriaLabel={t("equipmentSettings.searchAria")} resultCount={filteredRows.length} loading={data.loading} onRefresh={() => void data.loadData()} refreshing={data.loading} detailsContainer={isPhone ? filtersPanelEl : undefined}>
                {isPhone ? (
                  <Button variant="outlined" startIcon={<TuneIcon />} aria-expanded={filtersOpen} onClick={() => setFiltersOpen((v) => !v)} sx={{ textTransform: "none", minHeight: 44 }}>
                    {t("equipmentSettings.filtersButton")}
                  </Button>
                ) : typeSelectControl}
              </FilterBar>
              {isPhone && (
                <Collapse in={filtersOpen}>
                  <Stack spacing={1.5} sx={{ pt: 1.5 }}>
                    {typeSelectControl}
                    <Box ref={setFiltersPanelEl} />
                  </Stack>
                </Collapse>
              )}
            </TableToolbar>
          }
          columns={columns}
          rows={filteredRows}
          getRowId={(item) => item.id}
          rowActionsLabel={(item) => item.code}
          loading={data.loading && !data.summaryList}
          onRowClick={openRecord}
          renderPhoneCard={(item, menuButton) => (
            <Stack spacing={0.75}>
              <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1 }}>
                <EquipmentStatusCell item={item} />
                {menuButton}
              </Box>
              <Link
                component={RouterLink}
                to={`/laboratory-configuration/equipment/${item.id}`}
                state={{ from: `${location.pathname}${location.search}` }}
                underline="hover"
                onClick={(e) => e.stopPropagation()}
                sx={{ fontFamily: monospaceFontFamily, fontWeight: 700, fontSize: "0.95rem", alignSelf: "flex-start", display: "inline-flex", alignItems: "center", minHeight: 44 }}
              >
                <Ltr>{item.code}</Ltr>
              </Link>
              <Stack direction="row" spacing={1} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap" }}>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{item.name}</Typography>
                <MetaBadge label={formatEquipmentType(item.type, t)} />
              </Stack>
              <Box component="dl" sx={{ m: 0, pt: 0.5, display: "grid", gridTemplateColumns: "minmax(104px, auto) 1fr", columnGap: 1.5, rowGap: 0.5, fontSize: 13 }}>
                <Box component="dt" sx={{ color: "text.secondary" }}>{t("equipmentSettings.columns.settings")}</Box>
                <Box component="dd" sx={{ m: 0, minWidth: 0, overflowWrap: "anywhere" }}><EquipmentSettingsCell item={item} /></Box>
                <Box component="dt" sx={{ color: "text.secondary" }}>{t("equipmentSettings.columns.calibrationDue")}</Box>
                <Box component="dd" sx={{ m: 0, minWidth: 0, overflowWrap: "anywhere" }}><EquipmentCalibrationDueCell item={item} /></Box>
                <Box component="dt" sx={{ color: "text.secondary" }}>{t("equipmentSettings.phoneLaboratory")}</Box>
                <Box component="dd" sx={{ m: 0, minWidth: 0, overflowWrap: "anywhere" }}>{resolveSectionDisplay(item)}</Box>
              </Box>
            </Stack>
          )}
          rowActions={(item) => [
            ...(canManage ? [{ label: t("equipmentSettings.actions.editSettings"), onClick: () => openEditForRow(item) }] : []),
            ...(canManage && !isChemistryEquipmentType(item.type) ? [{ label: t("equipmentSettings.actions.newFromExisting"), onClick: () => setWizard({ kind: "copy", target: item }) }] : []),
            { label: t("equipmentSettings.actions.viewInRegister"), onClick: () => navigate(item.equipmentInventoryId != null ? `/inventory/equipment/${item.equipmentInventoryId}` : "/inventory/equipment") },
            ...(canSeeHistory ? [{ label: t("equipmentSettings.actions.history"), onClick: () => setHistoryFor(item) }] : [])
          ]}
          empty={filtersActive
            ? { title: t("equipmentSettings.emptyFilteredTitle"), description: t("equipmentSettings.emptyFilteredDesc") }
            : { title: t("equipmentSettings.emptyTitle"), description: t("equipmentSettings.emptyDesc"), action: canManage ? <Button variant="contained" startIcon={<AddIcon />} onClick={() => setPickerOpen(true)} sx={{ textTransform: "none", minHeight: { xs: 44, sm: undefined } }}>{t("equipmentSettings.configureInstrument")}</Button> : undefined }}
        />
      )}

      <InventoryPickerDialog
        open={pickerOpen}
        inventoryList={data.inventoryList}
        configuredSummary={data.summaryList ?? []}
        preferChemistry={isChemistrySectionCode(selectedLabCode)}
        onRetryInventory={() => void data.loadData()}
        onClose={() => setPickerOpen(false)}
        onConfigureMicro={(inv) => {
          setPickerOpen(false);
          setWizard({ kind: "create", prefill: inv ? { name: inv.instrumentType ?? "", code: inv.code ?? "", type: inferMicroTypeFromText(inv.instrumentType), location: inv.location ?? "", vendor: inv.manufacturerName ?? "", calibrationDueDate: inv.calibrationDueDate ? String(inv.calibrationDueDate).slice(0, 10) : "", equipmentInventoryId: inv.id } : undefined });
        }}
        onConfigureChemistry={(inv) => { setPickerOpen(false); setChemDialog({ kind: "create", prefillInventory: inv }); }}
      />
      <EquipmentWizard open={wizard !== null} editing={wizard?.kind === "edit" ? wizard.target : null} copyFrom={wizard?.kind === "copy" ? wizard.target : null} prefill={wizard?.kind === "create" ? wizard.prefill ?? null : null} mySections={mySections} inventory={data.inventoryList ?? []} linkedElsewhere={linkedElsewhere} dataSystemRequiredTypes={data.dataSystemRequiredTypes ?? []} onDirtyChange={dirtyFor.wizard} onExited={focusTabsIfDone} onSaved={async () => { focusTabsRef.current = true; await afterDialogSave(); }} onClose={() => setWizard(null)} />
      <ChemistryInstrumentDialog open={chemDialog !== null} editing={chemDialog?.kind === "edit" ? chemDialog.target : null} prefillInventory={chemDialog?.kind === "create" ? chemDialog.prefillInventory : null} inventory={data.inventoryList ?? []} configuredCodes={configuredCodes} mySections={mySections} defaultSectionId={selectedSectionId ?? ""} dataSystemRequiredTypes={data.dataSystemRequiredTypes} rulesError={data.rulesError} onDirtyChange={dirtyFor.chemistry} onExited={focusTabsIfDone} onRetryRules={() => void data.loadData()} onClose={() => setChemDialog(null)} onSaved={async () => { focusTabsRef.current = true; await afterDialogSave(); }} />
      <AuditHistoryDialog open={historyFor != null} onClose={() => setHistoryFor(null)} entityName="Equipment" entityId={historyFor?.id ?? null} recordName={historyFor?.code} />
    </LabPage>
  );
}
