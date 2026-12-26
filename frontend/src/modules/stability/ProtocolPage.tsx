import { useCallback, useState } from "react";
import { Alert, Box, Button, Link as MuiLink, Stack, Tab, Tabs, Typography } from "@mui/material";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { useAuth } from "../../contexts/AuthContext";
import { useTranslation } from "../../i18n";
import { SignatureDialog } from "../../components/SignatureDialog";
import { useBreadcrumb } from "../../components/breadcrumbContext";
import { EmptyState, LabPage, PartialOutageBanner, RegisterTable } from "../../components/lab";
import { SectionTitle } from "../../components/SectionTitle";
import { stabilityService } from "../../services/stabilityService";
import type { Amendment, Inventory, Meaning, ProtocolDetail, Pull, StorageCondition } from "../../services/stabilityService";
import { serverMessage } from "../../utils/errorMessage";
import { saveBlob } from "../quality/saveBlob";
import { AmendmentDialog } from "./AmendmentDialog";
import { ExcursionDialog } from "./ExcursionDialog";
import { PlacementDialog } from "./PlacementDialog";
import { PullDialog } from "./PullDialog";
import { CloseMissedDialog, ReplaceVoidedDialog } from "./ReplaceVoidedDialog";
import { AssignChamberDialog, DiscontinueDialog, LinkTimeZeroDialog, MoveUnitsDialog, ReturnDialog } from "./ProtocolOperations";
import { ActionError, Choice, idStyle, numericStyle, protocolPath, ReadState, Signatures, Status, studyConditionLabel } from "./StabilityFields";
import { ResultsGrid } from "./ResultsGrid";
import { TrendChart } from "./TrendChart";
import { useStabilityRead } from "./useStabilityRead";
import { useReturnFocus } from "./useReturnFocus";
import { placementFacts } from "./recordContext";
import { findProblems, pickPlacement, summarisePulls } from "./studyPlacements";
import { formatLabCalendarDate, formatUtcDateTime } from "../../utils/formatDate";

type Action =
  | {
      kind: "sign";
      meaning: Meaning;
      stepName: string;
      confirmLabel: string;
      facts: { label: string; value: string }[];
      reason?: { label: string; value: string };
      submit: (password: string) => Promise<unknown>;
    }
  | { kind: "return"; recordName?: string; submit: (comment: string) => Promise<unknown> }
  | { kind: "amend"; amendment?: Amendment }
  | { kind: "pull" | "timeZero" | "replace" | "replaceTimeZero" | "closeMissed"; pull: Pull; entry: Inventory }
  | { kind: "move"; entry: Inventory }
  | { kind: "place" | "excursion" | "discontinue" | "assign" };

export function ProtocolOverview({ detail, conditions }: { detail: ProtocolDetail; conditions: StorageCondition[] }) {
  const { t } = useTranslation("stability");
  return <>
    <SectionTitle>{t("studyDesign")}</SectionTitle>
    <RegisterTable label={t("batches")} rows={detail.batches} getRowId={row => row.id} empty={{ title: t("noBatches") }} columns={[
      { key: "batchNumber", label: t("batch"), sortable: true, render: row => <Box sx={{ ...idStyle, whiteSpace: "nowrap" }}>{row.batchNumber}</Box> },
      { key: "mfgDate", label: t("manufactured"), numeric: true, render: row => row.mfgDate ? formatLabCalendarDate(row.mfgDate) : "—" },
      { key: "expDate", label: t("expiry"), numeric: true, render: row => row.expDate ? formatLabCalendarDate(row.expDate) : "—" },
      { key: "batchSize", label: t("batchSize") },
      { key: "packagingDescription", label: t("packaging") }
    ]} />
    <RegisterTable label={t("timePoints")} rows={detail.timePoints} getRowId={row => row.id} empty={{ title: t("noTimePoints") }} columns={[
      { key: "studyConditionId", label: t("condition"), render: row => {
        const configured = detail.conditions.find(c => c.id === row.studyConditionId);
        const condition = conditions.find(c => c.id === configured?.storageConditionId);
        return configured ? studyConditionLabel(configured, condition?.name) : row.studyConditionId;
      } },
      { key: "months", label: t("months"), numeric: true, sortable: true },
      { key: "windowDaysBefore", label: t("daysBefore"), numeric: true },
      { key: "windowDaysAfter", label: t("daysAfter"), numeric: true },
      { key: "unitsRequired", label: t("requiredUnits"), numeric: true },
      { key: "spareUnits", label: t("spareUnits"), numeric: true, render: row => detail.conditions.find(c => c.id === row.studyConditionId)?.unitsPerPullSpare ?? "—" },
      { key: "tests", label: t("tests"), render: row => detail.tests.filter(test => test.timePointId === row.id).map(test => test.testCode).join(", ") || "—" },
      { key: "isRemoved", label: t("protocolStatus"), render: row => <Status value={row.isRemoved ? "Removed" : "Active"} /> }
    ]} />
    <SectionTitle>{t("protocolLimits")}</SectionTitle>
    <RegisterTable label={t("protocolLimits")} rows={detail.limits} getRowId={row => `${row.limitSetId}-${row.specification.id}`}
      empty={{ title: t("noLimits") }} columns={[
        { key: "limitSetId", label: t("limitSet"), numeric: true, render: row => detail.limitSets.find(s => s.id === row.limitSetId)?.sequence ?? "—" },
        { key: "test", label: t("test"), render: row => row.specification.testCode },
        { key: "parameter", label: t("parameter"), render: row => row.specification.parameterName || "—" },
        { key: "limits", label: t("limitText"), render: row => row.specification.specLimit || "—" },
        { key: "unit", label: t("unit"), render: row => row.specification.unit || "—" }
      ]} />
    {detail.discontinuations.length > 0 && <>
      <SectionTitle>{t("discontinuations")}</SectionTitle>
      {detail.discontinuations.map(entry => <Typography key={entry.id}>
        {entry.reason} · {formatUtcDateTime(entry.stoppedAtUtc, { seconds: true })}
      </Typography>)}
    </>}
  </>;
}

