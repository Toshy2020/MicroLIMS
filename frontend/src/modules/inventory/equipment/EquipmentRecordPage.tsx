import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Alert, Box, Breadcrumbs, Button, Link, Menu, MenuItem, Stack, Tab, Tabs, Typography } from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import AddIcon from "@mui/icons-material/Add";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import { Link as RouterLink, useLocation, useParams, useSearchParams } from "react-router-dom";
import { useBreadcrumb } from "../../../components/breadcrumbContext";
import { DirectionalIcon } from "../../../components/DirectionalIcon";
import { DraftGuard } from "../../../components/DraftGuard";
import { PrintLabelsDialog } from "../../../components/labels/PrintLabelsDialog";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { LabPage } from "../../../components/lab";
import { Ltr } from "../../../components/Ltr";
import { useAuth } from "../../../contexts/AuthContext";
import { useLaboratorySections } from "../../../hooks/useLaboratorySections";
import { useTranslation } from "../../../i18n";
import { PERMISSIONS } from "../../../routes/routes";
import { monospaceFontFamily } from "../../../theme/palette";
import { serverMessage } from "../../../utils/errorMessage";
import { formatLabCalendarDate } from "../../../utils/formatDate";
import { useTrackRecent } from "../../navigation/useTrackRecent";
import { RaiseDeviationButton } from "../../quality/components/RaiseDeviationButton";
import { backTo, positiveInt } from "../../retention/pageAddress";
import { useStabilityRead } from "../../stability/useStabilityRead";
import { AddLogEntryDialog } from "./components/AddLogEntryDialog";
import { ChangeStatusDialog } from "./components/ChangeStatusDialog";
import { EquipmentHistoryPrint } from "./components/EquipmentHistoryPrint";
import { UseStatusBadge } from "./components/equipmentCells";
import { MaintenanceLogSection } from "./components/MaintenanceLogSection";
import { PlanDialog } from "./components/PlanDialog";
import { RecordCalibrationDialog } from "./components/RecordCalibrationDialog";
import { RegisterEquipmentDialog } from "./components/RegisterEquipmentDialog";
import { inUseParts } from "./equipmentStatus";
import { CalibrationTab } from "./record/CalibrationTab";
import { HistoryTab } from "./record/HistoryTab";
import { InUseTab } from "./record/InUseTab";
import { OverviewTab } from "./record/OverviewTab";
import { EquipmentInventoryService } from "./services/EquipmentInventoryService";
import type { EquipmentActivity, EquipmentInUse, EquipmentItem, InstrumentHistoryResponse } from "./types/equipmentTypes";

const LIST = "/inventory/equipment";
const TABS = ["overview", "calibration", "use", "logbook", "history"] as const;
type RecordTab = (typeof TABS)[number];
type Window = "calibration" | "log" | "status" | "edit" | "label" | "deviation" | null;

export function EquipmentRecordPage() {
  const { t } = useTranslation("inventory");
  const { equipmentId = "" } = useParams();
  const back = backTo(LIST, useLocation().state);
  const { t: tCommon } = useTranslation();
  const id = positiveInt(equipmentId);
  // The one way back: it keeps the list's filters, and the layout's own trail is left out.
  const backLink = (crumb?: string) => (
    <Breadcrumbs aria-label={tCommon("breadcrumb.label")} separator="›" sx={{ fontSize: 13 }}>
      <Link component={RouterLink} to={back} aria-label={t("equipment.record.back")} sx={{ display: "inline-flex", alignItems: "center", gap: 0.5, py: 0.5, minHeight: 24 }}>
        <DirectionalIcon><ArrowBackIcon sx={{ fontSize: 16 }} /></DirectionalIcon>
        {t("equipment.page.title")}
      </Link>
      <Box component="span" aria-current="page" sx={{ color: "text.secondary" }}>{crumb ?? t("equipment.record.title")}</Box>
    </Breadcrumbs>
  );
  if (id === undefined) {
    return (
      <LabPage title={t("equipment.record.title")} lead={backLink()}>
        <Alert severity="error">{t("equipment.record.notFound")}</Alert>
      </LabPage>
    );
  }
  // Keyed by id: another instrument never starts with the previous one on screen.
  return <EquipmentRecord key={equipmentId} id={id} backLink={backLink} />;
}

/** "12 media lots": the activities of one instrument counted by kind, in the words of the register. */
function countByKind(equipmentId: number, activities: EquipmentActivity[]): EquipmentInUse {
  const counts = new Map<EquipmentActivity["kind"], number>();
  activities.forEach((a) => counts.set(a.kind, (counts.get(a.kind) ?? 0) + 1));
  return {
    equipmentId,
    total: activities.length,
    removalNotRecorded: activities.filter((a) => a.removalNotRecorded).length,
    kinds: Array.from(counts, ([kind, count]) => ({ kind, count }))
  };
}

