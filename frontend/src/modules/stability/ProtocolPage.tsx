import { useCallback, useState } from "react";
import { Alert, Box, Button, Link as MuiLink, Stack, Typography } from "@mui/material";
import { Link, useParams, useSearchParams } from "react-router-dom";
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
import { Choice, idStyle, numericStyle, protocolPath, ReadState, Signatures, Status, studyConditionLabel } from "./StabilityFields";
import { ResultsGrid } from "./ResultsGrid";
import { TrendChart } from "./TrendChart";
import { useStabilityRead } from "./useStabilityRead";

type Action =
  | { kind: "sign"; meaning: Meaning; submit: (password: string) => Promise<unknown> }
  | { kind: "return"; submit: (comment: string) => Promise<unknown> }
  | { kind: "amend"; amendment?: Amendment }
  | { kind: "pull" | "timeZero" | "replace" | "replaceTimeZero" | "closeMissed"; pull: Pull; entry: Inventory }
  | { kind: "move"; entry: Inventory }
  | { kind: "place" | "excursion" | "discontinue" | "assign" };

export function ProtocolOverview({ detail, conditions }: { detail: ProtocolDetail; conditions: StorageCondition[] }) {
  const { t } = useTranslation("stability");
  return <>
    <SectionTitle>{t("studyDesign")}</SectionTitle>
    <RegisterTable rows={detail.batches} getRowId={row => row.id} empty={{ title: t("noBatches") }} columns={[
      { key: "batchNumber", label: t("batch"), sortable: true, render: row => <Box sx={idStyle}>{row.batchNumber}</Box> },
      { key: "mfgDate", label: t("manufactured"), numeric: true },
      { key: "expDate", label: t("expiry"), numeric: true },
      { key: "batchSize", label: t("batchSize") },
      { key: "packagingDescription", label: t("packaging") }
    ]} />
    <RegisterTable rows={detail.timePoints} getRowId={row => row.id} empty={{ title: t("noTimePoints") }} columns={[
      { key: "studyConditionId", label: t("condition"), render: row => {
        const configured = detail.conditions.find(c => c.id === row.studyConditionId);
        const condition = conditions.find(c => c.id === configured?.storageConditionId);
        return configured ? studyConditionLabel(configured, condition?.name) : row.studyConditionId;
      } },
      { key: "months", label: t("months"), numeric: true, sortable: true },
      { key: "windowDaysBefore", label: t("daysBefore"), numeric: true },
      { key: "windowDaysAfter", label: t("daysAfter"), numeric: true },
      { key: "unitsRequired", label: t("requiredUnits"), numeric: true },
      { key: "spareUnits", label: t("spareUnits"), numeric: true, render: row => detail.conditions.find(c => c.id === row.studyConditionId)?.unitsPerPullSpare },
      { key: "tests", label: t("tests"), render: row => detail.tests.filter(test => test.timePointId === row.id).map(test => test.testCode).join(", ") },
      { key: "isRemoved", label: t("protocolStatus"), render: row => row.isRemoved ? t("removed") : t("status.Active") }
    ]} />
    <SectionTitle>{t("protocolLimits")}</SectionTitle>
    <RegisterTable rows={detail.limits} getRowId={row => `${row.limitSetId}-${row.specification.id}`}
      empty={{ title: t("noLimits") }} columns={[
        { key: "limitSetId", label: t("limitSet"), numeric: true, render: row => detail.limitSets.find(s => s.id === row.limitSetId)?.sequence },
        { key: "test", label: t("test"), render: row => row.specification.testCode },
        { key: "parameter", label: t("parameter"), render: row => row.specification.parameterName },
        { key: "limits", label: t("limitText"), render: row => row.specification.specLimit },
        { key: "unit", label: t("unit"), render: row => row.specification.unit }
      ]} />
    {detail.discontinuations.length > 0 && <>
      <SectionTitle>{t("discontinuations")}</SectionTitle>
      {detail.discontinuations.map(entry => <Typography key={entry.id}>{entry.reason} · {t("utcTime", {
        time: entry.stoppedAtUtc.replace(/T/u, " ").replace(/Z$/u, "")
      })}</Typography>)}
    </>}
  </>;
}

