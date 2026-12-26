import { useCallback, useState } from "react";
import { Alert, Box, Button, Link as MuiLink, Stack, TextField, Typography } from "@mui/material";
import { Link, useLocation, useParams } from "react-router-dom";
import { useTranslation } from "../../i18n";
import { useAuth } from "../../contexts/AuthContext";
import { EmptyState, LabPage, RegisterTable } from "../../components/lab";
import { SectionTitle } from "../../components/SectionTitle";
import { SignatureDialog } from "../../components/SignatureDialog";
import { useBreadcrumb } from "../../components/breadcrumbContext";
import { stabilityService } from "../../services/stabilityService";
import { serverMessage } from "../../utils/errorMessage";
import { saveBlob } from "../quality/saveBlob";
import { ActionError, idStyle, numericStyle, protocolPath, ReadState, Signatures, StabilityForm, Status } from "./StabilityFields";
import { InventoryView, ProtocolOverview } from "./ProtocolPage";
import { ResultsGrid } from "./ResultsGrid";
import { TrendChart } from "./TrendChart";
import { useStabilityRead } from "./useStabilityRead";
import { useReturnFocus } from "./useReturnFocus";
import { formatUtcDateTime } from "../../utils/formatDate";

export function ReportPage() {
  const { id } = useParams();
  return <ReportView key={id} id={Number(id)} />;
}

const focusReport = () => document.getElementById("stability-report");

function reportBackTarget(protocolId: number, state: unknown): string {
  const from = (state as { from?: unknown } | null)?.from;
  const base = protocolPath(protocolId);
  if (typeof from === "string" && (from === base || from.startsWith(`${base}?`))) {
    return from;
  }
  return base;
}

