import { useEffect, useState } from "react";
import { Alert, Box, Button, MenuItem, Stack, Tab, Tabs, TextField, Tooltip, Typography } from "@mui/material";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { PageHeader } from "../../components/PageHeader";
import { FloatingDialog } from "../../components/FloatingDialog";
import { StatusBadge } from "../../components/StatusBadge";
import { RegisterTable, type RegisterColumn } from "../../components/lab/RegisterTable";
import { PartialOutageBanner } from "../../components/lab/PartialOutageBanner";
import { useAuth } from "../../contexts/AuthContext";
import { useTranslation } from "../../i18n";
import { monospaceFontFamily } from "../../theme/palette";
import { PERMISSIONS } from "../../routes/routes";
import { erpService, type ErpDirection, type ErpFilter, type ErpMessage, type ErpPage, type UnmappedErpResult } from "../../services/erpService";
import { formatDateTimeWithTimeZone } from "../../utils/formatDate";
import { getErrorMessage } from "../../utils/errorMessage";
import { QaApprovalDialog } from "./QaApprovalDialog";

const statuses = {
  inbox: ["Received", "Processed", "Refused"],
  outbox: ["Pending", "Sending", "Delivered", "Failed", "Held"],
};
const initialFilter: ErpFilter = { page: 1, pageSize: 25 };