export function InventoryView({ detail, inventory, onAction }: {
  detail: ProtocolDetail; inventory: Inventory[]; onAction?: (action: Action) => void;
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
      return <Box component="section" key={entry.placementId} aria-label={description}>
        <Stack direction="row" sx={{ gap: 2, alignItems: "baseline", flexWrap: "wrap" }}>
          <Typography component="h3" variant="subtitle1" sx={idStyle}>{description}</Typography>
          {entry.placementDate && <time dateTime={entry.placementDate} style={numericStyle}>{entry.placementDate}</time>}
          {canPull && <Button onClick={() => onAction({ kind: "move", entry })}>{t("moveUnits")}</Button>}
        </Stack>
        <Typography sx={numericStyle}>{t("inventoryCounts", { placed: entry.unitsPlaced, left: entry.unitsLeft, needed: entry.unitsNeeded })}</Typography>
        {entry.shortfall > 0 && <Alert severity="warning">{t("shortfall", { count: entry.shortfall })}</Alert>}
        <RegisterTable rows={entry.chambers} getRowId={row => row.equipmentId} empty={{ title: t("noChambers") }} columns={[
          { key: "equipmentId", label: t("chamber"), render: row => <Box sx={idStyle}>
            {detail.chambers.find(c => c.id === row.equipmentId)?.code ?? row.equipmentId}
          </Box> },
          { key: "unitsPlaced", label: t("unitsPlaced"), numeric: true },
          { key: "unitsPulled", label: t("unitsTaken"), numeric: true },
          { key: "unitsMovedIn", label: t("unitsMovedIn"), numeric: true },
          { key: "unitsMovedOut", label: t("unitsMoved"), numeric: true },
          { key: "unitsLeft", label: t("unitsLeft"), numeric: true }
        ]} />
        <RegisterTable rows={entry.pulls} getRowId={row => row.id} empty={{ title: t("noPulls") }} columns={[
          { key: "timePointId", label: t("timePoint"), render: row => t("monthValue", { months: detail.timePoints.find(p => p.id === row.timePointId)?.months }) },
          { key: "targetDate", label: t("targetDate"), numeric: true, sortable: true },
          { key: "window", label: t("window"), render: row => <Box sx={numericStyle}>{t("pullWindow", { from: row.windowStart, to: row.windowEnd })}</Box> },
          { key: "status", label: t("protocolStatus"), render: row => <Stack>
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
          { key: "sampleId", label: t("sample"), render: row => row.sampleId != null &&
            <MuiLink component={Link} to={`/samples/${row.sampleId}/report`}>{t("openSample")}</MuiLink> },
          { key: "deviationRecordId", label: t("deviation"), render: row => row.deviationRecordId != null &&
            <MuiLink component={Link} to={`/quality/${row.deviationRecordId}`}>{t("openDeviation")}</MuiLink> },
          { key: "actions", label: t("actions"), render: row => <Stack direction="row" sx={{ flexWrap: "wrap" }}>
            {canPull && <Button onClick={() => onAction({ kind: "pull", pull: row, entry })}>
              {t(row.canPullNow ? "recordPull" : "viewPull")}
            </Button>}
            {canManage && row.status === "Scheduled" && detail.timePoints.some(p => p.id === row.timePointId && p.months === 0) &&
              <Button onClick={() => onAction({ kind: "timeZero", pull: row, entry })}>{t("linkTimeZero")}</Button>}
            {row.canReplaceVoided && (row.status === "LinkedTimeZero" ? canManage : canPull) &&
              <Button onClick={() => onAction?.({ kind: row.status === "LinkedTimeZero" ? "replaceTimeZero" : "replace", pull: row, entry })}>
                {t("replaceVoided")}
              </Button>}
            {row.canCloseMissed && canManage &&
              <Button onClick={() => onAction({ kind: "closeMissed", pull: row, entry })}>{t("closeMissed")}</Button>}
            {(row.sampleVoided || row.retestSampleVoided) && !row.isReplaced && !row.canReplaceVoided && row.replaceBlockedReason &&
              <Typography variant="body2">{t(`gate.${row.replaceBlockedReason.split(".").pop()}`, { defaultValue: t("replacementBlocked") })}</Typography>}
          </Stack> }
        ]} />
        {entry.signatures.length > 0 && <Signatures signatures={entry.signatures} />}
      </Box>;
    })}
  </Stack>;
}

