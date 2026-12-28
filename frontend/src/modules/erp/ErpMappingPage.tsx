import { useEffect, useRef, useState, type FormEvent } from "react";
import { Alert, Box, Button, MenuItem, Stack, TextField, Typography } from "@mui/material";
import axios from "axios";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { ConfirmationDialog } from "../../components/ConfirmationDialog";
import { PageHeader } from "../../components/PageHeader";
import { FloatingDialog } from "../../components/FloatingDialog";
import { StatusBadge } from "../../components/StatusBadge";
import { TestCodePicker } from "../../components/TestCodePicker";
import { RegisterTable } from "../../components/lab/RegisterTable";
import { useDiscardGuard } from "../../hooks/useDiscardGuard";
import { useLaboratorySections } from "../../hooks/useLaboratorySections";
import { useTranslation } from "../../i18n";
import { monospaceFontFamily } from "../../theme/palette";
import { erpService, type ErpMappings } from "../../services/erpService";
import { getErrorMessage } from "../../utils/errorMessage";

type Kind = keyof ErpMappings;
type Mapping = ErpMappings[Kind][number];
const fields = {
  plants: ["plant", "sectionId"],
  categories: ["sapCategory", "sampleCategory"],
  decisions: ["decision", "sapCode"],
  characteristics: ["testCode", "parameterName", "characteristic"],
} as const;
type Field = typeof fields[Kind][number];
const keyFields: Record<Kind, readonly Field[]> = {
  plants: ["plant", "sectionId"], categories: ["sapCategory"], decisions: ["decision"], characteristics: ["testCode", "parameterName"],
};
type Values = Partial<Record<Field, string>>;
const categories = ["FinishedProduct", "RawMaterial", "PackagingMaterial", "Water", "EnvironmentalMonitoring", "AfterCleaning", "GPT"];
// The two values ErpMappingService accepts for a usage decision.
const decisions = ["Approved", "Rejected"];
const codeFields = new Set<Field>(["plant", "sapCategory", "sapCode", "testCode", "characteristic"]);
function fieldValue(row: Mapping | undefined, field: Field) {
  return row ? String((row as Partial<Record<Field, string | number | null>>)[field] ?? "") : "";
}
const valuesOf = (kind: Kind, row?: Mapping) =>
  Object.fromEntries(fields[kind].map(field => [field, fieldValue(row, field)])) as Values;
const kinds = Object.keys(fields) as Kind[];

