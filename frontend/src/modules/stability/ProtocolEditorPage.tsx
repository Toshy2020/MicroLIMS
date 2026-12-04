import { useCallback, useState } from "react";
import { Alert, Box, Button, Stack, TextField } from "@mui/material";
import { Link, useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "../../i18n";
import { LabPage } from "../../components/lab";
import { useBreadcrumb } from "../../components/breadcrumbContext";
import { SectionTitle } from "../../components/SectionTitle";
import { serverMessage } from "../../utils/errorMessage";
import { stabilityService, studyTypes } from "../../services/stabilityService";
import { getMySections } from "../../services/laboratorySectionService";
import { ItemService } from "../laboratoryConfiguration/items/services/ItemService";
import type { BatchDraft, ConditionDraft, ProtocolDetail, StorageCondition, TimePointDraft, StudyType } from "../../services/stabilityService";
import { Choice, NumberField, ReadState, TestChoice, protocolPath } from "./StabilityFields";
import { useStabilityRead } from "./useStabilityRead";

const emptyBatch: BatchDraft = { batchNumber: "", mfgDate: null, expDate: null, batchSize: null, packagingDescription: null };
const emptyCondition: ConditionDraft = { storageConditionId: 0, pack: "", orientation: null, unitsPerPullSpare: 0, timePoints: [] };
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
  const items = useStabilityRead(ItemService.getAll);
  const sections = useStabilityRead(getMySections);
  return <LabPage title={t("newProtocol")}>
    <Stack component="form" spacing={2} onSubmit={async e => {
      e.preventDefault();
      if (itemId === null || sectionId === null) return;
      setBusy(true);
      setError(undefined);
      try {
        const protocol = await stabilityService.create({ title, itemId, sectionId, studyType: type, reason });
        navigate(`${protocolPath(protocol.id)}/edit`, { replace: true });
      } catch (error) { setError(serverMessage(error) ?? t("saveError")); }
      finally { setBusy(false); }
    }}>
      {error && <Alert severity="error">{error}</Alert>}
      <TextField required label={t("title")} value={title} onChange={e => setTitle(e.target.value)} />
      {items.result?.data ? <Choice label={t("item")} value={itemId === null ? "" : String(itemId)}
        items={items.result.data.filter(i => i.isActive && i.category === "FinishedProduct")
          .map(i => ({ value: String(i.id), label: `${i.code} · ${i.name}` }))}
        onChange={value => setItem(value ? Number(value) : null)} /> : <ReadState error={items.result?.error} retry={items.retry} />}
      {sections.result?.data ? <Choice label={t("section")} value={sectionId === null ? "" : String(sectionId)}
        items={sections.result.data.map(s => ({ value: String(s.sectionId), label: s.sectionName }))}
        onChange={value => setSection(value ? Number(value) : null)} /> : <ReadState error={sections.result?.error} retry={sections.retry} />}
      <Choice label={t("studyType")} value={type} items={studyTypes.map(value => ({ value, label: t(`studyTypeLabel.${value}`) }))}
        onChange={value => { const selected = studyTypes.find(s => s === value); if (selected) setType(selected); }} />
      <TextField required multiline label={t("reason")} value={reason} onChange={e => setReason(e.target.value)} />
      <Button type="submit" variant="contained" loading={busy} disabled={itemId === null || sectionId === null}>{t("createDraft")}</Button>
    </Stack>
  </LabPage>;
}

