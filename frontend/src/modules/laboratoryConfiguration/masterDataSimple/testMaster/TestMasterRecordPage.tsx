import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Alert,
  Box,
  Breadcrumbs,
  FormControl,
  Link,
  MenuItem,
  Select,
  Skeleton,
  Stack,
  Tab,
  Tabs,
  Typography,
  useMediaQuery,
  useTheme
} from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import { Link as RouterLink, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { AuditHistoryList } from "../../../../components/AuditHistoryDialog";
import { useBreadcrumb } from "../../../../components/breadcrumbContext";
import { DirectionalIcon } from "../../../../components/DirectionalIcon";
import { DraftGuard } from "../../../../components/DraftGuard";
import { LoadErrorAlert } from "../../../../components/LoadErrorAlert";
import { LabPage, PartialOutageBanner } from "../../../../components/lab";
import { useOptionalAuth } from "../../../../contexts/AuthContext";
import { useChangeControlGate } from "../../../../hooks/useChangeControlGate";
import { useFocusPageHeading } from "../../../../hooks/useFocusHeading";
import type { TestDefinitionOption } from "../../../../hooks/useTestDefinitions";
import { useTranslation } from "../../../../i18n";
import { AccessNotAvailable } from "../../../../pages/AccessNotAvailable";
import { PERMISSIONS } from "../../../../routes/routes";
import { masterDataOptions } from "../../../../services/masterDataOptions";
import { backTo, positiveInt } from "../../../retention/pageAddress";
import { TestItemsPanel } from "../TestItemsPanel";
import type { PageArea } from "../testMasterArea";
import { FP_SECTION_CODE, WORKFLOW_TYPES_BY_LAB } from "./testMasterConstants";
import { TestStatusCell } from "./TestMasterCells";
import { TestMasterOverviewSection } from "./TestMasterOverviewSection";
import { TestMasterRecordActions } from "./TestMasterRecordActions";
import { TestMasterRecordDialogs } from "./TestMasterRecordDialogs";
import { labKindForSectionCode, workflowTypeLabel } from "./testMasterRegisterHelpers";
import { TestStageReplicatesSection } from "./TestStageReplicatesSection";
import { useTestMasterRecordData } from "./useTestMasterRecordData";
import { WorkflowStepsSection } from "./WorkflowStepsSection";
import { isStepDrivenWorkflow } from "./workflowStepTypes";

const LIST = "/laboratory-configuration/test-master";
type RecordTab = "overview" | "steps" | "items" | "history";

function areaFromBackUrl(back: string): PageArea {
  const qIndex = back.indexOf("?");
  if (qIndex === -1) return "fp";
  const area = new URLSearchParams(back.slice(qIndex + 1)).get("area");
  return area === "rmpm" ? "rmpm" : "fp";
}

export function TestMasterRecordPage() {
  const { id: rawId = "" } = useParams();
  const back = backTo(LIST, useLocation().state);
  const id = positiveInt(rawId);

  if (id === undefined) {
    return <AccessNotAvailable />;
  }

  return <TestMasterRecord key={id} id={id} back={back} />;
}

function TestMasterRecord({ id, back }: { id: number; back: string }) {
  const { t } = useTranslation("masterData");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const auth = useOptionalAuth();
  const canManage = auth?.permissions.includes(PERMISSIONS.MASTER_DATA_MANAGE) ?? false;
  const canSeeHistory = auth?.permissions.includes(PERMISSIONS.AUDIT_VIEW) ?? false;
  const viewsEverySection = auth?.permissions.includes(PERMISSIONS.SECTIONS_VIEW_ALL) ?? false;

  const {
    definitions,
    allSections,
    mySections,
    mySectionsError,
    hplcMethods,
    solutionNames,
    materialNames,
    outageSources,
    loading,
    loadError,
    stepCount,
    setStepCount,
    itemCount,
    setItemCount,
    loadRecord
  } = useTestMasterRecordData(id);
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null);

  const [wizardMode, setWizardMode] = useState<{ kind: "edit" | "duplicate"; test: TestDefinitionOption } | null>(null);
  const [freezeTarget, setFreezeTarget] = useState<TestDefinitionOption | null>(null);
  const [freezeSaving, setFreezeSaving] = useState(false);
  const [freezeError, setFreezeError] = useState<string | null>(null);
  const moreButtonRef = useRef<HTMLButtonElement | null>(null);
  const editButtonRef = useRef<HTMLButtonElement | null>(null);
  const duplicateButtonRef = useRef<HTMLButtonElement | null>(null);
  const freezeButtonRef = useRef<HTMLButtonElement | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);

  const [dirty, setDirty] = useState<Record<string, boolean>>({});
  const dirtySetter = useCallback(
    (name: string) => (value: boolean) =>
      setDirty((prev) => (Boolean(prev[name]) === value ? prev : { ...prev, [name]: value })),
    []
  );
  const [dirtyFor] = useState(() => ({
    wizard: dirtySetter("wizard"),
    steps: dirtySetter("steps"),
    stages: dirtySetter("stages"),
    reason: dirtySetter("reason")
  }));
  const anyDirty = Object.values(dirty).some(Boolean);

  // Navigate to a duplicated test only once the wizard has closed and nothing is unsaved (Lesson 2).
  const [createdCopyId, setCreatedCopyId] = useState<number | null>(null);
  useEffect(() => {
    if (createdCopyId === null || wizardMode !== null || anyDirty) return;
    const nextId = createdCopyId;
    setCreatedCopyId(null);
    navigate(`${LIST}/${nextId}`, { state: { from: back } });
  }, [createdCopyId, wizardMode, anyDirty, navigate, back]);

  const focusedOnceRef = useRef(false);

  const test = useMemo(() => definitions?.find((d) => d.id === id) ?? null, [definitions, id]);
  const fpSectionId = useMemo(
    () => allSections.find((s) => s.sectionCode === FP_SECTION_CODE)?.sectionId ?? null,
    [allSections]
  );
  const sectionObj = useMemo(
    () => allSections.find((s) => s.sectionId === test?.sectionId) ?? null,
    [allSections, test?.sectionId]
  );
  const labCode =
    sectionObj?.sectionCode ?? test?.section?.code ?? (fpSectionId != null && test?.sectionId === fpSectionId ? FP_SECTION_CODE : "MICRO");
  const activeLab = labKindForSectionCode(labCode);
  const isFp = activeLab === "fp";
  const wizardArea: PageArea | undefined = !isFp
    ? undefined
    : test?.physchemArea === "FinishedProduct"
      ? "fp"
      : test?.physchemArea === "RawPackaging"
        ? "rmpm"
        : areaFromBackUrl(back);

  const stepDriven = test ? isStepDrivenWorkflow(test.workflowType) : false;
  const isStagedChemistry = Boolean(
    test && isFp && test.workflowType !== "Titration" && test.workflowType !== "UvSpectrophotometry"
  );
  const rawTab = searchParams.get("tab");
  const defaultTab: RecordTab = stepDriven ? "steps" : "overview";
  const tab: RecordTab =
    rawTab === "overview" || rawTab === "items" || rawTab === "history"
      ? rawTab
      : rawTab === "steps" && stepDriven
        ? "steps"
        : defaultTab;

  const setTab = useCallback(
    (next: RecordTab) => {
      setSearchParams(
        (prev) => {
          const params = new URLSearchParams(prev);
          params.set("tab", next);
          return params;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  useBreadcrumb(test ? test.code : null, false, true);

  const focusPageHeading = useFocusPageHeading(loading ? "loading" : test ? `ready-${test.id}` : "missing");
  useEffect(() => {
    if (!focusedOnceRef.current) {
      focusedOnceRef.current = true;
      focusPageHeading();
    }
  }, [focusPageHeading]);

  const freezeGate = useChangeControlGate({
    sectionId: freezeTarget?.sectionId ?? null,
    recordKey: freezeTarget ? `test-${freezeTarget.id}` : null
  });

  const restoreFocus = useCallback(() => {
    const el = restoreFocusRef.current;
    restoreFocusRef.current = null;
    window.setTimeout(() => {
      if (el && document.contains(el)) el.focus();
      else editButtonRef.current?.focus();
    }, 0);
  }, []);

  const confirmFreeze = async (reason: string) => {
    if (!freezeTarget) return;
    setFreezeSaving(true);
    setFreezeError(null);
    try {
      const target = freezeTarget;
      await freezeGate.run((cc) =>
        target.isActive
          ? cc
            ? masterDataOptions.freezeTestDefinition(target.id, target.version, reason, cc)
            : masterDataOptions.freezeTestDefinition(target.id, target.version, reason)
          : cc
            ? masterDataOptions.unfreezeTestDefinition(target.id, target.version, reason, cc)
            : masterDataOptions.unfreezeTestDefinition(target.id, target.version, reason)
      );
      setMessage({
        text: target.isActive
          ? t("testMasterPage.frozenMsg", { code: target.code })
          : t("testMasterPage.unfrozenMsg", { code: target.code }),
        ok: true
      });
      setFreezeTarget(null);
      restoreFocus();
      await loadRecord();
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } } };
      setFreezeError(err?.response?.data?.message ?? t("testMasterPage.changeError"));
    } finally {
      setFreezeSaving(false);
    }
  };

  const backLink = (crumb?: string): ReactNode => (
    <Breadcrumbs
      aria-label={t("breadcrumb.label", { ns: "common" })}
      separator={<DirectionalIcon><ChevronRightIcon sx={{ fontSize: 16 }} /></DirectionalIcon>}
      sx={{ fontSize: 13 }}
    >
      <Link
        component={RouterLink}
        to={back}
        sx={{ display: "inline-flex", alignItems: "center", gap: 0.5, py: 0.5, minHeight: { xs: 44, sm: 24 } }}
      >
        <DirectionalIcon><ArrowBackIcon sx={{ fontSize: 16 }} /></DirectionalIcon>
        {t("testMastersRegister.title")}
      </Link>
      <Box component="span" aria-current="page" sx={{ color: "text.secondary" }}>
        {crumb ?? t("testMastersRegister.title")}
      </Box>
    </Breadcrumbs>
  );

  // Point 3: wait for laboratories before showing the record; show error with Retry if labs fail.
  if ((loading && !definitions) || (!viewsEverySection && mySections === null && !mySectionsError)) {
    return (
      <LabPage title={t("testMastersRegister.title")} lead={backLink()}>
        <Skeleton variant="rounded" height={110} />
        <Skeleton variant="rounded" height={240} />
      </LabPage>
    );
  }
  if (loadError && !definitions) {
    return (
      <LabPage title={t("testMastersRegister.title")} lead={backLink()}>
        <LoadErrorAlert message={loadError} onRetry={() => void loadRecord()} />
      </LabPage>
    );
  }
  if (!viewsEverySection && mySectionsError && mySections === null) {
    return (
      <LabPage title={t("testMastersRegister.title")} lead={backLink()}>
        <LoadErrorAlert message={t("testMasterRecord.labsLoadError")} onRetry={() => void loadRecord()} />
      </LabPage>
    );
  }
  if (!test) {
    return <AccessNotAvailable />;
  }
  if (!viewsEverySection && mySections !== null && !mySections.some((s) => s.sectionId === test.sectionId)) {
    return <AccessNotAvailable />;
  }

  const labName = sectionObj?.sectionName ?? test.section?.name ?? labCode;
  const hplcMethod = hplcMethods.find((m) => m.id === test.hplcMethodId);
  const hplcMethodName = hplcMethod ? `${hplcMethod.name} (${hplcMethod.abbreviation})` : null;
  const inLab = (sid?: number | null) =>
    isFp ? fpSectionId !== null && sid === fpSectionId : sid !== fpSectionId;
  const labSections = allSections.filter((s) => inLab(s.sectionId));
  const myLabSections = (mySections ?? []).filter((s) => inLab(s.sectionId));

  const tabOptions: { value: RecordTab; label: string }[] = [
    { value: "overview", label: t("testMasterRecord.tabs.overview") },
    ...(stepDriven
      ? [{ value: "steps" as const, label: stepCount != null ? t("testMasterRecord.tabs.stepsCount", { count: stepCount }) : t("testMasterRecord.tabs.steps") }]
      : []),
    { value: "items", label: itemCount != null ? t("testMasterRecord.tabs.itemsCount", { count: itemCount }) : t("testMasterRecord.tabs.items") },
    { value: "history", label: t("testMasterRecord.tabs.history") }
  ];

  return (
    <LabPage
      title={`${test.code} · ${test.displayName}`}
      lead={backLink(test.code)}
      actions={
        <TestMasterRecordActions
          test={test}
          canManage={canManage}
          editButtonRef={editButtonRef}
          duplicateButtonRef={duplicateButtonRef}
          freezeButtonRef={freezeButtonRef}
          moreButtonRef={moreButtonRef}
          restoreFocusRef={restoreFocusRef}
          onEdit={() => setWizardMode({ kind: "edit", test })}
          onDuplicate={() => setWizardMode({ kind: "duplicate", test })}
          onFreezeToggle={() => {
            setFreezeError(null);
            setFreezeTarget(test);
          }}
        />
      }
    >
      <DraftGuard dirty={anyDirty} guardSearch={false} />
      <Stack direction="row" spacing={1.25} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap", mt: -1 }}>
        <TestStatusCell test={test} />
        <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: "tabular-nums" }}>
          {[labName, workflowTypeLabel(test.workflowType, t), itemCount != null ? t("testMasterRecord.linkedItemsMeta", { count: itemCount }) : null]
            .filter(Boolean)
            .join(" · ")}
        </Typography>
      </Stack>

      {outageSources.length > 0 && <PartialOutageBanner sources={outageSources} onRetry={() => void loadRecord()} />}
      {loadError && <LoadErrorAlert message={loadError} onRetry={() => void loadRecord()} />}
      {message && <Alert severity={message.ok ? "success" : "error"}>{message.text}</Alert>}

      {isPhone && tabOptions.length >= 4 ? (
        <FormControl fullWidth size="small">
          <Select<RecordTab>
            value={tab}
            onChange={(e) => setTab(e.target.value as RecordTab)}
            inputProps={{ "aria-label": t("testMasterRecord.tabsAria") }}
            sx={{ minHeight: 44 }}
          >
            {tabOptions.map((opt) => (
              <MenuItem key={opt.value} value={opt.value} sx={{ minHeight: 44 }}>
                {opt.label}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
      ) : (
        <Box sx={{ borderBottom: 1, borderColor: "divider" }}>
          <Tabs value={tab} onChange={(_, next: RecordTab) => setTab(next)} aria-label={t("testMasterRecord.tabsAria")}>
            {tabOptions.map((opt) => (
              <Tab key={opt.value} value={opt.value} label={opt.label} sx={{ textTransform: "none", minHeight: { xs: 44, sm: undefined } }} />
            ))}
          </Tabs>
        </Box>
      )}

      {tab === "overview" && (
        <Stack spacing={2.5}>
          <TestMasterOverviewSection
            test={test}
            labName={labName}
            isFp={isFp}
            hplcMethodName={hplcMethodName}
            solutionNames={solutionNames}
            materialNames={materialNames}
          />
          {isStagedChemistry && (
            <TestStageReplicatesSection
              testDefinitionId={test.id}
              sectionId={test.sectionId ?? null}
              canManage={canManage}
              onDirtyChange={dirtyFor.stages}
            />
          )}
        </Stack>
      )}

      {tab === "steps" && stepDriven && (
        <WorkflowStepsSection
          test={test}
          workflowTypes={WORKFLOW_TYPES_BY_LAB[activeLab]}
          mode="dialog"
          canManage={canManage}
          onWorkflowTypeChanged={() => void loadRecord()}
          onDirtyChange={dirtyFor.steps}
          onStepsLoaded={(rows) => setStepCount(rows.length)}
        />
      )}

      {tab === "items" && <TestItemsPanel testId={test.id} variant="table" onTotalChange={setItemCount} />}

      {tab === "history" && (
        canSeeHistory ? (
          <AuditHistoryList entityName="TestDefinition" entityId={test.id} note={t("testMasterRecord.historyStepsNote")} />
        ) : (
          <Alert severity="info">{t("testMasterRecord.historyNoPermission")}</Alert>
        )
      )}

      <TestMasterRecordDialogs
        test={test}
        activeLab={activeLab}
        area={wizardArea}
        labSections={labSections}
        myLabSections={myLabSections}
        hplcMethods={hplcMethods}
        wizardMode={wizardMode}
        freezeTarget={freezeTarget}
        freezeSaving={freezeSaving}
        freezeError={freezeError}
        freezePrompt={freezeGate.prompt}
        onWizardDirtyChange={dirtyFor.wizard}
        onReasonDirtyChange={dirtyFor.reason}
        onWizardExited={restoreFocus}
        onWizardClose={() => setWizardMode(null)}
        onReloadRecord={loadRecord}
        onFreezeConfirm={confirmFreeze}
        onFreezeCancel={() => {
          if (!freezeSaving) {
            setFreezeTarget(null);
            setFreezeError(null);
            restoreFocus();
          }
        }}
        onWizardSaved={(createdId, savedCode, mode) => {
          if (mode === "edit") {
            setMessage({ text: t("testMasterPage.updatedMsg", { code: savedCode }), ok: true });
          } else if (createdId != null) {
            setMessage({ text: t("testMasterPage.addedMsg", { code: savedCode }), ok: true });
            setCreatedCopyId(createdId);
          }
        }}
      />
    </LabPage>
  );
}