function ReportView({ id }: { id: number }) {
  const { t } = useTranslation("stability");
  const location = useLocation();
  const backTo = reportBackTarget(id, location.state);
  const { permissions, userId } = useAuth();
  const manage = permissions.includes("Stability.Manage");
  const approve = permissions.includes("Stability.Approve");
  const load = useCallback((signal: AbortSignal) => stabilityService.report(id, signal), [id]);
  const read = useStabilityRead(load);
  const { retry } = read;
  const blocked = read.stale;
  const { onFocusCapture, restore } = useReturnFocus(blocked, focusReport);
  const [refusal, setRefusal] = useState<string>();
  const [action, setAction] = useState<"conclusion" | "approve" | "upload">();
  const [conclusion, setConclusion] = useState("");
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const report = read.data;
  useBreadcrumb(report ? t("reportTitle", { number: report.snapshot.protocol.protocol.number })
    : read.error ? t("loadError") : null);
  if (!report) return <LabPage title={t("summaryReport")}><ReadState error={read.error} retry={retry} /></LabPage>;
  const { snapshot, version } = report;
  const { protocol, signatureMeanings } = snapshot.protocol;
  const issued = report.issuedAtUtc;
  const conclusionSigned = report.signatures.find(s => s.meaning === "StabilityConclusionSigned");
  const independent = report.conclusionByUserId !== userId;
  function changed() {
    setAction(undefined);
    setConclusion("");
    setFile(undefined);
    retry();
    restore();
  }
  async function run(operation: () => Promise<void>) {
    setBusy(true);
    setRefusal(undefined);
    try { await operation(); }
    catch (error) { setRefusal(serverMessage(error) ?? t("saveError")); }
    finally { setBusy(false); }
  }
  return <Box id="stability-report" tabIndex={-1} onFocusCapture={onFocusCapture}
    aria-busy={blocked && !read.error ? true : undefined}>
  <LabPage title={t("reportTitle", { number: protocol.number })} actions={<>
    <Button component={Link} to={backTo}>{t("backToProtocol")}</Button>
    <Button loading={busy} onClick={() => run(async () => saveBlob(await stabilityService.pdf(id), `stability-${id}-report.pdf`))}>
      {t("downloadPdf")}
    </Button>
    {manage && report.id === null && <Button loading={busy} disabled={blocked} onClick={() => run(async () => {
      await stabilityService.createReport(id, protocol.version); changed();
    })}>{t("createReportDraft")}</Button>}
    {manage && version !== null && !issued && !conclusionSigned && <Button disabled={blocked} onClick={() => {
      setConclusion(report.conclusion ?? ""); setAction("conclusion");
    }}>{t("signConclusion")}</Button>}
    {manage && version !== null && !issued && <Button disabled={blocked} onClick={() => setAction("upload")}>{t("attachFile")}</Button>}
    {approve && version !== null && !issued && conclusionSigned && independent && <Button disabled={blocked} variant="contained" onClick={() => setAction("approve")}>
      {t("approveReport")}
    </Button>}
  </>}>
    {blocked && (read.error
      ? <Alert severity="error" action={<Button onClick={retry}>{t("common:actions.retry")}</Button>}>
          {serverMessage(read.error) ?? t("loadError")} {t("reloadFailed")}
        </Alert>
      : <Box role="status">{t("reloading")}</Box>)}
    <ActionError message={refusal} onClose={() => setRefusal(undefined)} />
    <Alert severity="info">{issued ? t("reportIssued", { time: formatUtcDateTime(issued, { seconds: true }) }) : t("reportDraft")}</Alert>
    {approve && !issued && conclusionSigned && !independent && <Alert severity="info">{t("independentApproval")}</Alert>}
    <SectionTitle>{t("conclusion")}</SectionTitle>
    {report.conclusion ? <Typography sx={{ whiteSpace: "pre-wrap" }}>{report.conclusion}</Typography>
      : <EmptyState title={t("noConclusion")} />}
    <SectionTitle>{t("signatures")}</SectionTitle>
    <Signatures signatures={report.signatures} />
    <ProtocolOverview detail={snapshot.protocol} conditions={[]} />
    {snapshot.protocol.amendments.length > 0 && <>
      <SectionTitle>{t("amendments")}</SectionTitle>
      <RegisterTable label={t("amendments")} rows={snapshot.protocol.amendments} getRowId={row => row.id} empty={{ title: t("noAmendments") }} columns={[
        { key: "number", label: t("number"), numeric: true },
        { key: "reason", label: t("reason") },
        { key: "status", label: t("protocolStatus"), render: row => <Status value={row.status} /> }
      ]} />
    </>}
    {snapshot.protocol.signatures.length > 0 && <>
      <SectionTitle>{t("protocolSignatures")}</SectionTitle>
      <Signatures signatures={snapshot.protocol.signatures} />
    </>}
    <SectionTitle>{t("inventory")}</SectionTitle>
    <InventoryView detail={snapshot.protocol} inventory={snapshot.inventory} />
    <SectionTitle>{t("results")}</SectionTitle>
    <ResultsGrid grids={snapshot.results} />
    {Object.keys(snapshot.trends).length > 0 && <>
      <SectionTitle>{t("trends")}</SectionTitle>
      {/* The approver reads every trend of the record without choosing one. */}
      {Object.entries(snapshot.trends).map(([test, trend]) =>
        <TrendChart key={test} test={test} trend={trend} limitSets={snapshot.protocol.limitSets} grids={snapshot.results} />)}
    </>}
    <SectionTitle>{t("investigations")}</SectionTitle>
    {snapshot.investigations.length || snapshot.deviations.length ? <Box component="ul">
      {snapshot.deviations.map(record => <li key={`deviation-${record.id}`}>
        <MuiLink component={Link} to={`/quality/${record.id}`} sx={{ ...idStyle, whiteSpace: "nowrap" }}>{record.number}</MuiLink> · {record.title}
      </li>)}
      {snapshot.investigations.map(record => <li key={`oos-${record.id}`}>
        <MuiLink component={Link} to={`/oos-tracking/${record.id}`} sx={{ ...idStyle, whiteSpace: "nowrap" }}>{record.number}</MuiLink>
        {" · "}<Status value={record.status} /> {record.conclusion && <Status value={record.conclusion} />}
      </li>)}
    </Box> : <EmptyState title={t("noInvestigations")} />}
    <SectionTitle>{t("attachments")}</SectionTitle>
    <RegisterTable label={t("attachments")} rows={snapshot.attachments} getRowId={row => row.id} empty={{ title: t("noAttachments") }} columns={[
      { key: "fileName", label: t("name"), render: row => <Button loading={busy} onClick={() => run(async () =>
        saveBlob(await stabilityService.attachment(id, row.id), row.fileName))}>{row.fileName}</Button> },
      { key: "sizeBytes", label: t("sizeBytes"), numeric: true, nowrap: true, render: row => <Box component="span" sx={{ ...numericStyle, whiteSpace: "nowrap" }}>{t("bytesValue", { count: row.sizeBytes })}</Box> },
      { key: "uploadedAtUtc", label: t("uploaded"), render: row => formatUtcDateTime(row.uploadedAtUtc, { seconds: true }) }
    ]} />
    {action === "conclusion" && version !== null && <SignatureDialog open
      stepName={t("signConclusion")}
      confirmLabel={t("signature.conclusionConfirm")}
      details={{
        facts: [
          { label: t("protocol"), value: protocol.number },
          { label: t("title"), value: protocol.title }
        ]
      }}
      meaningStatement={signatureMeanings.StabilityConclusionSigned}
      showComment commentRequired comment={conclusion} commentLabel={t("conclusion")} onCommentChange={setConclusion}
      onCancel={() => setAction(undefined)} onConfirm={async password => {
        await stabilityService.signConclusion(id, version, conclusion, password); changed();
      }} />}
    {action === "approve" && version !== null && <SignatureDialog open focusCancel
      stepName={t("approveReport")}
      confirmLabel={t("signature.approveReportConfirm")}
      details={{
        facts: [
          { label: t("protocol"), value: protocol.number },
          { label: t("title"), value: protocol.title },
          ...(report.conclusion ? [{ label: t("conclusion"), value: report.conclusion }] : [])
        ]
      }}
      meaningStatement={signatureMeanings.StabilityReportApproved}
      onCancel={() => setAction(undefined)} onConfirm={async password => {
        await stabilityService.approveReport(id, version, password); changed();
      }} />}
    {action === "upload" && version !== null && <StabilityForm title={t("attachFileTitle", { number: protocol.number })} submitLabel={t("attachFile")}
      dirty={file !== undefined} disabled={!file} close={() => { setAction(undefined); setFile(undefined); }} submit={async () => {
        if (file) { await stabilityService.upload(id, version, file); changed(); }
      }}>
      <Stack spacing={2}>
        <TextField required label={t("attachment")} type="file" slotProps={{ inputLabel: { shrink: true } }}
          onChange={e => { if (e.target instanceof HTMLInputElement) setFile(e.target.files?.[0]); }} />
      </Stack>
    </StabilityForm>}
  </LabPage>
  </Box>;
}
