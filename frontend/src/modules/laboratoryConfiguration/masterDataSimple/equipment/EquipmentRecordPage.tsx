import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Alert, Box, Breadcrumbs, Button, Link, Menu, MenuItem, Skeleton, Stack, Tab, Tabs, Typography, useMediaQuery, useTheme } from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import ArrowForwardIcon from "@mui/icons-material/ArrowForward";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import MoreVertIcon from "@mui/icons-material/MoreVert";
import axios from "axios";
import { Link as RouterLink, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { AuditHistoryList } from "../../../../components/AuditHistoryDialog";
import { useBreadcrumb } from "../../../../components/breadcrumbContext";
import { DirectionalIcon } from "../../../../components/DirectionalIcon";
import { DraftGuard } from "../../../../components/DraftGuard";
import { LoadErrorAlert } from "../../../../components/LoadErrorAlert";
import { LabPage } from "../../../../components/lab";
import { useOptionalAuth } from "../../../../contexts/AuthContext";
import { useFocusPageHeading } from "../../../../hooks/useFocusHeading";
import { useLaboratorySections } from "../../../../hooks/useLaboratorySections";
import { useTranslation } from "../../../../i18n";
import { AccessNotAvailable } from "../../../../pages/AccessNotAvailable";
import { PERMISSIONS } from "../../../../routes/routes";
import { getMySections, type LaboratorySection } from "../../../../services/laboratorySectionService";
import { getErrorMessage } from "../../../../utils/errorMessage";
import { formatLabCalendarDate } from "../../../../utils/formatDate";
import { EquipmentInventoryService } from "../../../inventory/equipment/services/EquipmentInventoryService";
import type { EquipmentItem } from "../../../inventory/equipment/types/equipmentTypes";
import { backTo, positiveInt } from "../../../retention/pageAddress";
import { EquipmentWizard } from "../equipmentWizard/EquipmentWizard";
import {
  EquipmentConfigurationService,
  type AutoclaveProgram,
  type AutoclaveProgramHistory,
  type ConfiguredEquipmentSummary,
  type IncubatorSetPointHistory
} from "../services/EquipmentConfigurationService";
import { AutoclaveProgramDialog } from "./AutoclaveProgramDialog";
import { AutoclaveProgramHistoryDialog } from "./AutoclaveProgramHistoryDialog";
import { AutoclaveProgramsSection } from "./AutoclaveProgramsSection";
import { AutoclaveProgramStatusDialog } from "./AutoclaveProgramStatusDialog";
import { ChangeSetPointDialog } from "./ChangeSetPointDialog";
import { ChemistryInstrumentDialog } from "./ChemistryInstrumentDialog";
import { isChemistryEquipmentType, normalizeEquipmentTypeValue } from "./equipmentConstants";
import { ChemistrySettingsSection, IncubatorSettingsSection, OtherMicroSettingsSection, SetPointHistoryTable } from "./EquipmentRecordSections";
import { EquipmentStatusCell } from "./EquipmentSettingsCells";

const LIST = "/laboratory-configuration/equipment";

export function EquipmentRecordPage() {
  const { id: rawId = "" } = useParams();
  const back = backTo(LIST, useLocation().state);
  const id = positiveInt(rawId);

  if (id === undefined) {
    return <AccessNotAvailable />;
  }

  return <EquipmentRecord key={id} id={id} back={back} />;
}

function EquipmentRecord({ id, back }: { id: number; back: string }) {
  const { t } = useTranslation("masterData");
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down("sm"));
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const auth = useOptionalAuth();
  const canManage = auth?.permissions.includes(PERMISSIONS.MASTER_DATA_MANAGE) ?? false;
  const canSeeHistory = auth?.permissions.includes(PERMISSIONS.AUDIT_VIEW) ?? false;
  const { sectionName } = useLaboratorySections();
  const tab = searchParams.get("tab") === "history" ? "history" : "main";

  const [summary, setSummary] = useState<ConfiguredEquipmentSummary[] | null>(null);
  const [inventory, setInventory] = useState<EquipmentItem[] | null>(null);
  const [mySections, setMySections] = useState<LaboratorySection[] | null>(null);
  const [rules, setRules] = useState<string[] | null>(null);
  const [rulesError, setRulesError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [setPointHistory, setSetPointHistory] = useState<IncubatorSetPointHistory[] | null>(null);
  const [spLoading, setSpLoading] = useState(false);
  const [spError, setSpError] = useState<string | null>(null);
  const [programs, setPrograms] = useState<AutoclaveProgram[] | null>(null);
  const [progLoading, setProgLoading] = useState(false);
  const [progError, setProgError] = useState<string | null>(null);

  const [moreAnchor, setMoreAnchor] = useState<HTMLElement | null>(null);
  const moreButtonRef = useRef<HTMLButtonElement | null>(null);
  const restoreMoreFocusRef = useRef(false);
  const [setPointOpen, setSetPointOpen] = useState(false);
  // The record as it was when the window opened: a reload of the page must not move the version the form was filled from.
  const [chemTarget, setChemTarget] = useState<ConfiguredEquipmentSummary | null>(null);
  const [wizardMode, setWizardMode] = useState<"edit" | "copy" | null>(null);
  const [programDialog, setProgramDialog] = useState<{ program: AutoclaveProgram | null } | null>(null);
  const [statusProgram, setStatusProgram] = useState<AutoclaveProgram | null>(null);
  const [progHistory, setProgHistory] = useState<{ open: boolean; program: AutoclaveProgram | null; loading: boolean; rows: AutoclaveProgramHistory[] | null; error: string | null }>({ open: false, program: null, loading: false, rows: null, error: null });

  const [dirty, setDirty] = useState<Record<string, boolean>>({});
  const dirtySetter = useCallback(
    (name: string) => (value: boolean) => setDirty((prev) => (Boolean(prev[name]) === value ? prev : { ...prev, [name]: value })),
    []
  );
  const [dirtyFor] = useState(() => ({
    setPoint: dirtySetter("setPoint"),
    program: dirtySetter("program"),
    status: dirtySetter("status"),
    chemistry: dirtySetter("chemistry"),
    wizard: dirtySetter("wizard")
  }));

  // The new record opens only once the wizard has closed: until then the page still counts as unsaved.
  const [createdCopyId, setCreatedCopyId] = useState<number | null>(null);
  const anyDirty = Object.values(dirty).some(Boolean);
  useEffect(() => {
    if (createdCopyId === null || wizardMode !== null || anyDirty) return;
    navigate(`${LIST}/${createdCopyId}`, { state: { from: back } });
  }, [createdCopyId, wizardMode, anyDirty, navigate, back]);

  const activeIdRef = useRef(id);
  activeIdRef.current = id;
  const abortRef = useRef<AbortController | null>(null);
  const spAbortRef = useRef<AbortController | null>(null);
  const progAbortRef = useRef<AbortController | null>(null);
  const histAbortRef = useRef<AbortController | null>(null);
  const focusedOnceRef = useRef(false);

  const restoreMoreFocus = useCallback(() => {
    if (restoreMoreFocusRef.current) {
      restoreMoreFocusRef.current = false;
      moreButtonRef.current?.focus();
    }
  }, []);

  const loadRecord = useCallback(async () => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const reqId = id;
    setLoading(true);
    setLoadError(null);
    setRulesError(null);
    try {
      const [sum, inv, secs, r] = await Promise.all([
        EquipmentConfigurationService.getConfiguredSummary(controller.signal),
        EquipmentInventoryService.getAll(controller.signal).catch(() => null),
        getMySections(controller.signal).catch(() => null),
        EquipmentConfigurationService.getEquipmentRules(controller.signal).catch(() => null)
      ]);
      if (controller.signal.aborted || activeIdRef.current !== reqId) return;
      setSummary(sum);
      if (inv !== null) setInventory(inv);
      if (secs !== null) setMySections(secs);
      if (r !== null) { setRules(r.dataSystemRequiredTypes); setRulesError(null); }
      else setRulesError(t("equipmentSettings.rulesLoadError"));
    } catch (err: unknown) {
      if (controller.signal.aborted || axios.isCancel(err) || activeIdRef.current !== reqId) return;
      setLoadError(getErrorMessage(err, t("equipmentSettings.record.loadError")));
    } finally {
      if (!controller.signal.aborted && activeIdRef.current === reqId) setLoading(false);
    }
  }, [id, t]);

  useEffect(() => {
    void loadRecord();
    return () => {
      abortRef.current?.abort();
      spAbortRef.current?.abort();
      progAbortRef.current?.abort();
      histAbortRef.current?.abort();
    };
  }, [loadRecord]);

  const equipment = useMemo(() => summary?.find((e) => e.id === id) ?? null, [summary, id]);
  const normType = equipment ? normalizeEquipmentTypeValue(equipment.type) : "";
  const isIncubator = normType === "Incubator";
  const isAutoclave = normType === "Autoclave";
  const isChemistry = equipment ? isChemistryEquipmentType(equipment.type) : false;

  useBreadcrumb(equipment ? equipment.code : null, false, true);

  const focusPageHeading = useFocusPageHeading(loading ? "loading" : equipment ? `ready-${equipment.id}` : "missing");
  useEffect(() => {
    if (!focusedOnceRef.current) {
      focusedOnceRef.current = true;
      focusPageHeading();
    }
  }, [focusPageHeading]);

  const loadSetPointHistory = useCallback(async () => {
    spAbortRef.current?.abort();
    const controller = new AbortController();
    spAbortRef.current = controller;
    const reqId = id;
    setSpLoading(true);
    setSpError(null);
    try {
      const rows = await EquipmentConfigurationService.getSetPointHistory(reqId, controller.signal);
      if (!controller.signal.aborted && activeIdRef.current === reqId) {
        setSetPointHistory(Array.isArray(rows) ? rows : []);
      }
    } catch (err: unknown) {
      if (controller.signal.aborted || axios.isCancel(err) || activeIdRef.current !== reqId) return;
      setSpError(getErrorMessage(err, t("equipmentSettings.record.incubator.loadError")));
    } finally {
      if (!controller.signal.aborted && activeIdRef.current === reqId) setSpLoading(false);
    }
  }, [id, t]);

  const loadPrograms = useCallback(async () => {
    progAbortRef.current?.abort();
    const controller = new AbortController();
    progAbortRef.current = controller;
    const reqId = id;
    setProgLoading(true);
    setProgError(null);
    try {
      const rows = await EquipmentConfigurationService.getAutoclavePrograms(reqId, undefined, controller.signal);
      if (!controller.signal.aborted && activeIdRef.current === reqId) {
        setPrograms(Array.isArray(rows) ? rows : []);
      }
    } catch (err: unknown) {
      if (controller.signal.aborted || axios.isCancel(err) || activeIdRef.current !== reqId) return;
      setProgError(getErrorMessage(err, t("equipmentSettings.record.autoclave.loadError")));
    } finally {
      if (!controller.signal.aborted && activeIdRef.current === reqId) setProgLoading(false);
    }
  }, [id, t]);

  useEffect(() => {
    if (isIncubator) void loadSetPointHistory();
    if (isAutoclave) void loadPrograms();
  }, [isIncubator, isAutoclave, loadSetPointHistory, loadPrograms]);

  const openProgramHistory = useCallback(async (program: AutoclaveProgram) => {
    histAbortRef.current?.abort();
    const controller = new AbortController();
    histAbortRef.current = controller;
    setProgHistory({ open: true, program, loading: true, rows: null, error: null });
    try {
      const rows = await EquipmentConfigurationService.getAutoclaveProgramHistory(program.id, controller.signal);
      if (!controller.signal.aborted) {
        setProgHistory({ open: true, program, loading: false, rows: Array.isArray(rows) ? rows : [], error: null });
      }
    } catch (err: unknown) {
      if (controller.signal.aborted || axios.isCancel(err)) return;
      setProgHistory({ open: true, program, loading: false, rows: null, error: getErrorMessage(err, t("equipmentSettings.record.autoclave.historyLoadError")) });
    }
  }, [t]);

  const setTab = useCallback(
    (next: "main" | "history") => {
      setSearchParams(
        (p) => {
          const n = new URLSearchParams(p);
          if (next === "main") n.delete("tab");
          else n.set("tab", next);
          return n;
        },
        { replace: true }
      );
    },
    [setSearchParams]
  );

  const backLink = (crumb?: string): ReactNode => (
    <Breadcrumbs aria-label={t("breadcrumb.label", { ns: "common" })} separator={<DirectionalIcon><ChevronRightIcon sx={{ fontSize: 16 }} /></DirectionalIcon>} sx={{ fontSize: 13 }}>
      <Link component={RouterLink} to={back} sx={{ display: "inline-flex", alignItems: "center", gap: 0.5, py: 0.5, minHeight: { xs: 44, sm: 24 } }}>
        <DirectionalIcon><ArrowBackIcon sx={{ fontSize: 16 }} /></DirectionalIcon>
        {t("equipmentSettings.title")}
      </Link>
      <Box component="span" aria-current="page" sx={{ color: "text.secondary" }}>{crumb ?? t("equipmentSettings.title")}</Box>
    </Breadcrumbs>
  );

  if (loading && !summary) {
    return (
      <LabPage title={t("equipmentSettings.title")} lead={backLink()}>
        <Skeleton variant="rounded" height={120} />
        <Skeleton variant="rounded" height={240} />
      </LabPage>
    );
  }
  if (loadError && !summary) {
    return (
      <LabPage title={t("equipmentSettings.title")} lead={backLink()}>
        <LoadErrorAlert message={loadError} onRetry={() => void loadRecord()} />
      </LabPage>
    );
  }
  if (!equipment) {
    return <AccessNotAvailable />;
  }

  const labLabel = equipment.sectionName || equipment.section?.sectionName || equipment.section?.name || sectionName(equipment.sectionId) || t("common.dash");
  const locationLabel = equipment.inventoryLocation || equipment.location || t("common.dash");
  const registerPath = equipment.equipmentInventoryId != null ? `/inventory/equipment/${equipment.equipmentInventoryId}` : "/inventory/equipment";
  const configuredCodes = new Set((summary ?? []).map((e) => e.code.toLowerCase()));
  const linkedElsewhere = (summary ?? []).flatMap((e) => (e.id !== equipment.id && e.equipmentInventoryId != null ? [e.equipmentInventoryId] : []));

  const primaryAction = !canManage ? null : isIncubator ? (
    { label: t("equipmentSettings.record.incubator.changeSetPoint"), onClick: () => setSetPointOpen(true) }
  ) : isAutoclave ? (
    { label: t("equipmentSettings.record.autoclave.addProgram"), onClick: () => setProgramDialog({ program: null }), icon: <AddIcon /> }
  ) : (
    { label: t("equipmentSettings.record.editSettings"), onClick: () => (isChemistry ? setChemTarget(equipment) : setWizardMode("edit")) }
  );

  const secondaryItems = !canManage ? [] : [
    ...(isIncubator || isAutoclave ? [{ label: t("equipmentSettings.record.editSettings"), onClick: () => setWizardMode("edit") }] : []),
    ...(!isChemistry ? [{ label: t("equipmentSettings.record.newFromExisting"), onClick: () => setWizardMode("copy") }] : [])
  ];

  const actions = primaryAction ? (
    <Stack direction="row" spacing={1} sx={{ width: { xs: "100%", sm: "auto" } }}>
      <Button variant="contained" startIcon={primaryAction.icon} onClick={primaryAction.onClick} fullWidth={isPhone} sx={{ fontWeight: 600, textTransform: "none", minHeight: { xs: 44, sm: undefined } }}>
        {primaryAction.label}
      </Button>
      {secondaryItems.length > 0 && (
        isPhone ? (
          <>
            <Button ref={moreButtonRef} variant="outlined" startIcon={<MoreVertIcon />} onClick={(e) => setMoreAnchor(e.currentTarget)} sx={{ textTransform: "none", minHeight: 44, flexShrink: 0 }}>
              {t("equipmentSettings.record.moreActions")}
            </Button>
            <Menu anchorEl={moreAnchor} open={Boolean(moreAnchor)} onClose={() => setMoreAnchor(null)}>
              {secondaryItems.map((item) => (
                <MenuItem key={item.label} onClick={() => { restoreMoreFocusRef.current = true; setMoreAnchor(null); item.onClick(); }} sx={{ minHeight: 44 }}>{item.label}</MenuItem>
              ))}
            </Menu>
          </>
        ) : secondaryItems.map((item) => (
          <Button key={item.label} variant="outlined" onClick={item.onClick} sx={{ textTransform: "none", whiteSpace: "nowrap" }}>{item.label}</Button>
        ))
      )}
    </Stack>
  ) : null;

  const isAutoOos = equipment.readiness === "CalibrationOverdue" && Boolean(equipment.isAutoOutOfService);
  const isManualOos = equipment.readiness === "OutOfService";
  const showStatusNotice = isAutoOos || isManualOos || equipment.readiness === "CalibrationOverdue";
  const dueText = equipment.calibrationDueDate ? formatLabCalendarDate(equipment.calibrationDueDate) : "";

  return (
    <LabPage title={`${equipment.code} · ${equipment.name}`} lead={backLink(equipment.code)} actions={actions}>
      <DraftGuard dirty={anyDirty} guardSearch={false} />
      <Stack direction="row" spacing={1.25} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap", mt: -1 }}>
        <EquipmentStatusCell item={equipment} />
        <Typography variant="body2" color="text.secondary">
          {equipment.serialNumber
            ? t("equipmentSettings.record.serialLine", { lab: labLabel, serial: equipment.serialNumber, location: locationLabel })
            : t("equipmentSettings.record.serialLineNoSerial", { lab: labLabel, location: locationLabel })}
        </Typography>
      </Stack>

      {equipment.isLinkedToRegister === false && <Alert severity="warning">{t("equipmentSettings.record.notLinkedBanner")}</Alert>}
      {equipment.registerLaboratoryMissing && <Alert severity="warning">{t("equipmentSettings.record.labMissingBanner")}</Alert>}

      {showStatusNotice && (
        <Alert severity="error" role="status">
          <strong>
            {isAutoOos
              ? t("equipmentSettings.record.outOfServiceAutoNotice")
              : isManualOos
                ? t("equipmentSettings.record.outOfServiceManualNotice")
                : t("equipmentSettings.record.calibrationOverdueNotice")}
          </strong>{" "}
          {isManualOos
            ? t("equipmentSettings.record.outOfServiceManualBody")
            : equipment.calibrationDueDate && equipment.calibrationOverdueDays != null
              ? isAutoOos
                ? t("equipmentSettings.record.outOfServiceAutoDue", { date: dueText, count: equipment.calibrationOverdueDays })
                : t("equipmentSettings.record.calibrationOverdueBody", { date: dueText, count: equipment.calibrationOverdueDays })
              : t("equipmentSettings.record.outOfServiceAutoNoDue")}{" "}
          {equipment.isLinkedToRegister !== false && (
            <Link component={RouterLink} to={registerPath} color="inherit" underline="always" sx={{ fontWeight: 700, display: "inline-flex", alignItems: "center", gap: 0.5, py: { xs: 1.25, sm: 0 }, minHeight: { xs: 44, sm: undefined } }}>
              {t("equipmentSettings.record.openInRegister")}
              <DirectionalIcon><ArrowForwardIcon sx={{ fontSize: 16 }} /></DirectionalIcon>
            </Link>
          )}
        </Alert>
      )}

      <Box sx={{ borderBottom: 1, borderColor: "divider" }}>
        <Tabs value={tab} onChange={(_, next: "main" | "history") => setTab(next)}>
          <Tab value="main" label={isAutoclave ? t("equipmentSettings.record.programsTab", { count: programs?.length ?? equipment.configuredProgramCount }) : t("equipmentSettings.record.settingsTab")} sx={{ textTransform: "none", minHeight: { xs: 44, sm: undefined } }} />
          <Tab value="history" label={t("equipmentSettings.record.historyTab")} sx={{ textTransform: "none", minHeight: { xs: 44, sm: undefined } }} />
        </Tabs>
      </Box>

      {tab === "main" ? (
        isIncubator ? <IncubatorSettingsSection equipment={equipment} history={setPointHistory} historyLoading={spLoading} historyError={spError} showRegisterLink={!showStatusNotice} />
        : isAutoclave ? <AutoclaveProgramsSection equipment={equipment} programs={programs} loading={progLoading} error={progError} canManage={canManage} showRegisterLink={!showStatusNotice} onRetry={() => void loadPrograms()} onEdit={(p) => setProgramDialog({ program: p })} onHistory={(p) => void openProgramHistory(p)} onToggleStatus={(p) => setStatusProgram(p)} />
        : isChemistry ? <ChemistrySettingsSection equipment={equipment} showRegisterLink={!showStatusNotice} />
        : <OtherMicroSettingsSection equipment={equipment} showRegisterLink={!showStatusNotice} />
      ) : (
        <Stack spacing={2.5}>
          {isIncubator && (
            <Box>
              <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 1.5 }}>{t("equipmentSettings.record.incubator.fullHistoryTitle")}</Typography>
              <SetPointHistoryTable rows={setPointHistory} loading={spLoading} error={spError} isPhone={isPhone} />
            </Box>
          )}
          {isAutoclave && (
            <Alert
              severity="info"
              action={
                <Button color="inherit" size="small" onClick={() => setTab("main")} sx={{ textTransform: "none", minHeight: { xs: 44, sm: undefined } }}>
                  {t("equipmentSettings.record.autoclave.goToPrograms")}
                </Button>
              }
            >
              {t("equipmentSettings.record.autoclave.historyNotice")}
            </Alert>
          )}
          {canSeeHistory ? (
            <AuditHistoryList entityName="Equipment" entityId={equipment.id} />
          ) : (
            <Alert severity="info">{t("equipmentSettings.record.historyNoPermission")}</Alert>
          )}
        </Stack>
      )}

      <ChangeSetPointDialog open={setPointOpen} equipment={equipment} onDirtyChange={dirtyFor.setPoint} onClose={() => setSetPointOpen(false)} onSaved={async () => { await Promise.all([loadRecord(), loadSetPointHistory()]); }} onReloaded={async () => { await loadRecord(); }} />
      <AutoclaveProgramDialog open={programDialog !== null} equipment={equipment} editingProgram={programDialog?.program ?? null} onDirtyChange={dirtyFor.program} onSaved={async () => { await Promise.all([loadPrograms(), loadRecord()]); }} onClose={() => setProgramDialog(null)} />
      <AutoclaveProgramHistoryDialog open={progHistory.open} programCode={progHistory.program?.programCode ?? ""} loading={progHistory.loading} history={progHistory.rows} loadError={progHistory.error} onRetry={progHistory.program ? () => void openProgramHistory(progHistory.program!) : undefined} onClose={() => { histAbortRef.current?.abort(); setProgHistory({ open: false, program: null, loading: false, rows: null, error: null }); }} />
      <AutoclaveProgramStatusDialog equipmentId={id} program={statusProgram} onDirtyChange={dirtyFor.status} onClose={() => setStatusProgram(null)} onSaved={async () => { await Promise.all([loadPrograms(), loadRecord()]); }} onReloaded={async (list) => { setPrograms(list); await loadRecord(); }} />
      <ChemistryInstrumentDialog open={chemTarget !== null} editing={chemTarget} inventory={inventory ?? []} configuredCodes={configuredCodes} mySections={mySections ?? []} dataSystemRequiredTypes={rules} rulesError={rulesError} onDirtyChange={dirtyFor.chemistry} onRetryRules={() => void loadRecord()} onClose={() => setChemTarget(null)} onSaved={loadRecord} />
      <EquipmentWizard open={wizardMode !== null} editing={wizardMode === "edit" ? equipment : null} copyFrom={wizardMode === "copy" ? equipment : null} mySections={mySections ?? []} inventory={inventory ?? []} linkedElsewhere={linkedElsewhere} dataSystemRequiredTypes={rules ?? []} onDirtyChange={dirtyFor.wizard} onExited={restoreMoreFocus} onSaved={async (createdId) => { if (wizardMode === "copy" && createdId) setCreatedCopyId(createdId); else await loadRecord(); }} onClose={() => setWizardMode(null)} />
    </LabPage>
  );
}
