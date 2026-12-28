import { useCallback, useState } from "react";
import { Alert, Button, Stack, TextField, Typography } from "@mui/material";
import { isAxiosError } from "axios";
import { ConfirmationDialog } from "../../components/ConfirmationDialog";
import { FormDialog, RegisterTable } from "../../components/lab";
import { useAuth } from "../../contexts/AuthContext";
import { useDiscardGuard } from "../../hooks/useDiscardGuard";
import { formatUtcDateTime } from "../../utils/formatDate";
import { useTranslation } from "../../i18n";
import { PERMISSIONS } from "../../routes/routes";
import { identificationService, type IsolateDto } from "../../services/identificationService";
import { statusTone } from "../../theme/statusTokens";
import { getErrorMessage } from "../../utils/errorMessage";
import { useRetentionRead } from "../retention/useRetentionRead";
import { Ellipsis } from "../retention/RetentionFields";
import { IsolateDetail } from "./IsolateDetail";

import { IdentificationManifestations } from "./IdentificationManifestations";

type Edit = { kind: "add" } | { kind: "subculture" | "void"; isolate: IsolateDto };

type Source =
  | { sampleLocationId: number; entered: boolean; testOrderId?: never; workflowStepResultId?: never }
  | { testOrderId: number; workflowStepResultId: number; sampleLocationId?: never; entered?: never };