export function ErpMappingPage() {
  const { t } = useTranslation("admin");
  const { t: common } = useTranslation("common");
  const [data, setData] = useState<ErpMappings>();
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  // `opening` tells one opening of the editor from the next, also of the same mapping.
  const openings = useRef(0);
  const [editor, setEditor] = useState<{ opening: number; kind: Kind; row?: Mapping }>();
  const openEditor = (kind: Kind, row?: Mapping) => setEditor({ opening: ++openings.current, kind, row });
  const [toggle, setToggle] = useState<{ kind: Kind; row: Mapping }>();
  const [toggling, setToggling] = useState(false);
  const [actionError, setActionError] = useState("");

  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setLoadError("");
    erpService.mappings(abort.signal).then(result => {
      if (!abort.signal.aborted) setData(result);
    }).catch(error => {
      if (!abort.signal.aborted) setLoadError(getErrorMessage(error, t("erp.loadFailed")));
    }).finally(() => {
      if (!abort.signal.aborted) setLoading(false);
    });
    return () => abort.abort();
  }, [revision, t]);

  const refresh = () => setRevision(value => value + 1);
  const nameOf = (kind: Kind, row: Mapping) =>
    fields[kind].map(field => field === "sectionId" && "sectionName" in row ? row.sectionName : fieldValue(row, field))
      .filter(Boolean).join(" · ");

  async function setActive() {
    if (!toggle || toggling) return;
    setToggling(true);
    setActionError("");
    const active = !toggle.row.isActive;
    try {
      await erpService.setMappingActive(toggle.kind, toggle.row, active);
      toast.success(t(active ? "erp.mappingReactivated" : "erp.mappingDeactivated"));
    } catch (error) {
      setActionError(axios.isAxiosError(error) && error.response?.status === 409
        ? t("erp.mappingChanged") : getErrorMessage(error, t("erp.actionFailed")));
    } finally {
      setToggle(undefined);
      setToggling(false);
      refresh();
    }
  }

  return <Stack spacing={2}>
    <PageHeader title={t("erp.mappings")} subtitle={t("erp.mappingsDescription")}>
      <Button component={Link} to="/admin/integrations">{t("erp.clients")}</Button>
    </PageHeader>
    {loadError && <Alert severity="error" action={<Button onClick={refresh}>{common("actions.retry")}</Button>}>{loadError}</Alert>}
    {actionError && <Alert severity="error" onClose={() => setActionError("")}>{actionError}</Alert>}
    {kinds.map(kind => <Stack key={kind} spacing={1} component="section" aria-labelledby={`mapping-${kind}`}>
      <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center" }}>
        <Typography component="h2" variant="h6" id={`mapping-${kind}`}>{t(`erp.${kind}`)}</Typography>
        <Button aria-label={`${t("erp.addMapping")} — ${t(`erp.${kind}`)}`} onClick={() => openEditor(kind)}>{t("erp.addMapping")}</Button>
      </Stack>
      <RegisterTable<Mapping> rows={data?.[kind] ?? []} loading={loading && !data} getRowId={row => row.id}
        label={t(`erp.${kind}`)}
        empty={{ title: t("erp.noMappings") }}
        columns={[
          ...fields[kind].map(field => ({
            key: field,
            label: t(field === "sectionId" ? "erp.section" : `erp.${field}`),
            nowrap: codeFields.has(field),
            render: (row: Mapping) => {
              if (field === "sectionId" && "sectionName" in row) return row.sectionName;
              const text = fieldValue(row, field);
              if (field === "sampleCategory") return t(`erp.categoryNames.${text}`, { defaultValue: text });
              if (field === "decision") return t(`erp.decisionNames.${text}`, { defaultValue: text });
              return codeFields.has(field) ? <Box component="bdi" dir="ltr" sx={{ fontFamily: monospaceFontFamily }}>{text}</Box> : text;
            },
          })),
          { key: "isActive", label: t("erp.status"), render: row =>
            <StatusBadge status={row.isActive ? "Active" : "Inactive"} label={t(row.isActive ? "erp.active" : "erp.inactive")} /> },
        ]}
        rowActions={row => [
          { label: t("erp.editMapping"), onClick: () => openEditor(kind, row) },
          { label: t(row.isActive ? "erp.deactivate" : "erp.reactivate"), danger: row.isActive, onClick: () => setToggle({ kind, row }) },
        ]} />
    </Stack>)}
    {editor && <MappingEditor key={`${editor.opening}-${editor.row?.version ?? 0}`}
      siblings={data?.[editor.kind] ?? []} kind={editor.kind} row={editor.row} name={editor.row && nameOf(editor.kind, editor.row)}
      onClose={() => setEditor(undefined)}
      onSaved={() => { setEditor(undefined); refresh(); }}
      onReload={async () => {
        const fresh = await erpService.mappings(new AbortController().signal);
        setData(fresh);
        const row = fresh[editor.kind].find(item => item.id === editor.row?.id);
        // Cancelled while the reload was on its way: stay closed.
        setEditor(current => current?.opening === editor.opening ? { ...current, row } : current);
      }} />}
    <ConfirmationDialog open={!!toggle} loading={toggling} destructive={toggle?.row.isActive}
      title={t(toggle?.row.isActive === false ? "erp.reactivate" : "erp.deactivate")}
      message={toggle ? [t(toggle.row.isActive ? "erp.deactivateMessage" : "erp.reactivateMessage",
        { kind: t(`erp.${toggle.kind}`), name: nameOf(toggle.kind, toggle.row) }),
      toggle.row.isActive ? t(`erp.deactivateConsequence.${toggle.kind}`) : ""].filter(Boolean).join(" ") : ""}
      confirmText={t(toggle?.row.isActive === false ? "erp.reactivate" : "erp.deactivate")}
      onCancel={() => setToggle(undefined)} onConfirm={() => void setActive()} />
  </Stack>;
}