export function InventoryView({ detail, inventory, onAction, blocked = false }: {
  detail: ProtocolDetail; inventory: Inventory[]; onAction?: (action: Action) => void; blocked?: boolean;
}) {
  const { t } = useTranslation("stability");
  const { permissions } = useAuth();
  const canPull = !!onAction && permissions.includes("Stability.Pull");
  const canManage = !!onAction && permissions.includes("Stability.Manage");
  if (!inventory.length) return <EmptyState title={t("noPlacements")} />;
  return <Stack spacing={2}>
    {inventory.map(entry => {
      const batch = detail.batches.find(b => b.id === entry.batchId);
      const condition = detail.conditions.find(c => c.id === entry.studyConditionId);
      const description = t("placementEntry", {
        batch: batch?.batchNumber ?? entry.batchId,
        condition: [condition?.conditionLabel, condition?.pack].filter(Boolean).join(" · ") || entry.studyConditionId
      });
      return <Box component="section" key={entry.placementId} aria-label={description}
        sx={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 1.5 }}>
        <Stack direction="row" sx={{ gap: 2, alignItems: "baseline", flexWrap: "wrap" }}>
          <Typography component="h3" variant="subtitle1" sx={idStyle}>{description}</Typography>
          {entry.placementDate && <time dateTime={entry.placementDate} style={numericStyle}>{formatLabCalendarDate(entry.placementDate)}</time>}
          {canPull && <Button disabled={blocked} onClick={() => onAction({ kind: "move", entry })}>{t("moveUnits")}</Button>}
        </Stack>
        <Typography sx={numericStyle}>{t("inventoryCounts", { placed: entry.unitsPlaced, left: entry.unitsLeft, needed: entry.unitsNeeded })}</Typography>
        {entry.shortfall > 0 && <Alert severity="warning">{t("shortfall", { count: entry.shortfall })}</Alert>}
        <RegisterTable label={t("chamberStockFor", { placement: description })} rows={entry.chambers} getRowId={row => row.equipmentId} empty={{ title: t("noChambers") }} columns={[
          { key: "equipmentId", label: t("chamber"), render: row => <Box sx={{ ...idStyle, whiteSpace: "nowrap" }}>
            {detail.chambers.find(c => c.id === row.equipmentId)?.code ?? row.equipmentId}
          </Box> },
          { key: "unitsPlaced", label: t("unitsPlaced"), numeric: true },
          { key: "unitsPulled", label: t("unitsTaken"), numeric: true },
          { key: "unitsMovedIn", label: t("unitsMovedIn"), numeric: true },
          { key: "unitsMovedOut", label: t("unitsMoved"), numeric: true },
          { key: "unitsLeft", label: t("unitsLeft"), numeric: true }
        ]} />
        <RegisterTable label={t("pullsFor", { placement: description })} rows={entry.pulls} getRowId={row => row.id} empty={{ title: t("noPulls") }} columns={[
          { key: "timePointId", label: t("timePoint"), render: row => t("monthValue", { months: detail.timePoints.find(p => p.id === row.timePointId)?.months }) },
          { key: "targetDate", label: t("targetDate"), numeric: true, sortable: true, nowrap: true, render: row => <Box component="span" sx={{ ...numericStyle, whiteSpace: "nowrap" }}>{formatLabCalendarDate(row.targetDate)}</Box> },
          { key: "window", label: t("window"), nowrap: true, render: row => <Box sx={{ ...numericStyle, whiteSpace: "nowrap" }}>{t("pullWindow", { from: formatLabCalendarDate(row.windowStart), to: formatLabCalendarDate(row.windowEnd) })}</Box> },
          { key: "status", label: t("protocolStatus"), render: row => <Stack sx={{ alignItems: "flex-start" }}>
            <Status value={row.status} />
            {row.sampleVoided && <Typography variant="body2">
              {row.isReplaced && row.replacedByPullId != null ? t("replacedByPull", { pull: row.replacedByPullId }) : t(row.isReplaced ? "replacedByLater" : "sampleVoided")}
            </Typography>}
            {row.retestSampleVoided && <Typography variant="body2">
              {row.isReplaced && row.replacedByPullId != null ? t("retestReplacedByPull", { sample: row.voidedRetestReference ?? "", pull: row.replacedByPullId })
                : t("retestVoided", { sample: row.voidedRetestReference ?? "" })}
            </Typography>}
            {row.replacesPullId != null && <Typography variant="body2">
              {row.replacesRetestReference ? t("replacesVoidedRetest", { sample: row.replacesRetestReference })
                : t("replacesVoided", { sample: row.replacesSampleReference ?? row.replacesPullId })}
            </Typography>}
            {row.replacedLate && <Typography variant="body2">{t("replacedLate")}</Typography>}
          </Stack> },
          { key: "sampleId", label: t("sample"), render: row => row.sampleId != null ?
            <MuiLink component={Link} to={`/samples/${row.sampleId}/report`} aria-label={t("openSampleFor", {
              months: detail.timePoints.find(p => p.id === row.timePointId)?.months, batch: batch?.batchNumber ?? entry.batchId
            })}>{t("openSample")}</MuiLink> : "—" },
          { key: "deviationRecordId", label: t("deviation"), render: row => row.deviationRecordId != null ?
            <MuiLink component={Link} to={`/quality/${row.deviationRecordId}`}>{t("openDeviation")}</MuiLink> : "—" },
          { key: "actions", label: t("actions"), render: row => <Stack direction="row" sx={{ flexWrap: "wrap" }}>
            {canPull && <Button disabled={blocked} onClick={() => onAction({ kind: "pull", pull: row, entry })}>
              {t(row.canPullNow ? "recordPull" : "viewPull")}
            </Button>}
            {canManage && row.status === "Scheduled" && detail.timePoints.some(p => p.id === row.timePointId && p.months === 0) &&
              <Button disabled={blocked} onClick={() => onAction({ kind: "timeZero", pull: row, entry })}>{t("linkTimeZero")}</Button>}
            {row.canReplaceVoided && (row.status === "LinkedTimeZero" ? canManage : canPull) &&
              <Button disabled={blocked} onClick={() => onAction?.({ kind: row.status === "LinkedTimeZero" ? "replaceTimeZero" : "replace", pull: row, entry })}>
                {t("replaceVoided")}
              </Button>}
            {row.canCloseMissed && canManage &&
              <Button disabled={blocked} onClick={() => onAction({ kind: "closeMissed", pull: row, entry })}>{t("closeMissed")}</Button>}
            {(row.sampleVoided || row.retestSampleVoided) && !row.isReplaced && !row.canReplaceVoided && row.replaceBlockedReason &&
              <Typography variant="body2">{t(`gate.${row.replaceBlockedReason.split(".").pop()}`, { defaultValue: t("replacementBlocked") })}</Typography>}
          </Stack> }
        ]} />
        {entry.signatures.length > 0 && <Signatures signatures={entry.signatures} />}
      </Box>;
    })}
  </Stack>;
}

