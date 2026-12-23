import { useEffect, useState, type FormEvent } from "react";
import { Alert, Box, Button, MenuItem, Stack, TextField, Typography } from "@mui/material";
import axios from "axios";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { PageHeader } from "../../components/PageHeader";
import { FloatingDialog } from "../../components/FloatingDialog";
import { StatusBadge } from "../../components/StatusBadge";
import { RegisterTable } from "../../components/lab/RegisterTable";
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
const categories = ["FinishedProduct", "RawMaterial", "PackagingMaterial", "Water", "EnvironmentalMonitoring", "AfterCleaning", "GPT"];
const codeFields = new Set<Field>(["plant", "sapCategory", "sapCode", "testCode", "characteristic"]);
function fieldValue(row: Mapping | undefined, field: Field) {
  return row ? String((row as Partial<Record<Field, string | number | null>>)[field] ?? "") : "";
}
const kinds = Object.keys(fields) as Kind[];

export function ErpMappingPage() {
  const { t } = useTranslation("admin");
  const { t: common } = useTranslation("common");
  const [data, setData] = useState<ErpMappings>();
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [editor, setEditor] = useState<{ kind: Kind; row?: Mapping }>();
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");

  useEffect(() => {
    const abort = new AbortController();
    setLoading(true);
    setLoadError("");
    erpService.mappings(abort.signal).then(result => {
      if (!abort.signal.aborted) setData(result);
    }).catch(error => {
      if (abort.signal.aborted) return;
      const message = getErrorMessage(error, t("erp.loadFailed"));
      setLoadError(message);
      toast.error(message);
    }).finally(() => {
      if (!abort.signal.aborted) setLoading(false);
    });
    return () => abort.abort();
  }, [revision, t]);

  function open(kind: Kind, row?: Mapping) {
    setSaveError("");
    setEditor({ kind, row });
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!editor || saving) return;
    const form = new FormData(event.currentTarget);
    const value = (key: Field) => String(form.get(key) ?? "").trim();
    const { kind, row } = editor;
    setSaving(true);
    setSaveError("");
    try {
      switch (kind) {
        case "plants": await erpService.saveMapping(kind, { plant: value("plant"), sectionId: Number(value("sectionId")) }, row); break;
        case "categories": await erpService.saveMapping(kind, { sapCategory: value("sapCategory"), sampleCategory: value("sampleCategory") }, row); break;
        case "decisions": await erpService.saveMapping(kind, { decision: value("decision"), sapCode: value("sapCode") }, row); break;
        case "characteristics": await erpService.saveMapping(kind, {
          testCode: value("testCode"), parameterName: value("parameterName") || null, characteristic: value("characteristic"),
        }, row); break;
      }
      setEditor(undefined);
      setRevision(previous => previous + 1);
    } catch (error) {
      setSaveError(axios.isAxiosError(error) && error.response?.status === 409
        ? t("erp.staleMapping") : getErrorMessage(error, t("erp.actionFailed")));
    } finally {
      setSaving(false);
    }
  }

  return <Stack spacing={2}>
    <PageHeader title={t("erp.mappings")} subtitle={t("erp.mappingsDescription")}>
      <Button component={Link} to="/admin/integrations">{t("erp.clients")}</Button>
    </PageHeader>
    {loadError && <Alert severity="error" action={<Button onClick={() => setRevision(value => value + 1)}>{common("actions.retry")}</Button>}>{loadError}</Alert>}
    {kinds.map(kind => <Stack key={kind} spacing={1} component="section" aria-labelledby={`mapping-${kind}`}>
      <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center" }}>
        <Typography component="h2" variant="h6" id={`mapping-${kind}`}>{t(`erp.${kind}`)}</Typography>
        <Button aria-label={`${t("erp.addMapping")} — ${t(`erp.${kind}`)}`} onClick={() => open(kind)}>{t("erp.addMapping")}</Button>
      </Stack>
      <RegisterTable<Mapping> rows={data?.[kind] ?? []} loading={loading} getRowId={row => row.id}
        empty={{ title: t("erp.noMappings") }}
        columns={[
          ...fields[kind].map(field => ({
            key: field,
            label: t(`erp.${field}`),
            nowrap: codeFields.has(field),
            render: (row: Mapping) => {
              if (field === "sectionId" && "sectionName" in row) return row.sectionName;
              const text = fieldValue(row, field);
              return codeFields.has(field) ? <Box component="bdi" dir="ltr" sx={{ fontFamily: monospaceFontFamily }}>{text}</Box> : text;
            },
          })),
          { key: "isActive", label: t("erp.status"), render: row =>
            <StatusBadge status={row.isActive ? "Active" : "Inactive"} label={t(row.isActive ? "erp.active" : "erp.inactive")} /> },
        ]}
        rowActions={row => [{ label: t("erp.editMapping"), onClick: () => open(kind, row) }]} />
    </Stack>)}
    {editor && <FloatingDialog open busy={saving} title={t(`erp.${editor.kind}`)} onClose={() => { if (!saving) setEditor(undefined); }}
      actions={<>
        <Button autoFocus disabled={saving} onClick={() => { setEditor(undefined); setRevision(value => value + 1); }}>{common("actions.cancel")}</Button>
        <Button form="erp-mapping-form" loading={saving} variant="contained" type="submit">{common("actions.save")}</Button>
      </>}>
      <Stack component="form" id="erp-mapping-form" spacing={2} onSubmit={save}>
        {saveError && <Alert severity="error">{saveError}</Alert>}
        {fields[editor.kind].map(field => field === "sampleCategory"
          ? <TextField key={field} select required name={field} label={t(`erp.${field}`)} defaultValue={fieldValue(editor.row, field)}>
            {categories.map(value => <MenuItem key={value} value={value}>{t(`erp.categoryNames.${value}`)}</MenuItem>)}
          </TextField>
          : <TextField key={field} required={field !== "parameterName"} name={field} type={field === "sectionId" ? "number" : "text"}
            slotProps={field === "sectionId" ? { htmlInput: { min: 1 } } : undefined}
            label={t(`erp.${field}`)} defaultValue={fieldValue(editor.row, field)} />)}
      </Stack>
    </FloatingDialog>}
  </Stack>;
}
