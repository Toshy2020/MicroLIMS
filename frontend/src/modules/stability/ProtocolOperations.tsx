import { useState } from "react";
import { Alert, Stack, TextField } from "@mui/material";
import { SignatureDialog } from "../../components/SignatureDialog";
import { useTranslation } from "../../i18n";
import { stabilityService } from "../../services/stabilityService";
import type { Chamber, Inventory, ProtocolDetail, Pull, StorageCondition } from "../../services/stabilityService";
import { Choice, NumberField, StabilityForm } from "./StabilityFields";
import type { Fact } from "./recordContext";
import { RecordFacts } from "./recordContext";

export function ReturnDialog({ recordName, submit, close }: { recordName?: string; submit: (comment: string) => Promise<void>; close: () => void }) {
  const { t } = useTranslation("stability");
  const [comment, setComment] = useState("");
  return <StabilityForm title={recordName ? t("returnForChangesTitle", { name: recordName }) : t("returnForChanges")} submitLabel={t("returnForChanges")} close={close}
    dirty={comment !== ""} disabled={!comment.trim()} submit={() => submit(comment)}>
    <TextField required multiline fullWidth label={t("reason")} value={comment} onChange={e => setComment(e.target.value)} />
  </StabilityForm>;
}

export function DiscontinueDialog({ detail, close, changed }: { detail: ProtocolDetail; close: () => void; changed: () => void }) {
  const { t } = useTranslation("stability");
  const [scope, setScope] = useState("study");
  const [reason, setReason] = useState("");
  const [sign, setSign] = useState(false);
  const scopeLabel = scope === "study"
    ? t("wholeStudy")
    : scope.startsWith("batch:")
      ? t("batchScope", { batch: detail.batches.find(b => `batch:${b.id}` === scope)?.batchNumber ?? scope.slice("batch:".length) })
      : (() => {
          const c = detail.conditions.find(x => `condition:${x.id}` === scope);
          return c ? t("conditionScope", { condition: [c.conditionLabel, c.pack, c.orientation].filter(Boolean).join(" · ") }) : scope.slice("condition:".length);
        })();
  if (sign) return <SignatureDialog open focusCancel confirmColor="error"
    stepName={t("discontinue")}
    confirmLabel={t("signature.discontinueConfirm")}
    details={{
      facts: [
        { label: t("protocol"), value: detail.protocol.number },
        { label: t("title"), value: detail.protocol.title },
        { label: t("discontinueScope"), value: scopeLabel }
      ],
      reason: { label: t("reason"), value: reason.trim() },
      warning: t("discontinueWarning")
    }}
    meaningStatement={detail.signatureMeanings.StabilityDiscontinued}
    onCancel={() => setSign(false)} onConfirm={async password => {
      await stabilityService.discontinue(detail.protocol.id, detail.protocol.version, {
        reason, password,
        batchId: scope.startsWith("batch:") ? Number(scope.slice("batch:".length)) : null,
        studyConditionId: scope.startsWith("condition:") ? Number(scope.slice("condition:".length)) : null
      });
      changed();
    }} />;
  return <StabilityForm title={t("discontinueTitle", { number: detail.protocol.number })} close={close} submitLabel={t("continue")} dirty={scope !== "study" || reason !== ""} disabled={!reason.trim()}
    submit={async () => setSign(true)}>
    <Stack spacing={2}>
      <RecordFacts facts={[
        { label: t("protocol"), value: detail.protocol.number },
        { label: t("title"), value: detail.protocol.title }
      ]} />
      <Alert severity="warning">{t("discontinueWarning")}</Alert>
      <Choice label={t("discontinueScope")} value={scope} onChange={value => { if (value) setScope(value); }} items={[
        { value: "study", label: t("wholeStudy") },
        ...detail.batches.map(b => ({ value: `batch:${b.id}`, label: t("batchScope", { batch: b.batchNumber }) })),
        ...detail.conditions.map(c => ({ value: `condition:${c.id}`,
          label: t("conditionScope", { condition: [c.conditionLabel, c.pack, c.orientation].filter(Boolean).join(" · ") }) }))
      ]} />
      <TextField required multiline label={t("reason")} value={reason} onChange={e => setReason(e.target.value)} />
    </Stack>
  </StabilityForm>;
}

