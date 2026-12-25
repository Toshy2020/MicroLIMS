import { useCallback, useEffect, useState } from "react";
import { Alert, Box, Button, Stack, TextField } from "@mui/material";
import { DraftGuard } from "../../components/DraftGuard";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "../../i18n";
import { LabPage } from "../../components/lab";
import { useBreadcrumb } from "../../components/breadcrumbContext";
import { SectionTitle } from "../../components/SectionTitle";
import { serverMessage } from "../../utils/errorMessage";
import { stabilityService, studyTypes } from "../../services/stabilityService";
import { getMySections } from "../../services/laboratorySectionService";
import { ItemService } from "../laboratoryConfiguration/items/services/ItemService";
import type { BatchDraft, ConditionFields, ProtocolDetail, StorageCondition, TimePointDraft, StudyType } from "../../services/stabilityService";
import { Choice, NumberField, ReadState, TestChoice, protocolPath } from "./StabilityFields";
import { useStabilityRead } from "./useStabilityRead";
import { DraftRows, Field } from "./DraftRows";

const emptyBatch: BatchDraft = { batchNumber: "", mfgDate: null, expDate: null, batchSize: null, packagingDescription: null };
const emptyCondition: ConditionFields = { storageConditionId: 0, pack: "", orientation: null, unitsPerPullSpare: 0 };
export const emptyPoint: TimePointDraft = { months: 0, windowDaysBefore: 0, windowDaysAfter: 0, unitsRequired: 0, testCodes: [] };

export function DateField({ label, value, onChange, required = false }: {
  label: string; value: string; onChange: (value: string) => void; required?: boolean;
}) {
  return <TextField label={label} type="date" value={value} required={required}
    slotProps={{ inputLabel: { shrink: true } }} onChange={e => onChange(e.target.value)} />;
}

export function TimePointFields({ point, onChange, codes = [] }: {
  point: TimePointDraft; onChange: (next: TimePointDraft) => void; codes?: string[];
}) {
  const { t } = useTranslation("stability");
  return <Stack spacing={2}>
    <NumberField label={t("months")} value={point.months} onChange={v => onChange({ ...point, months: v ?? 0 })} />
    <NumberField label={t("daysBefore")} value={point.windowDaysBefore} onChange={v => onChange({ ...point, windowDaysBefore: v ?? 0 })} />
    <NumberField label={t("daysAfter")} value={point.windowDaysAfter} onChange={v => onChange({ ...point, windowDaysAfter: v ?? 0 })} />
    <NumberField label={t("requiredUnits")} value={point.unitsRequired} onChange={v => onChange({ ...point, unitsRequired: v ?? 0 })} />
    <TestChoice codes={codes} selected={point.testCodes} onChange={testCodes => onChange({ ...point, testCodes })} />
  </Stack>;
}

function CreateProtocolForm() {
  const { t } = useTranslation("stability");
  const navigate = useNavigate();
  const [title, setTitle] = useState("");
  const [itemId, setItem] = useState<number | null>(null);
  const [sectionId, setSection] = useState<number | null>(null);
  const [type, setType] = useState<StudyType>("LongTerm");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [savedTo, setSavedTo] = useState<string>();
  const items = useStabilityRead(ItemService.getAll);
  const sections = useStabilityRead(getMySections);
  const dirty = !savedTo && (title !== "" || reason !== "" || itemId !== null || sectionId !== null || type !== "LongTerm");
  // Navigating after the render that cleared `dirty`, so a successful save never asks about leaving.
  useEffect(() => {
    if (savedTo) navigate(savedTo, { replace: true });
  }, [savedTo, navigate]);
  return <LabPage title={t("newProtocol")}>
    <DraftGuard dirty={dirty} />
    <Stack component="form" spacing={2} onSubmit={async e => {
      e.preventDefault();
      if (itemId === null || sectionId === null) return;
      setBusy(true);
      setError(undefined);
      try {
        const protocol = await stabilityService.create({ title, itemId, sectionId, studyType: type, reason });
        setSavedTo(`${protocolPath(protocol.id)}/edit`);
      } catch (error) { setError(serverMessage(error) ?? t("saveError")); }
      finally { setBusy(false); }
    }}>
      {error && <Alert severity="error">{error}</Alert>}
      <TextField required label={t("title")} value={title} onChange={e => setTitle(e.target.value)} />
      {items.data ? <Choice label={t("item")} value={itemId === null ? "" : String(itemId)}
        items={items.data.filter(i => i.isActive && i.category === "FinishedProduct")
          .map(i => ({ value: String(i.id), label: `${i.code} · ${i.name}` }))}
        onChange={value => setItem(value ? Number(value) : null)} /> : <ReadState error={items.error} retry={items.retry} />}
      {sections.data ? <Choice label={t("section")} value={sectionId === null ? "" : String(sectionId)}
        items={sections.data.map(s => ({ value: String(s.sectionId), label: s.sectionName }))}
        onChange={value => setSection(value ? Number(value) : null)} /> : <ReadState error={sections.error} retry={sections.retry} />}
      <Choice label={t("studyType")} value={type} items={studyTypes.map(value => ({ value, label: t(`studyTypeLabel.${value}`) }))}
        onChange={value => { const selected = studyTypes.find(s => s === value); if (selected) setType(selected); }} />
      <TextField required multiline label={t("reason")} value={reason} onChange={e => setReason(e.target.value)} />
      <Button type="submit" variant="contained" loading={busy} disabled={itemId === null || sectionId === null}>{t("createDraft")}</Button>
    </Stack>
  </LabPage>;
}