function EquipmentRecord({ id, backLink }: { id: number; backLink: (crumb?: string) => ReactNode }) {
  const { t } = useTranslation("inventory");
  const { permissions } = useAuth();
  const canRaise = permissions.includes(PERMISSIONS.QUALITY_RAISE);
  const { sections } = useLaboratorySections();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();

  // Grows after every write, so each part of the page is read again.
  const [revision, setRevision] = useState(0);
  const load = useCallback((signal: AbortSignal) => EquipmentInventoryService.getById(id, signal), [id]);
  const read = useStabilityRead(load);
  const loadNow = useCallback((signal: AbortSignal) => EquipmentInventoryService.getActivities(id, signal), [id]);
  const inside = useStabilityRead(loadNow);
  const loadStatusHistory = useCallback((signal: AbortSignal) => EquipmentInventoryService.getStatusHistory(id, signal), [id]);
  const statusHistory = useStabilityRead(loadStatusHistory);

  const errorStatus = (read.error as { response?: { status?: number } } | undefined)?.response?.status;
  // A refused or missing instrument takes anything read before off the screen.
  const gone = errorStatus === 403 || errorStatus === 404;
  const item: EquipmentItem | undefined = gone ? undefined : read.data;
  // While it is read again its version may be old, so nothing that writes is offered.
  const blocked = read.stale;

  useBreadcrumb(item ? item.code : null, false, true);
  useTrackRecent("equipment", item?.id);

  const [open, setOpen] = useState<Window>(null);
  const [plan, setPlan] = useState<"calibration" | "maintenance" | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [qualityRevision, setQualityRevision] = useState(0);
  const [printable, setPrintable] = useState<InstrumentHistoryResponse | null>(null);
  const [dirty, setDirty] = useState<Record<string, boolean>>({});
  const dirtySetter = useCallback(
    (name: string) => (value: boolean) => setDirty((prev) => (Boolean(prev[name]) === value ? prev : { ...prev, [name]: value })),
    []
  );
  // Stable callbacks: the windows report their state from effects.
  const [dirtyFor] = useState(() => ({
    calibration: dirtySetter("calibration"),
    log: dirtySetter("log"),
    voidEntry: dirtySetter("voidEntry"),
    status: dirtySetter("status"),
    edit: dirtySetter("edit"),
    deviation: dirtySetter("deviation"),
    plan: dirtySetter("plan"),
    documents: dirtySetter("documents")
  }));

  const retryItem = read.retry;
  const retryInside = inside.retry;
  const retryHistory = statusHistory.retry;
  const changed = (text?: string) => {
    if (text) setMessage(text);
    setRevision((n) => n + 1);
    retryItem();
    retryInside();
    retryHistory();
  };

  const asked = searchParams.get("tab");
  const tab: RecordTab = TABS.find((name) => name === asked) ?? "overview";
  const selectTab = (next: RecordTab) =>
    setSearchParams(
      (previous) => {
        const params = new URLSearchParams(previous);
        if (next === "overview") params.delete("tab");
        else params.set("tab", next);
        return params;
      },
      { replace: true, state: location.state }
    );

  const counts = item && inside.data ? countByKind(item.id, inside.data) : undefined;
  const tabLabel = (name: RecordTab) =>
    name === "use" && counts && counts.total > 0
      ? t("equipment.record.tabs.useCount", { count: counts.total })
      : t(`equipment.record.tabs.${name}`);
  const laboratory = sections.find((s) => s.sectionId === item?.sectionId)?.sectionName;
  const automatic = [...(statusHistory.data ?? [])].sort((a, b) => b.changedAt.localeCompare(a.changedAt))[0];
  const takenOutAutomatically = automatic?.newStatus === "OutOfService" && automatic.changedByUserId == null;

  // A window opened from More gives focus back to it: the menu item that opened it is gone by then.
  const moreRef = useRef<HTMLButtonElement>(null);
  const returnToMore = useRef(false);
  const openFromMenu = (next: Window) => {
    returnToMore.current = true;
    setMenuAnchor(null);
    setOpen(next);
  };
  useEffect(() => {
    if (open !== null || blocked || !returnToMore.current) return;
    // After the closing window has done its own focus handling.
    const timer = window.setTimeout(() => {
      returnToMore.current = false;
      moreRef.current?.focus();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open, blocked]);

  return (
    <>
      <Box className={printable ? "no-print" : undefined}>
        <LabPage
          title={item ? `${item.code} · ${item.instrumentType}` : t("equipment.record.title")}
          lead={backLink(item?.code)}
        >
          <DraftGuard dirty={Object.values(dirty).some(Boolean)} guardSearch={false} />

          {errorStatus === 404 && <Alert severity="error">{t("equipment.record.notFound")}</Alert>}
          {errorStatus === 403 && <Alert severity="error">{serverMessage(read.error) || t("equipment.record.noAccess")}</Alert>}
          {read.error !== undefined && !gone && <LoadErrorAlert message={t("equipment.record.loadFailed")} onRetry={retryItem} />}
          {!item && read.error === undefined && (
            <Typography role="status" variant="body2">{t("equipment.record.loading")}</Typography>
          )}

          {item && (
            <Stack spacing={2} aria-busy={read.loading || undefined}>
              <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
                <Stack direction="row" spacing={1.5} useFlexGap sx={{ alignItems: "center", flexWrap: "wrap" }}>
                  <UseStatusBadge status={item.useStatus} />
                  <Box component="span">
                    {t("equipment.record.serial")}{" "}
                    <Box component="span" sx={{ fontFamily: monospaceFontFamily, fontWeight: 700 }}>{item.serialNumber ? <Ltr>{item.serialNumber}</Ltr> : "—"}</Box>
                    {" · "}{item.location}
                  </Box>
                </Stack>
                <Stack direction="row" spacing={1} useFlexGap sx={{ flexWrap: "wrap", alignItems: "center" }}>
                  <Button variant="contained" size="small" disabled={blocked} onClick={() => setOpen("calibration")}>
                    {t("equipment.record.recordCalibration")}
                  </Button>
                  <Button variant="outlined" size="small" startIcon={<AddIcon fontSize="small" />} disabled={blocked} onClick={() => setOpen("log")}>
                    {t("equipment.maintenance.addButton")}
                  </Button>
                  <Button variant="outlined" size="small" disabled={blocked} onClick={() => setOpen("status")}>
                    {t("equipment.record.changeStatus")}
                  </Button>
                  <Button
                    ref={moreRef}
                    variant="outlined"
                    size="small"
                    disabled={blocked}
                    aria-haspopup="menu"
                    aria-expanded={menuAnchor !== null}
                    endIcon={<ExpandMoreIcon fontSize="small" />}
                    onClick={(e) => setMenuAnchor(e.currentTarget)}
                  >
                    {t("equipment.record.more")}
                  </Button>
                  <Menu anchorEl={menuAnchor} open={menuAnchor !== null} onClose={() => setMenuAnchor(null)}>
                    <MenuItem onClick={() => openFromMenu("edit")}>{t("equipment.record.editDetails")}</MenuItem>
                    <MenuItem onClick={() => openFromMenu("label")}>{t("equipment.record.printLabel")}</MenuItem>
                    {canRaise && <MenuItem onClick={() => openFromMenu("deviation")}>{t("equipment.record.raiseDeviation")}</MenuItem>}
                  </Menu>
                </Stack>
              </Stack>

              {message && <Alert severity="success" onClose={() => setMessage(null)}>{message}</Alert>}

              {item.useStatus === "CalibrationOverdue" && (
                <Alert severity="error">
                  <Box component="span" sx={{ display: "block", fontWeight: 600 }}>
                    {item.calibrationDueDate
                      ? t("equipment.record.problem.overdue", { code: item.code, date: formatLabCalendarDate(item.calibrationDueDate) })
                      : t("equipment.record.problem.overdueNoDate", { code: item.code })}
                    {takenOutAutomatically && ` ${t("equipment.record.problem.automatic")}`}
                  </Box>
                  <Box component="span" sx={{ display: "block" }}>{t("equipment.record.problem.next")}</Box>
                  {counts && counts.removalNotRecorded > 0 && (
                    <Box component="span" sx={{ display: "block" }}>
                      {t("equipment.record.problem.inside", { count: counts.removalNotRecorded })}{" "}
                      <Link component={RouterLink} to="?tab=use" replace state={location.state} color="inherit">
                        {t("equipment.record.problem.showItem", { count: counts.removalNotRecorded })}
                      </Link>
                    </Box>
                  )}
                </Alert>
              )}

              <Tabs value={tab} onChange={(_, next: RecordTab) => selectTab(next)} aria-label={t("equipment.record.tabsLabel")} variant="scrollable" scrollButtons="auto" allowScrollButtonsMobile>
                {TABS.map((name) => (
                  <Tab key={name} value={name} label={tabLabel(name)} id={`equip-tab-${name}`} aria-controls="equip-tabpanel" />
                ))}
              </Tabs>
              <Box role="tabpanel" id="equip-tabpanel" aria-labelledby={`equip-tab-${tab}`}>
                {tab === "overview" && (
                  <OverviewTab
                    equipment={item}
                    laboratory={laboratory}
                    statusHistory={statusHistory.data}
                    statusHistoryFailed={statusHistory.error !== undefined}
                    onRetryStatusHistory={retryHistory}
                    revision={revision}
                    qualityRevision={qualityRevision}
                    onRaised={() => setQualityRevision((n) => n + 1)}
                    onDeviationDirty={dirtyFor.deviation}
                  />
                )}
                {tab === "calibration" && (
                  <CalibrationTab
                    equipment={item}
                    revision={revision}
                    blocked={blocked}
                    onChangePlan={setPlan}
                    onDocumentsChanged={changed}
                    onDocumentsDirty={dirtyFor.documents}
                  />
                )}
                {tab === "use" && (
                  <InUseTab equipmentId={item.id} now={inside.data} nowFailed={inside.error !== undefined} onRetryNow={retryInside} />
                )}
                {tab === "logbook" && (
                  <MaintenanceLogSection
                    equipmentId={item.id}
                    equipmentCode={item.code}
                    refreshKey={revision}
                    onDirtyChange={dirtyFor.voidEntry}
                    onLogChanged={() => changed()}
                  />
                )}
                {tab === "history" && (
                  <HistoryTab
                    equipment={item}
                    statusHistory={statusHistory.data}
                    statusHistoryFailed={statusHistory.error !== undefined}
                    onRetryStatusHistory={retryHistory}
                    revision={revision}
                    onPrintable={setPrintable}
                  />
                )}
              </Box>
            </Stack>
          )}
        </LabPage>
      </Box>

      {/* The year record as it has always been printed. */}
      {printable && (
        <Box className="print-only">
          <EquipmentHistoryPrint history={printable} />
        </Box>
      )}

      {item && (
        <>
          <RecordCalibrationDialog
            open={open === "calibration"}
            equipmentId={item.id}
            equipmentCode={item.code}
            instrumentType={item.instrumentType}
            intervalValue={item.calibrationIntervalValue}
            intervalUnit={item.calibrationIntervalUnit}
            dueDate={item.calibrationDueDate}
            returnsToService={item.useStatus === "CalibrationOverdue"}
            onClose={() => setOpen(null)}
            onDirtyChange={dirtyFor.calibration}
            onSuccess={() => changed(t("equipment.details.calibrationRecorded"))}
          />
          <AddLogEntryDialog
            open={open === "log"}
            equipmentId={item.id}
            equipmentCode={item.code}
            onClose={() => setOpen(null)}
            onDirtyChange={dirtyFor.log}
            onSuccess={() => {
              setOpen(null);
              changed(t("equipment.record.logRecorded"));
            }}
          />
          <ChangeStatusDialog
            open={open === "status"}
            equipment={item}
            inside={counts ? inUseParts(counts, t) : undefined}
            onClose={() => setOpen(null)}
            onSuccess={() => {
              setOpen(null);
              changed(t("equipment.record.statusChanged"));
            }}
            onReload={retryItem}
            reloading={blocked}
            onDirtyChange={dirtyFor.status}
          />
          <PlanDialog
            part={plan}
            equipment={item}
            onClose={() => setPlan(null)}
            onSaved={() => changed(t("equipment.details.scheduleSaved"))}
            onDirtyChange={dirtyFor.plan}
            onReload={retryItem}
            reloading={blocked}
          />
          {/* Mounted only while open: it has a route guard of its own, and the router obeys only the newest one. */}
          {open === "edit" && (
            <RegisterEquipmentDialog
              open
              editingItem={item}
              onClose={() => {
                dirtyFor.edit(false);
                setOpen(null);
              }}
              onSuccess={(text) => changed(text)}
              onReloaded={retryItem}
              onDirtyChange={dirtyFor.edit}
              guardSearch={false}
            />
          )}
          <PrintLabelsDialog
            open={open === "label"}
            targets={[{
              entityType: "EquipmentAsset",
              entityId: item.id,
              code: item.code,
              displayName: item.instrumentType ? `${item.code} — ${item.instrumentType}` : item.code
            }]}
            onClose={() => setOpen(null)}
            refusal={(isReprint) =>
              isReprint && !permissions.includes(PERMISSIONS.LABELS_REPRINT)
                ? t("labels.printButton.noReprintPermission", { ns: "common" })
                : !isReprint && !permissions.includes(PERMISSIONS.EQUIPMENT_MANAGE)
                  ? t("labels.printButton.noPrintPermission", { ns: "common" })
                  : null
            }
          />
          {open === "deviation" && (
            <RaiseDeviationButton
              targetType="RegisteredInstrument"
              targetId={item.id}
              sectionId={item.sectionId}
              onRaised={() => setQualityRevision((n) => n + 1)}
              onDirtyChange={dirtyFor.deviation}
              formOnly={{ onClose: () => setOpen(null) }}
            />
          )}
        </>
      )}
    </>
  );
}
