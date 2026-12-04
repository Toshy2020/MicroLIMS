import { useCallback, useState } from "react";
import { Alert, Box, Button, Link as MuiLink, Stack, TextField, Typography } from "@mui/material";
import { Link, useParams } from "react-router-dom";
import { toast } from "sonner";
import { useTranslation } from "../../i18n";
import { useAuth } from "../../contexts/AuthContext";
import { EmptyState, LabPage, RegisterTable } from "../../components/lab";
import { SectionTitle } from "../../components/SectionTitle";
import { SignatureDialog } from "../../components/SignatureDialog";
import { useBreadcrumb } from "../../components/breadcrumbContext";
import { stabilityService } from "../../services/stabilityService";
import { serverMessage } from "../../utils/errorMessage";
import { saveBlob } from "../quality/saveBlob";
import { Choice, idStyle, protocolPath, ReadState, Signatures, StabilityForm, Status } from "./StabilityFields";
import { InventoryView, ProtocolOverview } from "./ProtocolPage";
import { ResultsGrid } from "./ResultsGrid";
import { TrendChart } from "./TrendChart";
import { useStabilityRead } from "./useStabilityRead";

export function ReportPage() {
  const { t } = useTranslation("stability");
  const { id: rawId } = useParams();
  const id = Number(rawId);
  const { permissions, userId } = useAuth();
  const manage = permissions.includes("Stability.Manage");
  const approve = permissions.includes("Stability.Approve");
  const load = useCallback((signal: AbortSignal) => stabilityService.report(id, signal), [id]);
  const { result, retry } = useStabilityRead(load);
  const [action, setAction] = useState<"conclusion" | "approve" | "upload">();
  const [conclusion, setConclusion] = useState("");
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [trendTest, setTrendTest] = useState("");
  const report = result?.data;
  useBreadcrumb(report ? t("reportTitle", { number: report.snapshot.protocol.protocol.number })
    : result?.error ? t("loadError") : null);
  if (!report) return <LabPage title={t("summaryReport")}><ReadState error={result?.error} retry={retry} /></LabPage>;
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
  }
  async function run(operation: () => Promise<void>) {
    setBusy(true);
    try { await operation(); }
    catch (error) { toast.error(serverMessage(error) ?? t("saveError")); }
    finally { setBusy(false); }
  }
  return <LabPage title={t("reportTitle", { number: protocol.number })} actions={<>
    <Button component={Link} to={protocolPath(id)}>{t("backToProtocol")}</Button>
    <Button loading={busy} onClick={() => run(async () => saveBlob(await stabilityService.pdf(id), `stability-${id}-report.pdf`))}>
      {t("downloadPdf")}
    </Button>
    {manage && report.id === null && <Button loading={busy} onClick={() => run(async () => {
      await stabilityService.createReport(id, protocol.version); changed();
    })}>{t("createReportDraft")}</Button>}
    {manage && version !== null && !issued && !conclusionSigned && <Button onClick={() => {
      setConclusion(report.conclusion ?? ""); setAction("conclusion");
    }}>{t("signConclusion")}</Button>}
    {manage && version !== null && !issued && <Button onClick={() => setAction("upload")}>{t("attachFile")}</Button>}
    {approve && version !== null && !issued && conclusionSigned && independent && <Button variant="contained" onClick={() => setAction("approve")}>
      {t("approveReport")}
    </Button>}
  </>}>
    <Alert severity="info">{issued ? t("reportIssued", { time: issued.replace(/T/u, " ").replace(/Z$/u, "") }) : t("reportDraft")}</Alert>
    {approve && !issued && conclusionSigned && !independent && <Alert severity="info">{t("independentApproval")}</Alert>}
    <SectionTitle>{t("conclusion")}</SectionTitle>
    {report.conclusion ? <Typography sx={{ whiteSpace: "pre-wrap" }}>{report.conclusion}</Typography>
      : <EmptyState title={t("noConclusion")} />}
    <SectionTitle>{t("signatures")}</SectionTitle>
    <Signatures signatures={report.signatures} />
    <ProtocolOverview detail={snapshot.protocol} conditions={[]} />
    {snapshot.protocol.amendments.length > 0 && <>
      <SectionTitle>{t("amendments")}</SectionTitle>
      <RegisterTable rows={snapshot.protocol.amendments} getRowId={row => row.id} empty={{ title: t("noAmendments") }} columns={[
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
      <Choice optional label={t("trendTest")} value={trendTest} onChange={setTrendTest}
        items={Object.keys(snapshot.trends).map(value => ({ value, label: value }))} />
      {snapshot.trends[trendTest] && <TrendChart trend={snapshot.trends[trendTest]} limitSets={snapshot.protocol.limitSets} />}
    </>}
    <SectionTitle>{t("investigations")}</SectionTitle>
    {snapshot.investigations.length || snapshot.deviations.length ? <Box component="ul">
      {snapshot.deviations.map(record => <li key={`deviation-${record.id}`}>
        <MuiLink component={Link} to={`/quality/${record.id}`} sx={idStyle}>{record.number}</MuiLink> · {record.title}
      </li>)}
      {snapshot.investigations.map(record => <li key={`oos-${record.id}`}>
        <MuiLink component={Link} to={`/oos-tracking/${record.id}`} sx={idStyle}>{record.number}</MuiLink>
        {" · "}<Status value={record.status} /> {record.conclusion && <Status value={record.conclusion} />}
      </li>)}
    </Box> : <EmptyState title={t("noInvestigations")} />}
    <SectionTitle>{t("attachments")}</SectionTitle>
    <RegisterTable rows={snapshot.attachments} getRowId={row => row.id} empty={{ title: t("noAttachments") }} columns={[
      { key: "fileName", label: t("name"), render: row => <Button loading={busy} onClick={() => run(async () =>
        saveBlob(await stabilityService.attachment(id, row.id), row.fileName))}>{row.fileName}</Button> },
      { key: "sizeBytes", label: t("sizeBytes"), numeric: true },
      { key: "uploadedAtUtc", label: t("uploaded"), render: row => t("utcTime", { time: row.uploadedAtUtc.replace(/T/u, " ").replace(/Z$/u, "") }) }
    ]} />
    {action === "conclusion" && version !== null && <SignatureDialog open meaningStatement={signatureMeanings.StabilityConclusionSigned}
      showComment commentRequired comment={conclusion} commentLabel={t("conclusion")} onCommentChange={setConclusion}
      onCancel={() => setAction(undefined)} onConfirm={async password => {
        await stabilityService.signConclusion(id, version, conclusion, password); changed();
      }} />}
    {action === "approve" && version !== null && <SignatureDialog open focusCancel meaningStatement={signatureMeanings.StabilityReportApproved}
      onCancel={() => setAction(undefined)} onConfirm={async password => {
        await stabilityService.approveReport(id, version, password); changed();
      }} />}
    {action === "upload" && version !== null && <StabilityForm title={t("attachFile")} submitLabel={t("attachFile")}
      disabled={!file} close={() => setAction(undefined)} submit={async () => {
        if (file) { await stabilityService.upload(id, version, file); changed(); }
      }}>
      <Stack spacing={2}>
        <TextField required label={t("attachment")} type="file" slotProps={{ inputLabel: { shrink: true } }}
          onChange={e => { if (e.target instanceof HTMLInputElement) setFile(e.target.files?.[0]); }} />
      </Stack>
    </StabilityForm>}
  </LabPage>;
}
