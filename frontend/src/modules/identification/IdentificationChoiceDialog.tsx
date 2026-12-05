import { useState } from "react";
import { MenuItem, Stack, TextField } from "@mui/material";
import { FormDialog } from "../../components/lab";
import { useTranslation } from "../../i18n";
import { identificationService, type AttemptDto, type IdentificationChoice } from "../../services/identificationService";
import { getErrorMessage } from "../../utils/errorMessage";

export function IdentificationChoiceDialog({ attempt, isolateVersion, onClose, onChosen }: {
  attempt: AttemptDto;
  isolateVersion: number;
  onClose: () => void;
  onChosen: () => void;
}) {
  const { t } = useTranslation("identification");
  const [choice, setChoice] = useState<IdentificationChoice>();
  const [reason, setReason] = useState("");
  const [genus, setGenus] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const choices: IdentificationChoice[] = ["Repeat", "OtherMethod", "GenusOnly", "NotIdentified"];
  if (attempt.method === "SimpleTests") choices.push("MorphologyOnly");
  if (attempt.status === "AwaitingConfirmation" && (attempt.organismId !== null || attempt.genusOnly)) choices.unshift("Accept");
  const needsGenus = choice === "GenusOnly" && attempt.method === "SimpleTests" && !attempt.genusOnly;

  async function save() {
    if (!choice) return;
    setBusy(true);
    setError(undefined);
    try {
      await identificationService.choose(attempt.id, isolateVersion, {
        choice, reason: reason.trim(), genus: needsGenus ? genus.trim() : null
      });
      onChosen();
    } catch (failure) {
      setError(getErrorMessage(failure, t("writeError")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <FormDialog open title={t("chooseAttempt")} onClose={onClose} onSubmit={save} submitLabel={t("save")}
      submitting={busy} error={error} submitDisabled={!choice || !reason.trim() || (needsGenus && !genus.trim())}>
      <Stack spacing={2}>
        <TextField select required label={t("choice")} value={choice ?? ""}
          onChange={(event) => setChoice(choices.find((option) => option === event.target.value))}>
          {choices.map((option) => <MenuItem key={option} value={option}>{t(`choices.${option}`)}</MenuItem>)}
        </TextField>
        {needsGenus && <TextField required label={t("genus")} value={genus} onChange={(event) => setGenus(event.target.value)} />}
        <TextField required label={t("choiceReason")} value={reason} onChange={(event) => setReason(event.target.value)} multiline />
      </Stack>
    </FormDialog>
  );
}