function ProtocolResults({ id, tests, limitSets }: { id: number; tests: string[]; limitSets: ProtocolDetail["limitSets"] }) {
  const { t } = useTranslation("stability");
  const [test, setTest] = useState("");
  const [exporting, setExporting] = useState(false);
  const load = useCallback((signal: AbortSignal) => stabilityService.results(id, signal), [id]);
  const { result, retry } = useStabilityRead(load);
  return <>
    <SectionTitle>{t("results")}</SectionTitle>
    <Button loading={exporting} onClick={async () => {
      setExporting(true);
      try { saveBlob(await stabilityService.csv(id), `stability-${id}-results.csv`); }
      catch (error) { toast.error(serverMessage(error) ?? t("loadError")); }
      finally { setExporting(false); }
    }}>{t("exportCsv")}</Button>
    {result?.data ? <ResultsGrid grids={result.data} /> : <ReadState error={result?.error} retry={retry} />}
    <SectionTitle>{t("trends")}</SectionTitle>
    <Choice optional label={t("trendTest")} value={test} onChange={setTest} items={tests.map(value => ({ value, label: value }))} />
    {test && <SelectedTrend id={id} test={test} limitSets={limitSets} />}
  </>;
}

function SelectedTrend({ id, test, limitSets }: { id: number; test: string; limitSets: ProtocolDetail["limitSets"] }) {
  const load = useCallback((signal: AbortSignal) => stabilityService.trend(id, test, signal), [id, test]);
  const { result, retry } = useStabilityRead(load);
  return result?.data ? <TrendChart trend={result.data} limitSets={limitSets} /> : <ReadState error={result?.error} retry={retry} />;
}