export function LinkTimeZeroDialog({ protocolNumber, pull, facts, meaning, replace = false, changed, close }: {
  protocolNumber?: string; pull: Pull; facts: Fact[]; meaning: string; replace?: boolean; changed: () => void; close: () => void;
}) {
  const { t } = useTranslation("stability");
  const [sample, setSample] = useState<number | null>(null);
  const [sign, setSign] = useState(false);
  if (sign && sample !== null) return <SignatureDialog open
    stepName={replace ? t("replaceVoided") : t("linkTimeZero")}
    confirmLabel={t("signature.linkConfirm")}
    details={{
      facts: [
        ...(protocolNumber ? [{ label: t("protocol"), value: protocolNumber }] : []),
        ...facts,
        { label: t("sampleIdInternal"), value: String(sample) }
      ]
    }}
    meaningStatement={meaning} onCancel={() => setSign(false)}
    onConfirm={async password => {
      await (replace ? stabilityService.replaceTimeZero : stabilityService.linkTimeZero)(pull.id, pull.version, sample, password);
      changed();
    }} />;
  const title = replace
    ? (protocolNumber ? t("replaceVoidedTitleNamed", { number: protocolNumber }) : t("replaceVoided"))
    : (protocolNumber ? t("linkTimeZeroTitle", { number: protocolNumber }) : t("linkTimeZero"));
  return <StabilityForm title={title} close={close} submitLabel={t("continue")} dirty={sample !== null} disabled={sample === null}
    submit={async () => setSign(true)}>
    <Stack spacing={2}>
      <RecordFacts facts={facts} />
      <NumberField label={t("sampleId")} value={sample} onChange={setSample} />
    </Stack>
  </StabilityForm>;
}

export function AssignChamberDialog({ chambers, conditions, close, changed }: {
  chambers: Chamber[]; conditions: StorageCondition[]; close: () => void; changed: () => void;
}) {
  const { t } = useTranslation("stability");
  const [id, setId] = useState("");
  const [condition, setCondition] = useState("");
  const chamber = chambers.find(c => String(c.id) === id);
  return <StabilityForm title={t("assignChamber")} close={close} submitLabel={t("assignChamber")} dirty={id !== "" || condition !== ""} disabled={!chamber || !condition}
    submit={async () => {
      if (chamber) { await stabilityService.assign(chamber.id, chamber.version, Number(condition)); changed(); }
    }}>
    <Stack spacing={2}>
      <Choice label={t("chamber")} value={id} onChange={setId} items={chamberChoices(chambers)} />
      <Choice label={t("condition")} value={condition} onChange={setCondition}
        items={conditions.filter(c => c.isActive).map(c => ({ value: String(c.id), label: c.name }))} />
    </Stack>
  </StabilityForm>;
}

function chamberChoices(chambers: Chamber[]) {
  return chambers.map(c => ({ value: String(c.id), label: `${c.code} · ${c.name}` }));
}

export function MoveUnitsDialog({ entry, facts, chambers, close, changed }: {
  entry: Inventory; facts: Fact[]; chambers: Chamber[]; close: () => void; changed: () => void;
}) {
  const { t } = useTranslation("stability");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [units, setUnits] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  return <StabilityForm title={t("moveUnits")} close={close} submitLabel={t("moveUnits")}
    dirty={[from, to, reason].some(Boolean) || units !== null} disabled={!from || !to || units === null || !reason.trim()} submit={async () => {
      if (units !== null) {
        await stabilityService.move(entry.placementId, entry.version, { fromEquipmentId: Number(from), toEquipmentId: Number(to), units, reason });
        changed();
      }
    }}>
    <Stack spacing={2}>
      <RecordFacts facts={facts} />
      <Choice label={t("fromChamber")} value={from} onChange={setFrom}
        items={chamberChoices(chambers.filter(c => entry.chambers.some(s => s.equipmentId === c.id)))} />
      <Choice label={t("toChamber")} value={to} onChange={setTo} items={chamberChoices(chambers)} />
      <NumberField label={t("unitsMoved")} value={units} onChange={setUnits} />
      <TextField required multiline label={t("reason")} value={reason} onChange={e => setReason(e.target.value)} />
    </Stack>
  </StabilityForm>;
}

