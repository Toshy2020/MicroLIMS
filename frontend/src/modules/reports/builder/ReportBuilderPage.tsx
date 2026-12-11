import { useEffect, useRef, useState } from "react";
import { Alert, Box, Button, Checkbox, FormControlLabel, Stack, TextField, Typography } from "@mui/material";
import { Navigate, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "../../../i18n";
import { useHasPermission } from "../../../contexts/AuthContext";
import { PERMISSIONS } from "../../../routes/routes";
import { LabPage, EmptyState } from "../../../components/lab";
import { BreadcrumbLabel } from "../../../components/breadcrumbContext";
import { SectionTitle } from "../../../components/SectionTitle";
import { TableSkeleton } from "../../../components/TableSkeleton";
import { LoadErrorAlert } from "../../../components/LoadErrorAlert";
import { ConfirmationDialog } from "../../../components/ConfirmationDialog";
import { getErrorMessage } from "../../../utils/errorMessage";
import { BuilderSelect, editorRow } from "./BuilderSelect";
import { ColumnPicker } from "./ColumnPicker";
import { FilterEditor } from "./FilterEditor";
import { GroupingEditor } from "./GroupingEditor";
import { ChartEditor, reconcileGrouping, SortEditor } from "./ReportOptionsEditors";
import { ChartPreview } from "./ChartPreview";
import { ReportDraftGuard } from "./ReportDraftGuard";
import { PreviewTable } from "./PreviewTable";
import { reportBuilderService } from "./reportBuilderService";
import type { ExportFormat, ReportDataset, ReportRun, ReportSpec, SavedReport } from "./reportBuilderService";

const newSpec = (dataset = ""): ReportSpec => ({
  dataset, columns: [], filters: [], groupBy: [], aggregates: [], sort: [], includeHistory: false, chart: null
});
const hasContent = (spec: ReportSpec) => spec.columns.length > 0 || spec.filters.length > 0 || spec.groupBy.length > 0 ||
  spec.aggregates.length > 0 || spec.sort.length > 0 || spec.includeHistory || spec.chart !== null;
const formats: ExportFormat[] = ["csv", "xlsx", "pdf"];
type Operation = "preview" | "export" | "save" | "copy";

interface OperationError {
  message: string;
  stale: boolean;
}

function BuilderForm({ datasets, initial }: { datasets: ReportDataset[]; initial?: SavedReport }) {
  const { t } = useTranslation("reports");
  const navigate = useNavigate();
  const canExport = useHasPermission(PERMISSIONS.DATA_EXPORT);
  const [saved, setSaved] = useState(initial);
  const [name, setName] = useState(initial?.name ?? "");
  const [spec, setSpec] = useState(() => initial?.spec ?? newSpec());
  const [result, setResult] = useState<ReportRun>();
  const [errors, setErrors] = useState<Partial<Record<Operation, OperationError>>>({});
  const [confirmReload, setConfirmReload] = useState(false);
  const [pendingDataset, setPendingDataset] = useState<string>();
  const [nameMissing, setNameMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const active = useRef<AbortController | null>(null);
  const errorTarget = useRef<HTMLDivElement>(null);
  const nameField = useRef<HTMLInputElement>(null);

  const readOnly = saved !== undefined && !saved.canEdit;
  const unreadable = saved?.specUnreadable ?? false;
  const dirty = !readOnly && (name !== (saved?.name ?? "") || JSON.stringify(spec) !== JSON.stringify(saved?.spec ?? newSpec()));
  const dataset = datasets.find(item => item.key === spec.dataset);
  const fields = dataset?.fields ?? [];
  const savedRunId = readOnly ? saved?.id : undefined;

  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => { if (Object.values(errors).some(Boolean)) errorTarget.current?.focus(); }, [errors]);

  function updateSpec(next: ReportSpec) {
    setSpec(next);
    setResult(undefined);
  }

  async function run(operation: Operation, action: (signal: AbortSignal) => Promise<void>, fallback: string, isUpdate = false) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    try {
      await action(controller.signal);
      if (!controller.signal.aborted) {
        setErrors(previous => previous[operation] ? { ...previous, [operation]: undefined } : previous);
      }
    } catch (cause) {
      if (controller.signal.aborted) return;
      const response = (cause as { response?: { status?: number } } | null)?.response;
      setErrors(previous => ({
        ...previous,
        [operation]: {
          message: getErrorMessage(cause, fallback),
          stale: (isUpdate && response?.status === 409) || Boolean(previous[operation]?.stale)
        }
      }));
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  function loadConfirmed(next: SavedReport) {
    setSaved(next);
    setName(next.name);
    setSpec(next.spec);
  }

  function reloadSaved() {
    if (!saved) return;
    setConfirmReload(false);
    void run("save", async signal => {
      const next = await reportBuilderService.get(saved.id, signal);
      signal.throwIfAborted();
      loadConfirmed(next);
      setResult(undefined);
    }, t("builder.loadFailed"));
  }

  function changeDataset(key: string) {
    if (key !== spec.dataset && hasContent(spec)) setPendingDataset(key);
    else updateSpec(newSpec(key));
  }

  function save() {
    if (name.trim() === "") {
      setNameMissing(true);
      nameField.current?.focus();
      return;
    }
    void run("save", async signal => {
      const request = { name, spec };
      const next = saved
        ? await reportBuilderService.update(saved.id, saved.version, request, signal)
        : await reportBuilderService.create(request, signal);
      signal.throwIfAborted();
      loadConfirmed(next);
    }, t("builder.saveFailed"), Boolean(saved));
  }

  function preview() {
    void run("preview", async signal => {
      const next = await reportBuilderService.preview(spec, signal, savedRunId);
      signal.throwIfAborted();
      setResult(next);
    }, t("builder.previewFailed"));
  }

  function download(format: ExportFormat) {
    void run("export", signal => reportBuilderService.export(spec, format, signal, savedRunId), t("builder.exportFailed"));
  }

  function copy() {
    if (!saved) return;
    void run("copy", async signal => {
      const copied = await reportBuilderService.copy(saved.id, signal);
      signal.throwIfAborted();
      navigate(`/reports/saved/${copied.id}`);
    }, t("builder.copyFailed"));
  }

  const locked = readOnly || busy;
  return (
    <Stack spacing={2} aria-busy={busy}>
      <ReportDraftGuard dirty={dirty} />
      {initial && saved && <BreadcrumbLabel label={saved.name} />}
      {readOnly && <Alert severity="info">{t("builder.sharedReadOnly")}</Alert>}
      {saved && saved.removedFields.length > 0 && (
        <Alert severity="warning">
          {saved.removedFields.map(field => <div key={field}>{t("builder.removedField", { field })}</div>)}
        </Alert>
      )}
      {unreadable && <LoadErrorAlert message={t("builder.unreadable")} />}
      {!unreadable && <>
        <Box>
          <SectionTitle>{t("builder.dataset")}</SectionTitle>
          <Stack direction="row" sx={editorRow}>
            <BuilderSelect label={t("builder.dataset")} value={spec.dataset} disabled={locked}
              onChange={changeDataset}>
              <option value="">{t("builder.chooseDataset")}</option>
              {datasets.map(item => <option key={item.key} value={item.key}>
                {t(`builder.datasets.${item.key}`, { defaultValue: item.key })}
              </option>)}
            </BuilderSelect>
            <FormControlLabel label={t("builder.includeHistory")}
              control={<Checkbox checked={spec.includeHistory} disabled={locked || !dataset}
                onChange={(_, checked) => updateSpec({ ...spec, includeHistory: checked })} />} />
          </Stack>
        </Box>
        {dataset && <>
          <Box>
            <SectionTitle>{t("builder.columns")}</SectionTitle>
            <ColumnPicker key={dataset.key} columns={spec.columns} fields={fields} disabled={locked}
              onChange={columns => updateSpec({ ...spec, columns })} />
          </Box>
          <Box>
            <SectionTitle>{t("builder.filters")}</SectionTitle>
            <FilterEditor fields={fields} filters={spec.filters} disabled={locked}
              onChange={filters => updateSpec({ ...spec, filters })} />
          </Box>
          <Box>
            <SectionTitle>{t("builder.grouping")}</SectionTitle>
            <GroupingEditor fields={fields} groups={spec.groupBy} aggregates={spec.aggregates} disabled={locked}
              onChange={(groupBy, aggregates) => updateSpec(reconcileGrouping({ ...spec, groupBy, aggregates }, fields))} />
          </Box>
          <Box>
            <SectionTitle>{t("builder.sort")}</SectionTitle>
            <SortEditor spec={spec} fields={fields} disabled={locked} onChange={updateSpec} />
          </Box>
          <Box>
            <SectionTitle>{t("builder.chart")}</SectionTitle>
            <ChartEditor spec={spec} fields={fields} disabled={locked} onChange={updateSpec} />
          </Box>
        </>}
        <Box>
          <SectionTitle>{t("builder.preview")}</SectionTitle>
          <Stack spacing={1}>
            <Stack direction="row" sx={editorRow}>
              <Button variant="contained" disabled={busy || !dataset} onClick={preview}>{t("builder.runPreview")}</Button>
              {canExport && formats.map(format => (
                <Button key={format} disabled={busy || !dataset} onClick={() => download(format)}>
                  {t(`builder.export.${format}`)}
                </Button>
              ))}
            </Stack>
            <Typography role="status" aria-live="polite">
              {result ? t("builder.showingRows", { count: result.rows.length }) : ""}
            </Typography>
            {result && <>
              {result.rows.length === 100 && <Alert severity="info">{t("builder.previewLimited")}</Alert>}
              <ChartPreview result={result} />
              <PreviewTable result={result} />
            </>}
          </Stack>
        </Box>
        <Stack direction="row" sx={editorRow}>
          <TextField size="small" label={t("builder.reportName")} value={name} disabled={locked}
            inputRef={nameField}
            error={nameMissing && name.trim() === ""} helperText={nameMissing && name.trim() === "" ? t("builder.nameRequired") : undefined}
            onChange={event => { setName(event.target.value); if (event.target.value.trim() !== "") setNameMissing(false); }} />
          {!readOnly && <Button variant="contained" disabled={busy || !dataset || errors.save?.stale} onClick={save}>
            {t("builder.save")}
          </Button>}
          {saved && !dirty && !readOnly && <Typography role="status">{t("builder.saved")}</Typography>}
        </Stack>
      </>}
      {readOnly && <Button sx={{ alignSelf: "flex-start" }} disabled={busy} onClick={copy}>{t("builder.copy")}</Button>}
      {Object.values(errors).some(Boolean) && (
        <Stack spacing={1} tabIndex={-1} ref={errorTarget}>
          {Object.entries(errors).map(([operation, error]) => error && (
            <Alert key={operation} severity="error" action={error.stale
              ? <Button color="inherit" disabled={busy} onClick={() => { if (dirty) setConfirmReload(true); else reloadSaved(); }}>
                {t("builder.reload")}
              </Button>
              : undefined}>
              {error.message}
            </Alert>
          ))}
        </Stack>
      )}
      <ConfirmationDialog open={pendingDataset !== undefined} onCancel={() => setPendingDataset(undefined)}
        onConfirm={() => { if (pendingDataset !== undefined) updateSpec(newSpec(pendingDataset)); setPendingDataset(undefined); }}
        title={t("builder.datasetChangeTitle")} message={t("builder.datasetChangeMessage")}
        confirmText={t("builder.datasetChangeConfirm")} destructive />
      <ConfirmationDialog open={confirmReload} onCancel={() => setConfirmReload(false)} onConfirm={reloadSaved}
        title={t("builder.discardTitle")} message={t("builder.discardMessage")}
        confirmText={t("builder.reload")} destructive />
    </Stack>
  );
}

export function ReportBuilderPage({ savedId }: { savedId?: number }) {
  const { t } = useTranslation("reports");
  const [state, setState] = useState<{ datasets: ReportDataset[]; saved?: SavedReport } | { error: string }>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void Promise.all([
      reportBuilderService.datasets(signal),
      savedId === undefined ? undefined : reportBuilderService.get(savedId, signal)
    ]).then(([datasets, saved]) => {
      if (!signal.aborted) setState({ datasets, saved });
    }).catch((error: unknown) => {
      if (!signal.aborted) setState({ error: getErrorMessage(error, t("builder.loadFailed")) });
    });
    return () => controller.abort();
  }, [attempt, savedId, t]);

  function reload() {
    setState(undefined);
    setAttempt(attempt + 1);
  }

  return (
    <LabPage embedded={savedId === undefined} title={t("builder.title")}>
      {savedId !== undefined && (!state || "error" in state || state.datasets.length === 0) && (
        <BreadcrumbLabel label={!state ? null : "error" in state ? t("builder.title") : state.saved?.name ?? t("builder.title")} />
      )}
      {!state ? <TableSkeleton /> : "error" in state
        ? <LoadErrorAlert message={state.error} onRetry={reload} />
        : state.datasets.length === 0 ? <EmptyState title={t("builder.noDatasets")} />
          : <BuilderForm datasets={state.datasets} initial={state.saved} />}
    </LabPage>
  );
}

export function SavedReportBuilderRoute() {
  const { id = "" } = useParams();
  const savedId = Number(id);
  if (!/^\d+$/.test(id) || savedId <= 0 || savedId > 2147483647) return <Navigate to="/reports?tab=builder" replace />;
  return <ReportBuilderPage key={savedId} savedId={savedId} />;
}
