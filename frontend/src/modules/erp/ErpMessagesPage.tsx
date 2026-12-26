import { useEffect, useMemo, useState } from "react";
import { Alert, Box, Button, Link as MuiLink, MenuItem, Stack, Tab, Tabs, TextField, Tooltip, Typography } from "@mui/material";
import { Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import { FloatingDialog } from "../../components/FloatingDialog";
import { StatusBadge } from "../../components/StatusBadge";
import { FilterBar } from "../../components/lab/FilterBar";
import { LabPage } from "../../components/lab/LabPage";
import { RegisterTable, type RegisterColumn } from "../../components/lab/RegisterTable";
import { PartialOutageBanner } from "../../components/lab/PartialOutageBanner";
import { useAuth } from "../../contexts/AuthContext";
import { useTranslation } from "../../i18n";
import { monospaceFontFamily } from "../../theme/palette";
import { PERMISSIONS } from "../../routes/routes";
import { erpService, type ErpDirection, type ErpFilter, type ErpMessage, type ErpPage, type UnmappedErpResult } from "../../services/erpService";
import { formatUtcDateTime } from "../../utils/formatDate";
import { getErrorMessage } from "../../utils/errorMessage";
import { DebouncedField } from "./DebouncedField";
import { QaApprovalDialog } from "./QaApprovalDialog";
import { useQaMeaning } from "./useQaMeaning";

const statuses = {
  inbox: ["Received", "Processed", "Refused"],
  outbox: ["Pending", "Sending", "Delivered", "Failed", "Held"],
};
const messageTypes = {
  inbox: ["InspectionLot", "InspectionLotCancelled", "MaterialMaster"],
  outbox: ["UsageDecision", "Results", "Certificate"],
};
const pageSizes = [25, 50, 100];
const isSampleId = (value: string) => /^[1-9]\d*$/.test(value) && Number(value) <= 2147483647;
const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);

// The filters live in the URL, so a reload, Back or a shared link shows the same list.
function readFilter(params: URLSearchParams, direction: ErpDirection): ErpFilter {
  const page = Number(params.get("page"));
  const size = Number(params.get("size"));
  const status = params.get("status") ?? "";
  const sample = params.get("sample") ?? "";
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  return {
    page: Number.isInteger(page) && page > 0 ? page : 1,
    pageSize: pageSizes.includes(size) ? size : 25,
    status: statuses[direction].includes(status) ? status : undefined,
    type: params.get("type") || undefined,
    inspectionLotNumber: params.get("lot")?.trim() || undefined,
    sampleId: isSampleId(sample) ? Number(sample) : undefined,
    from: isDate(from) ? `${from}T00:00:00Z` : undefined,
    to: isDate(to) ? `${to}T23:59:59.999999Z` : undefined,
  };
}