export function IsolatesPanel({ sampleLocationId, entered, testOrderId, workflowStepResultId }: Source) {
  const { t } = useTranslation("identification");
  const { permissions } = useAuth();
  const canRecord = (entered || workflowStepResultId !== undefined) && permissions.includes(PERMISSIONS.TEST_WORKFLOW_EXECUTE);
  const [page, setPage] = useState(1);
  const [edit, setEdit] = useState<Edit>();
  const [selectedId, setSelectedId] = useState<number>();
  const [medium, setMedium] = useState("");
  const [plateRef, setPlateRef] = useState("");
  const [description, setDescription] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const [submitting, setSubmitting] = useState(false);
  const [conflict, setConflict] = useState(false);
  const load = useCallback((signal: AbortSignal) =>
    sampleLocationId !== undefined
      ? identificationService.listForLocation(sampleLocationId, page, 25, signal)
      : identificationService.listForPlate(testOrderId, workflowStepResultId, page, 25, signal),
  [sampleLocationId, testOrderId, workflowStepResultId, page]);
  const { result, retry } = useRetentionRead(load);
  const rows = result?.data ?? [];

  // The isolate the void window is about, as last read: a reload brings its new version.
  const target = edit?.kind === "void" ? rows.find((row) => row.id === edit.isolate.id) ?? edit.isolate : undefined;
  const alreadyVoided = !!target?.voidedAtUtc;

  const guard = useDiscardGuard(!!(medium || plateRef || description || reason), () => setEdit(undefined));

  function start(operation: Edit) {
    setMedium("");
    setPlateRef("");
    setDescription("");
    setReason("");
    setError(undefined);
    setConflict(false);
    setEdit(operation);
  }

  async function save() {
    if (!edit || submitting) return;
    setSubmitting(true);
    setError(undefined);
    setConflict(false);
    const input = { medium: medium.trim() || null, plateRef: plateRef.trim() || null, colonyDescription: description.trim() };
    try {
      if (edit.kind === "add") {
        await identificationService.createIsolate({ ...input, sampleLocationId: sampleLocationId ?? null, workflowStepResultId: workflowStepResultId ?? null });
      } else if (edit.kind === "subculture") {
        await identificationService.subCulture(edit.isolate.id, input);
      } else {
        await identificationService.voidIsolate(edit.isolate.id, target?.version ?? edit.isolate.version, reason.trim());
      }
      setEdit(undefined);
      retry();
    } catch (failure) {
      setError(getErrorMessage(failure, t("writeError")));
      setConflict(isAxiosError(failure) && failure.response?.status === 409);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Stack spacing={2}>
      {canRecord && <Button onClick={() => start({ kind: "add" })}>{t("addIsolate")}</Button>}
      {entered === false && <Alert severity="info">{t("unenteredLocation")}</Alert>}
      {result?.error ? (
        <Alert severity="error" action={<Button onClick={retry}>{t("retry")}</Button>}>
          {getErrorMessage(result.error, t("isolateReadError"))}
        </Alert>
      ) : (
        <RegisterTable
          tableKey="identification.isolates"
          label={t("isolates")}
          scrollableRegionLabel={t("isolates")}
          rows={rows}
          loading={!result}
          getRowId={(row) => row.id}
          empty={{ title: t("noIsolates") }}
          columns={[
            { key: "number", label: t("isolateNumber"), sortable: true, nowrap: true,
              render: (row) => <Button onClick={() => setSelectedId(row.id)}>{row.number}</Button> },
            { key: "medium", label: t("medium") },
            { key: "plateRef", label: t("plateRef") },
            { key: "colonyDescription", label: t("colonyDescription"), render: (row) => <Ellipsis value={row.colonyDescription} /> },
            { key: "pickedByName", label: t("pickedBy") },
            { key: "pickedAtUtc", label: t("pickedAt"), numeric: true,
              render: (row) => formatUtcDateTime(row.pickedAtUtc) },
            { key: "finalAttemptId", label: t("finalIdentity"), render: (row) =>
              row.finalAttemptId === null ? t("noFinalIdentity") : (
                <Stack>
                  {row.finalIdentity?.organismOrGenus ?? (row.finalIdentity?.choice
                    ? t(`choices.${row.finalIdentity.choice}`) : t("currentFinal"))}
                  <IdentificationManifestations signatures={row.finalIdentitySignatures} />
                </Stack>
              ) },
            { key: "voidReason", label: t("voidReason"), render: (row) =>
              row.voidedAtUtc ? t("voidedIsolate", { reason: row.voidReason }) : null }
          ]}
          // A voided isolate stays visible as history: neutral tone, with the "Voided" text carrying the status.
          rowTone={(row) => row.voidedAtUtc ? statusTone("VoidedIsolate") : undefined}
          rowActions={(row) => canRecord && row.voidedAtUtc === null ? [
            { label: t("subculture"), onClick: () => start({ kind: "subculture", isolate: row }) },
            { label: t("voidIsolate"), danger: true, onClick: () => start({ kind: "void", isolate: row }) }
          ] : []}
        />
      )}
      <Stack direction="row" spacing={1}>
        <Button disabled={page === 1 || !result} onClick={() => setPage(page - 1)}>{t("previous")}</Button>
        <Button disabled={rows.length < 25} onClick={() => setPage(page + 1)}>{t("next")}</Button>
      </Stack>
      {edit && edit.kind !== "void" && (
        <FormDialog open title={t(edit.kind === "add" ? "addIsolate" : "subculture")} onClose={guard.requestClose}
          onSubmit={save} submitLabel={t("save")} submitting={submitting} error={error} submitDisabled={!description.trim()}>
          <Stack spacing={2}>
            {edit.kind === "subculture" && <Typography>{t("isolateNamed", { number: edit.isolate.number })}</Typography>}
            <TextField label={t("medium")} value={medium} onChange={(event) => setMedium(event.target.value)} />
            <TextField label={t("plateRef")} value={plateRef} onChange={(event) => setPlateRef(event.target.value)} />
            <TextField label={t("colonyDescription")} value={description} onChange={(event) => setDescription(event.target.value)} required />
          </Stack>
        </FormDialog>
      )}
      {edit?.kind === "void" && (
        <ConfirmationDialog
          open
          destructive
          loading={submitting || !result}
          title={t("voidIsolate")}
          confirmText={t("voidIsolate")}
          onCancel={guard.requestClose}
          onConfirm={() => {
            if (alreadyVoided) setError(t("alreadyVoided"));
            else if (reason.trim()) void save();
            else setError(t("reasonRequired"));
          }}
          message={(
            <Stack spacing={2}>
              <Typography>{t("isolateNamed", { number: edit.isolate.number })}</Typography>
              {error && (
                <Alert severity="error" action={conflict
                  ? <Button color="inherit" onClick={() => { setError(undefined); setConflict(false); retry(); }}>{t("reload")}</Button>
                  : undefined}>
                  {error}
                </Alert>
              )}
              {alreadyVoided && <Alert severity="warning" role="status">{t("alreadyVoided")}</Alert>}
              <TextField required label={t("voidReason")} value={reason} onChange={(event) => setReason(event.target.value)} />
            </Stack>
          )}
        />
      )}
      {guard.confirmation}
      {selectedId !== undefined && <IsolateDetail key={selectedId} id={selectedId} canRecord={canRecord}
        onClose={() => { setSelectedId(undefined); retry(); }} />}
    </Stack>
  );
}
