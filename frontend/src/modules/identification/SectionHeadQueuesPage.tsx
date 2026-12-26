import { useCallback, useState } from "react";
import { Alert, Button, MenuItem, Stack, TextField, Typography } from "@mui/material";
import { ConfirmationDialog } from "../../components/ConfirmationDialog";
import { LabPage, FormDialog, PartialOutageBanner, RegisterTable } from "../../components/lab";
import { OrganismPicker } from "../../components/OrganismPicker";
import { SectionTitle } from "../../components/SectionTitle";
import { StatusBadge, ToneBadge } from "../../components/StatusBadge";
import { useAuth } from "../../contexts/AuthContext";
import { useDiscardGuard } from "../../hooks/useDiscardGuard";
import { useTranslation } from "../../i18n";
import { PERMISSIONS } from "../../routes/routes";
import { identificationService, type IdentificationQueueItem, type ThresholdDto } from "../../services/identificationService";
import { getErrorMessage } from "../../utils/errorMessage";
import { Freshness } from "./Freshness";
import { loadPage, useKeptRead } from "./useKeptRead";
import { IsolateDetail } from "./IsolateDetail";

const size = 25;
const methods = ["ManualKit", "Vitek2"] as const;
type Edit =
  | { kind: "threshold"; row?: ThresholdDto }
  | { kind: "mapping"; row: IdentificationQueueItem }
  | { kind: "delete"; row: ThresholdDto };

