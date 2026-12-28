import { useState } from "react";
import { Alert, Button, MenuItem, Stack, TextField, Typography } from "@mui/material";
import { isAxiosError } from "axios";
import { FormDialog } from "../../components/lab";
import { useDiscardGuard } from "../../hooks/useDiscardGuard";
import { useTranslation } from "../../i18n";
import { identificationService, type AttemptDto, type IdentificationChoice } from "../../services/identificationService";
import { getErrorMessage } from "../../utils/errorMessage";
import { FactList } from "./FactList";

export function IdentificationChoiceDialog({ attempt, isolateNumber, isolateVersion, blockedReason, propose = false, replacing,
  onClose, onChosen, onReload, onRetry }: {
  attempt: AttemptDto;
  isolateNumber: string;
  // Why the choice cannot be saved now; what was typed stays.
  blockedReason?: string;
  // Opened to propose this attempt over the final identity: accepting it is already chosen.
  propose?: boolean;
  // The isolate has a final identity; an accepting choice goes to a Section Head to replace it.
  replacing?: { current: string; proposed: string };
  // Offered when reading the record again failed.
  onRetry?: () => void;
  // Offered when the server says the record changed (409).
  onReload: () => void;
  isolateVersion: number;
  onClose: () => void;
  onChosen: () => void;
}) {
  const { t } = useTranslation("identification");
  const initial: IdentificationChoice | undefined = propose ? "Accept" : undefined;
  const [choice, setChoice] = useState<IdentificationChoice | undefined>(initial);
  const [reason, setReason] = useState("");
  const [genus, setGenus] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [conflict, setConflict] = useState(false);
  const guard = useDiscardGuard(!!(choice !== initial || reason || genus), onClose);
  const choices: IdentificationChoice[] = ["Repeat", "OtherMethod", "GenusOnly", "NotIdentified"];
  if (attempt.method === "SimpleTests") choices.push("MorphologyOnly");
  if ((attempt.status === "AwaitingConfirmation" || replacing)
    && (attempt.organismId !== null || attempt.genusOnly)) choices.unshift("Accept");
  const needsGenus = choice === "GenusOnly" && attempt.method === "SimpleTests" && !attempt.genusOnly;

  async function save() {
    if (!choice || blockedReason) return;
    setBusy(true);
    setError(undefined);
    setConflict(false);
    try {
      await identificationService.choose(attempt.id, isolateVersion, {
        choice, reason: reason.trim(), genus: needsGenus ? genus.trim() : null
      });
      onChosen();
    } catch (failure) {
      setError(getErrorMessage(failure, t("writeError")));
      setConflict(isAxiosError(failure) && failure.response?.status === 409);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
    <FormDialog open title={t(propose ? "proposeIdentity" : "chooseAttempt")} onClose={guard.requestClose} onSubmit={save} submitLabel={t("save")}
      submitting={busy} error={error} submitDisabled={!!blockedReason || !choice || !reason.trim() || (needsGenus && !genus.trim())}>
      <Stack spacing={2}>
        <Typography>{t("isolateNamed", { number: isolateNumber })}</Typography>
        {conflict && <Button onClick={() => { setError(undefined); setConflict(false); onReload(); }}>{t("reload")}</Button>}
        {blockedReason && (
          <Alert severity="warning" role="status"
            action={onRetry ? <Button color="inherit" onClick={onRetry}>{t("retry")}</Button> : undefined}>
            {blockedReason}
          </Alert>
        )}
        <TextField select required label={t("choice")} value={choice ?? ""}
          onChange={(event) => setChoice(choices.find((option) => option === event.target.value))}>
          {choices.map((option) => <MenuItem key={option} value={option}>{t(`choices.${option}`)}</MenuItem>)}
        </TextField>
        {needsGenus && <TextField required label={t("genus")} value={genus} onChange={(event) => setGenus(event.target.value)} />}
        {replacing && choice && choice !== "Repeat" && choice !== "OtherMethod" && (
          <>
            <FactList facts={[
              { label: t("currentIdentity"), value: replacing.current },
              { label: t("newIdentity"), value: choice === "Accept" ? replacing.proposed : t(`choices.${choice}`) }
            ]} />
            <Alert severity="info">{t("replacementProposal")}</Alert>
          </>
        )}
        <TextField required label={t("choiceReason")} value={reason} onChange={(event) => setReason(event.target.value)} multiline />
      </Stack>
    </FormDialog>
    {guard.confirmation}
    </>
  );
}
