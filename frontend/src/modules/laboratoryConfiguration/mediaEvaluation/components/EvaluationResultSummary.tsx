import { Box, Stack, Typography, useTheme } from "@mui/material";
import { StatusBadge } from "../../../../components/StatusBadge";
import { useTranslation } from "../../../../i18n";
import { monospaceFontFamily } from "../../../../theme/palette";
import type { EvaluationType, MediaEvaluationChallenge } from "../types/mediaEvaluationTypes";

export function EvaluationResultSummary({
  challenge: c,
  evaluationType
}: {
  challenge: MediaEvaluationChallenge;
  evaluationType: EvaluationType;
}) {
  const { t } = useTranslation("labConfig");
  const theme = useTheme();

  if (!c.outcome) return null;

  return (
    <Box
      sx={{
        p: 1.75,
        borderRadius: 2,
        bgcolor: "background.default",
        border: "1px solid",
        borderColor: "divider",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        flexWrap: "wrap",
        gap: 1.5
      }}
    >
      <Stack direction="row" spacing={2} useFlexGap sx={{ flexWrap: "wrap", alignItems: "center", fontSize: 13.5 }}>
        {evaluationType === "GrowthPromotion" && (
          <>
            <Typography sx={{ fontSize: 13.5 }}>
              {t("mediaEvaluation.record.resultCard.referenceLot")}{" "}
              <Box component="span" sx={{ fontWeight: 700, fontFamily: monospaceFontFamily }}>
                {c.referenceMedia?.lotNumber ?? c.referenceMediaLabel ?? "—"}
              </Box>
            </Typography>
            <Typography sx={{ fontSize: 13.5, fontVariantNumeric: "tabular-nums" }}>
              {t("mediaEvaluation.record.resultCard.previousCount")}{" "}
              <strong>{t("mediaEvaluation.record.resultCard.cfuValue", { value: c.oldMediaCount ?? "—" })}</strong>
            </Typography>
            <Typography sx={{ fontSize: 13.5, fontVariantNumeric: "tabular-nums" }}>
              {t("mediaEvaluation.record.resultCard.newCount")}{" "}
              <strong>{t("mediaEvaluation.record.resultCard.cfuValue", { value: c.newMediaCount ?? "—" })}</strong>
            </Typography>
            <Typography sx={{ fontSize: 13.5, fontVariantNumeric: "tabular-nums" }}>
              {t("mediaEvaluation.record.resultCard.recovery")}{" "}
              <Box
                component="span"
                sx={{
                  fontWeight: 700,
                  color:
                    c.outcome === "Conform"
                      ? theme.custom.status.notDetected.text
                      : theme.custom.status.detected.text
                }}
              >
                {c.recoveryPercent != null
                  ? t("mediaEvaluation.record.resultCard.recoveryValue", { value: c.recoveryPercent })
                  : "—"}
              </Box>
            </Typography>
          </>
        )}
        {c.challengeRole === "Inhibition" && (
          <Typography sx={{ fontSize: 13.5 }}>
            {t("mediaEvaluation.record.resultCard.growthObserved")}{" "}
            <strong>
              {c.growthObserved
                ? t("mediaEvaluation.record.resultCard.yes")
                : t("mediaEvaluation.record.resultCard.no")}
            </strong>
          </Typography>
        )}
        {c.challengeRole === "Indication" && (
          <Typography sx={{ fontSize: 13.5 }}>
            {t("mediaEvaluation.record.resultCard.observed")}{" "}
            <strong>{c.observedDescription ?? "—"}</strong>
          </Typography>
        )}
        {evaluationType === "EnrichmentCharacteristics" && (
          <Typography sx={{ fontSize: 13.5 }}>
            {t("mediaEvaluation.record.resultCard.state")}{" "}
            <strong>
              {c.isTurbid
                ? t("mediaEvaluation.record.resultCard.turbid")
                : t("mediaEvaluation.record.resultCard.clear")}
            </strong>
          </Typography>
        )}
      </Stack>
      <StatusBadge status={c.outcome} />
    </Box>
  );
}