function MappingEditor({ kind, row, name, siblings, onClose, onSaved, onReload }: {
  siblings: Mapping[]; kind: Kind; row?: Mapping; name?: string; onClose: () => void; onSaved: () => void; onReload: () => Promise<void>;
}) {
  const { t } = useTranslation("admin");
  const { t: common } = useTranslation("common");
  const initial = valuesOf(kind, row);
  const [values, setValues] = useState<Values>(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [changed, setChanged] = useState(false);
  const laboratory = useLaboratorySections();
  const dirty = fields[kind].some(field => values[field] !== initial[field]);
  const guard = useDiscardGuard(dirty, onClose);
  const close = () => { if (!saving) guard.requestClose(); };
  const value = (field: Field) => (values[field] ?? "").trim();
  const set = (field: Field, next: string) => setValues(current => ({ ...current, [field]: next }));
  const complete = fields[kind].every(field => field === "parameterName" || !!value(field));
  const section = row && "sectionName" in row ? row : undefined;
  // The values the server refuses to hold twice (ErpMappingService duplicate checks).
  const sameAsInactive = () => siblings.some(other => other.id !== row?.id && !other.isActive &&
    keyFields[kind].every(field => fieldValue(other, field).toLowerCase() === value(field).toLowerCase()));

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || !complete) return;
    setSaving(true);
    setError("");
    setChanged(false);
    try {
      switch (kind) {
        case "plants": await erpService.saveMapping(kind, { plant: value("plant"), sectionId: Number(value("sectionId")) }, row); break;
        case "categories": await erpService.saveMapping(kind, { sapCategory: value("sapCategory"), sampleCategory: value("sampleCategory") }, row); break;
        case "decisions": await erpService.saveMapping(kind, { decision: value("decision"), sapCode: value("sapCode") }, row); break;
        case "characteristics": await erpService.saveMapping(kind, {
          testCode: value("testCode"), parameterName: value("parameterName") || null, characteristic: value("characteristic"),
        }, row); break;
      }
      onSaved();
    } catch (failure) {
      const stale = axios.isAxiosError(failure) && failure.response?.status === 409;
      setChanged(stale);
      const duplicate = axios.isAxiosError<{ errorDetails?: { code: string }[] }>(failure) &&
        failure.response?.data?.errorDetails?.some(detail => detail.code.endsWith("MappingDuplicate"));
      const message = stale ? t("erp.staleMapping") : getErrorMessage(failure, t("erp.actionFailed"));
      setError(duplicate && sameAsInactive() ? `${message} ${t("erp.reactivateHint")}` : message);
    } finally {
      setSaving(false);
    }
  }

  async function reload() {
    try {
      await onReload();
    } catch (failure) {
      setError(getErrorMessage(failure, t("erp.loadFailed")));
    }
  }

  const select = (field: Field, label: string, options: { value: string; label: string }[], helper?: string) =>
    <TextField key={field} select required label={label} value={values[field] ?? ""} helperText={helper}
      onChange={event => set(field, event.target.value)}>
      {options.map(option => <MenuItem key={option.value} value={option.value}>{option.label}</MenuItem>)}
    </TextField>;

  const control = (field: Field) => {
    if (field === "sampleCategory") {
      return select(field, t("erp.sampleCategory"), categories.map(item => ({ value: item, label: t(`erp.categoryNames.${item}`) })));
    }
    if (field === "decision") {
      return select(field, t("erp.decision"), decisions.map(item => ({ value: item, label: t(`erp.decisionNames.${item}`) })));
    }
    if (field === "sectionId") {
      const options = laboratory.sections.map(item => ({ value: String(item.sectionId), label: item.sectionName }));
      // The mapped laboratory stays readable while the list loads or if it is no longer offered.
      if (section && !options.some(option => option.value === String(section.sectionId))) {
        options.push({ value: String(section.sectionId), label: section.sectionName });
      }
      return <Stack key={field} spacing={1}>
        {laboratory.error && <Alert severity="error" action={<Button color="inherit" onClick={() => laboratory.reload()}>{common("actions.retry")}</Button>}>
          {t("erp.sectionsFailed")}
        </Alert>}
        {select(field, t("erp.section"), options, laboratory.loading ? t("erp.loading") : undefined)}
      </Stack>;
    }
    if (field === "testCode") {
      // The server accepts a frozen test, and a held results message may need its mapping.
      return <TestCodePicker key={field} required size="medium" label={t("erp.testCode")} value={values.testCode ?? ""}
        stored={{ frozen: t("erp.frozenTest"), loadFailed: t("erp.testsFailed"), retry: t("erp.testsRetry") }}
        onChange={code => set("testCode", code)} />;
    }
    return <TextField key={field} required={field !== "parameterName"} label={t(`erp.${field}`)} value={values[field] ?? ""}
      onChange={event => set(field, event.target.value)} />;
  };

  const kindName = t(`erp.${kind}`);
  return <><FloatingDialog open busy={saving} onClose={close}
    title={name ? t("erp.editTitle", { kind: kindName, name }) : t("erp.addTitle", { kind: kindName })}
    actions={<>
      <Button autoFocus disabled={saving} onClick={close}>{common("actions.cancel")}</Button>
      <Button form="erp-mapping-form" loading={saving} disabled={!complete} variant="contained" type="submit">{common("actions.save")}</Button>
    </>}>
    <Stack component="form" id="erp-mapping-form" spacing={2} onSubmit={save}>
      {error && <Alert severity="error"
        action={changed && <Button color="inherit" onClick={() => void reload()}>{t("erp.reload")}</Button>}>{error}</Alert>}
      {row && !row.isActive && <Alert severity="info">{t("erp.inactiveNotice")}</Alert>}
      {fields[kind].map(control)}
    </Stack>
  </FloatingDialog>
  {guard.confirmation}</>;
}
