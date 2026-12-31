import { Box, Typography } from "@mui/material";
import { useTranslation } from "../../../../i18n";
import { ToneBadge } from "../../../../components/StatusBadge";
import { statusLabel } from "../../../../theme/statusTokens";
import type { RevisionChangeItemDto, RevisionImpactAssessmentDto } from "../../types/documentControlTypes";

const card = { border: 1, borderColor: "divider", borderRadius: 1, p: 1.25 } as const;

/** The change items of a revision, read only. */
export function ChangeItemList({ items }: { items: RevisionChangeItemDto[] }) {
  const { t } = useTranslation("documentControl");
  if (items.length === 0) return <Typography variant="body2" sx={{ color: "text.secondary" }}>{t("approval.dossier.noChangeItems")}</Typography>;
  return (
    <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: 1 }}>
      {items.map((item) => (
        <Box component="li" key={item.id} sx={card}>
          <Box sx={{ display: "flex", flexWrap: "wrap", gap: 1, alignItems: "center" }}>
            <Typography variant="body2" sx={{ fontWeight: 700 }}>{item.sectionNumber} · {item.sectionTitle}</Typography>
            <ToneBadge tone={item.status === "Addressed" ? "notDetected" : "pending"} label={statusLabel(item.status, t)} />
          </Box>
          <Typography variant="body2">{item.descriptionOfChange}</Typography>
          <Typography variant="caption" sx={{ color: "text.secondary" }}>{item.changeRationale}</Typography>
        </Box>
      ))}
    </Box>
  );
}

const categories = (a: RevisionImpactAssessmentDto) => [
  { key: "procedureOrMethod", flag: a.procedureOrMethodImpact, details: a.procedureOrMethodDetails },
  { key: "training", flag: a.trainingImpact, details: a.trainingDetails },
  { key: "formsOrTemplates", flag: a.formsOrTemplatesImpact, details: a.formsOrTemplatesDetails },
  { key: "specifications", flag: a.specificationsImpact, details: a.specificationsDetails },
  { key: "equipment", flag: a.equipmentImpact, details: a.equipmentDetails },
  { key: "materialsOrMedia", flag: a.materialsOrMediaImpact, details: a.materialsOrMediaDetails },
  { key: "validation", flag: a.validationImpact, details: a.validationDetails },
  { key: "regulatoryCommitment", flag: a.regulatoryCommitmentImpact, details: a.regulatoryCommitmentDetails },
  { key: "relatedDocuments", flag: a.relatedDocumentsImpact, details: a.relatedDocumentsDetails }
];

/** The nine answers of a saved impact assessment, read only. */
export function ImpactSummary({ assessment }: { assessment: RevisionImpactAssessmentDto | null | undefined }) {
  const { t } = useTranslation("documentControl");
  if (!assessment) return <Typography variant="body2" sx={{ color: "text.secondary" }}>{t("approval.dossier.noImpactInitial")}</Typography>;
  return (
    <Box component="ul" sx={{ listStyle: "none", m: 0, p: 0, display: "grid", gap: 1 }}>
      {categories(assessment).map((c) => (
        <Box component="li" key={c.key} sx={{ display: "flex", gap: 1, alignItems: "flex-start" }}>
          <ToneBadge tone={c.flag ? "inconclusive" : "pending"} label={c.flag ? t("approval.dossier.impact") : t("approval.dossier.noImpact")} />
          <Box>
            <Typography variant="body2" sx={{ fontWeight: 700 }}>{t(`approval.dossier.impactCategories.${c.key}`)}</Typography>
            {c.flag && c.details && <Typography variant="body2" sx={{ color: "text.secondary" }}>{c.details}</Typography>}
          </Box>
        </Box>
      ))}
    </Box>
  );
}