export function ErpMessagesPage() {
  const { t } = useTranslation("admin");
  const { t: common } = useTranslation("common");
  const { permissions } = useAuth();
  const configure = permissions.includes(PERMISSIONS.ERP_CONFIGURE);
  const approve = permissions.includes(PERMISSIONS.ERP_APPROVE_CORRECTION);
  const [params, setParams] = useSearchParams();
  const direction: ErpDirection = params.get("tab") === "outbox" ? "outbox" : "inbox";
  const filterKey = JSON.stringify(readFilter(params, direction));
  const filter = useMemo(() => JSON.parse(filterKey) as ErpFilter, [filterKey]);
  const [revision, setRevision] = useState(0);
  const key = `${direction}|${filterKey}|${revision}`;
  const [result, setResult] = useState<{ key: string; direction: ErpDirection; page?: ErpPage }>();
  // The window keeps the side it was opened from: the address can change under it (browser Back).
  const [payloadView, setPayloadView] = useState<{ direction: ErpDirection; row: ErpMessage }>();
  const payloadRow = payloadView?.row;
  const [resets, setResets] = useState(0);
  const [payload, setPayload] = useState<string>();
  const [payloadError, setPayloadError] = useState("");
  const [held, setHeld] = useState<ErpMessage>();
  const [unmappedSampleId, setUnmappedSampleId] = useState<number>();
  const [busy, setBusy] = useState(false);
  const releaseMeaning = useQaMeaning("ErpHeldMessageReleased", !!held);
  const refresh = () => setRevision(value => value + 1);

  // Rows of the previous request stay on screen while the next one loads.
  const current = result?.direction === direction ? result.page : undefined;
  const stale = result?.key !== key;
  const failed = !stale && !result?.page;
  const rows = current?.items ?? [];

  useEffect(() => {
    const abort = new AbortController();
    erpService.messages(direction, filter, abort.signal).then(page => {
      if (!abort.signal.aborted) setResult({ key, direction, page });
    }).catch(() => {
      if (!abort.signal.aborted) setResult({ key, direction });
    });
    return () => abort.abort();
  }, [key, direction, filter]);

  // A page past the end (old link, or rows that left the filter) goes to the last page.
  const pastEnd = !stale && current && current.items.length === 0 && current.totalCount > 0 && filter.page! > 1
    ? Math.ceil(current.totalCount / current.pageSize) : undefined;
  useEffect(() => {
    if (!pastEnd) return;
    setParams(previous => {
      const next = new URLSearchParams(previous);
      next.set("page", String(pastEnd));
      return next;
    }, { replace: true });
  }, [pastEnd, setParams]);

  useEffect(() => {
    if (!payloadView) return;
    const abort = new AbortController();
    erpService.payload(payloadView.direction, payloadView.row.id, abort.signal).then(data => {
      if (!abort.signal.aborted) setPayload(data);
    }).catch(error => {
      if (!abort.signal.aborted) setPayloadError(getErrorMessage(error, t("erp.loadFailed")));
    });
    return () => abort.abort();
  }, [payloadView, t]);

  function setParam(name: string, value: string) {
    setParams(previous => {
      const next = new URLSearchParams(previous);
      if (value) next.set(name, value);
      else next.delete(name);
      if (name !== "page") next.delete("page");
      return next;
    }, { replace: true });
  }

  async function run(row: ErpMessage) {
    setBusy(true);
    try {
      if (direction === "inbox") {
        const receipt = await erpService.reprocess(row.id);
        if (receipt.accepted) toast.success(t("erp.reprocessed", { id: row.id }));
        else toast.error(receipt.reasons.join(" ") || t("erp.actionFailed"), { duration: Infinity });
      } else {
        await erpService.retry(row.id);
        toast.success(t("erp.retried", { id: row.id }));
      }
      refresh();
    } catch (error) {
      toast.error(getErrorMessage(error, t("erp.actionFailed")), { duration: Infinity });
    } finally {
      setBusy(false);
    }
  }

  const typeName = (type: string) => t(`erp.types.${type}`, { defaultValue: type });
  const mono = (value: string | number | null) =>
    <Box component="bdi" dir="ltr" sx={{ fontFamily: monospaceFontFamily }}>{value}</Box>;
  const clamped = (text: string) => <Tooltip title={text}><Typography tabIndex={0} variant="body2"
    sx={{ display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden", overflowWrap: "anywhere" }}>{text}</Typography></Tooltip>;

  // Related values share a column so the row actions stay on screen at tablet width.
  const columns: RegisterColumn<ErpMessage>[] = [
    { key: "id", label: t("erp.message"), render: row => <>
      <Typography variant="body2">{typeName(row.type)}</Typography>
      <Typography variant="caption" sx={{ color: "text.secondary", fontVariantNumeric: "tabular-nums" }}>{t("erp.messageNumber", { id: row.id })}</Typography>
    </> },
    { key: "status", label: t("erp.status"), render: row => <>
      <StatusBadge status={row.status} label={t(`erp.statuses.${row.status}`, { defaultValue: row.status })} />
      {direction === "outbox" && row.attempts !== null &&
        <Typography variant="caption" component="div" sx={{ color: "text.secondary" }}>{t("erp.attemptCount", { n: row.attempts })}</Typography>}
    </> },
    { key: "inspectionLotNumber", label: t("erp.lotAndSample"), render: row => <>
      <Typography variant="body2" sx={{ whiteSpace: "nowrap" }}>{mono(row.inspectionLotNumber)}</Typography>
      {row.sampleId !== null && <MuiLink component={Link} to={`/samples/${row.sampleId}/report`} variant="body2">
        {t("erp.sampleNumber", { id: row.sampleId })}</MuiLink>}
    </> },
    { key: "timestampUtc", label: t("erp.timestamp"), render: row =>
      <Box component="span" sx={{ fontVariantNumeric: "tabular-nums" }}>{formatUtcDateTime(row.timestampUtc)}</Box> },
    { key: "detail", label: t("erp.details"), render: row => <>
      {row.detail && clamped(row.detail)}
      {row.externalMessageId && <Typography variant="caption" component="div" sx={{ color: "text.secondary", overflowWrap: "anywhere" }}>
        {t("erp.externalMessageId")}: {mono(row.externalMessageId)}
      </Typography>}
    </> },
  ];
  const tabId = (tab: ErpDirection) => `erp-${tab}-tab`;
  const panelId = `erp-${direction}-panel`;
  const actionsBlocked = busy || stale || failed;
  const filtered = ["status", "type", "lot", "sample", "from", "to"].some(name => params.has(name));

  return <LabPage title={t("erp.messages")} subtitle={t("erp.messagesDescription")}
    actions={configure && <Button component={Link} to="/erp/mappings">{t("erp.mappings")}</Button>}>
    <Tabs value={direction} aria-label={t("erp.messages")} onChange={(_, value: ErpDirection) => setParams({ tab: value })}>
      <Tab label={t("erp.inbox")} value="inbox" id={tabId("inbox")} aria-controls="erp-inbox-panel" />
      <Tab label={t("erp.outbox")} value="outbox" id={tabId("outbox")} aria-controls="erp-outbox-panel" />
    </Tabs>
    <Stack role="tabpanel" id={panelId} aria-labelledby={tabId(direction)} spacing={2}>
      <FilterBar key={`filters-${direction}`} search={params.get("lot") ?? ""} onSearch={value => setParam("lot", value.trim())}
        placeholder={t("erp.lot")} searchAriaLabel={t("erp.lot")} loading={stale} resultCount={current?.totalCount}
        onRefresh={refresh} refreshing={stale} resetVisible={filtered} onReset={() => { setResets(value => value + 1); setParams({ tab: direction }, { replace: true }); }}>
        <TextField select size="small" label={t("erp.status")} value={filter.status ?? ""} sx={{ minWidth: 150 }}
          onChange={e => setParam("status", e.target.value)}>
          <MenuItem value="">{t("erp.allStatuses")}</MenuItem>
          {statuses[direction].map(status => <MenuItem key={status} value={status}>{t(`erp.statuses.${status}`)}</MenuItem>)}
        </TextField>
        <TextField select size="small" label={t("erp.type")} value={filter.type ?? ""} sx={{ minWidth: 180 }}
          onChange={e => setParam("type", e.target.value)}>
          <MenuItem value="">{t("erp.allTypes")}</MenuItem>
          {[...new Set([...messageTypes[direction], ...(filter.type ? [filter.type] : [])])]
            .map(type => <MenuItem key={type} value={type}>{typeName(type)}</MenuItem>)}
        </TextField>
        <DebouncedField key={`sample-${resets}`} label={t("erp.sampleId")} numeric value={params.get("sample") ?? ""} onSearch={value => setParam("sample", value)}
          invalid={value => value && !isSampleId(value) ? t("erp.sampleIdInvalid") : undefined} />
        <DebouncedField key={`from-${resets}`} type="date" label={t("erp.from")} value={params.get("from") ?? ""} onSearch={value => setParam("from", value)} />
        <DebouncedField key={`to-${resets}`} type="date" label={t("erp.to")} value={params.get("to") ?? ""} onSearch={value => setParam("to", value)} />
      </FilterBar>
      {failed && <PartialOutageBanner sources={[t(`erp.${direction}`)]} onRetry={refresh} />}
      {stale && rows.length > 0 && <Typography role="status" variant="body2">{t("erp.updating")}</Typography>}
      <RegisterTable key={`table-${direction}`} columns={columns} rows={rows} getRowId={row => row.id} loading={stale && rows.length === 0}
        label={t(direction === "inbox" ? "erp.inboxTable" : "erp.outboxTable")}
        scrollableRegionLabel={t(direction === "inbox" ? "erp.inboxTable" : "erp.outboxTable")}
        empty={{ title: failed ? t("erp.loadFailed") : t("erp.noMessages") }}
        serverPaged={{
          totalCount: current?.totalCount ?? 0, page: current ? current.page - 1 : 0, pageSize: filter.pageSize,
          onPageChange: next => setParam("page", next ? String(next + 1) : ""),
          onPageSizeChange: size => setParam("size", String(size)),
        }}
        rowActions={row => [
          { label: t("erp.payload"), onClick: () => { setPayload(undefined); setPayloadError(""); setPayloadView({ direction, row }); } },
          ...(row.sampleId !== null
            ? [{ label: t("erp.unmappedResults"), onClick: () => setUnmappedSampleId(row.sampleId ?? undefined) }] : []),
          ...(direction === "inbox" && row.status === "Refused" && configure
            ? [{ label: t("erp.reprocess"), onClick: () => void run(row), disabled: actionsBlocked }] : []),
          ...(direction === "outbox" && row.status === "Failed" && configure
            ? [{ label: common("actions.retry"), onClick: () => void run(row), disabled: actionsBlocked }] : []),
          ...(direction === "outbox" && row.status === "Held"
            ? [{ label: t("erp.release"), onClick: () => setHeld(row), disabled: !approve || actionsBlocked,
                reason: !approve ? t("erp.qaRequired") : undefined }] : []),
        ]} />
    </Stack>
    {payloadRow && <FloatingDialog open title={t("erp.payloadTitle", { id: payloadRow.id, type: typeName(payloadRow.type) })}
      onClose={() => setPayloadView(undefined)}
      actions={<Button onClick={() => setPayloadView(undefined)}>{common("actions.close")}</Button>}>
      {payloadError ? <Alert severity="error">{payloadError}</Alert> :
        payload === undefined ? <Typography role="status">{t("erp.loading")}</Typography> :
          <Box component="pre" dir="ltr" sx={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{payload}</Box>}
    </FloatingDialog>}
    {unmappedSampleId !== undefined && <UnmappedResultsDialog sampleId={unmappedSampleId} onClose={() => setUnmappedSampleId(undefined)} />}
    {held && <QaApprovalDialog title={t("erp.release")} {...releaseMeaning} ownSignature onCancel={() => setHeld(undefined)}
      facts={[
        { label: t("erp.message"), value: `${t("erp.messageNumber", { id: held.id })} · ${typeName(held.type)}` },
        { label: t("erp.lot"), value: mono(held.inspectionLotNumber) },
        { label: t("erp.sample"), value: held.sampleId === null ? null : t("erp.sampleNumber", { id: held.sampleId }) },
        { label: t("erp.holdReason"), value: held.detail },
      ]}
      onConfirm={async approval => {
        await erpService.release(held.id, approval);
        toast.success(t("erp.released", { id: held.id }));
        setHeld(undefined);
        refresh();
      }} />}
  </LabPage>;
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

  return <FloatingDialog open title={t("erp.unmappedTitle", { id: sampleId })} onClose={onClose}
    actions={<Button onClick={onClose}>{common("actions.close")}</Button>}>
    {error ? <Alert severity="error">{error}</Alert> :
      <RegisterTable rows={rows ?? []} loading={!rows} getRowId={row => `${row.testOrderId}:${row.parameterName}`}
        label={t("erp.unmappedTitle", { id: sampleId })}
        columns={[
          { key: "testCode", label: t("erp.testCode"), nowrap: true, render: row =>
            <Box component="bdi" dir="ltr" sx={{ fontFamily: monospaceFontFamily }}>{row.testCode}</Box> },
          { key: "parameterName", label: t("erp.parameterName") },
        ]}
        empty={{ title: t("erp.noUnmapped") }} />}
  </FloatingDialog>;
}
