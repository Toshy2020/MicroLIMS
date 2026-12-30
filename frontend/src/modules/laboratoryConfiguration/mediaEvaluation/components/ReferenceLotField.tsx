import { useEffect } from "react";
import { MenuItem, Select, Stack, TextField, Typography } from "@mui/material";
import { useTranslation } from "../../../../i18n";
import { formatLabCalendarDate } from "../../../../utils/formatDate";
import { referenceModeOf } from "../mediaEvaluationHelpers";
import type { ChallengeFormState, MediaLot } from "../types/mediaEvaluationTypes";

interface Props {
  form: ChallengeFormState;
  referenceLotOptions: MediaLot[];
  canReadReferenceLots: boolean;
  onSetField: <K extends keyof ChallengeFormState>(key: K, value: ChallengeFormState[K]) => void;
}

// The prior lot a growth promotion result is compared with: chosen from the released lots, or typed.
export function ReferenceLotField({ form, referenceLotOptions, canReadReferenceLots, onSetField }: Props) {
  const { t } = useTranslation("labConfig");
  const referenceMode = referenceModeOf(form);
  const selectedRefMediaId = form.referenceMedia?.id ?? form.referenceDefault?.id ?? "";
  // The lot chosen or shown stays in the list even when a later read no longer returns it.
  const shownLot = form.referenceMedia ?? form.referenceDefault;
  const referenceChoices =
    shownLot && !referenceLotOptions.some((m) => m.id === shownLot.id) ? [shownLot, ...referenceLotOptions] : referenceLotOptions;

  // The lot first put on screen is kept: a reread that lists another one first must not replace it.
  const firstLot = referenceLotOptions[0];
  const nothingKept = !form.referenceDefault && !form.referenceMedia && form.referenceFreeText === undefined;
  const lotToKeep = nothingKept ? firstLot : undefined;
  useEffect(() => {
    if (lotToKeep) onSetField("referenceDefault", lotToKeep);
  }, [lotToKeep, onSetField]);

  return (
    <Stack spacing={1}>
      <Typography sx={{ fontSize: 13, fontWeight: 600 }}>
        {t("mediaEvaluation.record.fields.referenceLot")}
      </Typography>
      {referenceChoices.length > 0 && (
        <Select
          size="small"
          fullWidth
          value={referenceMode === "freetext" ? "freetext" : selectedRefMediaId}
          onChange={(e) => {
            const val = e.target.value;
            if (val === "freetext") {
              onSetField("referenceFreeText", true);
            } else {
              onSetField("referenceFreeText", false);
              onSetField("referenceMedia", referenceChoices.find((m) => m.id === Number(val)));
            }
          }}
          sx={{ minHeight: 44 }}
          inputProps={{ "aria-label": t("mediaEvaluation.record.fields.referenceLot") }}
        >
          {referenceChoices.map((m) => (
            <MenuItem key={m.id} value={m.id}>
              {t("mediaEvaluation.record.referenceLotOption", {
                lot: m.lotNumber,
                date: formatLabCalendarDate(m.preparedAt)
              })}
            </MenuItem>
          ))}
          <MenuItem value="freetext">
            <em>{t("mediaEvaluation.record.manualEntryOption")}</em>
          </MenuItem>
        </Select>
      )}
      <Typography sx={{ fontSize: 12, color: "text.secondary" }}>
        {t(canReadReferenceLots
          ? "mediaEvaluation.record.fields.referenceLotHint"
          : "mediaEvaluation.record.referenceNotPermitted")}
      </Typography>
      {referenceMode === "freetext" && (
        <TextField
          size="small"
          fullWidth
          label={t("mediaEvaluation.record.manualEntryLabel")}
          placeholder={t("mediaEvaluation.record.manualEntryPlaceholder")}
          value={form.referenceMediaLabel ?? ""}
          onChange={(e) => {
            // Once something is typed, the field and its text stay: a list that arrives later does not take over.
            onSetField("referenceFreeText", true);
            onSetField("referenceMediaLabel", e.target.value);
          }}
        />
      )}
    </Stack>
  );
}
