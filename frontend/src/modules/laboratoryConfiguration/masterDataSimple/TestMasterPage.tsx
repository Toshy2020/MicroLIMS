import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Box,
  Button,
  Collapse,
  FormControl,
  InputLabel,
  Link,
  MenuItem,
  Select,
  Stack,
  Typography,
  useMediaQuery,
  useTheme
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import TuneIcon from "@mui/icons-material/Tune";
import axios from "axios";
import { Link as RouterLink, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { AuditHistoryDialog } from "../../../components/AuditHistoryDialog";
import { ChangeReasonDialog } from "../../../components/config/ChangeReasonDialog";
import { DraftGuard } from "../../../components/DraftGuard";
import { LabScopeNotice } from "../../../components/LabScopeNotice";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { Ltr } from "../../../components/Ltr";
import { FilterBar, LabPage, PartialOutageBanner, RegisterTable, type RegisterColumn } from "../../../components/lab";
import { TableToolbar } from "../../../components/lab/table/TableToolbar";
import { useTableState } from "../../../components/lab/table/useTableState";
import { useOptionalAuth } from "../../../contexts/AuthContext";
import { useChangeControlGate } from "../../../hooks/useChangeControlGate";
import { useTestDefinitions, type TestDefinitionOption } from "../../../hooks/useTestDefinitions";
import { useTranslation } from "../../../i18n";
import { PERMISSIONS } from "../../../routes/routes";
import { getMySections, getSections, type LaboratorySection } from "../../../services/laboratorySectionService";
import { monospaceFontFamily } from "../../../theme/palette";
import { HplcMethodService, type HplcMethodListItem } from "./services/HplcMethodService";
import { areaIncludes, type PageArea } from "./testMasterArea";
import { FP_SECTION_CODE, WORKFLOW_TYPES_BY_LAB, type TestMasterLab } from "./testMaster/testMasterConstants";
import { TestAreasCell, TestStatusCell, TestTypeTags } from "./testMaster/TestMasterCells";
import { TestMasterTabs } from "./testMaster/TestMasterTabs";
import {
  isChemistryLabCode,
  labKindForSectionCode,
  matchesStatusTab,
  parseStatusTab,
  workflowTypeLabel,
  type TestStatusTab
} from "./testMaster/testMasterRegisterHelpers";
import { TestMasterWizard } from "./testWizard/TestMasterWizard";

const TABLE_KEY = "labConfig.testMaster";
const DEFAULT_COLUMNS = ["isActive", "code", "displayName", "type", "areas"];
const TABLE_DEFAULTS = { columns: DEFAULT_COLUMNS, sort: { key: "code", direction: "asc" as const } };
const TABLE_OPTIONS = { ignoreParams: ["lab", "area", "status", "test"] };
const OPEN_TEST_PARAM = "test";
const BASE_PATH = "/laboratory-configuration/test-master";

export function TestMasterPage({ lab: initialLabProp, area: initialAreaProp }: { lab?: TestMasterLab; area?: PageArea }) {
  const { t: tr } = useTranslation("masterData");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const auth = useOptionalAuth();
  const canManage = auth?.permissions.includes(PERMISSIONS.MASTER_DATA_MANAGE) ?? false;
  const canSeeHistory = auth?.permissions.includes(PERMISSIONS.AUDIT_VIEW) ?? false;
  const viewsEverySection = auth?.permissions.includes(PERMISSIONS.SECTIONS_VIEW_ALL) ?? false;

  const {
    options: allOptions,
    loading: definitionsLoading,
    hasLoaded: definitionsLoaded,
    error: definitionsError,
    addWithSteps,
    update,
    setActive,
    reload
  } = useTestDefinitions();

  const tableState = useTableState(TABLE_KEY, TABLE_DEFAULTS, TABLE_OPTIONS);

  const [allSections, setAllSections] = useState<LaboratorySection[]>([]);
  const [sectionsState, setSectionsState] = useState<"loading" | "loaded" | "failed">("loading");
  const sectionsLoadedRef = useRef(false);
  const [allMySections, setMySections] = useState<LaboratorySection[] | null>(null);
  const [sectionsRefreshFailed, setSectionsRefreshFailed] = useState(false);
  const [mySectionsFailed, setMySectionsFailed] = useState(false);
  const [hplcMethods, setHplcMethods] = useState<HplcMethodListItem[]>([]);
  const [hplcFailed, setHplcFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    if (!sectionsLoadedRef.current) setSectionsState("loading");
    setSectionsRefreshFailed(false);
    setMySectionsFailed(false);
    setHplcFailed(false);

    getSections(controller.signal)
      .then((secs) => {
        if (controller.signal.aborted) return;
        sectionsLoadedRef.current = true;
        setAllSections(secs);
        setSectionsState("loaded");
        setSectionsRefreshFailed(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || axios.isCancel(err)) return;
        // Point 13: keep previously loaded rows if refreshing laboratories fails.
        if (sectionsLoadedRef.current) {
          setSectionsRefreshFailed(true);
        } else {
          setSectionsState("failed");
        }
      });

    getMySections(controller.signal)
      .then((secs) => {
        if (controller.signal.aborted) return;
        setMySections(secs);
        setMySectionsFailed(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || axios.isCancel(err)) return;
        setMySectionsFailed(true);
      });

    HplcMethodService.getAll(false, undefined, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setHplcMethods(data);
        setHplcFailed(false);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || axios.isCancel(err)) return;
        setHplcFailed(true);
      });

    return () => controller.abort();
  }, [reloadKey]);

  // Redirect legacy ?test=<id> straight to the record page.
  const testParam = searchParams.get(OPEN_TEST_PARAM);
  useEffect(() => {
    if (testParam !== null && /^\d+$/.test(testParam)) {
      const next = new URLSearchParams(searchParams);
      next.delete(OPEN_TEST_PARAM);
      const q = next.toString();
      navigate(`${BASE_PATH}/${testParam}`, {
        replace: true,
        state: { from: `${BASE_PATH}${q ? `?${q}` : ""}` }
      });
    }
  }, [testParam, searchParams, navigate]);

  const mySections = useMemo(() => allMySections ?? [], [allMySections]);
  const scopeOptions = useMemo(
    () => mySections.filter((s) => Boolean(s.sectionCode)).map((s) => ({ code: s.sectionCode, name: s.sectionName })),
    [mySections]
  );

  const requestedLabCode = searchParams.get("lab") || null;
  const fallbackLabCode = useMemo(() => {
    if (initialLabProp) return initialLabProp === "fp" ? FP_SECTION_CODE : "MICRO";
    if (scopeOptions.length > 0) return scopeOptions[0].code;
    if (allSections.length > 0) return allSections[0].sectionCode;
    return "MICRO";
  }, [initialLabProp, scopeOptions, allSections]);

  const selectedLabCode = requestedLabCode ?? fallbackLabCode;
  const labUnavailable = Boolean(
    requestedLabCode &&
    allMySections !== null &&
    !viewsEverySection &&
    !mySections.some((s) => s.sectionCode.toUpperCase() === requestedLabCode.toUpperCase())
  );

  const activeLab: TestMasterLab = labKindForSectionCode(selectedLabCode);
  const isFp = activeLab === "fp";
  const areaParam = searchParams.get("area");
  const area: PageArea = areaParam === "rmpm" ? "rmpm" : areaParam === "fp" ? "fp" : initialAreaProp ?? "fp";
  const statusTab: TestStatusTab = parseStatusTab(searchParams.get("status"));
  const searchQuery = tableState.state.search;
  const typeFilter = typeof tableState.state.filters.type === "string" ? tableState.state.filters.type : "All";
  const workflowTypes = WORKFLOW_TYPES_BY_LAB[activeLab];

  const fpSectionId = useMemo(
    () => allSections.find((s) => s.sectionCode === FP_SECTION_CODE)?.sectionId ?? null,
    [allSections]
  );
  const inLab = useCallback(
    (sid?: number | null) =>
      isFp ? fpSectionId !== null && sid === fpSectionId : sid !== fpSectionId,
    [isFp, fpSectionId]
  );

  const labOptions = useMemo(
    () =>
      allOptions.filter(
        (t) =>
          sectionsState === "loaded" &&
          inLab(t.sectionId) &&
          (!isFp || areaIncludes(t.physchemArea, area))
      ),
    [allOptions, sectionsState, inLab, isFp, area]
  );

  const counts = useMemo<Record<TestStatusTab, number>>(
    () => ({
      all: labOptions.length,
      active: labOptions.filter((t) => t.isActive).length,
      frozen: labOptions.filter((t) => !t.isActive).length
    }),
    [labOptions]
  );

  const visibleOptions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return labOptions.filter((t) => {
      if (!matchesStatusTab(t, statusTab)) return false;
      if (typeFilter !== "All" && t.workflowType !== typeFilter) return false;
      if (!q) return true;
      return (
        t.code.toLowerCase().includes(q) ||
        t.displayName.toLowerCase().includes(q) ||
        (t.section?.name ?? "").toLowerCase().includes(q)
      );
    });
  }, [labOptions, statusTab, typeFilter, searchQuery]);

  const updateUrlParam = useCallback(
    (key: "lab" | "area" | "status", value: string | null) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          if (!value || (key === "status" && value === "all")) next.delete(key);
          else next.set(key, value);
          if (key === "lab" && !isChemistryLabCode(value)) next.delete("area");
          // Point 7: clear a type filter that does not exist in the target laboratory/area
          // in the same URL update so useTableState's setSearchParams cannot be clobbered.
          if (key === "lab" || key === "area") {
            const nextLab = key === "lab" ? labKindForSectionCode(value) : activeLab;
            const currentType = next.get("f.type");
            if (currentType && !WORKFLOW_TYPES_BY_LAB[nextLab].includes(currentType)) {
              next.delete("f.type");
              next.delete("page");
            }
          }
          return next;
        },
        { replace: true }
      );
    },
    [setSearchParams, activeLab]
  );

  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filtersPanelEl, setFiltersPanelEl] = useState<HTMLDivElement | null>(null);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);
  const [pendingReasonAction, setPendingReasonAction] = useState<{ kind: "freeze"; test: TestDefinitionOption } | null>(null);
  const [reasonSaving, setReasonSaving] = useState(false);
  const [reasonDialogError, setReasonDialogError] = useState<string | null>(null);
  const [historyFor, setHistoryFor] = useState<TestDefinitionOption | null>(null);
  const [wizardMode, setWizardMode] = useState<
    | { kind: "create" }
    | { kind: "edit"; test: TestDefinitionOption }
    | { kind: "duplicate"; test: TestDefinitionOption }
    | null
  >(null);

  // Navigate to a newly created test only once the wizard closes and nothing is unsaved (Lesson 2).
  const [openCreatedId, setOpenCreatedId] = useState<number | null>(null);
  const [dirty, setDirty] = useState<Record<string, boolean>>({});
  const dirtySetter = useCallback(
    (name: string) => (value: boolean) =>
      setDirty((prev) => (Boolean(prev[name]) === value ? prev : { ...prev, [name]: value })),
    []
  );
  const [dirtyFor] = useState(() => ({
    wizard: dirtySetter("wizard"),
    reason: dirtySetter("reason")
  }));
  const anyDirty = Object.values(dirty).some(Boolean);
  const currentListUrl = `${location.pathname}${location.search}`;

  useEffect(() => {
    if (openCreatedId === null || wizardMode !== null || anyDirty) return;
    const nextId = openCreatedId;
    setOpenCreatedId(null);
    navigate(`${BASE_PATH}/${nextId}`, { state: { from: currentListUrl } });
  }, [openCreatedId, wizardMode, anyDirty, navigate, currentListUrl]);

  const statusTabsRef = useRef<HTMLDivElement | null>(null);
  const focusTabsRef = useRef(false);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const addButtonRef = useRef<HTMLButtonElement | null>(null);

  const restoreFocusAfterClose = useCallback(() => {
    if (focusTabsRef.current) {
      focusTabsRef.current = false;
      const container = statusTabsRef.current;
      const target =
        container?.querySelector<HTMLElement>('[aria-pressed="true"]') ??
        container?.querySelector<HTMLElement>('[role="combobox"]');
      window.setTimeout(() => target?.focus(), 0);
      return;
    }
    const trigger = restoreFocusRef.current;
    restoreFocusRef.current = null;
    window.setTimeout(() => {
      if (trigger && document.contains(trigger)) trigger.focus();
      else addButtonRef.current?.focus();
    }, 0);
  }, []);

  const captureRowMenuButton = (id: number) => {
    const rowEl = document.querySelector<HTMLElement>(`[data-row-id="${id}"] button[aria-label^="Row actions"]`);
    if (rowEl) {
      restoreFocusRef.current = rowEl;
      return;
    }
    const byCode = allOptions.find((o) => o.id === id)?.code;
    if (byCode) {
      const btn = Array.from(document.querySelectorAll<HTMLElement>('button[aria-label^="Row actions"]')).find(
        (el) => el.getAttribute("aria-label")?.includes(byCode)
      );
      if (btn) restoreFocusRef.current = btn;
    }
  };

  const openCreateDialog = () => {
    setMessage(null);
    restoreFocusRef.current = addButtonRef.current;
    setWizardMode({ kind: "create" });
  };

  const startEdit = (t: TestDefinitionOption) => {
    setMessage(null);
    captureRowMenuButton(t.id);
    setWizardMode({ kind: "edit", test: t });
  };

  const startDuplicate = (t: TestDefinitionOption) => {
    setMessage(null);
    captureRowMenuButton(t.id);
    setWizardMode({ kind: "duplicate", test: t });
  };

  const toggleFreeze = (t: TestDefinitionOption) => {
    setMessage(null);
    setReasonDialogError(null);
    captureRowMenuButton(t.id);
    setPendingReasonAction({ kind: "freeze", test: t });
  };

  // Freezing or unfreezing a test is a gated write (CONF-227); the number is remembered for this test only.
  const freezeGate = useChangeControlGate({
    sectionId: pendingReasonAction?.test.sectionId ?? null,
    recordKey: pendingReasonAction ? `test-${pendingReasonAction.test.id}` : null
  });

  const confirmReasonAction = async (reason: string) => {
    if (!pendingReasonAction) return;
    setReasonSaving(true);
    setReasonDialogError(null);
    try {
      const test = pendingReasonAction.test;
      // Point 4: send the version captured when the Freeze/Unfreeze dialog opened.
      await freezeGate.run((changeControl) => setActive(test.id, !test.isActive, reason, changeControl, test.version));
      setMessage({
        text: test.isActive
          ? tr("testMasterPage.frozenMsg", { code: test.code })
          : tr("testMasterPage.unfrozenMsg", { code: test.code }),
        ok: true
      });
      if (statusTab !== "all") focusTabsRef.current = true;
      setPendingReasonAction(null);
      restoreFocusAfterClose();
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } } };
      setReasonDialogError(err?.response?.data?.message ?? tr("testMasterPage.changeError"));
    } finally {
      setReasonSaving(false);
    }
  };

  const handleRefresh = () => {
    setReloadKey((k) => k + 1);
    void reload().catch(() => {});
  };

  const outageSources = useMemo(() => {
    const sources: string[] = [];
    if (sectionsRefreshFailed) sources.push(tr("testMasterRecord.outageSections"));
    if (mySectionsFailed) sources.push(tr("testMastersRegister.outageMyLabs"));
    if (hplcFailed) sources.push(tr("testMastersRegister.outageHplcMethods"));
    return sources;
  }, [sectionsRefreshFailed, mySectionsFailed, hplcFailed, tr]);

  const myLabSections = useMemo(
    () => mySections.filter((s) => sectionsState === "loaded" && inLab(s.sectionId)),
    [mySections, sectionsState, inLab]
  );

  const openRecord = useCallback(
    (t: TestDefinitionOption) => {
      navigate(`${BASE_PATH}/${t.id}`, { state: { from: currentListUrl } });
    },
    [navigate, currentListUrl]
  );

  if (labUnavailable && requestedLabCode) {
    return (
      <LabPage title={tr("testMastersRegister.title")}>
        <LabScopeNotice
          kind="unavailable"
          requestedCode={requestedLabCode}
          options={scopeOptions}
          onSelect={(code) => updateUrlParam("lab", code)}
        />
      </LabPage>
    );
  }

  const columns: RegisterColumn<TestDefinitionOption>[] = [
    {
      key: "isActive",
      label: tr("testMasterPage.columns.status"),
      sortable: true,
      width: "1%",
      nowrap: true,
      sortValue: (t) => (t.isActive ? "Active" : "Frozen"),
      render: (t) => <TestStatusCell test={t} />
    },
    {
      key: "code",
      label: tr("testMasterPage.columns.code"),
      sortable: true,
      nowrap: true,
      render: (t) => (
        <Link
          component={RouterLink}
          to={`${BASE_PATH}/${t.id}`}
          state={{ from: currentListUrl }}
          underline="hover"
          onClick={(e) => e.stopPropagation()}
          sx={{
            fontFamily: monospaceFontFamily,
            fontWeight: 700,
            fontSize: "0.875rem",
            display: "inline-block",
            py: { xs: 0.5, sm: 0 }
          }}
        >
          <Ltr>{t.code}</Ltr>
        </Link>
      )
    },
    {
      key: "displayName",
      label: tr("testMastersRegister.columns.testName"),
      sortable: true,
      render: (t) => (
        <Typography variant="body2" sx={{ fontWeight: 600 }}>
          {t.displayName}
        </Typography>
      )
    },
    {
      key: "type",
      label: tr("testMastersRegister.columns.type"),
      sortable: true,
      sortValue: (t) => workflowTypeLabel(t.workflowType, tr),
      render: (t) => <TestTypeTags test={t} />
    },
    ...(isFp
      ? [
          {
            key: "areas",
            label: tr("testMastersRegister.columns.areas"),
            sortable: true,
            sortValue: (t: TestDefinitionOption) => t.physchemArea ?? "Both",
            render: (t: TestDefinitionOption) => <TestAreasCell test={t} />
          }
        ]
      : [])
  ];

  const typeSelectControl = (
    <FormControl size="small" sx={{ minWidth: { xs: "100%", sm: 170 } }}>
      <Select
        value={typeFilter}
        onChange={(e) => tableState.setFilter("type", e.target.value === "All" ? "" : e.target.value)}
        inputProps={{ "aria-label": tr("testMastersRegister.typeFilterLabel") }}
        renderValue={(val) =>
          val === "All"
            ? tr("testMastersRegister.typeFilterAll")
            : `${tr("testMastersRegister.typeFilterLabel")}: ${workflowTypeLabel(val, tr)}`
        }
        sx={{ minHeight: { xs: 44, sm: undefined } }}
      >
        <MenuItem value="All">{tr("testMastersRegister.typeFilterAll")}</MenuItem>
        {workflowTypes.map((wt) => (
          <MenuItem key={wt} value={wt}>
            {workflowTypeLabel(wt, tr)}
          </MenuItem>
        ))}
      </Select>
    </FormControl>
  );

  const labSelect =
    scopeOptions.length > 1 ? (
      <FormControl size="small" sx={{ minWidth: 220 }}>
        <InputLabel id="test-masters-lab-label" shrink>
          {tr("scope.laboratorySelectLabel", { ns: "common" })}
        </InputLabel>
        <Select
          labelId="test-masters-lab-label"
          notched
          label={tr("scope.laboratorySelectLabel", { ns: "common" })}
          value={scopeOptions.some((o) => o.code.toUpperCase() === selectedLabCode.toUpperCase()) ? scopeOptions.find((o) => o.code.toUpperCase() === selectedLabCode.toUpperCase())!.code : ""}
          onChange={(e) => updateUrlParam("lab", e.target.value || null)}
          sx={{ minHeight: { xs: 44, sm: undefined } }}
        >
          {scopeOptions.map((opt) => (
            <MenuItem key={opt.code} value={opt.code}>
              {opt.name}
            </MenuItem>
          ))}
        </Select>
      </FormControl>
    ) : undefined;

  const isLoadingFirst = !definitionsLoaded && !definitionsError && definitionsLoading;
  const isSectionsLoading = sectionsState === "loading";
  const showLoadError = (definitionsError && !definitionsLoaded) || sectionsState === "failed";
  const tableLoading = isSectionsLoading || (definitionsLoading && !definitionsLoaded);
  const filtersActive =
    labOptions.length > 0 && (Boolean(searchQuery.trim()) || statusTab !== "all" || typeFilter !== "All");

  return (
    <>
      <LabPage
        title={tr("testMastersRegister.title")}
        titleAside={labSelect}
        actions={
          canManage ? (
            <Button
              ref={addButtonRef}
              variant="contained"
              startIcon={<AddIcon />}
              onClick={openCreateDialog}
              fullWidth={isPhone}
              sx={{ fontWeight: 600, textTransform: "none", whiteSpace: "nowrap", minHeight: { xs: 44, sm: undefined } }}
            >
              {tr("testMastersRegister.addTest")}
            </Button>
          ) : null
        }
        kpis={
          <TestMasterTabs
            showAreas={isFp}
            area={area}
            onAreaChange={(next) => updateUrlParam("area", next)}
            statusTab={statusTab}
            counts={counts}
            isPhone={isPhone}
            loading={tableLoading}
            hideTabs={showLoadError}
            tabsRef={statusTabsRef}
            onStatusChange={(next) => updateUrlParam("status", next)}
          />
        }
      >
        <DraftGuard dirty={anyDirty} guardSearch={false} />
        {message && <Alert severity={message.ok ? "success" : "error"}>{message.text}</Alert>}
        {outageSources.length > 0 && (
          <PartialOutageBanner sources={outageSources} onRetry={handleRefresh} />
        )}
        {sectionsState === "failed" && (
          <LoadErrorAlert message={tr("testMasterPage.sectionsLoadError")} onRetry={handleRefresh} />
        )}
        {definitionsError && (
          <LoadErrorAlert message={tr("testMastersRegister.definitionsLoadError")} onRetry={handleRefresh} />
        )}

        {!showLoadError && (
          <RegisterTable
            tableKey={TABLE_KEY}
            tableState={tableState}
            toolbar={
              <TableToolbar tableKey={TABLE_KEY} tableState={tableState} showSearch={false} defaultColumns={DEFAULT_COLUMNS}>
                <FilterBar
                  embedded
                  search={searchQuery}
                  onSearch={tableState.setSearch}
                  placeholder={tr("testMastersRegister.searchPlaceholder")}
                  searchAriaLabel={tr("testMastersRegister.searchAria")}
                  resultCount={visibleOptions.length}
                  loading={definitionsLoading || isSectionsLoading}
                  refreshing={definitionsLoading || isSectionsLoading}
                  onRefresh={handleRefresh}
                  detailsContainer={isPhone ? filtersPanelEl : undefined}
                >
                  {isPhone ? (
                    <Button
                      variant="outlined"
                      startIcon={<TuneIcon />}
                      aria-expanded={filtersOpen}
                      onClick={() => setFiltersOpen((v) => !v)}
                      sx={{ textTransform: "none", minHeight: 44 }}
                    >
                      {tr("testMastersRegister.filtersButton")}
                    </Button>
                  ) : (
                    typeSelectControl
                  )}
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
            rows={visibleOptions}
            getRowId={(t) => t.id}
            rowActionsLabel={(t) => t.code}
            loading={isLoadingFirst || isSectionsLoading}
            onRowClick={openRecord}
            renderPhoneCard={(t, menuButton) => (
              <Stack spacing={0.75}>
                <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 1 }}>
                  <TestStatusCell test={t} />
                  {menuButton}
                </Box>
                <Link
                  component={RouterLink}
                  to={`${BASE_PATH}/${t.id}`}
                  state={{ from: currentListUrl }}
                  underline="hover"
                  onClick={(e) => e.stopPropagation()}
                  sx={{
                    fontFamily: monospaceFontFamily,
                    fontWeight: 700,
                    fontSize: "0.95rem",
                    alignSelf: "flex-start",
                    display: "inline-flex",
                    alignItems: "center",
                    minHeight: 44
                  }}
                >
                  <Ltr>{t.code}</Ltr>
                </Link>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                  {t.displayName}
                </Typography>
                <Box
                  component="dl"
                  sx={{
                    m: 0,
                    pt: 0.5,
                    display: "grid",
                    gridTemplateColumns: "84px minmax(0, 1fr)",
                    columnGap: 1.5,
                    rowGap: 0.5,
                    fontSize: 13
                  }}
                >
                  <Box component="dt" sx={{ color: "text.secondary" }}>
                    {tr("testMastersRegister.columns.type")}
                  </Box>
                  <Box component="dd" sx={{ m: 0, minWidth: 0 }}>
                    <TestTypeTags test={t} />
                  </Box>
                  {isFp && (
                    <>
                      <Box component="dt" sx={{ color: "text.secondary" }}>
                        {tr("testMastersRegister.columns.areas")}
                      </Box>
                      <Box component="dd" sx={{ m: 0, minWidth: 0 }}>
                        <TestAreasCell test={t} />
                      </Box>
                    </>
                  )}
                </Box>
              </Stack>
            )}
            rowActions={(t) => [
              ...(canManage
                ? [
                    { label: tr("testMasterPage.rowActions.edit"), onClick: () => startEdit(t) },
                    { label: tr("testMasterPage.rowActions.newFromExisting"), onClick: () => startDuplicate(t) },
                    {
                      label: t.isActive
                        ? tr("testMasterPage.rowActions.freeze")
                        : tr("testMasterPage.rowActions.unfreeze"),
                      onClick: () => toggleFreeze(t),
                      danger: t.isActive
                    }
                  ]
                : []),
              ...(canSeeHistory
                ? [{ label: tr("testMastersRegister.rowActions.history"), onClick: () => { captureRowMenuButton(t.id); setHistoryFor(t); } }]
                : [])
            ]}
            empty={
              filtersActive
                ? {
                    title: tr("testMasterPage.emptyTitle"),
                    description: tr("testMasterPage.emptySearchDesc")
                  }
                : {
                    title: tr("testMasterPage.emptyTitle"),
                    description: tr("testMasterPage.emptyDesc"),
                    action: canManage ? (
                      <Button variant="contained" startIcon={<AddIcon />} onClick={openCreateDialog} sx={{ minHeight: { xs: 44, sm: undefined } }}>
                        {tr("testMastersRegister.addTest")}
                      </Button>
                    ) : undefined
                  }
            }
          />
        )}

        {isFp && !showLoadError && (
          <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 1 }}>
            {tr("testMastersRegister.bothAreasNote")}
          </Typography>
        )}
      </LabPage>

      <TestMasterWizard
        open={wizardMode !== null}
        lab={activeLab}
        area={isFp ? area : undefined}
        editingTest={wizardMode?.kind === "edit" ? wizardMode.test : null}
        duplicateFrom={wizardMode?.kind === "duplicate" ? wizardMode.test : null}
        defaultSectionId={myLabSections.length === 1 ? myLabSections[0].sectionId : ""}
        sections={allSections.filter((s) => sectionsState === "loaded" && inLab(s.sectionId))}
        mySections={myLabSections}
        hplcMethods={hplcMethods}
        onCreateWithSteps={addWithSteps}
        onUpdateTest={(id, payload, reason, version, changeControl) =>
          update(id, payload, undefined, undefined, reason, version, changeControl)
        }
        onReloadDefinitions={reload}
        onDirtyChange={dirtyFor.wizard}
        onExited={restoreFocusAfterClose}
        onClose={() => setWizardMode(null)}
        onSaved={(saved, savedModel, mode) => {
          const savedCode = savedModel.code.trim();
          if (mode === "edit") {
            setMessage({ text: tr("testMasterPage.updatedMsg", { code: savedCode }), ok: true });
          } else {
            setMessage({ text: tr("testMasterPage.addedMsg", { code: savedCode }), ok: true });
            // Navigate to the new record only after the wizard closes (Lesson 2).
            if (wizardMode?.kind === "duplicate" && saved?.id != null) {
              setOpenCreatedId(saved.id);
            } else if (!isFp && saved?.id != null && savedModel.steps.length === 0) {
              setOpenCreatedId(saved.id);
            }
          }
        }}
      />

      <ChangeReasonDialog
        open={pendingReasonAction !== null}
        title={
          pendingReasonAction
            ? pendingReasonAction.test.isActive
              ? tr("testMasterPage.freezeDialogTitle", { code: pendingReasonAction.test.code })
              : tr("testMasterPage.unfreezeDialogTitle", { code: pendingReasonAction.test.code })
            : tr("testMasterPage.reasonFallbackTitle")
        }
        message={
          pendingReasonAction?.test.isActive
            ? tr("testMasterPage.freezeDialogMessage")
            : tr("testMasterPage.unfreezeDialogMessage")
        }
        confirmText={
          pendingReasonAction?.test.isActive
            ? tr("testMasterPage.rowActions.freeze")
            : tr("testMasterPage.rowActions.unfreeze")
        }
        loading={reasonSaving}
        error={reasonDialogError}
        onDirtyChange={dirtyFor.reason}
        onConfirm={confirmReasonAction}
        onCancel={() => {
          if (!reasonSaving) {
            setPendingReasonAction(null);
            setReasonDialogError(null);
            restoreFocusAfterClose();
          }
        }}
      />
      {freezeGate.prompt}

      <AuditHistoryDialog
        open={historyFor != null}
        onClose={() => {
          setHistoryFor(null);
          restoreFocusAfterClose();
        }}
        entityName="TestDefinition"
        entityId={historyFor?.id ?? null}
        recordName={historyFor?.code}
        note={tr("testMasterRecord.historyStepsNote")}
      />
    </>
  );
}