export function ErpMessagesPage() {
  const { t } = useTranslation("admin");
  const { t: common } = useTranslation("common");
  const { permissions } = useAuth();
  const configure = permissions.includes(PERMISSIONS.ERP_CONFIGURE);
  const approve = permissions.includes(PERMISSIONS.ERP_APPROVE_CORRECTION);
  const [direction, setDirection] = useState<ErpDirection>("inbox");
  const [filter, setFilter] = useState<ErpFilter>(initialFilter);
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ direction: ErpDirection; filter: ErpFilter; page: ErpPage }>();
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [payloadRow, setPayloadRow] = useState<ErpMessage>();
  const [payload, setPayload] = useState<string>();
  const [payloadError, setPayloadError] = useState("");
  const [held, setHeld] = useState<ErpMessage>();
  const [unmappedSampleId, setUnmappedSampleId] = useState<number>();
  const [busy, setBusy] = useState(false);
  const refresh = () => setRevision(value => value + 1);

  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setFailed(false);
    erpService.messages(direction, filter, abort.signal).then(page => {
      if (!abort.signal.aborted) setResult({ direction, filter, page });
    }).catch(error => {
      if (abort.signal.aborted) return;
      setFailed(true);
      toast.error(getErrorMessage(error, t("erp.loadFailed")));
    }).finally(() => {
      if (!abort.signal.aborted) setLoading(false);
    });
    return () => abort.abort();
  }, [direction, filter, revision, t]);

  useEffect(() => {
    if (!payloadRow) return;
    const abort = new AbortController();
    erpService.payload(direction, payloadRow.id, abort.signal).then(data => {
      if (!abort.signal.aborted) setPayload(data);
    }).catch(error => {
      if (!abort.signal.aborted) setPayloadError(getErrorMessage(error, t("erp.loadFailed")));
    });
    return () => abort.abort();
  }, [direction, payloadRow, t]);

  function updateFilter(values: Partial<ErpFilter>) {
    setFilter(current => ({ ...current, ...values, page: 1 }));
  }

  async function run(row: ErpMessage) {
    setBusy(true);
    try {
      if (direction === "inbox") {
        const receipt = await erpService.reprocess(row.id);
        if (!receipt.accepted) toast.error(receipt.reasons.join(" ") || t("erp.actionFailed"));
      } else {
        await erpService.retry(row.id);
      }
      refresh();
    } catch (error) {
      toast.error(getErrorMessage(error, t("erp.actionFailed")));
    } finally {
      setBusy(false);
    }
  }

  const columns: RegisterColumn<ErpMessage>[] = [
    { key: "id", label: t("erp.messageId"), numeric: true },
    { key: "type", label: t("erp.type") },
    { key: "status", label: t("erp.status"), render: row =>
      <StatusBadge status={row.status} label={t(`erp.statuses.${row.status}`, { defaultValue: row.status })} /> },
    { key: "inspectionLotNumber", label: t("erp.lot"), nowrap: true, render: row =>
      <Box component="bdi" dir="ltr" sx={{ fontFamily: monospaceFontFamily }}>{row.inspectionLotNumber}</Box> },
    { key: "sampleId", label: t("erp.sampleId"), numeric: true, render: row =>
      <Box component="bdi" dir="ltr" sx={{ fontFamily: monospaceFontFamily }}>{row.sampleId}</Box> },
    { key: "timestampUtc", label: t("erp.timestamp"), numeric: true, render: row => formatDateTimeWithTimeZone(row.timestampUtc) },
    ...(direction === "outbox" ? [{ key: "attempts", label: t("erp.attempts"), numeric: true }]
      : [{ key: "externalMessageId", label: t("erp.externalMessageId"), render: (row: ErpMessage) => row.externalMessageId &&
          <Tooltip title={row.externalMessageId}><Typography tabIndex={0} variant="body2" noWrap sx={{ maxWidth: 180, fontFamily: monospaceFontFamily }}>
            <Box component="bdi" dir="ltr">{row.externalMessageId}</Box>
          </Typography></Tooltip> }]),
    { key: "detail", label: t("erp.details"), render: row => row.detail &&
      <Tooltip title={row.detail}><Typography tabIndex={0} variant="body2" noWrap sx={{ maxWidth: 260 }}>{row.detail}</Typography></Tooltip> },
  ];
  const page = result?.direction === direction && result.filter === filter ? result.page : undefined;
  const tabId = (tab: ErpDirection) => `erp-${tab}-tab`;
  const panelId = `erp-${direction}-panel`;

  return <Stack spacing={2}>
    <PageHeader title={t("erp.messages")} subtitle={t("erp.messagesDescription")}>
      {configure && <Button component={Link} to="/erp/mappings">{t("erp.mappings")}</Button>}
    </PageHeader>
    <Tabs value={direction} aria-label={t("erp.messages")} onChange={(_, value: ErpDirection) => {
      setDirection(value);
      setFilter(initialFilter);
    }}>
      <Tab label={t("erp.inbox")} value="inbox" id={tabId("inbox")} aria-controls="erp-inbox-panel" />
      <Tab label={t("erp.outbox")} value="outbox" id={tabId("outbox")} aria-controls="erp-outbox-panel" />
    </Tabs>
    <Stack role="tabpanel" id={panelId} aria-labelledby={tabId(direction)} spacing={2}>
      <Stack direction="row" sx={{ gap: 1, flexWrap: "wrap" }}>
        <TextField select size="small" label={t("erp.status")} value={filter.status ?? ""} sx={{ minWidth: 150 }}
          onChange={e => updateFilter({ status: e.target.value || undefined })}>
          <MenuItem value="">{t("erp.allStatuses")}</MenuItem>
          {statuses[direction].map(status => <MenuItem key={status} value={status}>{t(`erp.statuses.${status}`)}</MenuItem>)}
        </TextField>
        <TextField size="small" label={t("erp.type")} value={filter.type ?? ""} onChange={e => updateFilter({ type: e.target.value })} />
        <TextField size="small" label={t("erp.lot")} value={filter.inspectionLotNumber ?? ""}
          onChange={e => updateFilter({ inspectionLotNumber: e.target.value })} />
        <TextField size="small" type="number" label={t("erp.sampleId")} value={filter.sampleId ?? ""}
          onChange={e => updateFilter({ sampleId: e.target.value ? Number(e.target.value) : undefined })} />
        <TextField size="small" type="date" label={t("erp.from")} slotProps={{ inputLabel: { shrink: true } }}
          onChange={e => updateFilter({ from: e.target.value ? `${e.target.value}T00:00:00Z` : undefined })} value={filter.from?.slice(0, 10) ?? ""} />
        <TextField size="small" type="date" label={t("erp.to")} slotProps={{ inputLabel: { shrink: true } }}
          onChange={e => updateFilter({ to: e.target.value ? `${e.target.value}T23:59:59.999999Z` : undefined })} value={filter.to?.slice(0, 10) ?? ""} />
      </Stack>
      {failed && <PartialOutageBanner sources={[t(`erp.${direction}`)]} onRetry={refresh} />}
      <RegisterTable columns={columns} rows={page?.items ?? []} getRowId={row => row.id} loading={loading}
        empty={{ title: failed ? t("erp.loadFailed") : t("erp.noMessages") }}
        serverPaged={{
          totalCount: page?.totalCount ?? 0, page: page ? page.page - 1 : 0, pageSize: filter.pageSize,
          onPageChange: next => setFilter(current => ({ ...current, page: next + 1 })),
          onPageSizeChange: pageSize => updateFilter({ pageSize }),
        }}
        rowActions={row => [
          { label: t("erp.payload"), onClick: () => { setPayload(undefined); setPayloadError(""); setPayloadRow(row); } },
          ...(row.sampleId !== null
            ? [{ label: t("erp.unmappedResults"), onClick: () => setUnmappedSampleId(row.sampleId ?? undefined) }] : []),
          ...(direction === "inbox" && row.status === "Refused" && configure
            ? [{ label: t("erp.reprocess"), onClick: () => void run(row), disabled: busy || loading || failed }] : []),
          ...(direction === "outbox" && row.status === "Failed" && configure
            ? [{ label: common("actions.retry"), onClick: () => void run(row), disabled: busy || loading || failed }] : []),
          ...(direction === "outbox" && row.status === "Held"
            ? [{ label: t("erp.release"), onClick: () => setHeld(row), disabled: !approve || busy || loading || failed,
                reason: !approve ? t("erp.qaRequired") : undefined }] : []),
        ]} />
    </Stack>
    {payloadRow && <FloatingDialog open title={t("erp.payload")} onClose={() => setPayloadRow(undefined)}
      actions={<Button onClick={() => setPayloadRow(undefined)}>{common("actions.close")}</Button>}>
      {payloadError ? <Alert severity="error">{payloadError}</Alert> :
        payload === undefined ? <Typography role="status">{t("erp.loading")}</Typography> :
          <Box component="pre" dir="ltr" sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{payload}</Box>}
    </FloatingDialog>}
    {unmappedSampleId !== undefined && <UnmappedResultsDialog sampleId={unmappedSampleId} onClose={() => setUnmappedSampleId(undefined)} />}
    {held && <QaApprovalDialog title={t("erp.release")} meaning={t("erp.releaseMeaning")} onCancel={() => setHeld(undefined)}
      onConfirm={async approval => { await erpService.release(held.id, approval); setHeld(undefined); refresh(); }} />}
  </Stack>;
}