function DraftForm({ detail, catalog, codes }: { detail: ProtocolDetail; catalog: StorageCondition[]; codes: string[] }) {
  const { t } = useTranslation("stability");
  const navigate = useNavigate();
  const { protocol } = detail;
  const [batches, setBatches] = useState<BatchDraft[]>(() => detail.batches.map(({ id: _id, ...batch }) => batch));
  const [conditions, setConditions] = useState<ConditionDraft[]>(() => detail.conditions.map(({ id, conditionLabel: _label, ...condition }) => ({
    ...condition,
    timePoints: detail.timePoints.filter(point => point.studyConditionId === id && !point.isRemoved)
      .map(({ id: timePointId, months, unitsRequired, windowDaysBefore, windowDaysAfter }) => ({
        months, unitsRequired, windowDaysBefore, windowDaysAfter,
        testCodes: detail.tests.filter(test => test.timePointId === timePointId).map(test => test.testCode)
      }))
  })));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  function updateBatch(index: number, change: Partial<BatchDraft>) {
    setBatches(rows => rows.map((row, i) => i === index ? { ...row, ...change } : row));
  }
  function updateCondition(index: number, change: Partial<ConditionDraft>) {
    setConditions(rows => rows.map((row, i) => i === index ? { ...row, ...change } : row));
  }
  return <LabPage title={t("editProtocol", { number: protocol.number })}
    actions={<Button component={Link} to={protocolPath(protocol.id)}>{t("backToProtocol")}</Button>}>
    {protocol.status !== "Draft" ? <Alert severity="info">{t("lockedDraft")}</Alert> :
      <Stack component="form" spacing={2} onSubmit={async e => {
        e.preventDefault();
        setBusy(true);
        setError(undefined);
        try {
          await stabilityService.saveDraft(protocol.id, protocol.version, { batches, conditions });
          navigate(protocolPath(protocol.id));
        } catch (error) { setError(serverMessage(error) ?? t("saveError")); }
        finally { setBusy(false); }
      }}>
        {error && <Alert severity="error">{error}</Alert>}
        <SectionTitle>{t("batches")}</SectionTitle>
        {batches.map((batch, i) => <Stack component="fieldset" spacing={2} key={i} sx={{ border: 1, borderColor: "divider", p: 2 }}>
          <legend>{t("batchEntry", { index: i + 1 })}</legend>
          <TextField required label={t("batchNumber")} value={batch.batchNumber} onChange={e => updateBatch(i, { batchNumber: e.target.value })} />
          <DateField label={t("manufactured")} value={batch.mfgDate ?? ""} onChange={v => updateBatch(i, { mfgDate: v || null })} />
          <DateField label={t("expiry")} value={batch.expDate ?? ""} onChange={v => updateBatch(i, { expDate: v || null })} />
          <TextField label={t("batchSize")} value={batch.batchSize ?? ""} onChange={e => updateBatch(i, { batchSize: e.target.value || null })} />
          <TextField label={t("packaging")} value={batch.packagingDescription ?? ""} onChange={e => updateBatch(i, { packagingDescription: e.target.value || null })} />
          <Button onClick={() => setBatches(rows => rows.filter((_, n) => n !== i))}>{t("removeBatch")}</Button>
        </Stack>)}
        <Button onClick={() => setBatches(rows => [...rows, emptyBatch])}>{t("addBatch")}</Button>
        <SectionTitle>{t("conditions")}</SectionTitle>
        {conditions.map((condition, i) => <Stack component="fieldset" spacing={2} key={i} sx={{ border: 1, borderColor: "divider", p: 2, minWidth: 0 }}>
          <legend>{t("conditionEntry", { index: i + 1 })}</legend>
          <Choice label={t("condition")} value={String(condition.storageConditionId || "")}
            items={catalog.filter(c => c.isActive || c.id === condition.storageConditionId).map(c => ({ value: String(c.id), label: c.name }))}
            onChange={v => updateCondition(i, { storageConditionId: Number(v) })} />
          <TextField required label={t("pack")} value={condition.pack} onChange={e => updateCondition(i, { pack: e.target.value })} />
          <TextField label={t("orientation")} value={condition.orientation ?? ""} onChange={e => updateCondition(i, { orientation: e.target.value || null })} />
          <NumberField label={t("spareUnits")} value={condition.unitsPerPullSpare} onChange={v => updateCondition(i, { unitsPerPullSpare: v ?? 0 })} />
          {condition.timePoints.map((point, j) => <Box component="fieldset" key={j} sx={{ border: 1, borderColor: "divider", p: 2 }}>
            <legend>{t("timePointEntry", { index: j + 1 })}</legend>
            <TimePointFields point={point} codes={codes} onChange={next => updateCondition(i, {
              timePoints: condition.timePoints.map((value, k) => k === j ? next : value)
            })} />
            <Button onClick={() => updateCondition(i, { timePoints: condition.timePoints.filter((_, k) => k !== j) })}>{t("removePoint")}</Button>
          </Box>)}
          <Button onClick={() => updateCondition(i, { timePoints: [...condition.timePoints, emptyPoint] })}>{t("addPoint")}</Button>
          <Button onClick={() => setConditions(rows => rows.filter((_, n) => n !== i))}>{t("removeCondition")}</Button>
        </Stack>)}
        <Button onClick={() => setConditions(rows => [...rows, emptyCondition])}>{t("addCondition")}</Button>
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
  const { result, retry } = useStabilityRead(load);
  useBreadcrumb(result?.data ? t("editProtocol", { number: result.data.detail.protocol.number })
    : result?.error ? t("loadError") : null);
  if (!result?.data) return <LabPage title={t("protocol")}><ReadState error={result?.error} retry={retry} /></LabPage>;
  return <DraftForm key={id} detail={result.data.detail} catalog={result.data.catalog} codes={result.data.detail.testCodes} />;
}

export function ProtocolEditorPage() {
  const { id } = useParams();
  return id ? <EditProtocol id={Number(id)} /> : <CreateProtocolForm />;
}