function Refresh({ read }: { read: { stale: boolean; error?: unknown; retry: () => void } }) {
  const { t } = useTranslation("stability");
  if (!read.stale) return null;
  return read.error !== undefined ? <ReadState error={read.error} retry={read.retry} /> : <Box role="status">{t("reloadingValues")}</Box>;
}

const FIRST_PROBLEMS = 6;
const tabKeys = ["pulls", "results", "design", "records"] as const;
type TabKey = typeof tabKeys[number];

function studyBackTarget(state: unknown): { to: string; dashboard: boolean } {
  const from = (state as { from?: unknown } | null)?.from;
  if (typeof from === "string") {
    if (from === "/stability/dashboard" || from.startsWith("/stability/dashboard?")) {
      return { to: from, dashboard: true };
    }
    if (from === "/stability/studies" || from.startsWith("/stability/studies?")) {
      return { to: from, dashboard: false };
    }
  }
  return { to: "/stability/studies", dashboard: false };
}

export function ProtocolPage() {
  const { id } = useParams();
  // A different study is a different screen: nothing of the earlier one (data, window, tab state) is carried over.
  return <StudyView key={id} id={Number(id)} />;
}

function StudyView({ id }: { id: number }) {
  const { t } = useTranslation("stability");
  const location = useLocation();
  const back = studyBackTarget(location.state);
  const [search, setSearch] = useSearchParams();
  const deepPull = search.get("pull");
  const { permissions, userId } = useAuth();
  const manage = permissions.includes("Stability.Manage");
  const approve = permissions.includes("Stability.Approve");
  const canPull = permissions.includes("Stability.Pull");
  const [action, setAction] = useState<Action>();
  const [test, setTest] = useState("");
  const [allProblems, setAllProblems] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string>();
  const load = useCallback((signal: AbortSignal) => stabilityService.detail(id, signal), [id]);
  const loadInventory = useCallback((signal: AbortSignal) => stabilityService.inventory(id, signal), [id]);
  const loadResults = useCallback((signal: AbortSignal) => stabilityService.results(id, signal), [id]);
  const loadTrend = useCallback((signal: AbortSignal) =>
    test ? stabilityService.trend(id, test, signal) : Promise.resolve(undefined), [id, test]);
  const main = useStabilityRead(load);
  const inventory = useStabilityRead(loadInventory);
  const catalog = useStabilityRead(stabilityService.conditions);
  const results = useStabilityRead(loadResults);
  const trend = useStabilityRead(loadTrend);
  const detail = main.data;
  // Record versions on screen are old until the reload answers, so nothing may be written from them.
  const blocked = main.stale || inventory.stale;
  const reloadError = main.stale && main.error ? main.error : inventory.stale ? inventory.error : undefined;

  const requested = tabKeys.find(key => key === search.get("tab"));
  const tab: TabKey = requested ?? (!deepPull && (detail?.protocol.status === "Draft" || detail?.protocol.status === "Authored")
    ? "design" : "pulls");
  const fallbackFocus = useCallback(() => document.getElementById(`study-tab-${tab}`), [tab]);
  const { onFocusCapture, restore } = useReturnFocus(blocked, fallbackFocus);

  useBreadcrumb(detail?.protocol.number ?? (main.error ? t("loadError") : null));
  if (!detail) return <LabPage title={t("protocol")}><ReadState error={main.error} retry={main.retry} /></LabPage>;
  const { protocol } = detail;

  const entries = inventory.data ?? [];
  const conditionRows = catalog.data ?? [];
  const open = deepPull && canPull && !blocked ? entries.flatMap(entry =>
    entry.pulls.filter(p => String(p.id) === deepPull).map(pull => ({ kind: "pull" as const, pull, entry })))[0] : undefined;
  const active = action ?? open;
  const placement = pickPlacement(detail, entries, results.data ?? [], {
    batchId: Number(search.get("batch")), studyConditionId: Number(search.get("condition")), pullId: Number(deepPull)
  });
  const selected = entries.filter(e => e.batchId === placement.batchId && e.studyConditionId === placement.studyConditionId);
  const { nextTargetDate, missed } = summarisePulls(entries);
  const problems = findProblems(entries, results.data ?? []);

  function setParams(changes: Record<string, string | null>) {
    setSearch(previous => {
      const next = new URLSearchParams(previous);
      for (const [key, value] of Object.entries(changes)) {
        if (value === null) next.delete(key);
        else next.set(key, value);
      }
      return next;
    }, { replace: true, state: location.state });
  }
  function show(batchId: number, studyConditionId: number, nextTab: TabKey = tab) {
    setParams({ tab: nextTab, batch: String(batchId), condition: String(studyConditionId) });
  }
  function close() {
    setAction(undefined);
    // Keep the linked pull's batch and condition on screen once its own window is closed.
    if (!action && open) setParams({ pull: null, tab, batch: String(open.entry.batchId), condition: String(open.entry.studyConditionId) });
  }
  function retryAll() {
    main.retry();
    inventory.retry();
    results.retry();
    trend.retry();
  }
  function changed() {
    close();
    retryAll();
    restore();
  }
  async function exportCsv() {
    setExporting(true);
    setExportError(undefined);
    try { saveBlob(await stabilityService.csv(id), `stability-${id}-results.csv`); }
    catch (error) { setExportError(serverMessage(error) ?? t("loadError")); }
    finally { setExporting(false); }
  }

  // Every window about units in storage says which ones.
  const facts = active && "entry" in active
    ? placementFacts(t, detail, conditionRows, active.entry, "pull" in active ? active.pull : undefined) : [];

  const placementChoice = placement.batchIds.length > 0 && placement.conditionIds.length > 0 &&
    <Stack direction={{ xs: "column", sm: "row" }} spacing={2} sx={{ mt: 2 }}>
      <Choice optional label={t("batch")} value={String(placement.batchId)}
        items={placement.batchIds.map(value => ({ value: String(value), label: String(batchName(value)) }))}
        onChange={value => { if (value) show(Number(value), placement.studyConditionId); }} />
      <Choice optional label={t("condition")} value={String(placement.studyConditionId)}
        items={placement.conditionIds.map(value => ({ value: String(value), label: conditionName(value) }))}
        onChange={value => { if (value) show(placement.batchId, Number(value)); }} />
    </Stack>;
  function batchName(batchId: number) {
    return detail?.batches.find(b => b.id === batchId)?.batchNumber
      ?? results.data?.find(g => g.batchId === batchId)?.batch ?? batchId;
  }
  function conditionName(studyConditionId: number) {
    const configured = detail?.conditions.find(c => c.id === studyConditionId);
    if (configured) return studyConditionLabel(configured, conditionRows.find(c => c.id === configured.storageConditionId)?.name);
    return results.data?.find(g => g.studyConditionId === studyConditionId)?.condition ?? String(studyConditionId);
  }

  return <Box onFocusCapture={onFocusCapture} aria-busy={blocked && !reloadError ? true : undefined}>
    <LabPage title={`${protocol.number} · ${protocol.title}`}
      actions={<>
        <Button component={Link} to={back.to}>{t(back.dashboard ? "backToDashboard" : "studies")}</Button>
        <Button component={Link} to={`${protocolPath(id)}/report`} state={{ from: location.pathname + location.search }}>{t("summaryReport")}</Button>
        {manage && protocol.status === "Draft" && <>
          <Button component={Link} to={`${protocolPath(id)}/edit`}>{t("editDraft")}</Button>
          <Button disabled={blocked} onClick={() => setAction({
            kind: "sign",
            meaning: "StabilityProtocolAuthored",
            stepName: t("signAuthor"),
            confirmLabel: t("signature.signAuthorConfirm"),
            facts: [
              { label: t("protocol"), value: protocol.number },
              { label: t("title"), value: protocol.title },
              { label: t("studyType"), value: t(`studyTypeLabel.${protocol.studyType}`) }
            ],
            ...(protocol.reason ? { reason: { label: t("reason"), value: protocol.reason } } : {}),
            submit: password => stabilityService.signProtocol(id, protocol.version, "author", password)
          })}>{t("signAuthor")}</Button>
        </>}
        {approve && protocol.status === "Authored" && protocol.authoredByUserId !== userId && <>
          <Button disabled={blocked} variant="contained" onClick={() => setAction({
            kind: "sign",
            meaning: "StabilityProtocolApproved",
            stepName: t("approveProtocol"),
            confirmLabel: t("signature.approveConfirm"),
            facts: [
              { label: t("protocol"), value: protocol.number },
              { label: t("title"), value: protocol.title },
              { label: t("studyType"), value: t(`studyTypeLabel.${protocol.studyType}`) }
            ],
            ...(protocol.reason ? { reason: { label: t("reason"), value: protocol.reason } } : {}),
            submit: password => stabilityService.signProtocol(id, protocol.version, "approve", password)
          })}>{t("approveProtocol")}</Button>
          <Button disabled={blocked} onClick={() => setAction({ kind: "return", recordName: protocol.number,
            submit: comment => stabilityService.returnProtocol(id, protocol.version, comment) })}>{t("returnForChanges")}</Button>
        </>}
        {approve && protocol.status === "Approved" &&
          <Button disabled={blocked} color="error" onClick={() => setAction({ kind: "discontinue" })}>{t("discontinue")}</Button>}
      </>}>
      {blocked && (reloadError
        ? <Alert severity="error" action={<Button onClick={retryAll}>{t("common:actions.retry")}</Button>}>
            {serverMessage(reloadError) ?? t("loadError")} {t("reloadFailed")}
          </Alert>
        : <Box role="status">{t("reloading")}</Box>)}
      <Stack direction="row" sx={{ alignItems: "center", gap: 2, flexWrap: "wrap" }}>
        <Status value={protocol.status} />
        <Typography>
          <Box component="span" sx={{ color: "text.secondary" }}>{t("studyType")}: </Box>
          {t(`studyTypeLabel.${protocol.studyType}`)}
        </Typography>
        <Typography>
          <Box component="span" sx={{ color: "text.secondary" }}>{t("reason")}: </Box>
          {protocol.reason}
        </Typography>
      </Stack>
      {inventory.data && <Stack direction="row" sx={{ gap: 3, flexWrap: "wrap", ...numericStyle }}>
        <Typography>{nextTargetDate ? t("nextScheduled", { date: formatLabCalendarDate(nextTargetDate) }) : t("noScheduledPull")}</Typography>
        <Typography>{t("missedCount", { total: missed })}</Typography>
      </Stack>}
      {approve && protocol.status === "Authored" && protocol.authoredByUserId === userId && <Alert severity="info">{t("independentApproval")}</Alert>}
      <PartialOutageBanner sources={[
        ...(inventory.error && !inventory.data ? [t("inventory")] : []),
        ...(catalog.error ? [t("storageConditions")] : [])
      ]} onRetry={() => { inventory.retry(); catalog.retry(); }} />
      {problems.length > 0 && <Box component="section" aria-label={t("problems")}>
        <SectionTitle>{t("problems")}</SectionTitle>
        <Stack component="ul" spacing={1} sx={{ listStyle: "none", p: 0, m: 0, alignItems: "flex-start" }}>
          {(allProblems ? problems : problems.slice(0, FIRST_PROBLEMS)).map(problem => <li key={problem.key}>
            <Button variant="outlined" sx={theme => ({
              textAlign: "start", color: theme.custom.status.inconclusive.text, borderColor: theme.custom.status.inconclusive.border
            })} onClick={() => show(problem.batchId, problem.studyConditionId, problem.kind === "result" ? "results" : "pulls")}>
              {t(`problem.${problem.kind}`, {
                batch: batchName(problem.batchId), condition: conditionName(problem.studyConditionId),
                months: detail.timePoints.find(p => p.id === problem.timePointId)?.months ?? t("unavailable"),
                units: problem.units, test: problem.test, status: problem.status && t(`status.${problem.status}`, { defaultValue: problem.status })
              })}
              {" · "}
              <Box component="span" sx={{ textDecoration: "underline" }}>
                {t(problem.kind === "result" ? "problemNextResults" : "problemNextPulls")}
              </Box>
            </Button>
          </li>)}
        </Stack>
        {problems.length > FIRST_PROBLEMS && <Button aria-expanded={allProblems} sx={{ mt: 1 }} onClick={() => setAllProblems(value => !value)}>
          {allProblems ? t("showFewerProblems") : t("showAllProblems", { total: problems.length })}
        </Button>}
      </Box>}
      <Tabs value={tab} onChange={(_event, value: TabKey) => setParams({ tab: value })} aria-label={t("studyTabs")}
        variant="scrollable" scrollButtons="auto" allowScrollButtonsMobile>
        {tabKeys.map(key => <Tab key={key} value={key} label={t(`tab.${key}`)} id={`study-tab-${key}`} aria-controls={`study-panel-${key}`} />)}
      </Tabs>
      {tabKeys.map(key => <Box key={key} role="tabpanel" id={`study-panel-${key}`} aria-labelledby={`study-tab-${key}`} hidden={tab !== key}>
        {tab === key && key === "pulls" && <>
          {placementChoice}
          <SectionTitle>{t("inventory")}</SectionTitle>
          <Stack direction="row" sx={{ gap: 1, flexWrap: "wrap", mb: 2 }}>
            {canPull && protocol.status === "Approved" && <Button disabled={blocked} onClick={() => setAction({ kind: "place" })}>{t("recordPlacement")}</Button>}
            {canPull && <Button disabled={blocked} onClick={() => setAction({ kind: "excursion" })}>{t("recordExcursion")}</Button>}
            {manage && <Button disabled={blocked} onClick={() => setAction({ kind: "assign" })}>{t("assignChamber")}</Button>}
          </Stack>
          {!inventory.data ? <ReadState error={inventory.error} retry={inventory.retry} />
            : entries.length > 0 && selected.length === 0 ? <EmptyState title={t("noPlacementHere")} />
            : <InventoryView detail={detail} inventory={selected} onAction={setAction} blocked={blocked} />}
        </>}
        {tab === key && key === "results" && <>
          {placementChoice}
          <SectionTitle>{t("results")}</SectionTitle>
          <ActionError message={exportError} onClose={() => setExportError(undefined)} />
          <Button loading={exporting} onClick={exportCsv}>{t("exportCsv")}</Button>
          {/* Values kept from before a failed refresh are never shown as if they were current. */}
          <Refresh read={results} />
          {results.data ? <ResultsGrid grids={results.data.filter(g =>
            g.batchId === placement.batchId && g.studyConditionId === placement.studyConditionId)} />
            : <ReadState error={results.error} retry={results.retry} />}
          <SectionTitle>{t("trends")}</SectionTitle>
          <Choice optional label={t("trendTest")} value={test} onChange={setTest}
            items={[...new Set(detail.tests.map(row => row.testCode))].map(value => ({ value, label: value }))} />
          {test && <Refresh read={trend} />}
          {/* The grid tells where values are missing, so the chart waits for it, but a grid that cannot load never hides the trend. */}
          {test && (trend.data && (results.data || results.error !== undefined)
            ? <TrendChart test={test} trend={trend.data} limitSets={detail.limitSets} grids={results.data ?? []} />
            : <ReadState error={trend.error} retry={trend.retry} />)}
        </>}
        {tab === key && key === "design" && <ProtocolOverview detail={detail} conditions={conditionRows} />}
        {tab === key && key === "records" && <>
          <SectionTitle>{t("signatures")}</SectionTitle>
          <Signatures signatures={detail.signatures} />
          <SectionTitle>{t("amendments")}</SectionTitle>
          {manage && protocol.status === "Approved" && <Button disabled={blocked} onClick={() => setAction({ kind: "amend" })}>{t("newAmendment")}</Button>}
          <RegisterTable label={t("amendments")} rows={detail.amendments} getRowId={row => row.id} empty={{ title: t("noAmendments") }} columns={[
            { key: "number", label: t("number"), numeric: true, sortable: true },
            { key: "reason", label: t("reason") },
            { key: "status", label: t("protocolStatus"), render: row => <Status value={row.status} /> },
            { key: "change", label: t("amendmentAction"), render: row => Object.entries(row.change)
              .filter(([, values]) => values?.length).map(([change]) => t(`amendment.${change}`)).join(", ") || "—" },
            { key: "actions", label: t("actions"), render: row => <Stack direction="row" sx={{ flexWrap: "wrap" }}>
              {manage && row.status === "Draft" && <>
                <Button disabled={blocked} onClick={() => setAction({ kind: "amend", amendment: row })}>{t("editAmendment")}</Button>
                <Button disabled={blocked} onClick={() => setAction({
                  kind: "sign",
                  meaning: "StabilityAmendmentAuthored",
                  stepName: t("signAmendment"),
                  confirmLabel: t("signature.signAuthorConfirm"),
                  facts: [
                    { label: t("protocol"), value: protocol.number },
                    { label: t("title"), value: protocol.title },
                    { label: t("number"), value: t("amendmentNumber", { protocol: protocol.number, number: row.number }) },
                    {
                      label: t("amendmentAction"),
                      value: Object.entries(row.change).filter(([, values]) => values?.length).map(([change]) => t(`amendment.${change}`)).join(", ") || "—"
                    }
                  ],
                  ...(row.reason ? { reason: { label: t("reason"), value: row.reason } } : {}),
                  submit: password => stabilityService.signAmendment(row.id, row.version, "author", password)
                })}>{t("signAmendment")}</Button>
              </>}
              {approve && row.status === "Authored" && row.authoredByUserId !== userId && <>
                <Button disabled={blocked} onClick={() => setAction({
                  kind: "sign",
                  meaning: "StabilityAmendmentApproved",
                  stepName: t("approveAmendment"),
                  confirmLabel: t("signature.approveConfirm"),
                  facts: [
                    { label: t("protocol"), value: protocol.number },
                    { label: t("title"), value: protocol.title },
                    { label: t("number"), value: t("amendmentNumber", { protocol: protocol.number, number: row.number }) },
                    {
                      label: t("amendmentAction"),
                      value: Object.entries(row.change).filter(([, values]) => values?.length).map(([change]) => t(`amendment.${change}`)).join(", ") || "—"
                    }
                  ],
                  ...(row.reason ? { reason: { label: t("reason"), value: row.reason } } : {}),
                  submit: password => stabilityService.signAmendment(row.id, row.version, "approve", password)
                })}>{t("approveAmendment")}</Button>
                <Button disabled={blocked} onClick={() => setAction({ kind: "return", recordName: t("amendmentNumber", { protocol: protocol.number, number: row.number }),
                  submit: comment => stabilityService.returnAmendment(row.id, row.version, comment) })}>{t("returnForChanges")}</Button>
              </>}
              {approve && row.status === "Authored" && row.authoredByUserId === userId && <Typography>{t("independentApproval")}</Typography>}
            </Stack> }
          ]} />
        </>}
      </Box>)}
      {active?.kind === "sign" && <SignatureDialog open
        stepName={active.stepName}
        confirmLabel={active.confirmLabel}
        details={{ facts: active.facts, ...(active.reason ? { reason: active.reason } : {}) }}
        meaningStatement={detail.signatureMeanings[active.meaning]}
        onCancel={close} onConfirm={async password => { await active.submit(password); changed(); }} />}
      {active?.kind === "return" && <ReturnDialog recordName={active.recordName ?? protocol.number} close={close} submit={async comment => { await active.submit(comment); changed(); }} />}
      {active?.kind === "amend" && <AmendmentDialog detail={detail} amendment={active.amendment} close={close} changed={changed} />}
      {active?.kind === "place" && <PlacementDialog detail={detail} conditions={conditionRows} onClose={close}
        onPlace={async input => { await stabilityService.place(id, protocol.version, input); changed(); }} />}
      {active?.kind === "pull" && <PullDialog protocolNumber={protocol.number} pull={active.pull} facts={facts} chambers={detail.chambers.filter(c => active.entry.chambers.some(stock => stock.equipmentId === c.id))}
        canJustify={manage} justificationMeaning={detail.signatureMeanings.StabilityPullJustified} onClose={close}
        onPull={async input => { await stabilityService.pull(active.pull.id, active.pull.version, input); changed(); }} />}
      {active?.kind === "timeZero" && <LinkTimeZeroDialog protocolNumber={protocol.number} pull={active.pull} facts={facts} meaning={detail.signatureMeanings.StabilityTimeZeroLinked}
        close={close} changed={changed} />}
      {active?.kind === "replaceTimeZero" && <LinkTimeZeroDialog protocolNumber={protocol.number} pull={active.pull} facts={facts} meaning={detail.signatureMeanings.StabilityTimeZeroLinked}
        replace close={close} changed={changed} />}
      {active?.kind === "replace" && <ReplaceVoidedDialog protocolNumber={protocol.number} pull={active.pull} facts={facts} canManage={manage} onClose={close}
        chambers={detail.chambers.filter(c => active.entry.chambers.some(stock => stock.equipmentId === c.id))}
        lateMeaning={detail.signatureMeanings.StabilityPullReplacedLate} justificationMeaning={detail.signatureMeanings.StabilityPullJustified}
        onReplace={async input => { await stabilityService.replaceVoided(active.pull.id, active.pull.version, input); changed(); }} />}
      {active?.kind === "closeMissed" && <CloseMissedDialog protocolNumber={protocol.number} facts={facts} meaning={detail.signatureMeanings.StabilityPullClosedMissed} onClose={close}
        onConfirm={async (reason, password) => { await stabilityService.closeMissed(active.pull.id, active.pull.version, reason, password); changed(); }} />}
      {active?.kind === "excursion" && <ExcursionDialog chambers={detail.chambers} onClose={close}
        onRecord={async input => {
          const outcome = await stabilityService.excursion(input);
          toast.success(t("excursionRecorded", { id: outcome.deviationRecordId }));
          changed();
        }} />}
      {active?.kind === "discontinue" && <DiscontinueDialog detail={detail} close={close} changed={changed} />}
      {active?.kind === "assign" && <AssignChamberDialog chambers={detail.chambers} conditions={conditionRows} close={close} changed={changed} />}
      {active?.kind === "move" && <MoveUnitsDialog entry={active.entry} facts={facts} chambers={detail.chambers} close={close} changed={changed} />}
    </LabPage>
  </Box>;
}
