import { useId, type ReactNode } from "react";
import { Box, Paper, Stack, Typography } from "@mui/material";
import { StatusBadge, ToneBadge } from "../../components/StatusBadge";
import { useTranslation } from "../../i18n";
import type { AttemptDto } from "../../services/identificationService";
import { formatUtcDateTime } from "../../utils/formatDate";
import { FactList } from "./FactList";
import { IdentificationManifestations } from "./IdentificationManifestations";

export function AttemptCard({ attempt, mappedIdentity, isFinal, actions }: {
  attempt: AttemptDto;
  mappedIdentity: string;
  isFinal: boolean;
  // Buttons for this attempt; each is described by the card's heading.
  actions: (headingId: string) => ReactNode;
}) {
  const { t } = useTranslation("identification");
  const headingId = useId();
  const { kit, vitek } = attempt;
  return (
    <Paper component="section" variant="outlined" aria-labelledby={headingId} data-attempt-id={attempt.id} sx={{ p: 2 }}>
      <Stack spacing={1.5}>
        <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, alignItems: "center" }}>
          <Typography id={headingId} component="h3" variant="subtitle2">
            {t("attemptHeading", { method: t(`methods.${attempt.method}`), time: formatUtcDateTime(attempt.recordedAtUtc) })}
          </Typography>
          <StatusBadge status={attempt.status} label={t(`statuses.${attempt.status}`)} />
          {isFinal && <ToneBadge tone="notDetected" label={t("currentFinal")} />}
        </Box>
        <FactList facts={[
          { label: t("method"), value: t(`methods.${attempt.method}`) },
          { label: t("attemptFields.reportedName"), value: attempt.reportedName },
          { label: t("mappedIdentity"), value: mappedIdentity },
          { label: t("attemptFields.confidence"), value: attempt.confidence },
          { label: t("appliedThreshold"), value: attempt.appliedMinConfidence },
          { label: t("attemptFields.confidenceText"), value: attempt.confidenceText },
          { label: t("choice"), value: attempt.analystChoice && t(`choices.${attempt.analystChoice}`) },
          { label: t("chosenGenus"), value: attempt.chosenGenus },
          { label: t("choiceReason"), value: attempt.choiceReason },
          { label: t("recordedBy"), value: attempt.recordedByName },
          { label: t("recordedAt"), value: formatUtcDateTime(attempt.recordedAtUtc) },
          { label: t("chosenByName"), value: attempt.chosenByName },
          { label: t("attemptFields.entryReason"), value: attempt.entryReason },
          { label: t("attemptFields.kitName"), value: kit?.kitName },
          { label: t("attemptFields.kitLot"), value: kit?.kitLot },
          { label: t("attemptFields.profileNumber"), value: kit?.profileNumber },
          { label: t("attemptFields.kitComment"), value: kit?.kitComment },
          { label: t("attemptFields.cardType"), value: vitek?.cardType },
          { label: t("attemptFields.bionumber"), value: vitek?.bionumber },
          ...attempt.simpleTests.map((test) => ({
            label: t(`simpleTests.${test.testType}`),
            value: test.morphology ? `${test.result}; ${t("morphology")}: ${test.morphology}` : test.result
          }))
        ]} />
        {!!attempt.signatures?.length && (
          <Box>
            <Typography component="h4" variant="caption" color="text.secondary">{t("signatures")}</Typography>
            <IdentificationManifestations signatures={attempt.signatures} />
          </Box>
        )}
        <Stack direction="row" useFlexGap spacing={1} sx={{ flexWrap: "wrap" }}>{actions(headingId)}</Stack>
      </Stack>
    </Paper>
  );
}
