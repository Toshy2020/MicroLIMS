import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { useTableState } from "../../../components/lab/table/useTableState";
import { useOptionalAuth } from "../../../contexts/AuthContext";
import { useChangeControlGate } from "../../../hooks/useChangeControlGate";
import { useTestDefinitions, type TestDefinitionOption } from "../../../hooks/useTestDefinitions";
import { useTranslation } from "../../../i18n";
import { PERMISSIONS } from "../../../routes/routes";
import { getMySections, getSections, type LaboratorySection } from "../../../services/laboratorySectionService";
import { HplcMethodService, type HplcMethodListItem } from "./services/HplcMethodService";
import { areaIncludes, type PageArea } from "./testMasterArea";
import { FP_SECTION_CODE, WORKFLOW_TYPES_BY_LAB, type TestMasterLab } from "./testMaster/testMasterConstants";
import {
  isChemistryLabCode,
  labKindForSectionCode,
  matchesStatusTab,
  parseStatusTab,
  type TestStatusTab
} from "./testMaster/testMasterRegisterHelpers";

export const TEST_MASTER_TABLE_KEY = "labConfig.testMaster";
export const TEST_MASTER_DEFAULT_COLUMNS = ["isActive", "code", "displayName", "type", "areas"];
const TABLE_DEFAULTS = { columns: TEST_MASTER_DEFAULT_COLUMNS, sort: { key: "code", direction: "asc" as const } };
const TABLE_OPTIONS = { ignoreParams: ["lab", "area", "status", "test"] };
const OPEN_TEST_PARAM = "test";
export const TEST_MASTER_BASE_PATH = "/laboratory-configuration/test-master";

export function useTestMasterRegisterState(initialLabProp?: TestMasterLab, initialAreaProp?: PageArea) {
  const { t: tr } = useTranslation("masterData");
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

  const tableState = useTableState(TEST_MASTER_TABLE_KEY, TABLE_DEFAULTS, TABLE_OPTIONS);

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

  const testParam = searchParams.get(OPEN_TEST_PARAM);
  useEffect(() => {
    if (testParam !== null && /^\d+$/.test(testParam)) {
      const next = new URLSearchParams(searchParams);
      next.delete(OPEN_TEST_PARAM);
      const q = next.toString();
      navigate(`${TEST_MASTER_BASE_PATH}/${testParam}`, {
        replace: true,
        state: { from: `${TEST_MASTER_BASE_PATH}${q ? `?${q}` : ""}` }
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
    navigate(`${TEST_MASTER_BASE_PATH}/${nextId}`, { state: { from: currentListUrl } });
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

  const captureRowMenuButton = (id: number, anchor?: HTMLElement) => {
    if (anchor) {
      restoreFocusRef.current = anchor;
      return;
    }
    const rowEl = document.querySelector<HTMLElement>(`[data-row-id="${id}"] button`);
    if (rowEl) restoreFocusRef.current = rowEl;
  };

  const openCreateDialog = () => {
    setMessage(null);
    restoreFocusRef.current = addButtonRef.current;
    setWizardMode({ kind: "create" });
  };

  const startEdit = (t: TestDefinitionOption, anchor?: HTMLElement) => {
    setMessage(null);
    captureRowMenuButton(t.id, anchor);
    setWizardMode({ kind: "edit", test: t });
  };

  const startDuplicate = (t: TestDefinitionOption, anchor?: HTMLElement) => {
    setMessage(null);
    captureRowMenuButton(t.id, anchor);
    setWizardMode({ kind: "duplicate", test: t });
  };

  const toggleFreeze = (t: TestDefinitionOption, anchor?: HTMLElement) => {
    setMessage(null);
    setReasonDialogError(null);
    captureRowMenuButton(t.id, anchor);
    setPendingReasonAction({ kind: "freeze", test: t });
  };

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
      navigate(`${TEST_MASTER_BASE_PATH}/${t.id}`, { state: { from: currentListUrl } });
    },
    [navigate, currentListUrl]
  );

  return {
    canManage,
    canSeeHistory,
    tableState,
    allSections,
    sectionsState,
    hplcMethods,
    definitionsLoading,
    definitionsLoaded,
    definitionsError,
    addWithSteps,
    update,
    reload,
    scopeOptions,
    requestedLabCode,
    selectedLabCode,
    labUnavailable,
    activeLab,
    isFp,
    area,
    statusTab,
    searchQuery,
    typeFilter,
    workflowTypes,
    inLab,
    labOptions,
    counts,
    visibleOptions,
    updateUrlParam,
    message,
    setMessage,
    pendingReasonAction,
    setPendingReasonAction,
    reasonSaving,
    reasonDialogError,
    setReasonDialogError,
    historyFor,
    setHistoryFor,
    wizardMode,
    setWizardMode,
    setOpenCreatedId,
    dirtyFor,
    anyDirty,
    currentListUrl,
    statusTabsRef,
    addButtonRef,
    restoreFocusAfterClose,
    captureRowMenuButton,
    openCreateDialog,
    startEdit,
    startDuplicate,
    toggleFreeze,
    freezeGate,
    confirmReasonAction,
    handleRefresh,
    outageSources,
    myLabSections,
    openRecord
  };
}
