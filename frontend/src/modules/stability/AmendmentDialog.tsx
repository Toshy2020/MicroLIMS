import { useState } from "react";
import { Button, Stack, TextField, Typography } from "@mui/material";
import { useTranslation } from "../../i18n";
import type { Amendment, AmendmentChange, ProtocolDetail } from "../../services/stabilityService";
import { stabilityService } from "../../services/stabilityService";
import { Choice, StabilityForm, studyConditionLabel, TestChoice } from "./StabilityFields";
import { AmendmentLimitFields, validateAmendmentLimit } from "./AmendmentLimitFields";
import { emptyPoint, TimePointFields } from "./ProtocolEditorPage";
import type { UpdateSpecificationPayload } from "../laboratoryConfiguration/specifications/services/SpecificationService";

const operations = ["addTimePoints", "addTests", "removeFutureTimePoints", "discontinueConditions", "limits"] as const;
type Operation = typeof operations[number];

export function AmendmentDialog({ detail, amendment, close, changed }: {
  detail: ProtocolDetail; amendment?: Amendment; close: () => void; changed: () => void;
}) {
  const { t } = useTranslation("stability");
  const { t: spec } = useTranslation("labConfig");
  const { t: msg } = useTranslation("serverMessages");
  const [created, setCreated] = useState(amendment);
  const [reason, setReason] = useState(amendment?.reason ?? "");
  const [changes, setChanges] = useState<AmendmentChange>(amendment?.change ?? {});
  const [operation, setOperation] = useState<Operation>("addTimePoints");
  const [condition, setCondition] = useState("");
  const [pointId, setPointId] = useState("");
  const [point, setPoint] = useState(emptyPoint);
  const [testCodes, setTestCodes] = useState<string[]>([]);
  const [specId, setSpecId] = useState("");
  const [limit, setLimit] = useState<UpdateSpecificationPayload>({ testCode: "" });
  const [showLimitErrors, setShowLimitErrors] = useState(false);
  const currentSet = detail.limitSets.reduce<ProtocolDetail["limitSets"][number] | undefined>(
    (latest, set) => !latest || set.sequence > latest.sequence ? set : latest, undefined);
  const currentLimits = currentSet ? detail.limits.filter(limit => limit.limitSetId === currentSet.id) : [];
  const conditionChoices = detail.conditions.map(c => ({ value: String(c.id), label: studyConditionLabel(c) }));
  const pointChoices = detail.timePoints.filter(p => !p.isRemoved).map(p => ({
    value: String(p.id), label: `${conditionChoices.find(c => c.value === String(p.studyConditionId))?.label} · ${t("monthValue", { months: p.months })}`
  }));

  const limitInProgress = operation === "limits" && Boolean(
    limit.testCode || limit.limitType || limit.parameterName?.trim() || specId
  );
  const limitErrors = operation === "limits"
    ? validateAmendmentLimit(limit, t, spec, msg, showLimitErrors)
    : {};
  const hasLimitErrors = limitInProgress && Object.keys(validateAmendmentLimit(limit, t, spec, msg, true)).length > 0;

  const entered = JSON.stringify([reason, changes, condition, pointId, point, testCodes, specId, limit]);
  const [initial] = useState(entered);

  function queue(current: AmendmentChange): AmendmentChange {
    switch (operation) {
      case "addTimePoints": return condition ? { ...current, addTimePoints: [...(current.addTimePoints ?? []), { studyConditionId: Number(condition), point }] } : current;
      case "addTests": return pointId && testCodes.length ? { ...current, addTests: [...(current.addTests ?? []), { timePointId: Number(pointId), testCodes }] } : current;
      case "removeFutureTimePoints": return pointId ? { ...current, removeFutureTimePoints: [...(current.removeFutureTimePoints ?? []), Number(pointId)] } : current;
      case "discontinueConditions": return condition ? { ...current, discontinueConditions: [...(current.discontinueConditions ?? []), Number(condition)] } : current;
      case "limits": return limitInProgress && !hasLimitErrors
        ? { ...current, limits: [...(current.limits ?? []), { replacesSpecificationId: specId ? Number(specId) : null, row: limit }] }
        : current;
    }
  }

  function loadLimit(id: string) {
    setSpecId(id);
    setShowLimitErrors(false);
    const row = currentLimits.find(l => String(l.specification.id) === id)?.specification;
    if (!row) {
      setLimit({ testCode: "" });
      return;
    }
    // Preserve the other specification inputs and omit version, grade and retirement metadata.
    const { id: _id, itemId: _item, version: _version, isRetired: _retired, retiredAt: _at,
      retiredByUserId: _by, grade: _grade, stages, ...editable } = row;
    setLimit({
      ...editable,
      stages: stages.map(({ stageNumber, stageLabel, acceptanceCriteriaText }) => ({ stageNumber, stageLabel, acceptanceCriteriaText }))
    });
  }

  return <StabilityForm title={amendment ? t("editAmendmentTitle", { amendment: amendment.number, number: detail.protocol.number }) : t("newAmendmentTitle", { number: detail.protocol.number })} close={close}
    submitLabel={t("saveAmendment")} dirty={entered !== initial} disabled={!reason.trim()} submit={async () => {
      if (hasLimitErrors) {
        setShowLimitErrors(true);
        return;
      }
      const next = queue(changes);
      const record = created ?? await stabilityService.createAmendment(detail.protocol.id, reason);
      setCreated(record);
      if (operations.some(key => next[key]?.length)) await stabilityService.saveAmendment(record.id, record.version, next);
      changed();
    }}>
    <Stack spacing={2}>
      <TextField required label={t("reason")} value={reason} onChange={e => setReason(e.target.value)} disabled={!!created} />
      <Choice label={t("amendmentAction")} value={operation} items={operations.map(value => ({ value, label: t(`amendment.${value}`) }))}
        onChange={v => { const op = operations.find(x => x === v); if (op) { setOperation(op); setShowLimitErrors(false); } }} />
      {(operation === "addTimePoints" || operation === "discontinueConditions") &&
        <Choice optional label={t("condition")} value={condition} onChange={setCondition} items={conditionChoices} />}
      {operation === "addTimePoints" && condition && <TimePointFields point={point} onChange={setPoint} codes={detail.testCodes} />}
      {(operation === "addTests" || operation === "removeFutureTimePoints") &&
        <Choice optional label={t("timePoint")} value={pointId} onChange={setPointId} items={pointChoices} />}
      {operation === "addTests" && pointId && <TestChoice codes={detail.testCodes} selected={testCodes} onChange={setTestCodes} />}
      {operation === "limits" && <>
        <Choice optional label={currentSet ? t("replaceLimitInSet", { sequence: currentSet.sequence }) : t("replaceLimit")}
          value={specId} onChange={loadLimit} items={currentLimits.map(({ specification: row }) => ({
            value: String(row.id), label: [row.testCode, row.parameterName, row.specLimit].filter(Boolean).join(" · ")
          }))} />
        <AmendmentLimitFields value={limit} testCodes={detail.testCodes} errors={limitErrors}
          onChange={next => { setLimit(next); }} />
      </>}
      <Button onClick={() => {
        if (hasLimitErrors) {
          setShowLimitErrors(true);
          return;
        }
        setChanges(queue(changes)); setCondition(""); setPointId(""); setTestCodes([]); loadLimit(""); setPoint(emptyPoint);
      }}>{t("queueChange")}</Button>
      {operations.filter(op => changes[op]?.length).map(op => <Typography key={op} role="status">
        {t("queued", { name: t(`amendment.${op}`), count: changes[op]?.length })}
      </Typography>)}
    </Stack>
  </StabilityForm>;
}