export function SectionHeadQueuesPage() {
  const { t } = useTranslation("identification");
  const { permissions } = useAuth();
  const configure = permissions.includes(PERMISSIONS.IDENTIFICATION_CONFIGURE);
  const canRecord = permissions.includes(PERMISSIONS.TEST_WORKFLOW_EXECUTE);
  const [page, setPage] = useState(1);
  const [thresholdPage, setThresholdPage] = useState(1);
  const [mappingPage, setMappingPage] = useState(1);
  const [isolate, setIsolate] = useState<IdentificationQueueItem>();
  const [edit, setEdit] = useState<Edit>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [method, setMethod] = useState<(typeof methods)[number]>("ManualKit");
  const [card, setCard] = useState("");
  const [minimum, setMinimum] = useState("");
  const [genus, setGenus] = useState("");
  const [organism, setOrganism] = useState<number | null>(null);
  const loadQueue = useCallback((signal: AbortSignal) => loadPage((at) => identificationService.listQueue(at, size, signal), page, size), [page]);
  const loadThresholds = useCallback((signal: AbortSignal) => configure
    ? loadPage((at) => identificationService.listThresholds(at, size, signal), thresholdPage, size)
    : Promise.resolve({ items: [], totalCount: 0, page: 1 }),
  [configure, thresholdPage]);
  const loadMappings = useCallback((signal: AbortSignal) => configure
    ? loadPage((at) => identificationService.listMappings(at, size, signal), mappingPage, size)
    : Promise.resolve({ items: [], totalCount: 0, page: 1 }),
  [configure, mappingPage]);
  const queue = useKeptRead(loadQueue);
  const thresholds = useKeptRead(loadThresholds);
  const mappings = useKeptRead(loadMappings);
  const outage = [
    ...(queue.error ? [t("queueTitle")] : []),
    ...(thresholds.error ? [t("thresholds")] : []),
    ...(mappings.error ? [t("mappings")] : [])
  ];
  const initial = edit?.kind === "threshold" ? edit.row : undefined;
  const dirty = edit?.kind === "threshold"
    ? method !== (initial?.method ?? "ManualKit") || card !== (initial?.cardType ?? "")
      || minimum !== (initial ? String(initial.minConfidence) : "")
    : edit?.kind === "mapping" && (organism !== null || !!genus.trim());
  const guard = useDiscardGuard(dirty, () => setEdit(undefined));

  function open(edit: Edit) {
    setEdit(edit);
    setError(undefined);
    setNotice(undefined);
    setMethod(edit.kind === "threshold" && edit.row?.method === "Vitek2" ? "Vitek2" : "ManualKit");
    setCard(edit.kind === "threshold" ? edit.row?.cardType ?? "" : "");
    setMinimum(edit.kind === "threshold" && edit.row ? String(edit.row.minConfidence) : "");
    setGenus("");
    setOrganism(null);
  }

  async function save() {
    if (!edit) return;
    setBusy(true);
    setError(undefined);
    try {
      if (edit.kind === "delete") {
        await identificationService.deleteThreshold(edit.row.id);
      } else if (edit.kind === "threshold") {
        await identificationService.setThreshold({ method, cardType: card.trim() || null, minConfidence: Number(minimum) });
      } else if (edit.row.reportedName) {
        const mapping = await identificationService.map({
          method: edit.row.method, reportedName: edit.row.reportedName, organismId: organism, genusOnly: genus.trim() || null
        });
        setNotice(t("mappingSaved", { name: mapping.reportedName }));
        queue.retry();
        mappings.retry();
      }
      if (edit.kind !== "mapping") thresholds.retry();
      setEdit(undefined);
    } catch (failure) {
      setError(getErrorMessage(failure, t("writeError")));
    } finally {
      setBusy(false);
    }
  }

  // The server's total drives the pager; the rows of the last page stay while the next one is read.
  // The footer counts from the page whose rows are shown, which is not the requested one until it has arrived.
  const paged = (read: { data?: { totalCount: number; page: number }; retry: () => void }, index: number,
    setPage: (index: number) => void) => ({
    totalCount: read.data?.totalCount ?? 0, page: (read.data?.page ?? index) - 1, pageSize: size, pageSizeOptions: [size],
    onPageChange: (next: number) => { if (next + 1 === index) read.retry(); else setPage(next + 1); }
  });

  const methodLabel = (row: { method: string }) => t(`methods.${row.method}`);
  const thresholdName = (row: ThresholdDto) => [t(`methods.${row.method}`), row.cardType].filter(Boolean).join(", ");
  return (
    <LabPage title={t("queueTitle")}>
      <PartialOutageBanner sources={outage} onRetry={() => { queue.retry(); thresholds.retry(); mappings.retry(); }} />
      {notice && <Alert severity="success" role="status">{notice}</Alert>}
      <Freshness read={queue} />
      {(!queue.error || queue.data) && (
        <RegisterTable tableKey="identification.queue" rows={queue.data?.items ?? []} getRowId={(row) => row.attemptId}
          loading={!queue.data} label={t("queueTitle")} scrollableRegionLabel={t("queueTitle")}
          serverPaged={paged(queue, page, setPage)}
          empty={{ title: t("queueEmpty") }} columns={[
            { key: "isolateNumber", label: t("isolateNumber"), render: (row) => (
              <>
                <Button disabled={!queue.fresh} onClick={() => setIsolate(row)}>{row.isolateNumber}</Button>
                {row.replacesFinalIdentity && <ToneBadge tone="pending" label={t("replacesFinalIdentity")} />}
              </>
            ) },
            { key: "method", label: t("method"), render: methodLabel },
            { key: "reportedName", label: t("attemptFields.reportedName") },
            { key: "status", label: t("attemptStatus"), render: (row) => (
              <StatusBadge status={row.status} label={t(`statuses.${row.status}`)} />
            ) }
          ]} rowActions={(row) => configure && row.status === "HeldUnmapped" && row.reportedName ? [
            { label: t("addMapping"), disabled: !queue.fresh, onClick: () => open({ kind: "mapping", row }) }
          ] : []} />
      )}
      {configure && (
        <>
          <Stack direction="row" useFlexGap spacing={2} sx={{ alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
            <SectionTitle flush>{t("thresholds")}</SectionTitle>
            <Button variant="outlined" disabled={!thresholds.fresh} onClick={() => open({ kind: "threshold" })}>{t("addThreshold")}</Button>
          </Stack>
          <Freshness read={thresholds} />
          {(!thresholds.error || thresholds.data) && (
            <RegisterTable tableKey="identification.thresholds" rows={thresholds.data?.items ?? []} getRowId={(row) => row.id}
              loading={!thresholds.data} label={t("thresholds")} scrollableRegionLabel={t("thresholds")}
              serverPaged={paged(thresholds, thresholdPage, setThresholdPage)}
              empty={{ title: t("noThresholds") }} columns={[
                { key: "method", label: t("method"), render: methodLabel },
                { key: "cardType", label: t("attemptFields.cardType") },
                { key: "minConfidence", label: t("appliedThreshold"), numeric: true }
              ]} rowActions={(row) => [
                { label: t("editThreshold"), disabled: !thresholds.fresh, onClick: () => open({ kind: "threshold", row }) },
                { label: t("deleteThreshold"), danger: true, disabled: !thresholds.fresh, onClick: () => open({ kind: "delete", row }) }
              ]} />
          )}
          <SectionTitle>{t("mappings")}</SectionTitle>
          <Freshness read={mappings} />
          {(!mappings.error || mappings.data) && (
            <RegisterTable tableKey="identification.mappings" rows={mappings.data?.items ?? []} getRowId={(row) => row.id}
              loading={!mappings.data} label={t("mappings")} scrollableRegionLabel={t("mappings")}
              serverPaged={paged(mappings, mappingPage, setMappingPage)}
              empty={{ title: t("noMappings") }} columns={[
                { key: "method", label: t("method"), render: methodLabel },
                { key: "reportedName", label: t("attemptFields.reportedName") },
                { key: "organismName", label: t("organismName") },
                { key: "genusOnly", label: t("genus") }
              ]} />
          )}
        </>
      )}
      {edit?.kind === "threshold" && (
        <FormDialog open title={t(edit.row ? "editThreshold" : "addThreshold")} onClose={guard.requestClose}
          onSubmit={save} submitLabel={t("save")} submitting={busy} error={error} submitDisabled={!minimum.trim()}>
          <Stack spacing={2}>
            {edit.row && <Typography>{t("thresholdNamed", { record: thresholdName(edit.row) })}</Typography>}
            <TextField select label={t("method")} value={method} disabled={!!edit.row}
              onChange={(event) => { setMethod(event.target.value === "Vitek2" ? "Vitek2" : "ManualKit"); setCard(""); }}>
              {methods.map((value) => <MenuItem key={value} value={value}>{t(`methods.${value}`)}</MenuItem>)}
            </TextField>
            {method === "Vitek2" && <TextField label={t("attemptFields.cardType")} value={card} disabled={!!edit.row}
              onChange={(event) => setCard(event.target.value)} />}
            <TextField type="number" required label={t("appliedThreshold")} value={minimum}
              slotProps={{ htmlInput: { step: "any" } }} onChange={(event) => setMinimum(event.target.value)} />
          </Stack>
        </FormDialog>
      )}
      {edit?.kind === "mapping" && (
        <FormDialog open title={t("mapName", { name: edit.row.reportedName })} onClose={guard.requestClose}
          onSubmit={save} submitLabel={t("save")} submitting={busy} error={error}
          submitDisabled={(organism === null) === !genus.trim()}>
          <Stack spacing={2}>
            <Typography>{t("isolateNamed", { number: edit.row.isolateNumber })}</Typography>
            <OrganismPicker restricted value={organism} onChange={setOrganism} label={t("organismList")} disabled={!!genus.trim()} />
            <TextField label={t("genus")} disabled={organism !== null} value={genus} onChange={(event) => setGenus(event.target.value)} />
          </Stack>
        </FormDialog>
      )}
      {edit?.kind === "delete" && (
        <ConfirmationDialog open destructive title={t("deleteThreshold")} confirmText={t("deleteThreshold")}
          message={(
            <Stack spacing={1}>
              {error && <Alert severity="error">{error}</Alert>}
              <Typography>{t("deleteThresholdQuestion")}</Typography>
              <Typography>{t("thresholdNamed", { record: thresholdName(edit.row) })}</Typography>
            </Stack>
          )}
          loading={busy} onCancel={() => setEdit(undefined)} onConfirm={() => void save()} />
      )}
      {guard.confirmation}
      {isolate && (
        <IsolateDetail key={isolate.isolateId} id={isolate.isolateId} canRecord={canRecord}
          queueItem={isolate} onClose={() => { setIsolate(undefined); queue.retry(); }} />
      )}
    </LabPage>
  );
}