// Rows carry a key of their own, so removing or copying one never moves typed text to another row. It is not sent.
type Keyed<T> = T & { key: number };
let lastKey = 0;
const keyed = <T,>(row: T): Keyed<T> => ({ ...row, key: ++lastKey });
type ConditionRow = Keyed<ConditionFields & { timePoints: Keyed<TimePointDraft>[] }>;

function draftPayload(batches: Keyed<BatchDraft>[], conditions: ConditionRow[]) {
  return {
    batches: batches.map(({ key: _key, ...batch }) => batch),
    conditions: conditions.map(({ key: _key, timePoints, ...condition }) => ({
      ...condition, timePoints: timePoints.map(({ key: _pointKey, ...point }) => point)
    }))
  };
}

function DraftForm({ detail, catalog, codes }: { detail: ProtocolDetail; catalog: StorageCondition[]; codes: string[] }) {
  const { t } = useTranslation("stability");
  const navigate = useNavigate();
  const { protocol } = detail;
  const [batches, setBatches] = useState(() => detail.batches.map(({ id: _id, ...batch }) => keyed<BatchDraft>(batch)));
  const [conditions, setConditions] = useState<ConditionRow[]>(() => detail.conditions.map(({ id, conditionLabel: _label, ...condition }) => keyed({
    ...condition,
    timePoints: detail.timePoints.filter(point => point.studyConditionId === id && !point.isRemoved)
      .map(({ id: timePointId, months, unitsRequired, windowDaysBefore, windowDaysAfter }) => keyed<TimePointDraft>({
        months, unitsRequired, windowDaysBefore, windowDaysAfter,
        testCodes: detail.tests.filter(test => test.timePointId === timePointId).map(test => test.testCode)
      }))
  })));
  const [initial] = useState(() => JSON.stringify(draftPayload(batches, conditions)));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState<number>();
  const dirty = protocol.status === "Draft" && !saved && JSON.stringify(draftPayload(batches, conditions)) !== initial;
  useEffect(() => {
    if (saved) navigate(protocolPath(protocol.id));
  }, [saved, navigate, protocol.id]);

  function updateBatch(key: number, change: Partial<BatchDraft>) {
    setBatches(rows => rows.map(row => row.key === key ? { ...row, ...change } : row));
  }
  function updateCondition(key: number, change: Partial<ConditionRow>) {
    setConditions(rows => rows.map(row => row.key === key ? { ...row, ...change } : row));
  }
  function setPoints(key: number, next: (points: Keyed<TimePointDraft>[]) => Keyed<TimePointDraft>[]) {
    setConditions(rows => rows.map(row => row.key === key ? { ...row, timePoints: next(row.timePoints) } : row));
  }
  const name = (field: string, row: string) => t("fieldName", { field, row });
  const batchRow = (index: number) => t("batchEntry", { index: index + 1 });

  return <LabPage title={t("editProtocol", { number: protocol.number })}
    actions={<Button component={Link} to={protocolPath(protocol.id)}>{t("backToProtocol")}</Button>}>
    <DraftGuard dirty={dirty} />
    {protocol.status !== "Draft" ? <Alert severity="info">{t("lockedDraft")}</Alert> :
      <Stack component="form" spacing={2} onSubmit={async e => {
        e.preventDefault();
        setBusy(true);
        setError(undefined);
        try {
          await stabilityService.saveDraft(protocol.id, protocol.version, draftPayload(batches, conditions));
          setSaved(true);
        } catch (error) { setError(serverMessage(error) ?? t("saveError")); }
        finally { setBusy(false); }
      }}>
        {error && <Alert severity="error">{error}</Alert>}
        <SectionTitle>{t("batches")}</SectionTitle>
        <DraftRows label={t("batches")} rows={batches} rowName={batchRow} empty={t("noBatches")}
          columns={[
            { key: "number", header: t("batchNumber"), render: (batch, i, label) => <Field required label={label}
              name={name(t("batchNumber"), batchRow(i))} value={batch.batchNumber} onChange={v => updateBatch(batch.key, { batchNumber: v })} /> },
            { key: "mfg", header: t("manufactured"), width: 165, render: (batch, i, label) => <Field type="date" label={label}
              name={name(t("manufactured"), batchRow(i))} value={batch.mfgDate ?? ""} onChange={v => updateBatch(batch.key, { mfgDate: v || null })} /> },
            { key: "exp", header: t("expiry"), width: 165, render: (batch, i, label) => <Field type="date" label={label}
              name={name(t("expiry"), batchRow(i))} value={batch.expDate ?? ""} onChange={v => updateBatch(batch.key, { expDate: v || null })} /> },
            { key: "size", header: t("batchSize"), render: (batch, i, label) => <Field label={label}
              name={name(t("batchSize"), batchRow(i))} value={batch.batchSize ?? ""} onChange={v => updateBatch(batch.key, { batchSize: v || null })} /> },
            { key: "pack", header: t("packaging"), render: (batch, i, label) => <Field label={label}
              name={name(t("packaging"), batchRow(i))} value={batch.packagingDescription ?? ""}
              onChange={v => updateBatch(batch.key, { packagingDescription: v || null })} /> }
          ]}
          actionsWidth={100} actions={(batch, i) => <Button aria-label={t("removeEntry", { row: batchRow(i) })}
            onClick={() => setBatches(rows => rows.filter(row => row.key !== batch.key))}>{t("remove")}</Button>} />
        <Button sx={{ alignSelf: "flex-start" }} onClick={() => setBatches(rows => [...rows, keyed(emptyBatch)])}>{t("addBatch")}</Button>
        <SectionTitle>{t("conditions")}</SectionTitle>
        {conditions.map((condition, i) => {
          const conditionRow = t("conditionEntry", { index: i + 1 });
          const pointRow = (j: number) => t("conditionPointEntry", { condition: i + 1, index: j + 1 });
          const number = (point: Keyed<TimePointDraft>, j: number, label: string | undefined,
            field: "months" | "windowDaysBefore" | "windowDaysAfter" | "unitsRequired", header: string) =>
            <Field required type="number" label={label} name={name(header, pointRow(j))} value={point[field]}
              autoFocus={field === "months" && point.key === copied}
              onChange={v => setPoints(condition.key, points => points.map(row =>
                row.key === point.key ? { ...row, [field]: v === "" ? 0 : Number(v) } : row))} />;
          return <Stack component="fieldset" spacing={2} key={condition.key} sx={{ border: 1, borderColor: "divider", p: 2, m: 0, minWidth: 0 }}>
            <legend>{conditionRow}</legend>
            <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "2fr 2fr 1fr 1fr" } }}>
              <Field select required label={t("condition")} name={name(t("condition"), conditionRow)}
                value={String(condition.storageConditionId || "")}
                onChange={v => updateCondition(condition.key, { storageConditionId: Number(v) })}>
                <option value="">{t("select")}</option>
                {catalog.filter(c => c.isActive || c.id === condition.storageConditionId)
                  .map(c => <option key={c.id} value={String(c.id)}>{c.name}</option>)}
              </Field>
              <Field required label={t("pack")} name={name(t("pack"), conditionRow)} value={condition.pack}
                onChange={v => updateCondition(condition.key, { pack: v })} />
              <Field label={t("orientation")} name={name(t("orientation"), conditionRow)} value={condition.orientation ?? ""}
                onChange={v => updateCondition(condition.key, { orientation: v || null })} />
              <Field required type="number" label={t("spareUnits")} name={name(t("spareUnits"), conditionRow)} value={condition.unitsPerPullSpare}
                onChange={v => updateCondition(condition.key, { unitsPerPullSpare: v === "" ? 0 : Number(v) })} />
            </Box>
            <DraftRows label={name(t("timePoints"), conditionRow)} rows={condition.timePoints} rowName={pointRow} empty={t("noTimePoints")}
              columns={[
                { key: "months", header: t("months"), width: 84, render: (point, j, label) => number(point, j, label, "months", t("months")) },
                { key: "before", header: t("daysBefore"), width: 110, render: (point, j, label) => number(point, j, label, "windowDaysBefore", t("daysBefore")) },
                { key: "after", header: t("daysAfter"), width: 110, render: (point, j, label) => number(point, j, label, "windowDaysAfter", t("daysAfter")) },
                { key: "units", header: t("requiredUnits"), width: 100, render: (point, j, label) => number(point, j, label, "unitsRequired", t("requiredUnits")) },
                { key: "tests", header: t("tests"), render: (point, j, label) => <TestChoice codes={codes} selected={point.testCodes}
                  name={name(t("tests"), pointRow(j))} hideLabel={!label}
                  onChange={testCodes => setPoints(condition.key, points => points.map(row => row.key === point.key ? { ...row, testCodes } : row))} /> }
              ]}
              actionsWidth={160} actions={(point, j) => <>
                <Button aria-label={t("copyPoint", { row: pointRow(j) })} onClick={() => {
                  const copy = keyed<TimePointDraft>({ months: point.months, windowDaysBefore: point.windowDaysBefore,
                    windowDaysAfter: point.windowDaysAfter, unitsRequired: point.unitsRequired, testCodes: [...point.testCodes] });
                  setCopied(copy.key);
                  setPoints(condition.key, points => points.flatMap(row => row.key === point.key ? [row, copy] : [row]));
                }}>{t("copy")}</Button>
                <Button aria-label={t("removeEntry", { row: pointRow(j) })}
                  onClick={() => setPoints(condition.key, points => points.filter(row => row.key !== point.key))}>{t("remove")}</Button>
              </>} />
            <Stack direction="row" sx={{ gap: 1, flexWrap: "wrap" }}>
              <Button onClick={() => setPoints(condition.key, points => [...points, keyed(emptyPoint)])}>{t("addPoint")}</Button>
              <Button onClick={() => setConditions(rows => rows.filter(row => row.key !== condition.key))}>{t("removeCondition")}</Button>
            </Stack>
          </Stack>;
        })}
        {copied !== undefined && <Box role="status">{t("copyHelp")}</Box>}
        <Button sx={{ alignSelf: "flex-start" }} onClick={() => setConditions(rows => [...rows, keyed({ ...emptyCondition, timePoints: [] })])}>
          {t("addCondition")}
        </Button>
        <Button type="submit" variant="contained" loading={busy}>{t("saveDraft")}</Button>
      </Stack>}
  </LabPage>;
}

function EditProtocol({ id }: { id: number }) {
  const { t } = useTranslation("stability");
  const load = useCallback(async (signal: AbortSignal) => {
    const [detail, catalog] = await Promise.all([stabilityService.detail(id, signal), stabilityService.conditions(signal)]);
    return { detail, catalog };
  }, [id]);
  const { data, error, retry } = useStabilityRead(load);
  useBreadcrumb(data ? t("editProtocol", { number: data.detail.protocol.number }) : error ? t("loadError") : null);
  if (!data) return <LabPage title={t("protocol")}><ReadState error={error} retry={retry} /></LabPage>;
  return <DraftForm key={id} detail={data.detail} catalog={data.catalog} codes={data.detail.testCodes} />;
}

export function ProtocolEditorPage() {
  const { id } = useParams();
  return id ? <EditProtocol id={Number(id)} /> : <CreateProtocolForm />;
}