export function ProtocolPage() {
  const { t } = useTranslation("stability");
  const { id: rawId } = useParams();
  const id = Number(rawId);
  const [search, setSearch] = useSearchParams();
  const deepPull = search.get("pull");
  const { permissions, userId } = useAuth();
  const manage = permissions.includes("Stability.Manage");
  const approve = permissions.includes("Stability.Approve");
  const canPull = permissions.includes("Stability.Pull");
  const [action, setAction] = useState<Action>();
  const load = useCallback((signal: AbortSignal) => stabilityService.detail(id, signal), [id]);
  const loadInventory = useCallback((signal: AbortSignal) => stabilityService.inventory(id, signal), [id]);
  const main = useStabilityRead(load);
  const inventory = useStabilityRead(loadInventory);
  const catalog = useStabilityRead(stabilityService.conditions);
  const detail = main.result?.data;
  useBreadcrumb(detail?.protocol.number ?? (main.result?.error ? t("loadError") : null));
  if (!detail) return <LabPage title={t("protocol")}><ReadState error={main.result?.error} retry={main.retry} /></LabPage>;
  const { protocol } = detail;
  const open = deepPull && canPull ? inventory.result?.data?.flatMap(entry =>
    entry.pulls.filter(p => String(p.id) === deepPull).map(pull => ({ kind: "pull" as const, pull, entry })))[0] : undefined;
  const active = action ?? open;
  function close() {
    setAction(undefined);
    if (deepPull) setSearch(previous => {
      const next = new URLSearchParams(previous);
      next.delete("pull");
      return next;
    }, { replace: true });
  }
  function changed() {
    close();
    main.retry();
    inventory.retry();
  }
  return <LabPage title={`${protocol.number} · ${protocol.title}`}
    actions={<>
      <Button component={Link} to="/stability/studies">{t("studies")}</Button>
      <Button component={Link} to={`${protocolPath(id)}/report`}>{t("summaryReport")}</Button>
      {manage && protocol.status === "Draft" && <>
        <Button component={Link} to={`${protocolPath(id)}/edit`}>{t("editDraft")}</Button>
        <Button onClick={() => setAction({ kind: "sign", meaning: "StabilityProtocolAuthored",
          submit: password => stabilityService.signProtocol(id, protocol.version, "author", password) })}>{t("signAuthor")}</Button>
      </>}
      {approve && protocol.status === "Authored" && protocol.authoredByUserId !== userId && <>
        <Button variant="contained" onClick={() => setAction({ kind: "sign", meaning: "StabilityProtocolApproved",
          submit: password => stabilityService.signProtocol(id, protocol.version, "approve", password) })}>{t("approveProtocol")}</Button>
        <Button onClick={() => setAction({ kind: "return", submit: comment => stabilityService.returnProtocol(id, protocol.version, comment) })}>{t("returnForChanges")}</Button>
      </>}
    </>}>
    <Stack direction="row" sx={{ alignItems: "center", gap: 2, flexWrap: "wrap" }}>
      <Status value={protocol.status} />
      <Typography>{t(`studyTypeLabel.${protocol.studyType}`)}</Typography>
      <Typography>{protocol.reason}</Typography>
    </Stack>
    {approve && protocol.status === "Authored" && protocol.authoredByUserId === userId && <Alert severity="info">{t("independentApproval")}</Alert>}
    <PartialOutageBanner sources={[
      ...(inventory.result?.error ? [t("inventory")] : []),
      ...(catalog.result?.error ? [t("storageConditions")] : [])
    ]} onRetry={() => { inventory.retry(); catalog.retry(); }} />
    <ProtocolOverview detail={detail} conditions={catalog.result?.data ?? []} />
    <SectionTitle>{t("signatures")}</SectionTitle>
    <Signatures signatures={detail.signatures} />
    <SectionTitle>{t("amendments")}</SectionTitle>
    {manage && protocol.status === "Approved" && <Button onClick={() => setAction({ kind: "amend" })}>{t("newAmendment")}</Button>}
    <RegisterTable rows={detail.amendments} getRowId={row => row.id} empty={{ title: t("noAmendments") }} columns={[
      { key: "number", label: t("number"), numeric: true, sortable: true },
      { key: "reason", label: t("reason") },
      { key: "status", label: t("protocolStatus"), render: row => <Status value={row.status} /> },
      { key: "change", label: t("amendmentAction"), render: row => Object.entries(row.change)
        .filter(([, values]) => values?.length).map(([key]) => t(`amendment.${key}`)).join(", ") },
      { key: "actions", label: t("actions"), render: row => <Stack direction="row" sx={{ flexWrap: "wrap" }}>
        {manage && row.status === "Draft" && <>
          <Button onClick={() => setAction({ kind: "amend", amendment: row })}>{t("editAmendment")}</Button>
          <Button onClick={() => setAction({ kind: "sign", meaning: "StabilityAmendmentAuthored",
            submit: password => stabilityService.signAmendment(row.id, row.version, "author", password) })}>{t("signAmendment")}</Button>
        </>}
        {approve && row.status === "Authored" && row.authoredByUserId !== userId && <>
          <Button onClick={() => setAction({ kind: "sign", meaning: "StabilityAmendmentApproved",
            submit: password => stabilityService.signAmendment(row.id, row.version, "approve", password) })}>{t("approveAmendment")}</Button>
          <Button onClick={() => setAction({ kind: "return", submit: comment => stabilityService.returnAmendment(row.id, row.version, comment) })}>{t("returnForChanges")}</Button>
        </>}
        {approve && row.status === "Authored" && row.authoredByUserId === userId && <Typography>{t("independentApproval")}</Typography>}
      </Stack> }
    ]} />
    <SectionTitle>{t("inventory")}</SectionTitle>
    <Stack direction="row" sx={{ gap: 1, flexWrap: "wrap" }}>
      {canPull && protocol.status === "Approved" && <Button onClick={() => setAction({ kind: "place" })}>{t("recordPlacement")}</Button>}
      {canPull && <Button onClick={() => setAction({ kind: "excursion" })}>{t("recordExcursion")}</Button>}
      {manage && <Button onClick={() => setAction({ kind: "assign" })}>{t("assignChamber")}</Button>}
      {approve && protocol.status === "Approved" && <Button color="error" onClick={() => setAction({ kind: "discontinue" })}>{t("discontinue")}</Button>}
    </Stack>
    {inventory.result?.data ? <InventoryView detail={detail} inventory={inventory.result.data} onAction={setAction} />
      : <ReadState error={inventory.result?.error} retry={inventory.retry} />}
    <ProtocolResults id={id} tests={[...new Set(detail.tests.map(test => test.testCode))]} limitSets={detail.limitSets} />
    {active?.kind === "sign" && <SignatureDialog open meaningStatement={detail.signatureMeanings[active.meaning]}
      onCancel={close} onConfirm={async password => { await active.submit(password); changed(); }} />}
    {active?.kind === "return" && <ReturnDialog close={close} submit={async comment => { await active.submit(comment); changed(); }} />}
    {active?.kind === "amend" && <AmendmentDialog detail={detail} amendment={active.amendment} close={close} changed={changed} />}
    {active?.kind === "place" && <PlacementDialog detail={detail} conditions={catalog.result?.data ?? []} onClose={close}
      onPlace={async input => { await stabilityService.place(id, protocol.version, input); changed(); }} />}
    {active?.kind === "pull" && <PullDialog pull={active.pull} chambers={detail.chambers.filter(c => active.entry.chambers.some(stock => stock.equipmentId === c.id))}
      canJustify={manage} justificationMeaning={detail.signatureMeanings.StabilityPullJustified} onClose={close}
      onPull={async input => { await stabilityService.pull(active.pull.id, active.pull.version, input); changed(); }} />}
    {active?.kind === "timeZero" && <LinkTimeZeroDialog pull={active.pull} meaning={detail.signatureMeanings.StabilityTimeZeroLinked}
      close={close} changed={changed} />}
    {active?.kind === "replaceTimeZero" && <LinkTimeZeroDialog pull={active.pull} meaning={detail.signatureMeanings.StabilityTimeZeroLinked}
      replace close={close} changed={changed} />}
    {active?.kind === "replace" && <ReplaceVoidedDialog pull={active.pull} canManage={manage} onClose={close}
      chambers={detail.chambers.filter(c => active.entry.chambers.some(stock => stock.equipmentId === c.id))}
      lateMeaning={detail.signatureMeanings.StabilityPullReplacedLate} justificationMeaning={detail.signatureMeanings.StabilityPullJustified}
      onReplace={async input => { await stabilityService.replaceVoided(active.pull.id, active.pull.version, input); changed(); }} />}
    {active?.kind === "closeMissed" && <CloseMissedDialog meaning={detail.signatureMeanings.StabilityPullClosedMissed} onClose={close}
      onConfirm={async (reason, password) => { await stabilityService.closeMissed(active.pull.id, active.pull.version, reason, password); changed(); }} />}
    {active?.kind === "excursion" && <ExcursionDialog chambers={detail.chambers} onClose={close}
      onRecord={async input => {
        const outcome = await stabilityService.excursion(input);
        toast.success(t("excursionRecorded", { id: outcome.deviationRecordId }));
        changed();
      }} />}
    {active?.kind === "discontinue" && <DiscontinueDialog detail={detail} close={close} changed={changed} />}
    {active?.kind === "assign" && <AssignChamberDialog chambers={detail.chambers} conditions={catalog.result?.data ?? []} close={close} changed={changed} />}
    {active?.kind === "move" && <MoveUnitsDialog entry={active.entry} chambers={detail.chambers} close={close} changed={changed} />}
  </LabPage>;
}