function UnmappedResultsDialog({ sampleId, onClose }: { sampleId: number; onClose: () => void }) {
  const { t } = useTranslation("admin");
  const { t: common } = useTranslation("common");
  const [rows, setRows] = useState<UnmappedErpResult[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    erpService.unmappedResults(sampleId, abort.signal).then(result => {
      if (!abort.signal.aborted) setRows(result);
    }).catch(failure => {
      if (!abort.signal.aborted) setError(getErrorMessage(failure, t("erp.loadFailed")));
    });
    return () => abort.abort();
  }, [sampleId, t]);

  return <FloatingDialog open title={t("erp.unmappedResults")} onClose={onClose}
    actions={<Button onClick={onClose}>{common("actions.close")}</Button>}>
    {error ? <Alert severity="error">{error}</Alert> :
      <RegisterTable rows={rows ?? []} loading={!rows} getRowId={row => `${row.testOrderId}:${row.parameterName}`}
        columns={[
          { key: "testCode", label: t("erp.testCode"), nowrap: true, render: row =>
            <Box component="bdi" dir="ltr" sx={{ fontFamily: monospaceFontFamily }}>{row.testCode}</Box> },
          { key: "parameterName", label: t("erp.parameterName") },
        ]}
        empty={{ title: t("erp.noUnmapped") }} />}
  </FloatingDialog>;
}
